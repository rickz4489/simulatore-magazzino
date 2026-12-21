// =========================================================
// PERSONE, LOGISTICA E SICUREZZA
// Cosa succede a un pacco DOPO lo smistamento:
//   baia → (magazziniere) → pallet della sua destinazione → (carrello elevatore) → camion → parte
// - 3 magazzinieri prendono i pacchi dalle baie stando FUORI dall'area protetta e li portano
//   sul pallet della destinazione giusta, camminando solo sulle corsie pedonali.
// - Quando un pallet è pieno, il carrello elevatore lo carica sul camion della sua linea
//   (gli scarti invece vanno all'area "da ricontrollare").
// - Quando un camion è pieno parte; dopo un po' ne arriva uno vuoto.
// - Un tecnico entra nell'area protetta quando lo chiedi: lo scanner di sicurezza lo vede
//   e il PLC ferma l'impianto (ingresso %I0.5 ZONA_LIBERA).
// Se i magazzinieri non stanno dietro al flusso, le baie si riempiono e l'impianto va in allarme:
// il "collo di bottiglia" può essere anche il lavoro delle persone, non solo la macchina.
// La logica funziona anche senza grafica 3D; i modelli si agganciano appena sono pronti.
// =========================================================

const ZONA = { x0: -10.2, x1: 9.0, z0: -4.9, z1: 4.9 }; // area protetta (linea gialla), in metri
const VEL_PERSONA = 1.4;       // m/s: passo svelto, spingendo il carrellino
const VEL_CARRELLO = 2.5;      // m/s (9 km/h, velocità tipica al chiuso)
const DISTANZA_FRENATA = 3;    // m: il carrello elevatore si ferma se ha una persona davanti, più vicina di così
const CARICO_MAX = 10;         // pacchi che un magazziniere porta in un viaggio
const PACCHI_PER_PALLET = 16;
const PALLET_PER_CAMION = 3;
const X_CORRIDOIO = 9.3;       // oltre questa x l'area protetta è finita: si può tagliare in diagonale
const Z_CORSIA = 6.5;          // le corsie pedonali verdi, ai due lati dell'impianto
const X_CORSIA_CARRELLI = 15.5; // la "strada" del carrello elevatore, separata da quella dei pedoni

// Dove il magazziniere si ferma per prendere i pacchi: davanti alla baia, appena fuori dall'area protetta
const PRESA = Object.fromEntries(BAIE.map(b => [b.id, b.lato ? [aX(b.x), b.lato * 5.15] : [9.35, 0]]));
// Un pallet per ogni destinazione, in fila tra l'impianto e le baie di carico
const POSTI = Object.fromEntries(["nord", "centro", "estero", "sud", "isole", "scarti"]
  .map((id, i) => [id, { id, x: 12.5, z: -5 + 2 * i, pacchi: 0 }]));
// Le 3 baie di carico. Due modi di caricare i camion (selettore nel pannello):
// - CONSOLIDATI: ogni baia ha una linea fissa che unisce più destinazioni (il camion va a un hub che rismista):
//   camion più pieni, ma all'arrivo serve un altro smistamento.
// - DEDICATI: un camion porta una sola destinazione, scelta dal primo pallet che riceve:
//   consegna diretta, ma con pochi pacchi i camion aspettano di più o partono mezzi vuoti.
// In entrambi i casi un camion parte quando è pieno, oppure al massimo 6 minuti dopo il primo pallet (orario di partenza).
const PARTENZA_MAX = 360; // s
const BANCHINE = [
  { z: -7, linea: ["nord", "centro"] },
  { z: 0, linea: ["sud", "isole"] },
  { z: 7, linea: ["estero"] }
].map(b => ({ ...b, fissa: b.linea, attesaPartenza: 0, stato: "carico", s: 0, zr: 0, vel: 0, bloccato: 0, ordine: 0, pallet: 0, pacchi: 0, prenotati: 0, timer: 0, nuovo: false }));
const RICONTROLLO = [17.5, 11]; // gli scarti finiscono qui: una persona li ricontrolla a mano
const PARCHEGGIO = [X_CORSIA_CARRELLI, -11];

const logistica = { modo: "consolidati", tempo: 0, camionPartiti: 0, pacchiSpediti: 0, scartiRicontrollo: 0,
  saturazioneSomma: 0, attesaPalletSomma: 0, palletCaricati: 0 };
// Saturazione = quanto erano pieni, in media, i camion partiti. Attesa = quanto un pallet pieno ha aspettato il suo camion.
const saturazioneMedia = () => logistica.camionPartiti ? logistica.saturazioneSomma / logistica.camionPartiti : null;
const attesaMediaPallet = () => logistica.palletCaricati ? logistica.attesaPalletSomma / logistica.palletCaricati : null;

