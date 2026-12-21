// =========================================================
// KPI (indicatori di prestazione) e OEE
// Misura quanto bene lavora l'impianto e ne tiene lo storico
// per i grafici e per il report CSV.
//
// OEE = Disponibilità × Prestazione × Qualità
//  - Disponibilità: per quanto del tempo pianificato il nastro ha lavorato
//  - Prestazione:   quanti pacchi ha lavorato rispetto a quelli richiesti
//  - Qualità:       quanti pacchi sono finiti nella baia giusta
// =========================================================

const INTERVALLO_STORICO = 5;  // secondi tra due punti dei grafici
const MAX_PUNTI_STORICO = 720; // 720 punti × 5 s = 1 ora di storico

const kpi = {
  avviato: false,           // si comincia a misurare dal primo START
  tempoMisura: 0,           // secondi dall'inizio della misura
  tempoPerStato: { fermo: 0, avvio: 0, marcia: 0, allarme: 0, emergenza: 0, manutenzione: 0, programmata: 0, ripartenza: 0 },
  produzioneIdeale: 0,      // pacchi che il flusso richiesto avrebbe portato mentre il nastro lavorava
  campioni: [],             // ultimi 60 s: { t, smistati } per calcolare il throughput "di adesso"
  timerCampione: 0,
  timerStorico: 0,
  storico: [],              // un punto ogni INTERVALLO_STORICO secondi
  valori: null              // ultimi KPI calcolati
};

// Riparte da zero (usato quando si carica uno scenario)
function azzeraKPI() {
  kpi.avviato = false;
  kpi.tempoMisura = 0;
  for (const s in kpi.tempoPerStato) kpi.tempoPerStato[s] = 0;
  kpi.produzioneIdeale = 0;
  kpi.campioni = [];
  kpi.timerCampione = kpi.timerStorico = 0;
  kpi.storico = [];
  for (const k in sim.contatori) sim.contatori[k] = 0;
  kpi.valori = calcolaKPI();
}

// Funzione pura: calcola tutti i KPI a partire dai numeri grezzi.
// Separata dal resto così si può testare con numeri inventati.
function calcolaIndicatori({ tempi, contatori, produzioneIdeale }) {
  const processati = contatori.smistati + contatori.scarti;  // pacchi usciti dalla linea
  const totale = Object.values(tempi).reduce((a, b) => a + b, 0);
  const pianificato = totale - tempi.fermo - (tempi.programmata ?? 0); // STOP volontario e manutenzione programmata: non contano
  const funzionamento = tempi.marcia + tempi.avvio;
  const fermoNonProgrammato = tempi.allarme + tempi.emergenza + tempi.manutenzione + (tempi.ripartenza ?? 0);
  const buoni = contatori.smistati - contatori.errori;       // nella baia giusta al primo colpo

  const disponibilita = pianificato > 0 ? funzionamento / pianificato : 0;
  const prestazione = produzioneIdeale > 0 ? Math.min(1, processati / produzioneIdeale) : 0;
  const qualita = processati > 0 ? buoni / processati : 0;
  return {
    disponibilita, prestazione, qualita,
    oee: disponibilita * prestazione * qualita,
    percErrori: processati > 0 ? contatori.errori / processati : 0,
    percScarti: processati > 0 ? contatori.scarti / processati : 0,
    fermoNonProgrammato
  };
}

function calcolaKPI() {
  const ind = calcolaIndicatori({
    tempi: kpi.tempoPerStato, contatori: sim.contatori, produzioneIdeale: kpi.produzioneIdeale
  });
  // Throughput "di adesso": pacchi smistati nell'ultimo minuto, riportati all'ora
  const primo = kpi.campioni[0], ultimo = kpi.campioni[kpi.campioni.length - 1];
  const intervallo = primo && ultimo ? ultimo.t - primo.t : 0;
  ind.throughput = intervallo >= 5 ? (ultimo.smistati - primo.smistati) / intervallo * 3600 : 0;
  return ind;
}

