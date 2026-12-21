// =========================================================
// PLC SIMULATO
// Il PLC (Programmable Logic Controller) è il computer industriale
// che comanda le macchine. Lavora a CICLI, sempre uguali:
//   1. legge tutti gli ingressi e ne fa una "fotografia" (immagine di processo)
//   2. esegue il programma guardando SOLO quella fotografia
//   3. scrive tutte le uscite insieme
// Qui un ciclo dura 10 ms (100 cicli al secondo), come in un PLC vero.
// Il PLC non tocca mai i pacchi: vede solo i sensori (ingressi %I)
// e comanda solo gli attuatori (uscite %Q).
// =========================================================

const PLC_CICLO = 0.01;       // s: tempo di ciclo
const DURATA_SPINTA = 0.3;    // s: per quanto resta acceso un deviatore (temporizzatore)
const DURATA_PULSANTE = 0.2;  // s: per quanto resta premuto un pulsante cliccato sull'HMI

// ----- Pulsantiera del quadro elettrico -----
// I numeri sono i secondi per cui il pulsante resta premuto; il fungo di emergenza
// invece resta bloccato giù finché non lo si sblocca (come quelli veri).
const pulsantiera = { START: 0, STOP: 0, RESET: 0, MANUTENZIONE: 0, fungoPremuto: false };

// Chiamata dai pulsanti dell'HMI: "preme" un pulsante. Il PLC se ne accorgerà al prossimo ciclo.
function comando(nome) {
  if (nome === "SVUOTA") { svuotaBaie(); return; } // lavoro manuale degli operatori: non passa dal PLC
  if (nome === "EMERGENZA") { pulsantiera.fungoPremuto = true; return; }
  if (nome === "RESET") pulsantiera.fungoPremuto = false; // prima si sblocca il fungo, poi si dà il RESET
  pulsantiera[nome] = DURATA_PULSANTE;
}

// ----- Deviatori: ogni deviatore ha un'uscita per ogni baia che serve -----
const USCITE_DEVIATORI = BAIE.filter(b => b.lato !== 0).map(b => {
  const dev = DEVIATORI.findIndex(d => d.x === b.x);
  const tag = `DEV${dev + 1}_${b.id.toUpperCase()}`;
  return { baia: b, dev, tag, trk: "TRK_" + tag }; // trk = merker "spingi adesso" scritto dal tracking
});
// Distanza (metri) tra lo scanner e ogni deviatore: serve al tracking
const DISTANZA_DEVIATORE = DEVIATORI.map(d => (d.x - SCANNER_X) / PIXEL_PER_METRO);

// ----- TABELLA DEGLI INGRESSI E DELLE USCITE -----
// Ogni segnale ha un INDIRIZZO (dove è collegato il filo) e un TAG (il nome nel programma).
// %I = ingresso digitale, %IW/%ID = ingresso numerico, %Q = uscita digitale, %QW = uscita numerica.
const tagLivello = id => "LIV_" + id.toUpperCase();
const INGRESSI = [
  { ind: "%I0.0", tag: "PB_START", desc: () => t("io.pulsante") + " START", leggi: () => pulsantiera.START > 0 },
  { ind: "%I0.1", tag: "PB_STOP", desc: () => t("io.pulsante") + " STOP", leggi: () => pulsantiera.STOP > 0 },
  { ind: "%I0.2", tag: "PB_RESET", desc: () => t("io.pulsante") + " RESET", leggi: () => pulsantiera.RESET > 0 },
  { ind: "%I0.3", tag: "PB_MANUT", desc: () => t("io.pulsante") + " " + t("comandi.manutenzione"), leggi: () => pulsantiera.MANUTENZIONE > 0 },
  // Catena di emergenza: 1 = tutto a posto. Se il fungo è premuto (o un filo si rompe) va a 0: è "a sicurezza positiva"
  { ind: "%I0.4", tag: "ES_OK", desc: () => t("io.emergenza"), leggi: () => !pulsantiera.fungoPremuto },
  // Sensori di salute per la manutenzione predittiva (js/guasti.js)
  { ind: "%IW50", tag: "VIBR_MOTORE", tipo: "num", unita: "mm/s", cifre: 1, desc: () => t("io.vibrazione"), leggi: () => sensoriSalute.vibrazione },
  { ind: "%IW52", tag: "TEMP_MOTORE", tipo: "num", unita: "°C", cifre: 1, desc: () => t("io.temperatura"), leggi: () => sensoriSalute.temperatura },
  { ind: "%IW54", tag: "QUALITA_SCAN", tipo: "num", unita: "%", cifre: 0, desc: () => t("io.qualitaScan"), leggi: () => sensoriSalute.qualitaScan },
  { ind: "%IW56", tag: "SEGNALE_FC", tipo: "num", unita: "%", cifre: 0, desc: () => t("io.segnaleFc"), leggi: () => sensoriSalute.segnaleFc },
  // Scanner laser di sicurezza: 1 = nessuno nell'area protetta (anche lui a sicurezza positiva)
  { ind: "%I0.5", tag: "ZONA_LIBERA", desc: () => t("io.zonaLibera"), leggi: () => !personaInZona() },
  ...FOTOCELLULE.map((f, i) => ({ ind: "%I1." + i, tag: f.nome, desc: () => t("io.fotocellula") + " " + f.nome, leggi: () => f.occupata })),
  { ind: "%I2.0", tag: "SCAN_NUOVO", desc: () => t("io.scanNuovo"), leggi: () => plc.telegramma !== null },
  { ind: "%I2.1", tag: "SCAN_OK", desc: () => t("io.scanOk"), leggi: () => plc.telegramma?.leggibile ?? false },
  { ind: "%ID10", tag: "ENCODER", tipo: "mm", desc: () => t("io.encoder"), leggi: () => sim.encoder },
  ...BAIE.map((b, i) => ({ ind: "%IW" + (20 + 2 * i), tag: tagLivello(b.id), tipo: "n", desc: () => t("io.livello") + " " + t("baia." + b.id), leggi: () => sim.baie[b.id] }))
];