// Selettore del pannello. I camion già in carico finiscono il loro giro; quelli vuoti cambiano subito.
function impostaModoCamion(modo) {
  logistica.modo = modo;
  for (const b of BANCHINE) if (b.stato === "carico" && b.pallet + b.prenotati === 0) b.linea = lineaNuova(b);
}
const lineaNuova = b => logistica.modo === "dedicati" ? null : b.fissa;

const persone = {
  magazzinieri: [
    { modello: "addetta", riposo: [6, -6.5] },
    { modello: "operaio", riposo: [6, 6.5] },
    { modello: "addetta", riposo: [3, -6.5] }
  ].map(m => ({ ...m, x: m.riposo[0], z: m.riposo[1], dir: 0, percorso: [], attesa: 0,
    fase: "libero", baia: null, prenota: 0, carico: 0, inMoto: false, animazione: "idle" })),
  tecnico: { x: 2.4, z: 7.6, dir: Math.PI, percorso: [], attesa: 0, inMoto: false, animazione: "idle", dentro: false },
  carrello: { x: PARCHEGGIO[0], z: PARCHEGGIO[1], dir: Math.PI / 2, percorso: [], frenato: false,
    compito: null, posto: null, banchina: null, carico: null }
};
const PERCORSO_TECNICO = { entra: [[2.4, 6.0], [2.4, 1.1]], esce: [[2.4, 6.0], [2.4, 7.6]] };

// Un punto è dentro l'area protetta?
const inZona = (x, z) => x > ZONA.x0 && x < ZONA.x1 && z > ZONA.z0 && z < ZONA.z1;
// Quello che "vede" lo scanner laser di sicurezza (letto dal PLC)
function personaInZona() {
  return [persone.tecnico, ...persone.magazzinieri].some(p => inZona(p.x, p.z));
}

// Pulsante del pannello: manda il tecnico dentro l'area, oppure lo fa uscire
function mandaTecnico() {
  const p = persone.tecnico;
  p.dentro = !p.dentro;
  p.percorso = (p.dentro ? PERCORSO_TECNICO.entra : PERCORSO_TECNICO.esce).map(q => [...q]);
}

// Il percorso a piedi da un punto a un altro SENZA entrare nell'area protetta:
// vicino all'impianto si cammina sulla corsia pedonale, e si gira attorno all'area dal lato delle baie di carico
function strada(x, z, tx, tz) {
  const lato = Math.sign(z) || 1, latoArrivo = Math.sign(tz) || 1;
  if (x < X_CORRIDOIO && tx < X_CORRIDOIO && lato === latoArrivo)
    return [[x, lato * Z_CORSIA], [tx, lato * Z_CORSIA], [tx, tz]];
  const punti = [];
  if (x < X_CORRIDOIO) punti.push([x, lato * Z_CORSIA], [X_CORRIDOIO, lato * Z_CORSIA]);
  if (tx < X_CORRIDOIO) punti.push([X_CORRIDOIO, latoArrivo * Z_CORSIA], [tx, latoArrivo * Z_CORSIA]);
  punti.push([tx, tz]);
  return punti;
}

// Muove una persona verso il prossimo punto del suo percorso
function cammina(p, vel, dt) {
  const [tx, tz] = p.percorso[0] ?? [p.x, p.z];
  const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
  p.inMoto = d > 1e-6; // l'ultimo passo arriva esattamente sul punto (passo = d)
  if (!p.inMoto) { p.percorso.shift(); return; }
  const passo = Math.min(d, vel * dt);
  p.x += dx / d * passo;
  p.z += dz / d * passo;
  p.dir = Math.atan2(dx, dz); // verso dove guarda (0 = verso +z)
}

// ----- MAGAZZINIERI -----
// Pacchi "promessi": quelli che i magazzinieri stanno andando a prendere ("va") o stanno portando ("porta")
const inViaggio = (id, fasi) => persone.magazzinieri.reduce((somma, m) =>
  somma + (m.baia === id && fasi.includes(m.fase) ? (m.fase === "va" ? m.prenota : m.carico) : 0), 0);

// Sceglie la baia più piena tra quelle il cui pallet ha ancora posto
function scegliBaia() {
  let scelta = null;
  for (const id in POSTI) {
    const inBaia = sim.baie[id] - inViaggio(id, ["va"]);
    const posto = PACCHI_PER_PALLET - POSTI[id].pacchi - inViaggio(id, ["va", "porta"]);
    const n = Math.min(CARICO_MAX, inBaia, posto);
    if (n > 0 && (!scelta || inBaia > scelta.inBaia)) scelta = { id, n, inBaia };
  }
  return scelta;
}

