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
  guasti.distanzaOccupata.fill(0);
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
})();
