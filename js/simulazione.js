// =========================================================
// SIMULAZIONE: il "modello" dell'impianto.
// Qui c'è solo la fisica e la logica (dove sono i pacchi,
// cosa legge lo scanner, quando spinge un deviatore).
// Il disegno è in disegno.js: tenerli separati è come
// separare il motore di un'auto dalla sua carrozzeria.
//
// Unità: il mondo è largo 1600 x 900 "pixel logici".
// 100 pixel logici = 1 metro.
// =========================================================

const MONDO = { larghezza: 1600, altezza: 900 };
const PIXEL_PER_METRO = 100;

// Il nastro principale: una striscia orizzontale al centro
const NASTRO = { y1: 400, y2: 500, xFine: 1450 };
const Y_CENTRO_NASTRO = (NASTRO.y1 + NASTRO.y2) / 2;
const LUNGHEZZA_SCIVOLO = 300; // pixel dal centro del nastro all'ingresso della baia

const SCANNER_X = 300;    // posizione dello scanner di codici a barre
const PESO_MAX = 30;      // kg: oltre questo peso il pacco va negli scarti
const CAPACITA_BAIA = 30; // pacchi che una baia può contenere

// Le 6 baie. "lato": -1 = sopra il nastro, +1 = sotto, 0 = in fondo alla linea
const BAIE = [
  { id: "nord",   x: 550,  lato: -1, colore: "#4aa3ff" },
  { id: "sud",    x: 550,  lato:  1, colore: "#f39c12" },
  { id: "centro", x: 850,  lato: -1, colore: "#a66bd3" },
  { id: "isole",  x: 850,  lato:  1, colore: "#1abc9c" },
  { id: "estero", x: 1150, lato: -1, colore: "#e84393" },
  { id: "scarti", x: 1520, lato:  0, colore: "#95a5a6" }
];

// I deviatori (attuatori): uno per ogni posizione x che ha delle baie laterali.
// "estensione" va da 0 (pistone dentro) a 1 (pistone tutto fuori).
const DEVIATORI = [550, 850, 1150].map(x => ({ x, estensione: 0, lato: 0, timer: 0 }));

// Le fotocellule (sensori di presenza): ingresso, dopo lo scanner,
// prima di ogni deviatore e a fine linea
const FOTOCELLULE = [
  { x: 120,  nome: "FC1" },
  { x: 400,  nome: "FC2" },
  { x: 480,  nome: "FC3" },
  { x: 780,  nome: "FC4" },
  { x: 1080, nome: "FC5" },
  { x: 1420, nome: "FC6" }
].map(f => ({ ...f, occupata: false }));

// Probabilità dei "difetti" (su 100 pacchi: 4 illeggibili, 3 danneggiati...)
const PROB_ILLEGGIBILE = 0.04;
const PROB_DANNEGGIATO = 0.03;
const PROB_DEVIATORE_SBAGLIA = 0.01;

// Le destinazioni con il loro "peso" statistico (il Nord riceve più pacchi)
const DESTINAZIONI = [
  { id: "nord", p: 0.30 }, { id: "centro", p: 0.22 }, { id: "sud", p: 0.20 },
  { id: "estero", p: 0.18 }, { id: "isole", p: 0.10 }
];

// ----- Stato della simulazione (tutto quello che cambia nel tempo) -----
const sim = {
  tempo: 0,             // secondi simulati
  velocita: 1,          // m/s, dallo slider
  fattoreVelocita: 0,   // 0 = nastro fermo, 1 = piena velocità: lo decide la macchina a stati
  arriviAttivi: false,  // se arrivano pacchi dai camion: lo decide la macchina a stati
  flusso: 20,           // pacchi/minuto, dallo slider
  pacchi: [],
  prossimoId: 1,
  timerArrivo: 0,       // secondi al prossimo pacco in arrivo
  timerSvuota: 6,       // secondi al prossimo passaggio del carrello che svuota le baie
  inCoda: 0,            // pacchi arrivati ma che aspettano di entrare
  spostamentoNastro: 0, // serve solo al disegno per far "scorrere" il nastro
  scanner: { lampo: 0, ok: true },
  ultimoLetto: null,
  contatori: { entrati: 0, smistati: 0, scarti: 0, errori: 0 },
  baie: Object.fromEntries(BAIE.map(b => [b.id, 0])) // pacchi presenti in ogni baia
};

// ----- Utilità -----
const caso = (min, max) => min + Math.random() * (max - min);