function muoviMagazziniere(m, dt) {
  if (m.attesa > 0) { m.attesa -= dt; m.inMoto = false; m.animazione = "pick-up"; return; }
  if (m.percorso.length) {
    cammina(m, VEL_PERSONA, dt);
    m.animazione = "walk";
    if (m.percorso.length) return;
  }
  m.animazione = "idle";
  if (m.fase === "va") {
    // Davanti alla baia: carica i pacchi sul carrellino (se nel frattempo è stata svuotata, ne trova meno)
    m.carico = Math.min(m.prenota, sim.baie[m.baia]);
    sim.baie[m.baia] -= m.carico;
    m.prenota = 0;
    m.fase = "porta";
    m.attesa = 1.2;
    m.percorso = strada(m.x, m.z, POSTI[m.baia].x - 1, POSTI[m.baia].z);
  } else if (m.fase === "porta") {
    // Al pallet della destinazione: appoggia i pacchi
    POSTI[m.baia].pacchi += m.carico;
    if (POSTI[m.baia].pacchi >= PACCHI_PER_PALLET) POSTI[m.baia].pienoDa = logistica.tempo;
    m.carico = 0;
    m.baia = null;
    m.fase = "libero";
    m.attesa = 1.2;
  } else {
    const scelta = scegliBaia();
    if (scelta) {
      Object.assign(m, { fase: "va", baia: scelta.id, prenota: scelta.n });
      m.percorso = strada(m.x, m.z, ...PRESA[scelta.id]);
    } else if (Math.hypot(m.x - m.riposo[0], m.z - m.riposo[1]) > 0.05) {
      m.percorso = strada(m.x, m.z, ...m.riposo); // niente da fare: si sposta dove non intralcia
    }
  }
}

// ----- CARRELLO ELEVATORE -----
// Percorso del carrello: esce in retromarcia sulla sua corsia, la percorre, poi entra di fronte
function rottaCarrello(c, tx, tz) {
  const r = [];
  if (Math.abs(c.x - X_CORSIA_CARRELLI) > 0.05) r.push([X_CORSIA_CARRELLI, c.z, true]);
  r.push([X_CORSIA_CARRELLI, tz], [tx, tz]);
  return r;
}

// Un pallet pieno da portare via, con un posto dove portarlo?
// (prima il pallet che aspetta da più tempo)
function cercaLavoro(c) {
  const pieni = Object.values(POSTI).filter(p => p.pacchi >= PACCHI_PER_PALLET).sort((a, b) => a.pienoDa - b.pienoDa);
  for (const { id } of pieni) {
    const libero = b => b.stato === "carico" && b.pallet + b.prenotati < PALLET_PER_CAMION;
    // Un camion della sua linea; se i camion sono dedicati va bene anche uno vuoto, che da ora è suo
    const b = id === "scarti" ? null
      : BANCHINE.find(b => libero(b) && b.linea?.includes(id))
        ?? BANCHINE.find(b => libero(b) && b.linea === null);
    if (id !== "scarti" && !b) continue; // il camion giusto non c'è o è pieno: il pallet aspetta
    if (b) { b.prenotati++; b.linea ??= [id]; }
    Object.assign(c, { compito: "prendi", posto: id, banchina: b });
    c.percorso = rottaCarrello(c, POSTI[id].x + 1.5, POSTI[id].z); // le forche sporgono 1,5 m davanti
    return;
  }
}

