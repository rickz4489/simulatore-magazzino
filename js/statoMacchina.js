// =========================================================
// MACCHINA A STATI: il "cervello" che comanda l'impianto.
// L'impianto è sempre in UNO solo di questi stati:
//   fermo, avvio, marcia, allarme, emergenza, manutenzione
// e cambia stato solo per un comando dell'operatore
// o per un evento (es. "baia scarti piena").
// Questo codice gira DENTRO il PLC (plc.js), a ogni ciclo di scansione:
// legge solo l'immagine degli ingressi (plc.I), mai l'impianto direttamente.
// =========================================================

// Tabella delle transizioni comandate: TRANSIZIONI[statoAttuale][comando] = nuovoStato.
// Se un comando non è nella tabella, in quello stato non è permesso (viene ignorato).
const TRANSIZIONI = {
  fermo:        { START: "avvio", EMERGENZA: "emergenza", MANUTENZIONE: "manutenzione" },
  avvio:        { STOP: "fermo", EMERGENZA: "emergenza" },
  marcia:       { STOP: "fermo", EMERGENZA: "emergenza" },
  allarme:      { RESET: "fermo", EMERGENZA: "emergenza", MANUTENZIONE: "manutenzione" },
  emergenza:    { RESET: "fermo" },
  manutenzione: { RESET: "fermo", EMERGENZA: "emergenza" }
};

// Transizioni automatiche (non comandate), solo per mostrarle a schermo.
// La logica vera è in aggiornaMacchina().
const TRANSIZIONI_AUTO = {
  avvio:  [{ evento: "auto.avvio", a: "marcia" }],
  marcia: [{ evento: "auto.scarti", a: "allarme" }, { evento: "auto.guasto", a: "allarme" }]
};

const DURATA_AVVIO = 2;          // secondi di avvio graduale (con preallarme)
const SOGLIA_QUASI_PIENA = 0.8;  // 80% di riempimento = attenzione
const SOGLIA_SPEGNI_QUASI = 0.7; // l'avviso "quasi piena" si spegne solo sotto il 70% (isteresi)
const SOGLIA_SPEGNI_PIENA = 0.9; // lo stato "piena" si spegne solo sotto il 90%
const GRAVITA = { ok: 0, quasi: 1, piena: 2 };
const FATTORE_RALLENTATO = 0.6;  // velocità ridotta al 60% se una baia è quasi piena

const macchina = {
  stato: "fermo",
  tempoNelloStato: 0,
  causaAllarme: null,   // perché siamo in allarme (serve per sapere se si può resettare)
  rallentato: false,
  fermoVoluto: true,    // il fermo attuale è una pausa voluta (vedi cambiaStato)
  codaPiena: false,     // la rulliera d'ingresso è piena (serve a scrivere l'avviso una volta sola)
  fattoreVelocita: 0,   // 0 = nastro fermo, 1 = piena velocità (rampa in avvio, 0,6 se rallentato)
  livelliBaie: {},      // "ok" / "quasi" / "piena" per ogni baia: serve a registrare solo i CAMBIAMENTI
  registro: [],         // registro allarmi: { ora, livello, chiave, parametri }
  versioneRegistro: 0   // aumenta a ogni nuovo messaggio, così l'interfaccia sa quando ridisegnarlo
};

// Le possibili cause di allarme, ognuna con la condizione che dice se è ancora presente
// Livello di una baia letto dal suo sensore (ingresso numerico del PLC)
const livelloBaia = id => plc.I[tagLivello(id)] ?? 0;

const CAUSE_ALLARME = {
  scartiPiena: () => livelloBaia("scarti") >= CAPACITA_BAIA * SOGLIA_QUASI_PIENA,
  // Per i guasti: la causa resta finché il guasto rilevato non viene riparato
  nastroInceppato: () => guasti.rilevati.has("nastro"),
  scannerGuasto: () => guasti.rilevati.has("scanner"),
  sensoreBloccato: () => guasti.rilevati.has("sensore")
};

// Funzione pura: dato uno stato e un comando, restituisce il nuovo stato (o null se non permesso)
function prossimoStato(stato, comando) {
  return TRANSIZIONI[stato]?.[comando] ?? null;
}