const USCITE = [
  { ind: "%Q0.0", tag: "MOTORE", desc: () => t("io.motore") },
  { ind: "%QW40", tag: "VEL_MOTORE", tipo: "mms", desc: () => t("io.velMotore") },
  { ind: "%QW42", tag: "COMANDO_INV", tipo: "pct", desc: () => t("io.comandoInv") },
  ...USCITE_DEVIATORI.map((u, i) => ({ ind: "%Q0." + (i + 1), tag: u.tag, desc: () => `${t("io.deviatore")} ${u.dev + 1} → ${t("baia." + u.baia.id)}` })),
  { ind: "%Q1.0", tag: "LAMP_VERDE", desc: () => t("io.lampada") + " " + t("io.verde") },
  { ind: "%Q1.1", tag: "LAMP_GIALLA", desc: () => t("io.lampada") + " " + t("io.gialla") },
  { ind: "%Q1.2", tag: "LAMP_ROSSA", desc: () => t("io.lampada") + " " + t("io.rossa") },
  { ind: "%Q1.3", tag: "LAMP_BLU", desc: () => t("io.lampada") + " " + t("io.blu") }
];

// Merker (%M): bit di memoria interni del PLC, non collegati a nessun filo
const STATI_MERKER = { fermo: "M_FERMO", avvio: "M_AVVIO", marcia: "M_MARCIA", allarme: "M_ALLARME", emergenza: "M_EMERG", manutenzione: "M_MANUT" };
const MERKER_STATI = Object.entries(STATI_MERKER);
const PULSANTI = [["PB_START", "START"], ["PB_STOP", "STOP"], ["PB_RESET", "RESET"], ["PB_MANUT", "MANUTENZIONE"]];
const MERKER = [
  ...Object.values(STATI_MERKER).map((tag, i) => ({ ind: "%M0." + i, tag })),
  { ind: "%M1.0", tag: "CLK_LENTO" },   // onda quadra a 1 Hz (per far lampeggiare le spie)
  { ind: "%M1.1", tag: "CLK_VELOCE" },  // onda quadra a 2,5 Hz
  ...USCITE_DEVIATORI.map((u, i) => ({ ind: "%M2." + i, tag: "TRK_" + u.tag })) // "spingi adesso", dal tracking
];
const INDIRIZZI = Object.fromEntries([...INGRESSI, ...USCITE, ...MERKER].map(s => [s.tag, s.ind]));