function muoviCarrello(c, dt, pedoni) {
  if (!c.compito) cercaLavoro(c);
  if (!c.percorso.length) {
    if (c.compito === "prendi") {
      // Forche sotto il pallet pieno: lo solleva (un collega rimette subito un pallet vuoto)
      const p = POSTI[c.posto];
      c.carico = { id: p.id, pacchi: p.pacchi };
      p.pacchi = 0;
      if (c.banchina) { logistica.attesaPalletSomma += logistica.tempo - p.pienoDa; logistica.palletCaricati++; }
      c.compito = "scarica";
      c.percorso = c.banchina ? rottaCarrello(c, 18, c.banchina.z) : rottaCarrello(c, ...RICONTROLLO);
    } else if (c.compito === "scarica") {
      // Appoggia il pallet nel camion (o all'area scarti)
      const b = c.banchina;
      if (b) { b.pallet++; b.pacchi += c.carico.pacchi; b.prenotati--; }
      else logistica.scartiRicontrollo += c.carico.pacchi;
      Object.assign(c, { carico: null, compito: null, banchina: null, posto: null });
      c.percorso = [[X_CORSIA_CARRELLI, c.z, true]];
    } else if (Math.hypot(c.x - PARCHEGGIO[0], c.z - PARCHEGGIO[1]) > 0.05) {
      c.percorso = rottaCarrello(c, ...PARCHEGGIO);
    }
  }
  c.frenato = false;
  if (!c.percorso.length) return;

  const [tx, tz, retro] = c.percorso[0];
  const dx = tx - c.x, dz = tz - c.z, d = Math.hypot(dx, dz);
  if (d < 1e-6) { c.percorso.shift(); return; }
  const moto = { x: dx / d, z: dz / d };
  // ANTICOLLISIONE: una persona davanti (nel verso in cui si muove), entro 3 m → si ferma
  c.frenato = pedoni.some(p => {
    const px = p.x - c.x, pz = p.z - c.z, dist = Math.hypot(px, pz);
    return dist < DISTANZA_FRENATA && (px * moto.x + pz * moto.z) / (dist || 1) > 0.3;
  });
  // Prima si gira (in retromarcia guarda dalla parte opposta al moto), poi avanza
  const dirVoluta = Math.atan2(dz, dx) + (retro ? Math.PI : 0);
  const scarto = Math.atan2(Math.sin(dirVoluta - c.dir), Math.cos(dirVoluta - c.dir));
  if (Math.abs(scarto) > 0.02) c.dir += Math.sign(scarto) * Math.min(Math.abs(scarto), 2.4 * dt);
  else if (!c.frenato) {
    const passo = Math.min(d, VEL_CARRELLO * (retro ? 0.6 : 1) * dt);
    c.x += moto.x * passo;
    c.z += moto.z * passo;
  }
}

// ----- CAMION E MANOVRE -----
// Il camion arriva in avanti sulla strada del piazzale (x = 46), la supera, poi entra in baia
// IN RETROMARCIA lungo una curva; quando è pieno esce in avanti lungo la stessa curva e se ne va.
// Ogni baia ha la sua traiettoria: s = distanza dal portone, misurata lungo la traiettoria.
const L_RIMORCHIO = 12.7;  // m dal retro del rimorchio alla ralla (il perno sulla motrice)
const L_MOTRICE = 4.1;     // m dalla ralla al muso
const L_DRITTO = 17.7, R_CURVA = 8;            // tratto dritto davanti alla baia, poi curva di 90°
const S_CURVA = L_DRITTO + Math.PI * R_CURVA / 2;
const X_STRADA = 20.3 + L_DRITTO + R_CURVA;     // la strada corre parallela al capannone
function puntoManovra(s, zBaia) {
  if (s <= L_DRITTO) return [20.3 + s, zBaia];
  if (s <= S_CURVA) {
    const f = (s - L_DRITTO) / R_CURVA;
    return [20.3 + L_DRITTO + R_CURVA * Math.sin(f), zBaia - R_CURVA + R_CURVA * Math.cos(f)];
  }
  return [X_STRADA, zBaia - R_CURVA - (s - S_CURVA)];
}
// Tre punti del camion: retro del rimorchio, ralla, muso. Seguono la traiettoria uno dietro l'altro:
// così in curva motrice e rimorchio si "piegano" tra loro, come in un camion vero.
function posaCamion(b) {
  const punto = b.stato === "arriva" ? d => [X_STRADA, b.zr - d] : d => puntoManovra(b.s + d, b.z);
  return [punto(0), punto(L_RIMORCHIO), punto(L_RIMORCHIO + L_MOTRICE)];
}

// Precedenza: un camion in movimento aspetta se ha davanti, a meno di 5 m, un camion che si è mosso PRIMA di lui.
// Così non si possono formare "cerchi" di camion che si aspettano a vicenda (deadlock, stallo):
// il più "anziano" non aspetta nessuno e prima o poi libera la strada a tutti.
// I camion fermi in baia non contano: le traiettorie passano lontano da loro.
let ordineManovre = 0;
// Il piazzale è "occupato" se un camion sta entrando in baia, o ne sta uscendo e non è ancora sulla strada
const piazzaleOccupato = b => BANCHINE.some(a => a !== b &&
  (a.stato === "arriva" || a.stato === "retro" || (a.stato === "parte" && a.s < S_CURVA + 10)));
const inMovimento = b => ["parte", "arriva", "retro"].includes(b.stato);
function stradaLibera(b) {
  const [r, k, f] = posaCamion(b);
  const [da, verso] = b.stato === "retro" ? [r, [r[0] - k[0], r[1] - k[1]]] : [f, [f[0] - k[0], f[1] - k[1]]];
  const n = Math.hypot(...verso);
  return !BANCHINE.some(altro => {
    if (altro === b || !inMovimento(altro) || altro.ordine > b.ordine) return false;
    const [r2, k2, f2] = posaCamion(altro);
    return [r2, [(r2[0] + k2[0]) / 2, (r2[1] + k2[1]) / 2], k2, f2].some(([x, z]) => {
      const dx = x - da[0], dz = z - da[1], d = Math.hypot(dx, dz);
      return d < 5 && (dx * verso[0] + dz * verso[1]) / n / (d || 1) > 0.5;
    });
  });
}