// Livello di "gravità" di uno stato: decide il colore (verde/giallo/rosso)
function livelloStato(stato) {
  if (stato === "marcia") return macchina.rallentato ? "attenzione" : "ok";
  if (stato === "allarme" || stato === "emergenza") return "allarme";
  if (stato === "fermo") return "fermo";
  return "attenzione"; // avvio, manutenzione
}

// Aggiunge un messaggio al registro allarmi (il più recente in cima, massimo 50)
function registra(livello, chiave, parametri = {}) {
  macchina.registro.unshift({ ora: new Date(), livello, chiave, parametri });
  if (macchina.registro.length > 50) macchina.registro.pop();
  macchina.versioneRegistro++;
}

function cambiaStato(nuovo, comandoOEvento) {
  const da = macchina.stato;
  macchina.stato = nuovo;
  macchina.tempoNelloStato = 0;
  // Manutenzione entrata da "fermo" (senza guasti) = PROGRAMMATA; da "allarme" = dopo un guasto (correttiva).
  // Per l'OEE il fermo programmato non conta come tempo perso (è escluso dal tempo pianificato).
  if (nuovo === "manutenzione") macchina.manutenzioneProgrammata = da === "fermo";
  // Fermo voluto (STOP, o fine di una manutenzione programmata) = pausa; fermo dopo un guasto o un'emergenza
  // (RESET fatto, ma non si è ancora ripartiti) = tempo perso, e per l'OEE conta
  if (nuovo === "fermo") macchina.fermoVoluto = comandoOEvento === "STOP" || (da === "manutenzione" && macchina.manutenzioneProgrammata);
  registra(livelloStato(nuovo), "msg.transizione", { causa: comandoOEvento, da, a: nuovo });
}

// "Svuota baie": lavoro manuale degli operatori, permesso solo in manutenzione (impianto fermo)
function svuotaBaie() {
  if (macchina.stato !== "manutenzione") return;
  for (const id in sim.baie) sim.baie[id] = 0;
  registra("info", "msg.svuotate");
}

// Chiamata dal PLC quando vede il fronte di salita di un pulsante
function applicaComando(nome) {
  const nuovo = prossimoStato(macchina.stato, nome);
  if (!nuovo) return; // comando non permesso in questo stato: ignorato, come farebbe un PLC

  // Con una persona nell'area protetta non si può né avviare né riarmare
  if ((nome === "START" || nome === "RESET") && !plc.I.ZONA_LIBERA) {
    registra("allarme", "msg.zonaOccupata");
    return;
  }

  // Durante una riparazione non si riarma: qualcuno ci sta lavorando dentro
  if (nome === "RESET" && macchina.stato === "manutenzione" && lavoriInCorso()) {
    registra("allarme", "msg.lavoriInCorso");
    return;
  }
  // Dall'allarme si esce solo se la causa è stata risolta
  if (macchina.stato === "allarme" && nome === "RESET" && CAUSE_ALLARME[macchina.causaAllarme]?.()) {
    registra("allarme", "msg.causaPresente");
    return;
  }
  if (nuovo !== "allarme") macchina.causaAllarme = null;
  if (nuovo === "fermo") azzeraDiagnostica(); // riarmo: la diagnostica riparte da zero
  cambiaStato(nuovo, nome);
}