// ----- Memoria del PLC -----
const plc = {
  I: {}, Q: {}, M: {},     // immagine degli ingressi, delle uscite e merker
  telegramma: null,        // ultimo messaggio dello scanner (codice letto, peso, ...)
  tempo: 0, cicli: 0, durataProgramma: 0,
  encoderPrima: 0, deltaEncoder: 0,
  pulsantiPrima: {},       // stato dei pulsanti al ciclo prima (per trovare il "fronte di salita")
  inseguiti: [],           // TRACKING: i pacchi letti dallo scanner che il PLC sta seguendo
  sulloScivolo: [],        // pacchi già spinti verso una baia ma non ancora arrivati: { baia, encoder }
  timer: {}                // temporizzatori dei deviatori (secondi rimasti)
};

// ----- IL PROGRAMMA LADDER -----
// Ogni "rung" (gradino) accende una bobina (un'uscita) se la corrente passa da sinistra a destra.
// serie = contatti uno dopo l'altro (E logico); rami = strade alternative in parallelo (O logico).
// "/" davanti al nome = contatto normalmente chiuso (passa quando il segnale è 0).
const LADDER = [
  { bobina: "MOTORE", nota: "ladder.motore", serie: ["ES_OK", "ZONA_LIBERA"], rami: [["M_AVVIO"], ["M_MARCIA"]] },
  { bobina: "LAMP_VERDE", nota: "ladder.verde", serie: ["M_MARCIA"] },
  { bobina: "LAMP_GIALLA", nota: "ladder.gialla", serie: ["M_AVVIO", "CLK_LENTO"] },
  { bobina: "LAMP_ROSSA", nota: "ladder.rossa", rami: [["M_ALLARME"], ["M_EMERG", "CLK_VELOCE"]] },
  { bobina: "LAMP_BLU", nota: "ladder.blu", serie: ["M_MANUT"] },
  ...USCITE_DEVIATORI.map(u => {
    // Interblocco: un deviatore non può spingere verso due baie nello stesso momento
    const opposta = USCITE_DEVIATORI.find(o => o.dev === u.dev && o !== u);
    return { bobina: u.tag, nota: "ladder.deviatore", baia: u.baia.id,
      serie: ["ES_OK", "TRK_" + u.tag, ...(opposta ? ["/TRK_" + opposta.tag] : [])] };
  })
];

// Valore di un bit, cercato tra ingressi, merker e uscite
function bit(tag) {
  return Boolean(plc.I[tag] ?? plc.M[tag] ?? plc.Q[tag]);
}
const NEGATI = {}; // "/TRK_X" -> "TRK_X", calcolato una volta sola (il ciclo PLC gira 100 volte al secondo)
function contattoChiuso(nome) {
  return nome[0] === "/" ? !bit(NEGATI[nome] ??= nome.slice(1)) : bit(nome);
}
// Calcola se la corrente arriva alla bobina: serie = tutti chiusi, rami = almeno uno chiuso
function valutaRung(r) {
  const serie = (r.serie ?? []).every(contattoChiuso);
  const rami = r.rami ? r.rami.some(ramo => ramo.every(contattoChiuso)) : true;
  return serie && rami;
}

// ----- LOGICA DI SMISTAMENTO: dato il messaggio dello scanner, decide la baia -----
// È una funzione "pura" (non tocca nient'altro), così è facile da testare.
function decidiBaia(lettura) {
  if (!lettura.leggibile) return { baia: "scarti", esito: "illeggibile" };
  if (lettura.peso > PESO_MAX) return { baia: "scarti", esito: "pesante" };
  if (lettura.danneggiato) return { baia: "scarti", esito: "danneggiato" };
  return { baia: lettura.destinazioneVera, esito: "ok" };
}

// Scrive la decisione nella "scheda" del pacco: la usano l'HMI, la grafica e i KPI
// (in un impianto vero è il sistema di supervisione a tenere queste schede)
function registraDecisione(pacco, baia, esito) {
  pacco.baiaAssegnata = baia;
  pacco.esito = esito;
}