// carico → (pieno) parte → via (lontano) → arriva (sulla strada) → retro (entra in baia) → carico
function muoviCamion(b, dt) {
  if (b.stato === "carico") {
    if (b.pallet > 0) b.attesaPartenza += dt;
    const pronto = b.pallet >= PALLET_PER_CAMION || (b.pallet > 0 && b.attesaPartenza >= PARTENZA_MAX);
    if (!pronto || b.prenotati > 0 || piazzaleOccupato(b)) return; // esce appena il piazzale è libero
    b.stato = "parte";
    logistica.saturazioneSomma += b.pallet / PALLET_PER_CAMION;
    b.ordine = ++ordineManovre;
    logistica.camionPartiti++;
    logistica.pacchiSpediti += b.pacchi;
    return;
  }
  if (b.stato === "via") {
    b.timer -= dt;
    // Nel piazzale manovra un solo camion alla volta: gli altri aspettano (sulla strada, o fermi in baia)
    if (b.timer <= 0 && !piazzaleOccupato(b))
      Object.assign(b, { stato: "arriva", zr: b.z + 45, nuovo: true, vel: 7, ordine: ++ordineManovre });
    return;
  }
  // In movimento: se un camion con la precedenza è davanti, si ferma
  if (!stradaLibera(b)) { b.bloccato += dt; b.vel = 0; return; }
  b.bloccato = 0;
  if (b.stato === "parte") {
    b.vel = Math.min(7, b.vel + 1.2 * dt); // parte piano e accelera
    b.s += b.vel * dt;
    if (b.s > S_CURVA + 60) Object.assign(b, { stato: "via", timer: 8, pallet: 0, pacchi: 0, vel: 0, attesaPartenza: 0, linea: lineaNuova(b) });
  } else if (b.stato === "arriva") {
    const resta = b.zr - (b.z - R_CURVA);       // si ferma quando il retro ha superato la curva
    b.vel = Math.min(7, Math.max(1, resta * 0.5), b.vel + 1.2 * dt);
    b.zr -= Math.min(resta, b.vel * dt);
    if (resta - b.vel * dt <= 0) Object.assign(b, { stato: "retro", s: S_CURVA, vel: 0 });
  } else if (b.stato === "retro") {
    b.vel = Math.min(2, Math.max(0.3, b.s * 0.4), b.vel + 0.8 * dt); // retromarcia lenta, accosta piano
    b.s = Math.max(0, b.s - b.vel * dt);
    if (b.s === 0) Object.assign(b, { stato: "carico", vel: 0 });
  }
}

// Chiamata dal ciclo principale (interfaccia.js) con lo stesso passo del PLC
function muoviPersone(dt) {
  logistica.tempo += dt;
  for (const m of persone.magazzinieri) muoviMagazziniere(m, dt);

  // Tecnico: va dove gli si dice; dentro l'area "lavora" vicino al nastro
  const tec = persone.tecnico;
  if (tec.percorso.length) cammina(tec, 1.2, dt);
  else tec.inMoto = false;
  if (!tec.inMoto) tec.dir = Math.PI; // fermo, guarda verso il nastro
  tec.animazione = tec.inMoto ? "walk" : tec.dentro ? "interact-right" : "idle";

  muoviCarrello(persone.carrello, dt, [...persone.magazzinieri, tec]);
  for (const b of BANCHINE) muoviCamion(b, dt);
}

// ----- Autotest -----
(function autotest() {
  console.assert(inZona(0, 0) && !inZona(2.4, 7.6), "area protetta: dentro/fuori");
  console.assert(!personaInZona(), "all'inizio nessuno è nell'area");
  const prova = { x: 0, z: 0, percorso: [[1, 0]] };
  for (let i = 0; i < 101; i++) cammina(prova, 1, 0.01);
  console.assert(Math.abs(prova.x - 1) < 1e-6, "cammina: arriva al punto");
  // Nessun percorso dei magazzinieri deve passare dentro l'area protetta (fermerebbe l'impianto)
  const partenze = [...Object.values(PRESA), ...persone.magazzinieri.map(m => m.riposo), ...Object.values(POSTI).map(p => [p.x - 1, p.z])];
  for (const a of partenze) for (const b of partenze) {
    let [x, z] = a;
    for (const [tx, tz] of strada(a[0], a[1], b[0], b[1])) {
      for (let k = 0; k <= 20; k++) console.assert(!inZona(x + (tx - x) * k / 20, z + (tz - z) * k / 20), "strada nell'area protetta", a, b);
      [x, z] = [tx, tz];
    }
  }
})();