// Eseguita a ogni ciclo del PLC: guarda gli ingressi e decide lo stato e la velocità
function aggiornaMacchina(dt) {
  macchina.tempoNelloStato += dt;
  // 0) Catena di emergenza aperta (fungo premuto): emergenza, da QUALSIASI stato
  if (!plc.I.ES_OK && macchina.stato !== "emergenza") {
    macchina.causaAllarme = null;
    cambiaStato("emergenza", "EMERGENZA");
  }
  // 0b) Scanner di sicurezza: una persona entra nell'area mentre l'impianto si muove -> arresto di sicurezza.
  //     Per ripartire: la persona esce, poi RESET e START (mai una ripartenza da sola).
  if (!plc.I.ZONA_LIBERA && (macchina.stato === "avvio" || macchina.stato === "marcia")) {
    macchina.causaAllarme = null;
    registra("allarme", "msg.intrusione");
    cambiaStato("emergenza", "sicurezza");
  }
  const s = macchina.stato;

  // 1) Transizione automatica: finito l'avvio graduale si va in marcia
  if (s === "avvio" && macchina.tempoNelloStato >= DURATA_AVVIO) cambiaStato("marcia", "auto");

  // 2) Controllo delle baie: registriamo solo quando un livello PEGGIORA
  macchina.rallentato = false;
  for (const b of BAIE) {
    const riempimento = livelloBaia(b.id) / CAPACITA_BAIA;
    const prima = macchina.livelliBaie[b.id] ?? "ok";
    let livello = riempimento >= 1 ? "piena" : riempimento >= SOGLIA_QUASI_PIENA ? "quasi" : "ok";
    // ISTERESI: un avviso si accende a una soglia ma si spegne solo a una soglia più bassa.
    // Senza, una baia che oscilla tra 29 e 30 pacchi riempirebbe il registro di messaggi uguali.
    if (prima === "piena" && riempimento >= SOGLIA_SPEGNI_PIENA) livello = "piena";
    else if (prima !== "ok" && livello === "ok" && riempimento >= SOGLIA_SPEGNI_QUASI) livello = "quasi";
    if (GRAVITA[livello] > GRAVITA[prima] && b.id !== "scarti") {
      registra("attenzione", livello === "piena" ? "msg.baiaPiena" : "msg.baiaQuasiPiena", { baia: b.id });
    }
    macchina.livelliBaie[b.id] = livello;
    if (livello !== "ok" && b.id !== "scarti") macchina.rallentato = true;
  }

  // 3) Allarme: se la baia scarti è piena non c'è più posto per niente -> si ferma la linea
  if ((s === "marcia" || s === "avvio") && livelloBaia("scarti") >= CAPACITA_BAIA) {
    macchina.causaAllarme = "scartiPiena";
    registra("allarme", "msg.scartiPiena");
    cambiaStato("allarme", "auto");
  }

  // 3b) Guasti: l'usura cresce solo mentre l'impianto lavora; la diagnostica scopre i guasti dai sensori,
  //     il monitoraggio di salute li prevede (manutenzione predittiva)
  if (macchina.stato === "marcia") { generaGuastiCasuali(dt); monitoraggioSalute(dt); }
  aggiornaLavori(dt);
  operatoreAutomatico(dt);
  if (macchina.stato === "marcia" || macchina.stato === "avvio") {
    const problema = diagnostica(dt);
    if (problema) {
      guasti.rilevati.add(problema.tipo);
      macchina.causaAllarme = problema.causa;
      registra("allarme", "msg." + problema.causa, problema.parametri);
      cambiaStato("allarme", "auto");
    }
  }

  // 4) Velocità in base allo stato (il PLC la trasforma nell'uscita del motore)
  const stato = macchina.stato;
  if (stato === "avvio") macchina.fattoreVelocita = Math.min(1, macchina.tempoNelloStato / DURATA_AVVIO); // rampa
  else if (stato === "marcia") macchina.fattoreVelocita = macchina.rallentato ? FATTORE_RALLENTATO : 1;
  else macchina.fattoreVelocita = 0; // fermo, allarme, emergenza, manutenzione: nastro fermo

  // I camion continuano a scaricare pacchi durante i fermi NON programmati (allarme, emergenza):
  // la coda all'ingresso cresce, ed è proprio il costo di un fermo imprevisto.
  sim.arriviAttivi = ["avvio", "marcia", "allarme", "emergenza"].includes(stato);
  // Avviso quando la rulliera d'ingresso si riempie (si spegne quando torna sotto metà: isteresi)
  if (!macchina.codaPiena && sim.inCoda >= CODA_MAX) { macchina.codaPiena = true; registra("attenzione", "msg.codaPiena", { n: CODA_MAX }); }
  else if (macchina.codaPiena && sim.inCoda < CODA_MAX / 2) macchina.codaPiena = false;
}

// ----- Autotest della tabella delle transizioni -----
(function autotest() {
  console.assert(prossimoStato("fermo", "START") === "avvio", "da fermo START avvia");
  console.assert(prossimoStato("marcia", "START") === null, "in marcia START non fa niente");
  console.assert(prossimoStato("emergenza", "START") === null, "dall'emergenza serve prima RESET");
  console.assert(prossimoStato("emergenza", "RESET") === "fermo", "RESET riporta a fermo");
  // Regola di sicurezza: l'emergenza deve funzionare da QUALSIASI stato
  for (const stato in TRANSIZIONI) {
    if (stato !== "emergenza") console.assert(TRANSIZIONI[stato].EMERGENZA === "emergenza", "EMERGENZA da " + stato);
  }
})();
