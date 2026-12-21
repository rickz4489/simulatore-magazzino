// =========================================================
// GUASTI E DIAGNOSTICA
// Due cose diverse, come nella realtà:
//  1. il GUASTO fisico (succede a caso: un sensore si blocca...)
//  2. la DIAGNOSTICA: il sistema di controllo non "vede" il guasto,
//     se ne accorge solo perché i sensori danno valori impossibili.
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
  mtbf: 900,           // secondi medi tra due guasti dello stesso tipo (vedi glossario: MTBF)
  // Contatori usati dalla diagnostica
  lettureFallite: 0,
  tempoEncoderFermo: 0
};

function guastoPresente(tipo) {
  return tipo === "sensore" ? guasti.sensore !== null : guasti[tipo];
}

// Crea un guasto fisico. Volutamente NON scrive nel registro:
// sarà la diagnostica ad accorgersene, come in un impianto vero.
function provocaGuasto(tipo) {
  if (guastoPresente(tipo)) return;
  if (tipo === "sensore") guasti.sensore = Math.floor(Math.random() * FOTOCELLULE.length);
  else guasti[tipo] = true;
}

// Ogni tipo di guasto ha probabilità dt/MTBF di capitare in questo istante
function generaGuastiCasuali(dt) {
  for (const tipo of TIPI_GUASTO) {
    if (Math.random() < dt / guasti.mtbf) provocaGuasto(tipo);
  }
}

// Azzera i contatori della diagnostica (dopo un riarmo o una riparazione)
function azzeraDiagnostica() {
  guasti.lettureFallite = 0;
  guasti.tempoEncoderFermo = 0;
  for (const f of FOTOCELLULE) f.distanzaOccupata = 0;
}

// Riparazione: solo in MANUTENZIONE (non si ripara una macchina in movimento!)
function ripara(tipo) {
  if (macchina.stato !== "manutenzione" || !guasti.rilevati.has(tipo)) return;
  if (tipo === "sensore") guasti.sensore = null;
  else guasti[tipo] = false;
  guasti.rilevati.delete(tipo);
  azzeraDiagnostica();
  registra("ok", "msg.riparato", { guasto: tipo });
}

// DIAGNOSTICA: guarda i sensori e capisce se c'è un guasto.
// Restituisce { tipo, causa, parametri } oppure null se va tutto bene.
function diagnostica(dt) {
  // 1) Encoder: il motore è comandato ma il nastro non si muove -> inceppato
  if (sim.fattoreVelocita > 0 && sim.velocitaMisurata === 0) guasti.tempoEncoderFermo += dt;
  else guasti.tempoEncoderFermo = 0;
  if (guasti.tempoEncoderFermo > TEMPO_MAX_ENCODER_FERMO) {
    return { tipo: "nastro", causa: "nastroInceppato", parametri: {} };
  }
  // 2) Scanner: troppe letture fallite di fila
  if (guasti.lettureFallite >= LETTURE_FALLITE_MAX) {
    return { tipo: "scanner", causa: "scannerGuasto", parametri: { n: LETTURE_FALLITE_MAX } };
  }
  // 3) Fotocellula occupata per più metri di nastro di quanto sia lungo il pacco più lungo
  const f = FOTOCELLULE.find(f => f.distanzaOccupata > DISTANZA_MAX_OCCUPATA);
  if (f) return { tipo: "sensore", causa: "sensoreBloccato", parametri: { fc: f.nome } };
  return null;
}

// ----- Autotest della diagnostica -----
(function autotest() {
  const salva = { ...sim };
  sim.fattoreVelocita = 1; sim.velocitaMisurata = 0;
  diagnostica(0.6);
  console.assert(diagnostica(0.6)?.tipo === "nastro", "motore acceso + encoder fermo = nastro inceppato");
  sim.fattoreVelocita = 0;
  console.assert(diagnostica(5) === null, "nastro fermo per comando: nessun guasto");
  guasti.lettureFallite = 5;
  console.assert(diagnostica(0.1)?.tipo === "scanner", "5 letture fallite = scanner guasto");
  azzeraDiagnostica();
  Object.assign(sim, salva);
})();
