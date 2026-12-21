// =========================================================
// GUASTI, DIAGNOSTICA E MANUTENZIONE PREDITTIVA
// Tre cose diverse, come nella realtà:
//  1. l'USURA fisica: ogni componente si consuma mentre lavora e, quando è consumato del tutto, si rompe;
//  2. i SINTOMI: prima di rompersi dà segnali misurabili (vibrazione, qualità di lettura, segnale ottico);
//  3. la DIAGNOSTICA e il MONITORAGGIO nel PLC: il controllo non "vede" l'usura,
//     vede solo i sensori. Dai sensori capisce che c'è un guasto (diagnostica)
//     o che sta per arrivare (manutenzione predittiva).
// =========================================================

const TIPI_GUASTO = ["sensore", "nastro", "scanner"];

// Soglie della diagnostica
const DISTANZA_MAX_OCCUPATA = 2.0;  // metri: il pacco più lungo è 0,9 m, quindi se il nastro
                                    // avanza 2 m e la fotocellula è ancora occupata, c'è un problema
const LETTURE_FALLITE_MAX = 5;      // 5 letture fallite di fila = scanner guasto
const TEMPO_MAX_ENCODER_FERMO = 1;  // secondi: motore acceso ma nastro fermo = inceppato

const guasti = {
  // Guasti fisici presenti nell'impianto
  sensore: null,       // indice della fotocellula bloccata (null = nessuna)
  nastro: false,       // nastro inceppato
  scanner: false,      // scanner che non legge
  // Guasti che la diagnostica ha rilevato (solo questi li vede l'operatore)
  rilevati: new Set(),
  mtbf: 900,           // secondi medi di lavoro tra due guasti dello stesso tipo (vedi glossario: MTBF)
  // Usura di ogni componente: 0 = nuovo, 1 = consumato (si rompe). Cresce solo mentre l'impianto lavora.
  usura: { nastro: 0, scanner: 0, sensore: 0 },
  durataVita: { nastro: 1, scanner: 1, sensore: 1 }, // ogni pezzo dura MTBF × un fattore a caso (0,7–1,3)
  fcSporca: 0,         // quale fotocellula si sta sporcando
  lavori: {},          // riparazioni/sostituzioni in corso: tipo -> { resta, durata, programmata }
  strategia: "manuale", // operatore automatico: "manuale", "correttiva" o "predittiva"
  // Contatori usati dalla diagnostica
  lettureFallite: 0,
  tempoEncoderFermo: 0,
  distanzaOccupata: FOTOCELLULE.map(() => 0) // metri di nastro passati con la fotocellula occupata
};

function guastoPresente(tipo) {
  return tipo === "sensore" ? guasti.sensore !== null : guasti[tipo];
}

// Crea un guasto fisico. Volutamente NON scrive nel registro:
// sarà la diagnostica ad accorgersene, come in un impianto vero.
function provocaGuasto(tipo) {
  if (guastoPresente(tipo)) return;
  guasti.usura[tipo] = 1; // i sintomi diventano coerenti col guasto (serve allo scenario "guasto critico")
  if (tipo === "sensore") guasti.sensore = guasti.fcSporca;
  else guasti[tipo] = true;
}

// Pezzo nuovo: usura a zero e una durata un po' diversa ogni volta (nella realtà due pezzi uguali non durano uguale)
function pezzoNuovo(tipo) {
  guasti.usura[tipo] = 0;
  guasti.durataVita[tipo] = 0.7 + Math.random() * 0.6;
  if (tipo === "sensore") guasti.fcSporca = Math.floor(Math.random() * FOTOCELLULE.length);
  monitor.media[tipo] = null;
  monitor.trend[tipo] = [];
  monitor.avvisato[tipo] = 0;
}

// Mentre l'impianto lavora, ogni componente si consuma; consumato del tutto = guasto
function generaGuastiCasuali(dt) {
  for (const tipo of TIPI_GUASTO) {
    guasti.usura[tipo] = Math.min(1, guasti.usura[tipo] + dt / (guasti.mtbf * guasti.durataVita[tipo]));
    if (guasti.usura[tipo] >= 1) provocaGuasto(tipo);
  }
}