function scegliDestinazione() {
  let r = Math.random();
  for (const d of DESTINAZIONI) {
    if (r < d.p) return d.id;
    r -= d.p;
  }
  return DESTINAZIONI[0].id;
}

// Crea un pacco con caratteristiche casuali
function creaPacco() {
  return {
    id: sim.prossimoId++,
    lunghezza: Math.round(caso(40, 90)), // lungo il nastro (cm ≈ pixel)
    larghezza: Math.round(caso(30, 80)),
    // r^3 rende i pacchi pesanti rari, come nella realtà
    peso: Math.round((Math.random() ** 3 * 34 + 0.3) * 10) / 10,
    destinazioneVera: scegliDestinazione(),
    leggibile: Math.random() > PROB_ILLEGGIBILE,
    danneggiato: Math.random() < PROB_DANNEGGIATO,
    x: 0, y: Y_CENTRO_NASTRO,
    stato: "nastro",     // "nastro" -> (eventuale) "scivolo" -> "consegnato"
    letto: false,
    baiaAssegnata: null, // decisa dallo scanner
    esito: null,
    direzione: 0         // quando è sullo scivolo: -1 su, +1 giù
  };
}

// LOGICA DI CONTROLLO dello scanner: dato un pacco, decide la baia.
// È una funzione "pura" (non tocca nient'altro), così è facile da testare.
function decidiBaia(pacco) {
  if (!pacco.leggibile) return { baia: "scarti", esito: "illeggibile" };
  if (pacco.peso > PESO_MAX) return { baia: "scarti", esito: "pesante" };
  if (pacco.danneggiato) return { baia: "scarti", esito: "danneggiato" };
  return { baia: pacco.destinazioneVera, esito: "ok" };
}

// Mette il pacco nella baia e aggiorna i contatori
function consegna(pacco, idBaia) {
  sim.baie[idBaia]++;
  if (idBaia === "scarti") sim.contatori.scarti++;
  else sim.contatori.smistati++;
  // Errore di smistamento: il pacco è finito in una baia diversa da quella decisa
  if (idBaia !== pacco.baiaAssegnata) sim.contatori.errori++;
  pacco.stato = "consegnato";
}