// =========================================================
// GRAFICA 3D (solo se la scheda video funziona)
// =========================================================
const persone3d = { magazzinieri: [], scatole: [], posti: {}, camion: [] };
const mixer = [];

// Il carrello elevatore, fatto di scatole: avanza verso +x (dove ci sono le forche)
function creaCarrello() {
  const g = new THREE.Group();
  const giallo = colore(0xf2b705, { roughness: 0.5 }), grigio = colore(0x3a3f45);
  scatola(1.6, 0.5, 1.1, giallo, 0, 0.5, 0, g);            // telaio
  scatola(0.45, 0.75, 1.1, grigio, -0.85, 0.65, 0, g);     // contrappeso
  scatola(0.45, 0.1, 0.5, matScuro, -0.3, 0.95, 0, g);     // sedile
  for (const x of [-0.5, 0.3]) for (const z of [-0.48, 0.48]) scatola(0.06, 1.4, 0.06, matScuro, x, 1.45, z, g); // montanti del tettuccio
  scatola(0.9, 0.05, 1.05, matScuro, -0.1, 2.15, 0, g);    // tettuccio di protezione
  for (const z of [-0.3, 0.3]) scatola(0.08, 2.3, 0.08, matAcciaio, 0.85, 1.25, z, g); // montante di sollevamento
  scatola(0.06, 0.55, 0.8, matScuro, 0.93, 0.55, 0, g);    // piastra porta-forche
  for (const z of [-0.25, 0.25]) scatola(1.1, 0.05, 0.12, matAcciaio, 1.5, 0.27, z, g); // forche
  const carico = new THREE.Group();                         // il pallet sulle forche, visibile solo quando c'è
  scatola(1.2, 0.144, 0.8, matLegno, 1.5, 0.37, 0, carico);
  scatola(1.1, 0.7, 0.76, matCartone, 1.5, 0.79, 0, carico);
  g.add(carico);
  for (const x of [-0.55, 0.55]) for (const z of [-0.5, 0.5]) cilindro(0.22, 0.18, matScuro, "z", x, 0.22, z, g);
  // Lampeggiante arancione e "blue spot": il cerchio blu proiettato a terra davanti avvisa chi cammina
  const lampeggiante = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.12, 12), new THREE.MeshBasicMaterial({ color: 0xff8c00 }));
  lampeggiante.position.set(-0.4, 2.24, 0);
  g.add(lampeggiante);
  const spot = new THREE.Mesh(new THREE.CircleGeometry(0.4, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x2f81f7, transparent: true, opacity: 0.75 }));
  spot.position.set(3.2, 0.012, 0);
  g.add(spot);
  scena.add(g);
  return { g, carico, lampeggiante, spot };
}

// L'area protetta disegnata a terra: si colora di rosso quando lo scanner vede qualcuno.
// Gli scanner laser di sicurezza sono i box gialli in due angoli opposti.
let pavimentoZona = null;
function creaZona() {
  pavimentoZona = new THREE.Mesh(new THREE.PlaneGeometry(ZONA.x1 - ZONA.x0, ZONA.z1 - ZONA.z0).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0, depthWrite: false }));
  pavimentoZona.position.set((ZONA.x0 + ZONA.x1) / 2, 0.008, (ZONA.z0 + ZONA.z1) / 2);
  scena.add(pavimentoZona);
  for (const [x, z] of [[ZONA.x1, ZONA.z1], [ZONA.x0, ZONA.z0]]) {
    scatola(0.18, 0.2, 0.18, colore(0xf2c200), x, 0.3, z);
    scatola(0.19, 0.07, 0.19, matScuro, x, 0.33, z);                     // finestra del laser
    scatola(0.05, 0.2, 0.05, matScuro, x, 0.1, z);                       // supporto
  }
}

// Un pallet con una pila di pacchi (InstancedMesh: ne mostra tanti quanti ce ne sono)
function creaPallet(x, z, genitore = scena, quanti = PACCHI_PER_PALLET) {
  scatola(1.2, 0.144, 0.8, matLegno, x, 0.072, z, genitore);
  const pila = new THREE.InstancedMesh(geoCubo, matCartone, quanti);
  const o = new THREE.Object3D();
  for (let i = 0; i < quanti; i++) {
    const strato = Math.floor(i / 4), r = i % 4;
    o.position.set(x + (r % 2 - 0.5) * 0.56, 0.144 + 0.18 + strato * 0.36, z + (Math.floor(r / 2) - 0.5) * 0.38);
    o.scale.set(0.52, 0.34, 0.35);
    o.updateMatrix();
    pila.setMatrixAt(i, o.matrix);
  }
  pila.count = quanti;
  pila.castShadow = true;
  genitore.add(pila);
  return pila;
}