// ----- TRACKING A ENCODER -----
// Quando lo scanner legge un pacco, il PLC si annota la posizione dell'encoder in quel momento.
// Poi basta guardare di quanto è avanzato il nastro: quando il pacco ha percorso la distanza
// scanner → deviatore, è davanti al deviatore. Così il PLC "sa" dov'è ogni pacco senza vederlo.
function tracking(dt) {
  const I = plc.I;
  // a) Nuova lettura: decide la baia e inizia a seguire il pacco
  if (I.SCAN_NUOVO) {
    const lettura = plc.telegramma;
    const decisione = decidiBaia(lettura);
    // Diagnostica dello scanner: conta le letture fallite DI FILA
    guasti.lettureFallite = I.SCAN_OK ? 0 : guasti.lettureFallite + 1;
    registraDecisione(lettura.pacco, decisione.baia, decisione.esito);
    sim.ultimoLetto = lettura.pacco;
    plc.inseguiti.push({ pacco: lettura.pacco, baia: decisione.baia, posizione: lettura.encoder, prossimo: 0 });
  }
  // b) Per ogni pacco seguito: è arrivato davanti al prossimo deviatore?
  for (const p of plc.inseguiti) {
    const percorso = I.ENCODER - p.posizione;
    while (p.prossimo < DEVIATORI.length && percorso >= DISTANZA_DEVIATORE[p.prossimo]) {
      const dev = p.prossimo++;
      const u = USCITE_DEVIATORI.find(u => u.dev === dev && u.baia.id === p.baia);
      if (!u) continue; // non è la sua baia: lo lascia passare
      // Baia piena: non spinge, il pacco prosegue fino agli scarti ("trabocco").
      // Conta anche i pacchi già sullo scivolo: il sensore di livello non li vede ancora
      const inArrivo = plc.sulloScivolo.filter(s => s.baia === p.baia).length;
      if (I[tagLivello(p.baia)] + inArrivo >= CAPACITA_BAIA) {
        p.baia = "scarti";
        registraDecisione(p.pacco, "scarti", "trabocco");
        continue;
      }
      plc.timer[u.tag] = DURATA_SPINTA; // accende il deviatore per 0,3 s
      plc.sulloScivolo.push({ baia: p.baia, encoder: I.ENCODER });
      p.prossimo = DEVIATORI.length;    // finito: è stato spinto
    }
  }
  if (plc.inseguiti.some(p => p.prossimo >= DEVIATORI.length)) plc.inseguiti = plc.inseguiti.filter(p => p.prossimo < DEVIATORI.length);
  // Lo scivolo avanza col nastro: dopo la sua lunghezza (più un margine) il pacco è di sicuro nella baia
  // (la lista è in ordine di spinta: basta togliere dall'inizio)
  while (plc.sulloScivolo.length && I.ENCODER - plc.sulloScivolo[0].encoder >= LUNGHEZZA_SCIVOLO / PIXEL_PER_METRO + 0.5) plc.sulloScivolo.shift();
  // c) Temporizzatori dei deviatori → bit "spingi adesso" usati dal Ladder
  for (const u of USCITE_DEVIATORI) {
    plc.M[u.trk] = (plc.timer[u.tag] ?? 0) > 0;
    plc.timer[u.tag] = Math.max(0, (plc.timer[u.tag] ?? 0) - dt);
  }
}

// ----- LE TRE FASI DEL CICLO -----
function leggiIngressi() {
  plc.telegramma = sim.telegrammi.shift() ?? null; // il PLC "prende" il messaggio dello scanner
  for (const s of INGRESSI) plc.I[s.tag] = s.leggi();
}

function eseguiProgramma(dt) {
  const I = plc.I, M = plc.M, Q = plc.Q;
  plc.tempo += dt;
  // Orologio interno (come i "merker di clock" dei PLC): serve a far lampeggiare le spie
  M.CLK_LENTO = Math.floor(plc.tempo * 2) % 2 === 0;
  M.CLK_VELOCE = Math.floor(plc.tempo * 5) % 2 === 0;
  // Encoder: di quanti metri è avanzato il nastro dall'ultimo ciclo
  plc.deltaEncoder = I.ENCODER - plc.encoderPrima;
  plc.encoderPrima = I.ENCODER;

  // 1) Pulsanti: conta il FRONTE DI SALITA (l'istante in cui viene premuto), non il fatto che sia tenuto giù
  for (const [tag, nome] of PULSANTI) {
    if (I[tag] && !plc.pulsantiPrima[tag]) applicaComando(nome);
    plc.pulsantiPrima[tag] = I[tag];
  }
  // 2) Macchina a stati (statoMacchina.js): emergenza, allarmi, baie, diagnostica
  aggiornaMacchina(dt);
  for (const [stato, tag] of MERKER_STATI) M[tag] = macchina.stato === stato;
  // 3) Velocità: il SETPOINT è quella scelta sull'HMI × rampa o rallentamento;
  //    il regolatore PID calcola il comando per l'inverter guardando la velocità misurata dall'encoder
  Q.VEL_MOTORE = Math.round(sim.velocita * macchina.fattoreVelocita * 1000); // mm/s
  Q.COMANDO_INV = Math.round(regolaVelocita(Q.VEL_MOTORE / 1000, dt) * 1000) / 10; // %
  // 4) Tracking dei pacchi e comando dei deviatori
  tracking(dt);
  // 5) Il programma Ladder decide tutte le uscite digitali
  for (const r of LADDER) Q[r.bobina] = valutaRung(r);
}