// ----- Il cuore: avanza la simulazione di "dt" secondi -----
function aggiornaSimulazione(dt) {
  sim.tempo += dt;
  // quanti pixel avanza il nastro in questo fotogramma (0 se la macchina a stati lo tiene fermo)
  // Se il nastro è inceppato il motore gira a vuoto: il nastro non avanza
  const passo = guasti.nastro ? 0 : sim.velocita * sim.fattoreVelocita * PIXEL_PER_METRO * dt;
  // L'encoder misura la velocità VERA del nastro (non quella comandata): serve alla diagnostica
  sim.velocitaMisurata = dt > 0 ? passo / PIXEL_PER_METRO / dt : 0;
  sim.spostamentoNastro = (sim.spostamentoNastro + passo) % 40;

  // 1) ARRIVI: un nuovo pacco ogni 60/flusso secondi (con un po' di casualità)
  if (sim.arriviAttivi) {
    sim.timerArrivo -= dt;
    if (sim.timerArrivo <= 0) {
      sim.inCoda++;
      sim.timerArrivo = (60 / sim.flusso) * caso(0.5, 1.5);
    }
  }
  // Un pacco entra solo se il nastro si muove e l'inizio è libero (niente sovrapposizioni)
  const ingressoLibero = !sim.pacchi.some(p => p.stato === "nastro" && p.x - p.lunghezza / 2 < 30);
  if (sim.inCoda > 0 && passo > 0 && ingressoLibero) {
    const p = creaPacco();
    p.x = -p.lunghezza / 2;
    sim.pacchi.push(p);
    sim.inCoda--;
    sim.contatori.entrati++;
  }

  // 2) MOVIMENTO e LOGICA per ogni pacco
  for (const p of sim.pacchi) {
    if (p.stato === "nastro") {
      const xPrima = p.x;
      p.x += passo;

      // Scanner: legge quando il centro del pacco passa sotto
      if (!p.letto && xPrima < SCANNER_X && p.x >= SCANNER_X) {
        // Scanner guasto: non riesce a leggere nessun codice
        const decisione = guasti.scanner ? { baia: "scarti", esito: "illeggibile" } : decidiBaia(p);
        // Conta le letture fallite DI FILA (la diagnostica le usa per capire se lo scanner è guasto)
        guasti.lettureFallite = decisione.esito === "illeggibile" ? guasti.lettureFallite + 1 : 0;
        p.letto = true;
        p.baiaAssegnata = decisione.baia;
        p.esito = decisione.esito;
        sim.scanner = { lampo: 0.3, ok: decisione.esito !== "illeggibile" };
        sim.ultimoLetto = p;
      }

      // Deviatori: se la baia assegnata è qui, il deviatore spinge il pacco
      for (const d of DEVIATORI) {
        if (xPrima < d.x && p.x >= d.x) {
          const baia = BAIE.find(b => b.x === d.x && b.id === p.baiaAssegnata);
          if (!baia) continue;
          // Baia piena: il deviatore NON spinge, il pacco prosegue fino agli scarti ("trabocco")
          if (sim.baie[baia.id] >= CAPACITA_BAIA) {
            p.baiaAssegnata = "scarti";
            p.esito = "trabocco";
            continue;
          }
          let lato = baia.lato;
          // Raro guasto meccanico: spinge dalla parte sbagliata (se lì c'è una baia)
          const esisteOpposta = BAIE.some(b => b.x === d.x && b.lato === -lato);
          if (esisteOpposta && Math.random() < PROB_DEVIATORE_SBAGLIA) lato = -lato;
          p.stato = "scivolo";
          p.direzione = lato;
          p.x = d.x;
          d.lato = lato;
          d.timer = 0.5; // il pistone resta fuori mezzo secondo
        }
      }

      // Fine linea: chi arriva fin qui cade nella baia scarti
      if (p.stato === "nastro" && p.x - p.lunghezza / 2 > NASTRO.xFine) consegna(p, "scarti");
    } else if (p.stato === "scivolo") {
      p.y += p.direzione * passo;
      // Entra nella baia quando ha percorso tutto lo scivolo
      if (Math.abs(p.y - Y_CENTRO_NASTRO) > LUNGHEZZA_SCIVOLO) {
        const baia = BAIE.find(b => b.x === p.x && b.lato === p.direzione);
        consegna(p, baia.id);
      }
    }
  }
  // Toglie i pacchi già consegnati
  sim.pacchi = sim.pacchi.filter(p => p.stato !== "consegnato");

  // 3) SENSORI: ogni fotocellula è "occupata" se un pacco interrompe il raggio
  //    (o se è guasta: una fotocellula bloccata dice "occupata" per sempre)
  FOTOCELLULE.forEach((f, i) => {
    f.occupata = guasti.sensore === i || sim.pacchi.some(p =>
      p.stato === "nastro" && Math.abs(p.x - f.x) <= p.lunghezza / 2);
    // Per la diagnostica: quanti metri di nastro sono passati mentre era occupata
    f.distanzaOccupata = f.occupata ? (f.distanzaOccupata ?? 0) + passo / PIXEL_PER_METRO : 0;
  });

  // 4) ATTUATORI: animazione dei pistoni dei deviatori
  for (const d of DEVIATORI) {
    d.timer = Math.max(0, d.timer - dt);
    const obiettivo = d.timer > 0 ? 1 : 0;
    d.estensione += (obiettivo - d.estensione) * Math.min(1, dt * 15);
  }
  sim.scanner.lampo = Math.max(0, sim.scanner.lampo - dt);

  // 5) SVUOTAMENTO: un carrello porta via 1 pacco ogni 6 secondi da ogni baia
  // (10 pacchi/min per baia: con flussi alti le baie si riempiono e la macchina a stati reagisce)
  sim.timerSvuota -= dt;
  if (sim.timerSvuota <= 0) {
    sim.timerSvuota = 6;
    for (const id in sim.baie) if (sim.baie[id] > 0) sim.baie[id]--;
  }
}

// ----- Autotest: controlla che la logica dello scanner sia giusta -----
// (nella console del browser compare un messaggio solo se qualcosa non va)
(function autotest() {
  const base = { leggibile: true, peso: 5, danneggiato: false, destinazioneVera: "nord" };
  console.assert(decidiBaia(base).baia === "nord", "pacco buono -> sua baia");
  console.assert(decidiBaia({ ...base, leggibile: false }).baia === "scarti", "illeggibile -> scarti");
  console.assert(decidiBaia({ ...base, peso: 31 }).esito === "pesante", "troppo pesante -> scarti");
  console.assert(decidiBaia({ ...base, peso: 30 }).baia === "nord", "30 kg esatti è ancora ok");
  console.assert(decidiBaia({ ...base, danneggiato: true }).esito === "danneggiato", "danneggiato -> scarti");
})();