// ----- SINTOMI: i sensori "di salute", aggiornati dalla simulazione fisica -----
// Le curve crescono piano all'inizio e in fretta alla fine (come nella realtà: un cuscinetto
// sembra a posto per mesi, poi peggiora in poche settimane). Con un po' di rumore, come un sensore vero.
const sensoriSalute = { vibrazione: 0.1, temperatura: 35, qualitaScan: 97, segnaleFc: 100 };
function aggiornaSensoriSalute(dt) {
  const u = guasti.usura, rumore = a => (Math.random() - 0.5) * 2 * a, filtro = Math.min(1, dt / 0.5);
  const v = sim.velocitaMotore;
  // Vibrazione del motoriduttore (mm/s): c'è solo se il nastro gira
  const vibrazione = v > 0.05 ? 1.0 + 0.4 * v + 9 * u.nastro ** 3 + rumore(0.3) : 0.1 + rumore(0.05);
  sensoriSalute.vibrazione += (vibrazione - sensoriSalute.vibrazione) * filtro;
  // Temperatura del motore (°C): sale piano (inerzia termica), di più se il motore spinge o è usurato
  const tempRegime = 35 + 12 * sim.comandoMotore + 35 * u.nastro ** 2;
  sensoriSalute.temperatura += (tempRegime - sensoriSalute.temperatura) * dt / 40;
  // Qualità di lettura dello scanner (%) e riserva di segnale della fotocellula che si sporca (%)
  const qualita = guasti.scanner ? 5 : 97 - 45 * u.scanner ** 2 + rumore(1.5);
  sensoriSalute.qualitaScan += (qualita - sensoriSalute.qualitaScan) * filtro;
  const segnale = guasti.sensore !== null ? 5 : 100 - 80 * u.sensore ** 2 + rumore(2);
  sensoriSalute.segnaleFc += (segnale - sensoriSalute.segnaleFc) * filtro;
}

// ----- MONITORAGGIO NEL PLC (manutenzione predittiva) -----
// Per ogni componente: la misura principale, il valore normale e tre soglie.
//   attenzione = manutenzione da pianificare · intervento = fermati presto · limite = qui si rompe (dato del costruttore)
const COMPONENTI = {
  nastro:  { misura: "VIBR_MOTORE", unita: "mm/s", cifre: 1, normale: 1.4, attenzione: 2.8, intervento: 4.5, limite: 10 },
  scanner: { misura: "QUALITA_SCAN", unita: "%", cifre: 0, normale: 97, attenzione: 85, intervento: 75, limite: 52 },
  sensore: { misura: "SEGNALE_FC", unita: "%", cifre: 0, normale: 100, attenzione: 70, intervento: 55, limite: 20 }
};
const LIVELLI = ["ok", "attenzione", "intervento", "guasto"];
// La retta non vede che il guasto accelera alla fine: nelle prove sbagliava per eccesso fino al 45%.
// Come si fa negli impianti veri, si usa un margine di sicurezza: meglio cambiare il pezzo un po' prima.
const MARGINE_PREVISIONE = 0.65;
const TREND_FINESTRA = 40; // secondi di lavoro usati per la linea di tendenza (corta: il guasto accelera alla fine)
const monitor = {
  oreLavoro: 0,                                     // secondi di lavoro (marcia), l'asse della previsione
  media: { nastro: null, scanner: null, sensore: null },   // misura filtrata (toglie il rumore)
  trend: { nastro: [], scanner: [], sensore: [] },   // un punto ogni 2 s di lavoro: { t, v }
  avvisato: { nastro: 0, scanner: 0, sensore: 0 },   // livello più alto già scritto nel registro
  prossimoCampione: 0
};

// Retta che passa meglio tra i punti (metodo dei minimi quadrati): restituisce la pendenza (unità al secondo)
function pendenza(punti) {
  const n = punti.length, mt = punti.reduce((s, p) => s + p.t, 0) / n, mv = punti.reduce((s, p) => s + p.v, 0) / n;
  const num = punti.reduce((s, p) => s + (p.t - mt) * (p.v - mv), 0), den = punti.reduce((s, p) => s + (p.t - mt) ** 2, 0);
  return den > 0 ? num / den : 0;
}

// Lo stato di salute di un componente, come lo vede il PLC
// Solo il livello (veloce: il PLC lo guarda a ogni ciclo)
function livelloComponente(tipo) {
  const c = COMPONENTI[tipo], v = monitor.media[tipo] ?? c.normale;
  const peggio = c.limite > c.normale ? 1 : -1;        // la vibrazione peggiora salendo, le altre scendendo
  const oltre = soglia => (v - soglia) * peggio >= 0;
  return guasti.rilevati.has(tipo) ? "guasto" : oltre(c.intervento) ? "intervento" : oltre(c.attenzione) ? "attenzione" : "ok";
}
function statoComponente(tipo) {
  const c = COMPONENTI[tipo], v = monitor.media[tipo] ?? c.normale;
  const peggio = c.limite > c.normale ? 1 : -1;
  const livello = livelloComponente(tipo);
  const salute = Math.max(0, Math.min(1, (c.limite - v) / (c.limite - c.normale)));
  // Previsione: dove arriva la linea di tendenza? Tra quanti secondi di lavoro tocca il limite?
  let restano = null;
  const punti = monitor.trend[tipo];
  if (livello !== "ok" && livello !== "guasto" && punti.length >= 8) {
    const p = pendenza(punti) * peggio;                 // positiva = sta peggiorando
    if (p > 0) restano = Math.max(0, (c.limite - v) * peggio / p) * MARGINE_PREVISIONE;
  }
  return { valore: v, livello, salute, restano };
}