// Cartello con nome, colore della destinazione e riempimento
function scriviCartello(e, chiave, titolo, testo, coloreBarra) {
  aggiornaEtichetta(e, lingua + chiave, (g, w, h) => {
    fondoEtichetta(g, w, h, null);
    g.fillStyle = coloreBarra;
    g.fillRect(h * 0.1, h * 0.1, w - h * 0.2, h * 0.36);
    g.fillStyle = "#0d1117";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `bold ${Math.round(h * 0.26)}px Segoe UI, sans-serif`;
    g.fillText(titolo, w / 2, h * 0.29);
    g.fillStyle = "#e6edf3";
    g.font = `bold ${Math.round(h * 0.28)}px Segoe UI, sans-serif`;
    g.fillText(testo, w / 2, h * 0.7);
  });
}
const coloreBaia = id => BAIE.find(b => b.id === id).colore;
const nomeLinea = b => b.linea ? b.linea.map(id => t("baia." + id).toUpperCase()).join(" · ") : t("logistica.libero");

// Carica un personaggio Kenney (incorporato in modelli.js) e prepara le sue animazioni
function caricaPersonaggio(nome, quando) {
  const gestore = new THREE.LoadingManager();
  gestore.setURLModifier(url => url.endsWith("colormap.png") ? MODELLI.colormap : url); // l'immagine è incorporata
  const binario = Uint8Array.from(atob(MODELLI[nome]), c => c.charCodeAt(0)).buffer;
  new THREE.GLTFLoader(gestore).parse(binario, "", gltf => {
    const m = gltf.scene;
    const altezza = new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3()).y;
    m.scale.setScalar(1.75 / altezza); // un adulto: 1,75 m
    m.traverse(o => { if (o.isMesh) o.castShadow = true; });
    scena.add(m);
    const mix = new THREE.AnimationMixer(m);
    mixer.push(mix);
    const azioni = Object.fromEntries(gltf.animations.map(a => [a.name, mix.clipAction(a)]));
    quando({ m, azioni, attuale: null });
  }, errore => console.warn("Modello non caricato:", nome, errore));
}

// Passa con dolcezza (0,25 s) da un'animazione all'altra
function animazione(p, nome) {
  if (p.attuale === nome || !p.azioni[nome]) return;
  p.azioni[nome].reset().fadeIn(0.25).play();
  if (p.attuale) p.azioni[p.attuale].fadeOut(0.25);
  p.attuale = nome;
}

const COLORI_CABINA = [0x2f5f9e, 0xb3261e, 0x2e7d32, 0xe0a800, 0x6a4c93, 0x37474f];

if (renderer) {
  persone3d.carrello = creaCarrello();
  creaZona();
  // Pallet delle destinazioni, ognuno col suo cartello
  for (const p of Object.values(POSTI)) {
    persone3d.posti[p.id] = { pila: creaPallet(p.x, p.z), cartello: creaEtichetta(1.3, 0.5, p.x, 1.45, p.z, 128) };
  }
  // Area scarti da ricontrollare: un riquadro giallo a terra
  const riquadro = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.2).rotateX(-Math.PI / 2), matGiallo);
  riquadro.position.set(RICONTROLLO[0], 0.005, RICONTROLLO[1]);
  scena.add(riquadro);
  persone3d.ricontrollo = creaEtichetta(1.8, 0.5, RICONTROLLO[0], 1.4, RICONTROLLO[1], 128);
  // Un camion per ogni baia di carico, con i pallet già caricati (visibili attraverso il portone)
  BANCHINE.forEach((b, i) => {
    const g = camion(0xe9ecef, COLORI_CABINA[i]);
    const pallet = [];
    for (let k = 0; k < PALLET_PER_CAMION; k++) {
      const q = new THREE.Group();
      creaPallet(0.6 + k * 1.35, 0, q);
      q.position.y = 1.24; // pavimento del rimorchio
      g.rimorchio.add(q);
      pallet.push(q);
    }
    persone3d.camion.push({ g, pallet, cartello: creaEtichetta(2.4, 0.6, 19.4, 4.35, b.z, 128) });
  });
  // I magazzinieri, ognuno con la sua scatola in mano quando porta i pacchi
  persone.magazzinieri.forEach((m, i) => {
    caricaPersonaggio(m.modello, p => { persone3d.magazzinieri[i] = p; });
    persone3d.scatole[i] = scatola(0.5, 0.36, 0.38, matCartone, 0, -5, 0);
  });
  caricaPersonaggio("operaio", p => { persone3d.tecnico = p; });
  caricaPersonaggio("operaio", p => { // il carrellista, seduto alla guida
    persone3d.carrellista = p;
    p.m.position.set(-0.3, 0.55, 0);
    p.m.rotation.y = Math.PI / 2; // guarda verso le forche
    persone3d.carrello.g.add(p.m);
    animazione(p, "drive");
  });
}