function scriviUscite() {
  const Q = plc.Q;
  sim.abilitazioneMotore = Q.MOTORE;
  sim.comandoMotore = Q.MOTORE ? Q.COMANDO_INV / 100 : 0;
  DEVIATORI.forEach(d => { d.comando = 0; });
  for (const u of USCITE_DEVIATORI) if (Q[u.tag]) DEVIATORI[u.dev].comando = u.baia.lato;
  sim.torretta = { verde: Q.LAMP_VERDE, giallo: Q.LAMP_GIALLA, rosso: Q.LAMP_ROSSA, blu: Q.LAMP_BLU };
}

// ----- REGOLATORE PID DELLA VELOCITÀ -----
// SP = setpoint (velocità voluta), PV = variabile di processo (velocità misurata), e = SP − PV (errore).
//   P = Kp·e            reagisce all'errore di ADESSO
//   I = Ki·∫e dt        accumula l'errore PASSATO: toglie l'errore a regime (es. quando i pacchi frenano il nastro)
//   D = −Kd·dPV/dt      guarda dove sta ANDANDO la misura: frena le oscillazioni
// Uscita = P + I + D, limitata tra 0 e 100% (l'inverter non può dare di più).
const PID_DEFAULT = { kp: 1.5, ki: 3.0, kd: 0.02 }; // provati a parte: salita 0,3 s, sovraelongazione 6%, assestamento 1,5 s
const pid = { ...PID_DEFAULT, anelloChiuso: true, integrale: 0, pv: 0, pvPrima: 0, uscita: 0,
  storico: [], prossimoCampione: 0, spPrima: 0, gradino: null };
const PID_STORICO = 30;     // secondi di grafico
const PID_CAMPIONE = 0.05;  // un punto ogni 50 ms

function regolaVelocita(sp, dt) {
  // PV: velocità dall'encoder (metri avanzati in questo ciclo / durata del ciclo), filtrata per togliere i "salti"
  pid.pv += (plc.deltaEncoder / dt - pid.pv) * Math.min(1, dt / 0.04);
  let u;
  if (sp <= 0 || !plc.Q.MOTORE) {
    pid.integrale = 0;            // fermo: si riparte da zero
    u = 0;
  } else if (!pid.anelloChiuso) {
    u = sp / MOTORE.vMax;         // ANELLO APERTO: comando calcolato "a tavolino", senza guardare la misura
  } else {
    const e = sp - pid.pv;
    const P = pid.kp * e;
    const D = -pid.kd * (pid.pv - pid.pvPrima) / dt; // D sulla misura: niente "calcio" quando cambia il setpoint
    // ANTI-WINDUP: se l'uscita è già al limite, l'integrale smette di crescere (sennò "si carica" e poi sfora)
    const senzaI = P + pid.integrale + D;
    if ((senzaI < 1 || e < 0) && (senzaI > 0 || e > 0)) pid.integrale += pid.ki * e * dt;
    u = P + pid.integrale + D;
  }
  pid.pvPrima = pid.pv;
  pid.uscita = Math.max(0, Math.min(1, u));
  registraPid(sp);
  return pid.uscita;
}

// Memorizza l'andamento (per il grafico) e riconosce i GRADINI di setpoint, per misurarne la risposta
function registraPid(sp) {
  // Un gradino è un cambio di velocità a nastro in moto: partenze e arresti (da o verso 0) non contano
  if (Math.abs(sp - pid.spPrima) >= 0.1 && sp > 0 && pid.spPrima > 0) pid.gradino = { t0: plc.tempo, da: pid.spPrima, a: sp };
  pid.spPrima = sp;
  if (plc.tempo < pid.prossimoCampione) return;
  pid.prossimoCampione = plc.tempo + PID_CAMPIONE;
  pid.storico.push({ t: plc.tempo, sp, pv: pid.pv, u: pid.uscita });
  while (pid.storico[0].t < plc.tempo - PID_STORICO) pid.storico.shift();
}