// Eseguita a ogni fotogramma
function aggiornaKPI(dt) {
  if (macchina.stato !== "fermo") kpi.avviato = true;
  if (!kpi.avviato) return;

  kpi.tempoMisura += dt;
  // "programmata" = manutenzione decisa prima; "ripartenza" = fermo dopo un guasto, in attesa di START (tempo perso)
  const voce = macchina.stato === "manutenzione" && macchina.manutenzioneProgrammata ? "programmata"
    : macchina.stato === "fermo" && !macchina.fermoVoluto ? "ripartenza" : macchina.stato;
  kpi.tempoPerStato[voce] += dt;
  // Mentre il nastro lavora, il flusso richiesto "si aspetta" flusso/60 pacchi al secondo
  if (macchina.stato === "marcia" || macchina.stato === "avvio") kpi.produzioneIdeale += sim.flusso / 60 * dt;

  // Un campione al secondo, teniamo solo l'ultimo minuto
  kpi.timerCampione -= dt;
  if (kpi.timerCampione <= 0) {
    kpi.timerCampione = 1;
    kpi.campioni.push({ t: kpi.tempoMisura, smistati: sim.contatori.smistati });
    while (kpi.campioni.length > 61) kpi.campioni.shift();
  }

  kpi.valori = calcolaKPI();

  // Un punto nello storico ogni INTERVALLO_STORICO secondi
  kpi.timerStorico -= dt;
  if (kpi.timerStorico <= 0) {
    kpi.timerStorico = INTERVALLO_STORICO;
    kpi.storico.push(fotografia());
    if (kpi.storico.length > MAX_PUNTI_STORICO) kpi.storico.shift();
  }
}

// La "fotografia" della situazione in questo istante: una riga del report
function fotografia() {
  const v = kpi.valori ?? calcolaKPI();
  return {
    minuti: kpi.tempoMisura / 60,
    stato: macchina.stato,
    throughput: v.throughput,
    coda: sim.inCoda,
    ...sim.contatori,
    disponibilita: v.disponibilita, prestazione: v.prestazione, qualita: v.qualita, oee: v.oee,
    fermoMin: v.fermoNonProgrammato / 60
  };
}

// ----- REPORT CSV -----
// CSV = un file di testo "a tabella": una riga per punto, colonne separate da ";".
// Si apre con Excel, LibreOffice o Google Fogli.
function creaCSV() {
  const it = lingua === "it";
  const sep = it ? ";" : ",";                 // Excel italiano usa ";" e la virgola decimale
  const num = (x, cifre) => it ? x.toFixed(cifre).replace(".", ",") : x.toFixed(cifre);
  const intestazione = it
    ? ["tempo_min", "stato", "throughput_pacchi_ora", "coda", "entrati", "smistati", "scarti", "errori",
       "disponibilita_%", "prestazione_%", "qualita_%", "oee_%", "fermo_non_programmato_min"]
    : ["time_min", "state", "throughput_parcels_hour", "queue", "inducted", "sorted", "rejected", "errors",
       "availability_%", "performance_%", "quality_%", "oee_%", "unplanned_downtime_min"];
  // Lo storico più la situazione di questo istante
  const righe = [...kpi.storico, fotografia()].map(r => [
    num(r.minuti, 2), t("stato." + r.stato), num(r.throughput, 0), r.coda,
    r.entrati, r.smistati, r.scarti, r.errori,
    num(r.disponibilita * 100, 1), num(r.prestazione * 100, 1), num(r.qualita * 100, 1), num(r.oee * 100, 1),
    num(r.fermoMin, 2)
  ].join(sep));
  return [intestazione.join(sep), ...righe].join("\r\n");
}

function scaricaCSV() {
  // "\uFEFF" all'inizio dice a Excel che il file è UTF-8 (così le lettere accentate sono giuste)
  const file = new Blob(["\uFEFF" + creaCSV()], { type: "text/csv;charset=utf-8" });
  const adesso = new Date();
  const due = n => String(n).padStart(2, "0");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = `report-magazzino-${adesso.getFullYear()}${due(adesso.getMonth() + 1)}${due(adesso.getDate())}-${due(adesso.getHours())}${due(adesso.getMinutes())}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

// ----- Autotest dei calcoli con numeri inventati -----
(function autotest() {
  const r = calcolaIndicatori({
    tempi: { fermo: 100, avvio: 0, marcia: 90, allarme: 10, emergenza: 0, manutenzione: 0 },
    contatori: { entrati: 100, smistati: 90, scarti: 10, errori: 0 },
    produzioneIdeale: 100
  });
  const vicino = (a, b) => Math.abs(a - b) < 1e-9;
  console.assert(vicino(r.disponibilita, 0.9), "90 s di marcia su 100 pianificati = 90% (il fermo volontario non conta)");
  console.assert(vicino(r.prestazione, 1), "100 lavorati su 100 richiesti = 100%");
  console.assert(vicino(r.qualita, 0.9), "90 buoni su 100 = 90%");
  console.assert(vicino(r.oee, 0.81), "OEE = 0,9 × 1 × 0,9 = 81%");
  const vuoto = calcolaIndicatori({ tempi: { fermo: 0, avvio: 0, marcia: 0, allarme: 0, emergenza: 0, manutenzione: 0 },
    contatori: { entrati: 0, smistati: 0, scarti: 0, errori: 0 }, produzioneIdeale: 0 });
  console.assert(vuoto.oee === 0 && !Number.isNaN(vuoto.percScarti), "all'inizio niente divisioni per zero");
})();