// Chiamata a ogni fotogramma da disegno.js
function disegnaPersone(dt, sec) {
  for (const mix of mixer) mix.update(dt);
  const tutte = [[persone3d.tecnico, persone.tecnico], ...persone.magazzinieri.map((m, i) => [persone3d.magazzinieri[i], m])];
  for (const [p3, p] of tutte) {
    if (!p3) continue;
    p3.m.position.set(p.x, 0, p.z);
    p3.m.rotation.y = p.dir;
    animazione(p3, p.animazione);
  }
  // Scatola in mano: davanti alla persona, all'altezza della vita
  persone.magazzinieri.forEach((m, i) => {
    const s = persone3d.scatole[i];
    if (!s) return;
    s.visible = m.carico > 0;
    s.position.set(m.x + Math.sin(m.dir) * 0.38, 0.85, m.z + Math.cos(m.dir) * 0.38);
    s.rotation.y = m.dir;
  });

  const c = persone3d.carrello, cl = persone.carrello;
  if (c) {
    c.g.position.set(cl.x, 0, cl.z);
    c.g.rotation.y = -cl.dir; // il carrello è disegnato verso +x
    c.carico.visible = !!cl.carico;
    c.lampeggiante.material.color.set(Math.floor(sec * 3) % 2 ? 0xff8c00 : 0x5a3200);
    c.spot.material.color.set(cl.frenato ? 0xff3b30 : 0x2f81f7); // rosso quando frena per una persona
  }
  // Pallet delle destinazioni
  for (const p of Object.values(POSTI)) {
    const p3 = persone3d.posti[p.id];
    if (!p3) continue;
    p3.pila.count = p.pacchi;
    scriviCartello(p3.cartello, p.id + p.pacchi, t("baia." + p.id).toUpperCase(), `${p.pacchi} / ${PACCHI_PER_PALLET}`, coloreBaia(p.id));
  }
  if (persone3d.ricontrollo)
    scriviCartello(persone3d.ricontrollo, "r" + logistica.scartiRicontrollo, t("logistica.ricontrollo"), String(logistica.scartiRicontrollo), coloreBaia("scarti"));
  // Camion: posizione, pallet a bordo, cartello e semaforo della baia
  BANCHINE.forEach((b, i) => {
    const k = persone3d.camion[i];
    if (!k) return;
    if (b.nuovo) { b.nuovo = false; k.g.matCab.color.set(COLORI_CABINA[Math.floor(Math.random() * COLORI_CABINA.length)]); }
    // Rimorchio: dal retro verso la ralla. Motrice: dalla ralla verso il muso.
    const [r, kp, f] = posaCamion(b);
    const angRim = Math.atan2(kp[1] - r[1], kp[0] - r[0]);
    const ralla = [r[0] + L_RIMORCHIO * Math.cos(angRim), r[1] + L_RIMORCHIO * Math.sin(angRim)];
    k.g.rimorchio.position.set(r[0], 0, r[1]);
    k.g.rimorchio.rotation.y = -angRim;
    k.g.motrice.position.set(ralla[0], 0, ralla[1]);
    k.g.motrice.rotation.y = -Math.atan2(f[1] - ralla[1], f[0] - ralla[0]);
    k.g.rimorchio.visible = k.g.motrice.visible = b.stato !== "via";
    k.pallet.forEach((q, n) => { q.visible = n < b.pallet; });
    const testo = b.stato === "carico" ? `${b.pallet} / ${PALLET_PER_CAMION} pallet` : t(b.stato === "parte" ? "logistica.parte" : b.stato === "retro" ? "logistica.manovra" : "logistica.inArrivo");
    scriviCartello(k.cartello, b.stato + b.pallet + b.linea, nomeLinea(b), testo, b.stato === "carico" ? "#2ecc40" : "#f39c12");
    if (semaforiBaie[i]) semaforiBaie[i].material = b.stato === "carico" ? semaforoAcceso.verde : semaforoAcceso.rosso;
  });
  // Area protetta: rossa e lampeggiante quando c'è qualcuno dentro
  if (pavimentoZona) pavimentoZona.material.opacity = personaInZona() ? 0.12 + 0.08 * Math.sin(sec * 6) : 0;
}