function monitoraggioSalute(dt) {
  monitor.oreLavoro += dt;
  const campiona = monitor.oreLavoro >= monitor.prossimoCampione;
  if (campiona) monitor.prossimoCampione = monitor.oreLavoro + 2;
  for (const tipo of TIPI_GUASTO) {
    const misura = plc.I[COMPONENTI[tipo].misura];
    monitor.media[tipo] = monitor.media[tipo] === null ? misura : monitor.media[tipo] + (misura - monitor.media[tipo]) * dt / 3;
    if (campiona) {
      monitor.trend[tipo].push({ t: monitor.oreLavoro, v: monitor.media[tipo] });
      while (monitor.trend[tipo][0].t < monitor.oreLavoro - TREND_FINESTRA) monitor.trend[tipo].shift();
    }
    // Avviso nel registro quando il livello peggiora (una volta sola per livello, finché il pezzo non è cambiato)
    const livello = livelloComponente(tipo), n = LIVELLI.indexOf(livello);
    if (n > monitor.avvisato[tipo] && n < 3) {
      monitor.avvisato[tipo] = n;
      registra(n === 2 ? "allarme" : "attenzione", "msg.salute." + livello,
        { comp: tipo, valore: monitor.media[tipo].toFixed(COMPONENTI[tipo].cifre) + " " + COMPONENTI[tipo].unita });
    }
  }
}

// ----- RIPARAZIONI E SOSTITUZIONI (richiedono tempo) -----
// Dopo un guasto (correttiva) serve più tempo: capire cosa si è rotto, prendere il ricambio, pulire.
// Con la manutenzione programmata il ricambio è già pronto e si sa cosa fare.
const DURATA_RIPARAZIONE = 90, DURATA_SOSTITUZIONE = 30; // secondi
const lavoriInCorso = () => Object.keys(guasti.lavori).length > 0;
function iniziaLavoro(tipo, programmata) {
  if (macchina.stato !== "manutenzione" || guasti.lavori[tipo]) return;
  const durata = programmata ? DURATA_SOSTITUZIONE : DURATA_RIPARAZIONE;
  guasti.lavori[tipo] = { resta: durata, durata, programmata };
  registra("info", programmata ? "msg.sostituzioneIniziata" : "msg.riparazioneIniziata", { comp: tipo, s: durata });
}
function aggiornaLavori(dt) {
  if (macchina.stato !== "manutenzione") return; // si lavora solo a macchina ferma in sicurezza
  for (const [tipo, l] of Object.entries(guasti.lavori)) {
    l.resta -= dt;
    if (l.resta > 0) continue;
    delete guasti.lavori[tipo];
    if (tipo === "sensore") guasti.sensore = null;
    else guasti[tipo] = false;
    guasti.rilevati.delete(tipo);
    pezzoNuovo(tipo);
    azzeraDiagnostica();
    registra("ok", l.programmata ? "msg.sostituito" : "msg.riparato", { guasto: tipo, comp: tipo });
  }
}

