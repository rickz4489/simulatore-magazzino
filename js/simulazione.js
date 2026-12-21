// =========================================================
// SIMULAZIONE: il "modello" dell'impianto, cioè la FISICA.
// Qui non si prende nessuna decisione: il nastro va alla velocità
// che il PLC comanda, lo scanner manda quello che legge, un deviatore
// spinge quello che ha davanti quando il PLC lo accende.
// Le decisioni sono tutte nel PLC (plc.js), il disegno in disegno.js.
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
const CODA_MAX = 60;           // pacchi che stanno sulla rulliera d'ingresso: oltre, lo scarico dei camion si ferma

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
// "comando" lo scrive il PLC (-1 spingi su, +1 spingi giù, 0 riposo);
// "estensione" va da 0 (pistone dentro) a 1 (pistone tutto fuori).
const DEVIATORI = [550, 850, 1150].map(x => ({ x, comando: 0, estensione: 0, lato: 0 }));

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
  velocita: 1,          // m/s, impostata dall'operatore sull'HMI (il PLC la legge come parametro)
  velocitaMotore: 0,    // m/s, velocità VERA del nastro (la calcola il modello del motore qui sotto)
  comandoMotore: 0,     // 0..1, comando del PLC all'inverter (uscita %QW42)
  abilitazioneMotore: false, // contattore del motore (uscita %Q0.0): se è aperto interviene il freno
  massaSulNastro: 0,    // kg di pacchi sul nastro in questo momento
  encoder: 0,           // metri percorsi dal nastro, misurati dall'encoder (ingresso %ID10)
  telegrammi: [],       // messaggi dello scanner in attesa di essere letti dal PLC
  torretta: {},         // spie accese, comandate dalle uscite del PLC
  arriviAttivi: false,  // se arrivano pacchi dai camion: lo decide la macchina a stati
  flusso: 20,           // pacchi/minuto, dallo slider
  pacchi: [],
  prossimoId: 1,
  timerArrivo: 0,       // secondi al prossimo pacco in arrivo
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

// Mette il pacco nella baia e aggiorna i contatori
function consegna(pacco, idBaia) {
  sim.baie[idBaia]++;
  if (idBaia === "scarti") sim.contatori.scarti++;
  else sim.contatori.smistati++;
  // Errore di smistamento: il pacco è finito in una baia diversa da quella decisa
  if (idBaia !== pacco.baiaAssegnata) sim.contatori.errori++;
  pacco.stato = "consegnato";
}

// ----- MOTORE DEL NASTRO -----
// Un motoriduttore comandato da un inverter. Il PLC gli dà un comando da 0 a 100%, ma il nastro
// NON raggiunge subito la velocità: ha inerzia, e i pacchi sopra lo frenano e lo appesantiscono.
//   dv/dt = (V_MAX · comando − v − FRENO_CARICO · massa) / τ        (sistema "del primo ordine")
//   τ (costante di tempo) = 0,8 s a nastro vuoto, cresce con la massa dei pacchi
// Esempio: comando 40% a nastro vuoto → a regime v = 2,5 · 0,4 = 1 m/s, raggiunta al 63% dopo 0,8 s.
// Con 200 kg di pacchi, a parità di comando il nastro va a 0,7 m/s: per questo serve un regolatore.
const MOTORE = { vMax: 2.5, tau: 0.8, massaNastro: 600, frenoCarico: 0.0015, decelFreno: 2.5 };
function aggiornaMotore(dt) {
  sim.massaSulNastro = sim.pacchi.reduce((somma, p) => somma + (p.stato === "nastro" ? p.peso : 0), 0);
  if (guasti.nastro) { sim.velocitaMotore = 0; return; } // nastro inceppato: bloccato
  let v = sim.velocitaMotore;
  if (sim.abilitazioneMotore) {
    const tau = MOTORE.tau * (1 + sim.massaSulNastro / MOTORE.massaNastro);
    v += (MOTORE.vMax * sim.comandoMotore - v - MOTORE.frenoCarico * sim.massaSulNastro) / tau * dt;
  } else {
    v -= MOTORE.decelFreno * dt; // motore disabilitato: freno di stazionamento
  }
  sim.velocitaMotore = Math.max(0, v);
}

// ----- Il cuore: avanza la simulazione di "dt" secondi -----
function aggiornaSimulazione(dt) {
  sim.tempo += dt;
  aggiornaMotore(dt);
  // Quanti pixel avanza il nastro: dipende dalla sua velocità vera (modello del motore qui sopra)
  const passo = sim.velocitaMotore * PIXEL_PER_METRO * dt;
  // L'encoder misura il movimento VERO del nastro (non quello comandato): serve al PLC
  sim.encoder += passo / PIXEL_PER_METRO;
  sim.spostamentoNastro = (sim.spostamentoNastro + passo) % 40;

  // 1) ARRIVI: un nuovo pacco ogni 60/flusso secondi (con un po' di casualità)
  //    Se la rulliera d'ingresso è piena, lo scarico aspetta (i pacchi restano sul camion, non si perdono)
  if (sim.arriviAttivi && sim.inCoda < CODA_MAX) {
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

      // Scanner: quando il centro del pacco passa sotto, manda un messaggio al PLC
      // con quello che ha letto (e la posizione dell'encoder in quel momento)
      if (!p.letto && xPrima < SCANNER_X && p.x >= SCANNER_X) {
        // Scanner guasto: non legge niente. Scanner usurato (qualità sotto l'80%): sbaglia qualche lettura in più
        const leggibile = p.leggibile && !guasti.scanner && Math.random() > Math.max(0, (80 - sensoriSalute.qualitaScan) / 60);
        sim.telegrammi.push({
          leggibile, destinazioneVera: leggibile ? p.destinazioneVera : null,
          peso: p.peso, danneggiato: p.danneggiato, encoder: sim.encoder, pacco: p
        });
        p.letto = true;
        sim.scanner = { lampo: 0.3, ok: leggibile };
      }

      // Deviatori: mentre il pistone esce, spinge giù dal nastro il pacco che ha davanti
      for (const d of DEVIATORI) {
        if (d.comando === 0 || d.estensione > 0.6 || Math.abs(p.x - d.x) > p.lunghezza / 2) continue;
        let lato = d.comando;
        // Raro guasto meccanico: spinge dalla parte sbagliata (se lì c'è una baia)
        const esisteOpposta = BAIE.some(b => b.x === d.x && b.lato === -lato);
        if (esisteOpposta && Math.random() < PROB_DEVIATORE_SBAGLIA) lato = -lato;
        p.stato = "scivolo";
        p.direzione = lato;
        p.x = d.x;
        d.lato = lato;
        break;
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
  });

  // 4) ATTUATORI: il pistone esce quando il PLC lo comanda e rientra quando lo spegne
  for (const d of DEVIATORI) {
    if (d.comando !== 0 && d.estensione < 0.05) d.lato = d.comando;
    const obiettivo = d.comando !== 0 ? 1 : 0;
    d.estensione += (obiettivo - d.estensione) * Math.min(1, dt * 15);
  }
  sim.scanner.lampo = Math.max(0, sim.scanner.lampo - dt);
  // Le baie le svuotano i magazzinieri (js/persone.js): se non stanno dietro al flusso, si riempiono
  aggiornaSensoriSalute(dt); // vibrazione, temperatura, qualità di lettura... (js/guasti.js)
}