// Le misure classiche della risposta al gradino, calcolate sui punti registrati dopo il gradino
function rispostaGradino() {
  const g = pid.gradino;
  if (!g) return null;
  const punti = pid.storico.filter(p => p.t >= g.t0);
  const delta = g.a - g.da;
  if (punti.length < 4 || punti.some(p => Math.abs(p.sp - g.a) > 1e-6)) return null; // gradino interrotto
  const frazione = p => (p.pv - g.da) / delta;                // 0 = valore di partenza, 1 = valore voluto
  const t10 = punti.find(p => frazione(p) >= 0.1), t90 = punti.find(p => frazione(p) >= 0.9);
  const fuori = punti.filter(p => Math.abs(frazione(p) - 1) > 0.02);
  const ultimo = punti[punti.length - 1];
  const assestato = fuori.length === 0 || ultimo.t - fuori[fuori.length - 1].t >= 1;
  const finali = punti.filter(p => p.t > ultimo.t - 1);
  return {
    da: g.da, a: g.a,
    salita: t10 && t90 ? t90.t - t10.t : null,                                       // s, dal 10% al 90%
    sovraelongazione: Math.max(0, ...punti.map(frazione)) * 100 - 100,               // % oltre il valore voluto
    assestamento: assestato ? (fuori.length ? fuori[fuori.length - 1].t - g.t0 : 0) : null, // s, entro ±2%
    errore: assestato ? g.a - finali.reduce((s, p) => s + p.pv, 0) / finali.length : null   // m/s, a regime
  };
}

// Un ciclo completo del PLC (chiamato 100 volte al secondo da interfaccia.js)
function cicloPLC() {
  // Il tempo passa anche per i pulsanti premuti
  for (const k of ["START", "STOP", "RESET", "MANUTENZIONE"]) pulsantiera[k] = Math.max(0, pulsantiera[k] - PLC_CICLO);
  leggiIngressi();
  const inizio = performance.now();
  eseguiProgramma(PLC_CICLO);
  // Media "mobile" della durata reale del programma, solo da mostrare
  plc.durataProgramma = plc.durataProgramma * 0.98 + (performance.now() - inizio) * 0.02;
  scriviUscite();
  plc.cicli++;
}

// ----- Autotest: logica di smistamento e Ladder -----
// (nella console del browser compare un messaggio solo se qualcosa non va)
(function autotest() {
  const base = { leggibile: true, peso: 5, danneggiato: false, destinazioneVera: "nord" };
  console.assert(decidiBaia(base).baia === "nord", "pacco buono -> sua baia");
  console.assert(decidiBaia({ ...base, leggibile: false }).baia === "scarti", "illeggibile -> scarti");
  console.assert(decidiBaia({ ...base, peso: 31 }).esito === "pesante", "troppo pesante -> scarti");
  console.assert(decidiBaia({ ...base, peso: 30 }).baia === "nord", "30 kg esatti è ancora ok");
  console.assert(decidiBaia({ ...base, danneggiato: true }).esito === "danneggiato", "danneggiato -> scarti");
  const motore = LADDER[0];
  plc.I.ES_OK = true; plc.I.ZONA_LIBERA = true; plc.M.M_MARCIA = true;
  console.assert(valutaRung(motore), "in marcia con emergenza ok e area libera: motore acceso");
  plc.I.ZONA_LIBERA = false;
  console.assert(!valutaRung(motore), "persona nell'area: motore SEMPRE spento");
  plc.I.ZONA_LIBERA = true; plc.I.ES_OK = false;
  console.assert(!valutaRung(motore), "fungo premuto: motore SEMPRE spento");
  plc.I = {}; plc.M = {};
  const devNord = LADDER.find(r => r.bobina === "DEV1_NORD");
  plc.I.ES_OK = true; plc.M.TRK_DEV1_NORD = true; plc.M.TRK_DEV1_SUD = true;
  console.assert(!valutaRung(devNord), "interblocco: mai due direzioni insieme");
  plc.I = {}; plc.M = {};
})();