// ----- OPERATORE AUTOMATICO -----
// Fa da solo quello che farebbe una persona, con 20 s di "tempo di reazione".
//  correttiva:  aspetta il guasto, poi ripara (90 s)
//  predittiva:  quando un componente arriva a "intervento", ferma la linea e lo sostituisce (30 s);
//               già che è fermo, cambia anche i pezzi in "attenzione" (manutenzione opportunistica)
const TEMPO_REAZIONE = 20;
const operatore = { stato: null, attesa: 0 };
function operatoreAutomatico(dt) {
  const strategia = guasti.strategia, st = macchina.stato;
  if (strategia === "manuale") return;
  operatore.attesa = operatore.stato === st ? operatore.attesa + dt : 0;
  operatore.stato = st;
  if (operatore.attesa < TEMPO_REAZIONE) return;
  const daCambiare = livelloMinimo => TIPI_GUASTO.filter(t =>
    !guasti.rilevati.has(t) && LIVELLI.indexOf(livelloComponente(t)) >= LIVELLI.indexOf(livelloMinimo));
  if (st === "allarme") applicaComando("MANUTENZIONE");
  else if (st === "marcia" && strategia === "predittiva" && daCambiare("intervento").length) applicaComando("STOP");
  else if (st === "fermo") applicaComando(strategia === "predittiva" && daCambiare("intervento").length ? "MANUTENZIONE" : "START");
  else if (st === "manutenzione" && !lavoriInCorso()) {
    const rotti = [...guasti.rilevati], usurati = strategia === "predittiva" ? daCambiare("attenzione") : [];
    if (rotti.length || usurati.length) {
      rotti.forEach(t => iniziaLavoro(t, false));
      usurati.forEach(t => iniziaLavoro(t, true));
    } else {
      if (livelloBaia("scarti") >= CAPACITA_BAIA * 0.8) svuotaBaie();
      applicaComando("RESET");
    }
  }
  operatore.attesa = TEMPO_REAZIONE - 1; // tra un'azione e l'altra passa almeno un secondo
}

// Azzera i contatori della diagnostica (dopo un riarmo o una riparazione)
function azzeraDiagnostica() {
  guasti.lettureFallite = 0;
  guasti.tempoEncoderFermo = 0;
  guasti.distanzaOccupata.fill(0);
}

// Pulsanti dell'HMI: solo in MANUTENZIONE (non si ripara una macchina in movimento!)
// Ripara = il pezzo è rotto (correttiva). Sostituisci = è usurato ma funziona ancora (programmata).
function ripara(tipo) {
  if (guasti.rilevati.has(tipo)) iniziaLavoro(tipo, false);
}
function sostituisci(tipo) {
  if (!guasti.rilevati.has(tipo)) iniziaLavoro(tipo, true);
}

// DIAGNOSTICA: gira nel PLC, guarda gli ingressi e capisce se c'è un guasto.
// Restituisce { tipo, causa, parametri } oppure null se va tutto bene.
function diagnostica(dt) {
  // 1) Encoder: il motore era comandato (uscita del ciclo prima) ma il nastro non si è mosso -> inceppato
  if (plc.Q.MOTORE && plc.Q.VEL_MOTORE > 0 && plc.deltaEncoder === 0) guasti.tempoEncoderFermo += dt;
  else guasti.tempoEncoderFermo = 0;
  if (guasti.tempoEncoderFermo > TEMPO_MAX_ENCODER_FERMO) {
    return { tipo: "nastro", causa: "nastroInceppato", parametri: {} };
  }
  // 2) Scanner: troppe letture fallite di fila
  if (guasti.lettureFallite >= LETTURE_FALLITE_MAX) {
    return { tipo: "scanner", causa: "scannerGuasto", parametri: { n: LETTURE_FALLITE_MAX } };
  }
  // 3) Fotocellula occupata per più metri di nastro di quanto sia lungo il pacco più lungo
  FOTOCELLULE.forEach((f, i) => {
    guasti.distanzaOccupata[i] = plc.I[f.nome] ? guasti.distanzaOccupata[i] + plc.deltaEncoder : 0;
  });
  const i = guasti.distanzaOccupata.findIndex(d => d > DISTANZA_MAX_OCCUPATA);
  if (i >= 0) return { tipo: "sensore", causa: "sensoreBloccato", parametri: { fc: FOTOCELLULE[i].nome } };
  return null;
}

// ----- Autotest della diagnostica -----
(function autotest() {
  plc.Q.MOTORE = true; plc.Q.VEL_MOTORE = 1000; plc.deltaEncoder = 0;
  diagnostica(0.6);
  console.assert(diagnostica(0.6)?.tipo === "nastro", "motore acceso + encoder fermo = nastro inceppato");
  plc.Q.MOTORE = false;
  console.assert(diagnostica(5) === null, "nastro fermo per comando: nessun guasto");
  guasti.lettureFallite = 5;
  console.assert(diagnostica(0.1)?.tipo === "scanner", "5 letture fallite = scanner guasto");
  azzeraDiagnostica();
  plc.Q = {};
  // Previsione: una retta che sale di 1 ogni 10 s ha pendenza 0,1
  console.assert(Math.abs(pendenza([{ t: 0, v: 1 }, { t: 10, v: 2 }, { t: 20, v: 3 }]) - 0.1) < 1e-9, "pendenza della linea di tendenza");
  for (const tipo of TIPI_GUASTO) pezzoNuovo(tipo);
})();
