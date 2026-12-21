// =========================================================
// DISEGNO 3D: l'impianto in tre dimensioni, con Three.js (lib/three.min.js).
// Non decide niente: guarda lo stato in "sim", "macchina" e "guasti" e lo mostra.
// disegnaImpianto() viene chiamata circa 60 volte al secondo da interfaccia.js.
//
// Gli assi della scena (in metri):
//   X = lungo il nastro (i pacchi entrano a sinistra ed escono a destra)
//   Y = in altezza (0 = pavimento)
//   Z = di traverso: negativo = lato Nord/Centro/Estero, positivo = Sud/Isole
// =========================================================

const canvas = document.getElementById("canvas-impianto");

// Dal modello (pixel logici, 100 = 1 m) ai metri della scena, con l'impianto al centro
const CENTRO_X = 780;
const aX = x => (x - CENTRO_X) / PIXEL_PER_METRO;
const aZ = y => (y - Y_CENTRO_NASTRO) / PIXEL_PER_METRO;

const H_NASTRO = 0.8;                       // m: altezza del piano del nastro
const X_INIZIO = aX(0), X_FINE = aX(NASTRO.xFine);
const MEZZO_NASTRO = (NASTRO.y2 - NASTRO.y1) / PIXEL_PER_METRO / 2; // 0,5 m
const LUNGO_SCIVOLO = LUNGHEZZA_SCIVOLO / PIXEL_PER_METRO - MEZZO_NASTRO; // 2,5 m
const CALO_SCIVOLO = 0.22;                  // m: quanto scende lo scivolo (pendenza ~5°)
const altezzaScivolo = s => H_NASTRO - CALO_SCIVOLO * s / LUNGO_SCIVOLO;
const PENDENZA = Math.atan2(CALO_SCIVOLO, LUNGO_SCIVOLO);

// Legge i colori del tema attuale dalle variabili CSS (li usa anche grafici.js)
function coloriTema() {
  const s = getComputedStyle(document.documentElement);
  const v = nome => s.getPropertyValue(nome).trim();
  return {
    sfondo: v("--canvas"), testo: v("--testo"), tenue: v("--testo-tenue"),
    bordo: v("--bordo"), accento: v("--accento"),
    ok: v("--ok"), attenzione: v("--attenzione"), allarme: v("--allarme")
  };
}

// ----- Motore grafico, scena e telecamera -----
let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;               // ombre: danno profondità alla scena
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;
} catch (e) {
  renderer = null; // computer senza WebGL: lo diciamo con un cartello (vedi disegnaImpianto)
}

const scena = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 120);

function adattaCanvas() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!renderer || !w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(adattaCanvas).observe(canvas);

// Luci: una "volta celeste" morbida + una luce forte dall'alto che fa le ombre
scena.add(new THREE.HemisphereLight(0xeef3fa, 0x6a655d, 2.2));
const luce = new THREE.DirectionalLight(0xffffff, 2.4);
luce.position.set(-6, 14, 9);
luce.castShadow = true;
luce.shadow.mapSize.set(2048, 2048);
Object.assign(luce.shadow.camera, { left: -12, right: 12, top: 9, bottom: -9, near: 1, far: 40 });
luce.shadow.bias = -0.0005;
scena.add(luce);

// ----- Materiali -----
// Foto reali (js/texture.js): "colore" = aspetto, "rilievo" = normal map
const caricatore = new THREE.TextureLoader();
function foto(nome, tipo, rx, ry) {
  const tex = caricatore.load(TEXTURE[nome][tipo]);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = 8; // più nitida vista di sbieco (Three.js la limita a quanto regge la scheda video)
  if (tipo === "colore") tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
function materialeFoto(nome, rx, ry, extra = {}) {
  return new THREE.MeshStandardMaterial({
    map: foto(nome, "colore", rx, ry), normalMap: foto(nome, "rilievo", rx, ry), ...extra
  });
}
const matTelaioLungo = materialeFoto("metallo", 28, 1, { roughness: 0.55, metalness: 0.4 });
const matMetallo = materialeFoto("metallo", 1, 1, { roughness: 0.55, metalness: 0.4 });
const normaleMetallo = foto("metallo", "rilievo", 1, 1);
const matAcciaio = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.35, metalness: 0.8 });
const matScuro = new THREE.MeshStandardMaterial({ color: 0x2a2e34, roughness: 0.8 });
const matCartone = materialeFoto("cartone", 1, 1, { roughness: 0.92 });
const matCartoneRovinato = matCartone.clone();
matCartoneRovinato.color.set(0x9c8064); // più scuro: cartone bagnato o schiacciato

// Una scatola (parallelepipedo) già posizionata, che fa e riceve ombre
const geoCubo = new THREE.BoxGeometry(1, 1, 1);
function scatola(w, h, d, materiale, x, y, z, genitore = scena) {
  const m = new THREE.Mesh(geoCubo, materiale);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  genitore.add(m);
  return m;
}
// Un cilindro con l'asse lungo X, Y o Z
function cilindro(raggio, lungo, materiale, asse, x, y, z, genitore = scena) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(raggio, raggio, lungo, 20), materiale);
  if (asse === "x") m.rotation.z = Math.PI / 2;
  if (asse === "z") m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  genitore.add(m);
  return m;
}

// ----- Capannone: pavimento in cemento, pareti in lamiera, strisce di sicurezza -----
const pavimento = new THREE.Mesh(new THREE.PlaneGeometry(40, 28), materialeFoto("pavimento", 12, 8, { roughness: 0.9 }));
pavimento.rotation.x = -Math.PI / 2;
pavimento.receiveShadow = true;
scena.add(pavimento);

// I muri, con finestre e portoni, sono in fabbrica.js

// Strisce gialle a terra attorno all'area dell'impianto (dove i pedoni non entrano)
const matGiallo = new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.7 });
[[19.2, 0.1, -0.6, -4.9], [19.2, 0.1, -0.6, 4.9], [0.1, 9.9, -10.2, 0], [0.1, 9.9, 9.0, 0]].forEach(([w, d, x, z]) => {
  const s = new THREE.Mesh(new THREE.PlaneGeometry(w, d), matGiallo);
  s.rotation.x = -Math.PI / 2;
  s.position.set(x, 0.004, z);
  s.receiveShadow = true;
  scena.add(s);
});

// ----- Nastro trasportatore -----
// Il tappeto in gomma è disegnato da noi (non è una foto) perché deve scorrere:
// ogni 40 cm c'è una giunzione, così si vede che si muove.
function texturaNastro() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  g.fillStyle = "#26292e";
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1400; i++) { // grana della gomma
    const v = 28 + Math.floor(Math.random() * 22);
    g.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    g.fillRect(Math.random() * 128, Math.random() * 128, 1.5, 1.5);
  }
  g.fillStyle = "#3c414a";
  g.fillRect(0, 0, 6, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
const L_NASTRO = X_FINE - X_INIZIO, XC_NASTRO = (X_INIZIO + X_FINE) / 2;
const texNastro = texturaNastro();
texNastro.repeat.set(L_NASTRO / 0.4, 1); // una giunzione ogni 0,4 m = 40 pixel logici
const tappeto = new THREE.Mesh(new THREE.PlaneGeometry(L_NASTRO, 2 * MEZZO_NASTRO),
  new THREE.MeshStandardMaterial({ map: texNastro, roughness: 0.8 }));
tappeto.rotation.x = -Math.PI / 2;
tappeto.position.set(XC_NASTRO, H_NASTRO, 0);
tappeto.receiveShadow = true;
scena.add(tappeto);
scatola(L_NASTRO, 0.12, 2 * MEZZO_NASTRO, matScuro, XC_NASTRO, H_NASTRO - 0.062, 0);
for (const lato of [-1, 1]) {
  scatola(L_NASTRO, 0.16, 0.05, matTelaioLungo, XC_NASTRO, H_NASTRO - 0.06, lato * (MEZZO_NASTRO + 0.03)); // sponde
}
for (const x of [X_INIZIO, X_FINE]) cilindro(0.065, 1.08, matAcciaio, "z", x, H_NASTRO - 0.065, 0); // rulli di testa
for (let x = X_INIZIO + 0.3; x < X_FINE; x += 1.6) { // gambe e traversi
  for (const lato of [-1, 1]) scatola(0.06, H_NASTRO - 0.12, 0.06, matMetallo, x, (H_NASTRO - 0.12) / 2, lato * 0.45);
  scatola(0.05, 0.05, 0.9, matMetallo, x, 0.25, 0);
}
// Motore del nastro (diventa rosso se la diagnostica rileva il nastro inceppato)
const matMotore = new THREE.MeshStandardMaterial({ color: 0x4d6a8a, roughness: 0.45, metalness: 0.5 });
cilindro(0.13, 0.36, matMotore, "z", X_INIZIO + 0.35, H_NASTRO - 0.22, -MEZZO_NASTRO - 0.25);
scatola(0.18, 0.18, 0.14, matMotore, X_INIZIO + 0.35, H_NASTRO - 0.22, -MEZZO_NASTRO - 0.08);

// ----- Scivoli a rulli verso le baie laterali -----
const scivoli = BAIE.filter(b => b.lato !== 0);
const RULLI_PER_SCIVOLO = 15;
const rulli = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.035, 1.0, 14).rotateZ(Math.PI / 2),
  matAcciaio, scivoli.length * RULLI_PER_SCIVOLO);
rulli.castShadow = rulli.receiveShadow = true;
rulli.frustumCulled = false;
scena.add(rulli);
const appoggio = new THREE.Object3D();
scivoli.forEach((b, i) => {
  const x = aX(b.x);
  for (let r = 0; r < RULLI_PER_SCIVOLO; r++) {
    const s = (r + 0.5) * LUNGO_SCIVOLO / RULLI_PER_SCIVOLO;
    appoggio.position.set(x, altezzaScivolo(s) - 0.035, b.lato * (MEZZO_NASTRO + s));
    appoggio.updateMatrix();
    rulli.setMatrixAt(i * RULLI_PER_SCIVOLO + r, appoggio.matrix);
  }
  // sponde inclinate e gambe
  const lungo = Math.hypot(LUNGO_SCIVOLO, CALO_SCIVOLO);
  for (const lx of [-0.56, 0.56]) {
    const sponda = scatola(0.04, 0.12, lungo, matMetallo, x + lx, altezzaScivolo(LUNGO_SCIVOLO / 2) - 0.02, b.lato * (MEZZO_NASTRO + LUNGO_SCIVOLO / 2));
    sponda.rotation.x = b.lato * PENDENZA;
    const hg = altezzaScivolo(LUNGO_SCIVOLO) - 0.08;
    scatola(0.05, hg, 0.05, matMetallo, x + lx, hg / 2, b.lato * (MEZZO_NASTRO + LUNGO_SCIVOLO - 0.15));
  }
});

// ----- Baie: contenitori colorati, pila di pacchi e cartello -----
const baie3d = {};
function creaPila(cx, cz, nx, nz, passo) {
  // Una "InstancedMesh" disegna tante copie dello stesso oggetto in un colpo solo:
  // qui 30 pacchi, di cui se ne mostrano tanti quanti ce ne sono nella baia
  const m = new THREE.InstancedMesh(geoCubo, matCartone, CAPACITA_BAIA);
  for (let i = 0; i < CAPACITA_BAIA; i++) {
    const strato = Math.floor(i / (nx * nz)), r = i % (nx * nz);
    const k = ((i * 9301 + 49297) % 233280) / 233280; // numero "a caso" ma sempre uguale
    const h = 0.2 + k * 0.08;
    appoggio.position.set(cx + (r % nx - (nx - 1) / 2) * passo, 0.05 + strato * 0.29 + h / 2,
      cz + (Math.floor(r / nx) - (nz - 1) / 2) * passo);
    appoggio.rotation.set(0, (k - 0.5) * 0.5, 0);
    appoggio.scale.set(passo * (0.78 + k * 0.12), h, passo * (0.72 + k * 0.15));
    appoggio.updateMatrix();
    m.setMatrixAt(i, appoggio.matrix);
  }
  appoggio.rotation.set(0, 0, 0);
  appoggio.scale.set(1, 1, 1);
  m.count = 0;
  m.frustumCulled = false; // l'ingombro cambia col numero di pacchi: niente scorciatoie
  m.castShadow = m.receiveShadow = true;
  scena.add(m);
  return m;
}
for (const b of BAIE) {
  const laterale = b.lato !== 0;
  const cx = laterale ? aX(b.x) : (X_FINE + aX(1590)) / 2;
  const cz = laterale ? b.lato * (MEZZO_NASTRO + LUNGO_SCIVOLO + 0.6) : 0;
  const w = laterale ? 2.0 : 1.4, d = laterale ? 1.2 : 2.2, H = 0.45;
  const mat = new THREE.MeshStandardMaterial({ color: b.colore, roughness: 0.5, metalness: 0.25, normalMap: normaleMetallo });
  scatola(w, 0.04, d, matScuro, cx, 0.02, cz);
  scatola(w, H, 0.04, mat, cx, H / 2, cz - d / 2);
  scatola(w, H, 0.04, mat, cx, H / 2, cz + d / 2);
  scatola(0.04, H, d, mat, cx - w / 2, H / 2, cz);
  scatola(0.04, H, d, mat, cx + w / 2, H / 2, cz);
  baie3d[b.id] = {
    pila: laterale ? creaPila(cx, cz, 5, 3, 0.38) : creaPila(cx, cz, 3, 5, 0.42),
    cartello: b.lato > 0
      ? creaEtichetta(1.8, 0.68, cx, 0.8, cz + d / 2 + 0.2, 256)
      : creaEtichetta(1.8, 0.68, cx, 1.8, cz, 256)
  };
}

// ----- Deviatori: portale con due spintori (uno per lato) -----
// Il pistone che spinge verso Z negativo parte dal bordo a Z positivo, e viceversa
const spintori = [];
const matPiastra = new THREE.MeshStandardMaterial({ color: 0xb8c0c8, roughness: 0.4, metalness: 0.6 });
for (const d of DEVIATORI) {
  const x = aX(d.x);
  for (const dx of [-0.62, 0.62]) {
    for (const lz of [-0.62, 0.62]) scatola(0.06, 1.58, 0.06, matMetallo, x + dx, 0.79, lz); // montanti
    scatola(0.07, 0.08, 1.3, matMetallo, x + dx, 1.58, 0);                                    // guide
  }
  for (const lato of [-1, 1]) {
    const carrello = new THREE.Group();
    scatola(1.3, 0.07, 0.09, matAcciaio, 0, 1.5, 0, carrello);
    for (const hx of [-0.35, 0.35]) scatola(0.03, 0.5, 0.03, matAcciaio, hx, 1.22, 0, carrello);
    const piastra = scatola(0.9, 0.26, 0.04, matPiastra.clone(), 0, H_NASTRO + 0.15, 0, carrello);
    carrello.position.x = x;
    scena.add(carrello);
    spintori.push({ d, lato, carrello, piastra });
  }
}

// ----- Scanner: portale con la testa di lettura e il ventaglio laser -----
const XS = aX(SCANNER_X);
for (const lz of [-0.78, 0.78]) scatola(0.08, 1.7, 0.08, matMetallo, XS, 0.85, lz);
scatola(0.12, 0.1, 1.7, matMetallo, XS, 1.72, 0);
const matTesta = new THREE.MeshStandardMaterial({ color: 0x2f81f7, roughness: 0.35, metalness: 0.3, emissive: 0x000000 });
scatola(0.3, 0.16, 0.42, matTesta, XS, 1.58, 0);
const geoVentaglio = new THREE.BufferGeometry();
geoVentaglio.setAttribute("position", new THREE.Float32BufferAttribute(
  [XS, 1.5, 0, XS, H_NASTRO + 0.01, -MEZZO_NASTRO, XS, H_NASTRO + 0.01, MEZZO_NASTRO], 3));
const matLaser = new THREE.MeshBasicMaterial({
  color: 0x3fb950, transparent: true, opacity: 0, side: THREE.DoubleSide,
  depthWrite: false, blending: THREE.AdditiveBlending
});
scena.add(new THREE.Mesh(geoVentaglio, matLaser));
const etichettaScanner = creaEtichetta(1.0, 0.24, XS, 2.0, 0, 96);

// ----- Fotocellule: due paletti con un raggio tra loro -----
const fotocellule3d = FOTOCELLULE.map(f => {
  const x = aX(f.x);
  for (const lz of [-0.7, 0.7]) {
    scatola(0.04, 0.95, 0.04, matMetallo, x, 0.475, lz);
    scatola(0.07, 0.09, 0.06, matScuro, x, 0.9, lz);
  }
  const matRaggio = new THREE.MeshBasicMaterial({ color: 0x3fb950, transparent: true, opacity: 0.85 });
  cilindro(0.012, 1.34, matRaggio, "z", x, H_NASTRO + 0.08, 0).castShadow = false;
  const matSpia = new THREE.MeshStandardMaterial({ color: 0x3fb950, emissive: 0x3fb950, emissiveIntensity: 1.5 });
  const spia = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), matSpia);
  spia.position.set(x, 0.97, 0.7);
  scena.add(spia);
  return { matRaggio, matSpia, etichetta: creaEtichetta(0.44, 0.17, x, 1.15, 0.7, 96) };
});

// ----- Quadro elettrico con la torretta luminosa (verde, giallo, rosso, blu) -----
const XQ = X_INIZIO + 0.7, ZQ = -1.7;
scatola(0.8, 1.8, 0.45, new THREE.MeshStandardMaterial({ color: 0xc9ccd1, roughness: 0.5, metalness: 0.3, normalMap: normaleMetallo }), XQ, 0.9, ZQ);
const canvasHmi = document.createElement("canvas");
canvasHmi.width = 256; canvasHmi.height = 168;
const texHmi = new THREE.CanvasTexture(canvasHmi);
texHmi.colorSpace = THREE.SRGBColorSpace;
const hmi = { c: canvasHmi, g: canvasHmi.getContext("2d"), tex: texHmi, chiave: null }; // come un'etichetta
const schermo = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.28),
  new THREE.MeshBasicMaterial({ map: texHmi, toneMapped: false })); // lo schermo fa luce: niente ombre
schermo.position.set(XQ, 1.35, ZQ + 0.226);
scena.add(schermo);
scatola(0.14, 0.14, 0.04, matGiallo, XQ, 0.95, ZQ + 0.24);
cilindro(0.05, 0.05, new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.4 }), "z", XQ, 0.95, ZQ + 0.28);
cilindro(0.02, 0.2, matAcciaio, "y", XQ, 1.9, ZQ);
// dal basso: blu, verde, giallo, rosso (l'ordine standard delle torrette)
const lampade = { blu: 0x1f6feb, verde: 0x2ecc40, giallo: 0xffc400, rosso: 0xff3b30 };
Object.keys(lampade).forEach((nome, i) => {
  const base = new THREE.Color(lampade[nome]);
  // MeshBasicMaterial non è toccato dalle luci: una lampada spenta resta scura, una accesa brilla
  const mat = new THREE.MeshBasicMaterial({ color: base.clone(), toneMapped: false });
  cilindro(0.075, 0.12, mat, "y", XQ, 2.07 + i * 0.125, ZQ);
  lampade[nome] = { mat, base };
});
cilindro(0.075, 0.04, matScuro, "y", XQ, 2.07 + 4 * 0.125 - 0.04, ZQ);

// ----- Bancale all'ingresso: i pacchi in coda che aspettano di entrare -----
const XB = X_INIZIO - 1.0;
scatola(1.2, 0.14, 1.0, new THREE.MeshStandardMaterial({ color: 0xb08a55, roughness: 0.95 }), XB, 0.07, 0);
const coda3d = new THREE.InstancedMesh(geoCubo, matCartone, 24);
for (let i = 0; i < 24; i++) {
  const k = ((i * 7907 + 13) % 1000) / 1000;
  appoggio.position.set(XB + (i % 2 - 0.5) * 0.56, 0.14 + Math.floor(i / 6) * 0.3 + 0.14, (Math.floor(i / 2) % 3 - 1) * 0.32);
  appoggio.rotation.set(0, (k - 0.5) * 0.3, 0);
  appoggio.scale.set(0.5, 0.27, 0.29);
  appoggio.updateMatrix();
  coda3d.setMatrixAt(i, appoggio.matrix);
}
appoggio.rotation.set(0, 0, 0);
coda3d.count = 0;
coda3d.frustumCulled = false;
coda3d.castShadow = coda3d.receiveShadow = true;
scena.add(coda3d);
const etichettaIngresso = creaEtichetta(1.7, 0.26, XB, 1.75, 0, 96);

// ----- Cartelli di testo: un piccolo canvas 2D usato come immagine ("sprite") -----
// Uno sprite guarda sempre verso la telecamera, così il testo si legge da ogni lato.
function creaEtichetta(larg, alt, x, y, z, px) {
  const c = document.createElement("canvas");
  c.height = px;
  c.width = Math.round(px * larg / alt);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, toneMapped: false }));
  sprite.scale.set(larg, alt, 1);
  sprite.position.set(x, y, z);
  scena.add(sprite);
  return { c, g: c.getContext("2d"), tex, chiave: null };
}
// Ridisegna il testo solo se è cambiato (la "chiave" riassume cosa c'è scritto)
function aggiornaEtichetta(e, chiave, disegna) {
  if (e.chiave === chiave) return;
  e.chiave = chiave;
  e.g.clearRect(0, 0, e.c.width, e.c.height);
  disegna(e.g, e.c.width, e.c.height);
  e.tex.needsUpdate = true;
}
function fondoEtichetta(g, w, h, bordo) {
  g.beginPath();
  if (g.roundRect) g.roundRect(2, 2, w - 4, h - 4, h * 0.14); else g.rect(2, 2, w - 4, h - 4);
  g.fillStyle = "rgba(13,17,23,0.86)";
  g.fill();
  if (bordo) { g.lineWidth = Math.max(2, h * 0.04); g.strokeStyle = bordo; g.stroke(); }
}
function testoEtichetta(g, w, h, testo, colore, bordo) {
  fondoEtichetta(g, w, h, bordo);
  g.fillStyle = colore;
  g.font = `bold ${Math.round(h * 0.55)}px Segoe UI, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(testo, w / 2, h / 2 + 1);
}

// ----- Pacchi sul nastro: un oggetto 3D per ogni pacco del modello -----
const pacchi3d = new Map(); // id del pacco -> oggetto 3D
const geoPiano = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2); // piano orizzontale

// Etichetta col codice a barre; quella "illeggibile" è sbiadita e macchiata
function texturaCodice(rovinata) {
  const c = document.createElement("canvas");
  c.width = 128; c.height = 80;
  const g = c.getContext("2d");
  g.fillStyle = "#f4f4f0";
  g.fillRect(0, 0, 128, 80);
  g.fillStyle = "#111";
  for (let x = 10; x < 118;) {
    const w = 1 + Math.floor(Math.random() * 4);
    g.fillRect(x, 12, w, 46);
    x += w + 1 + Math.floor(Math.random() * 3);
  }
  g.fillRect(14, 64, 100, 6);
  if (rovinata) {
    g.fillStyle = "rgba(120,90,50,0.75)";
    g.beginPath(); g.ellipse(70, 38, 46, 28, 0.4, 0, Math.PI * 2); g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const matCodice = new THREE.MeshStandardMaterial({ map: texturaCodice(false), roughness: 0.6 });
const matCodiceRovinato = new THREE.MeshStandardMaterial({ map: texturaCodice(true), roughness: 0.6 });
const matReggia = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5 });
const matStrappo = new THREE.MeshStandardMaterial({ color: 0x3b2a14, roughness: 1, side: THREE.DoubleSide });
const matBollino = Object.fromEntries(BAIE.map(b => [b.id, new THREE.MeshStandardMaterial({ color: b.colore, roughness: 0.5 })]));

// Il modello conosce solo lunghezza e larghezza: l'altezza la ricaviamo (sempre uguale per lo stesso pacco)
function altezzaPacco(p) {
  return 0.12 + Math.min(p.lunghezza, p.larghezza) / 100 * 0.4 + (p.id * 37 % 9) / 100;
}

function creaPacco3d(p) {
  const L = p.lunghezza / 100, W = p.larghezza / 100, h = altezzaPacco(p);
  const gruppo = new THREE.Group();
  const corpo = scatola(L, h, W, p.danneggiato ? matCartoneRovinato : matCartone, 0, 0, 0, gruppo);
  // Etichetta col codice a barre, sopra il pacco
  const codice = new THREE.Mesh(geoPiano, p.leggibile ? matCodice : matCodiceRovinato);
  codice.scale.set(Math.min(0.2, L * 0.4), 1, Math.min(0.13, W * 0.4));
  codice.position.set(-L / 4, h / 2 + 0.002, 0);
  gruppo.add(codice);
  // Bollino colorato = baia assegnata dallo scanner (compare dopo la lettura)
  const bollino = new THREE.Mesh(geoPiano, matBollino.nord);
  bollino.scale.set(0.11, 1, 0.11);
  bollino.position.set(L / 4, h / 2 + 0.003, 0);
  bollino.visible = false;
  gruppo.add(bollino);
  // Troppo pesante: due reggette nere attorno al pacco
  if (p.peso > PESO_MAX) for (const fx of [-L / 4, L / 4]) scatola(0.03, h + 0.012, W + 0.012, matReggia, fx, 0, 0, gruppo);
  // Danneggiato: pacco storto e uno strappo sul fianco
  if (p.danneggiato) {
    corpo.rotation.z = 0.07;
    corpo.scale.y = h * 0.88;
    const strappo = new THREE.Mesh(new THREE.CircleGeometry(0.07, 7), matStrappo);
    strappo.position.set(0.05, 0, W / 2 + 0.004);
    strappo.scale.set(1.4, 0.8, 1);
    gruppo.add(strappo);
  }
  gruppo.rotation.y = ((p.id * 13) % 7 - 3) * 0.02; // nessun pacco è perfettamente dritto
  scena.add(gruppo);
  return { gruppo, bollino, h };
}

function aggiornaPacchi() {
  const presenti = new Set();
  for (const p of sim.pacchi) {
    presenti.add(p.id);
    let o = pacchi3d.get(p.id);
    if (!o) { o = creaPacco3d(p); pacchi3d.set(p.id, o); }
    const z = aZ(p.y);
    const s = Math.max(0, Math.abs(z) - MEZZO_NASTRO); // metri già percorsi sullo scivolo
    o.gruppo.position.set(aX(p.x), (s > 0 ? altezzaScivolo(s) : H_NASTRO) + o.h / 2, z);
    o.gruppo.rotation.x = s > 0 ? Math.sign(z) * PENDENZA * Math.min(1, s / 0.3) : 0;
    // Bollino colorato appena il PLC ha deciso la baia (il trabocco la può cambiare dopo)
    if (p.baiaAssegnata && o.bollino.material !== matBollino[p.baiaAssegnata]) {
      o.bollino.material = matBollino[p.baiaAssegnata];
      o.bollino.visible = true;
    }
  }
  // Tolgo dalla scena i pacchi consegnati
  for (const [id, o] of pacchi3d) {
    if (!presenti.has(id)) { scena.remove(o.gruppo); pacchi3d.delete(id); }
  }
}

// ----- Aggiornamento ad ogni fotogramma -----
function aggiornaImpianto(c, sec) {
  // Il tappeto scorre insieme ai pacchi
  texNastro.offset.x = -sim.spostamentoNastro / 40;

  // Motore rosso lampeggiante se il nastro è inceppato
  const inceppato = guasti.rilevati.has("nastro");
  matMotore.emissive.set(inceppato && Math.floor(sec * 3) % 2 ? 0xd62828 : 0x000000);

  // Spintori: a riposo sul bordo del nastro, in azione attraversano il nastro
  for (const sp of spintori) {
    const estensione = sp.d.lato === sp.lato ? sp.d.estensione : 0;
    sp.carrello.position.z = -sp.lato * (MEZZO_NASTRO + 0.03) + sp.lato * estensione * 2 * MEZZO_NASTRO;
    sp.piastra.material.emissive.set(estensione > 0.05 ? c.accento : "#000000");
    sp.piastra.material.emissiveIntensity = estensione > 0.05 ? 0.6 : 0;
  }

  // Scanner: testa rossa se guasto, lampo verde (letto) o rosso (non letto)
  const scannerGuasto = guasti.rilevati.has("scanner");
  matTesta.color.set(scannerGuasto ? c.allarme : c.accento);
  matTesta.emissive.set(scannerGuasto ? c.allarme : "#000000");
  matTesta.emissiveIntensity = scannerGuasto ? 0.5 : 0;
  matLaser.color.set(sim.scanner.ok ? c.ok : c.allarme);
  matLaser.opacity = 0.55 * sim.scanner.lampo / 0.3;
  aggiornaEtichetta(etichettaScanner, lingua + scannerGuasto, (g, w, h) =>
    testoEtichetta(g, w, h, t("impianto.scanner") + (scannerGuasto ? " ⚠" : ""), scannerGuasto ? c.allarme : "#e6edf3", scannerGuasto ? c.allarme : null));

  // Fotocellule: verde = libera, giallo = pacco rilevato, rosso = guasta
  FOTOCELLULE.forEach((f, i) => {
    const guasta = guasti.rilevati.has("sensore") && guasti.sensore === i;
    const colore = guasta ? c.allarme : f.occupata ? c.attenzione : c.ok;
    const o = fotocellule3d[i];
    o.matRaggio.color.set(colore);
    o.matSpia.color.set(colore);
    o.matSpia.emissive.set(colore);
    aggiornaEtichetta(o.etichetta, String(guasta), (g, w, h) =>
      testoEtichetta(g, w, h, f.nome + (guasta ? " ⚠" : ""), guasta ? c.allarme : "#c9d1d9", guasta ? c.allarme : null));
  });

  // Baie: quanti pacchi ci sono e cartello con nome, numero e barra di livello
  for (const b of BAIE) {
    const n = sim.baie[b.id];
    baie3d[b.id].pila.count = Math.min(n, CAPACITA_BAIA);
    aggiornaEtichetta(baie3d[b.id].cartello, lingua + n, (g, w, h) => {
      const piena = n >= CAPACITA_BAIA;
      const riempimento = Math.min(1, n / CAPACITA_BAIA);
      fondoEtichetta(g, w, h, piena ? c.allarme : null);
      g.fillStyle = b.colore;
      g.fillRect(h * 0.1, h * 0.1, w - h * 0.2, h * 0.3);
      g.fillStyle = "#0d1117";
      g.font = `bold ${Math.round(h * 0.22)}px Segoe UI, sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(t("baia." + b.id).toUpperCase(), w / 2, h * 0.26);
      g.fillStyle = piena ? c.allarme : "#e6edf3";
      g.font = `bold ${Math.round(h * 0.2)}px Segoe UI, sans-serif`;
      g.fillText(`${n} / ${CAPACITA_BAIA}` + (piena ? " · " + t("baia.piena") : ""), w / 2, h * 0.56);
      g.fillStyle = "#30363d";
      g.fillRect(h * 0.15, h * 0.74, w - h * 0.3, h * 0.1);
      g.fillStyle = riempimento < 0.6 ? c.ok : riempimento < 0.9 ? c.attenzione : c.allarme;
      g.fillRect(h * 0.15, h * 0.74, (w - h * 0.3) * riempimento, h * 0.1);
    });
  }

  // Schermo del quadro elettrico: stato della macchina e pacchi entrati
  const st = macchina.stato;
  aggiornaEtichetta(hmi, lingua + st + sim.contatori.entrati, (g, w, h) => {
      g.fillStyle = "#0b1520"; g.fillRect(0, 0, w, h);
      g.fillStyle = "#1f6feb"; g.fillRect(0, 0, w, 30);
      g.fillStyle = "#fff"; g.font = "bold 20px Segoe UI, sans-serif"; g.textAlign = "left"; g.textBaseline = "middle";
      g.fillText("HMI", 10, 16);
      const colore = { marcia: c.ok, avvio: c.attenzione, manutenzione: c.attenzione, fermo: "#8b949e" }[st] || c.allarme;
      g.fillStyle = colore; g.font = "bold 30px Segoe UI, sans-serif"; g.textAlign = "center";
      g.fillText(t("stato." + st).toUpperCase(), w / 2, 78);
      g.fillStyle = "#c9d1d9"; g.font = "22px Segoe UI, sans-serif";
      g.fillText(`${t("info.entrati")}: ${sim.contatori.entrati}`, w / 2, 130);
    });

  // Pacchi in coda sul bancale d'ingresso
  coda3d.count = Math.min(sim.inCoda, 24);
  aggiornaEtichetta(etichettaIngresso, lingua + sim.inCoda, (g, w, h) =>
    testoEtichetta(g, w, h, `→ ${t("impianto.ingresso").toUpperCase()} · ${sim.inCoda} ${t("impianto.coda")}`, "#e6edf3"));

  // Torretta luminosa: ogni lampada è un'uscita del PLC (il lampeggio lo fa il programma Ladder)
  for (const nome in lampade) {
    const l = lampade[nome];
    l.mat.color.copy(l.base).multiplyScalar(sim.torretta[nome] ? 1 : 0.15);
  }
}

// ----- Cartello di stato sopra la vista (HTML, così è sempre leggibile) -----
const cartello = document.getElementById("cartello-stato");
const avvisoInceppato = document.getElementById("avviso-inceppato");
let chiaveCartello = null;
function aggiornaCartello() {
  const st = macchina.stato;
  const inceppato = guasti.rilevati.has("nastro");
  const chiave = [st, macchina.causaAllarme, inceppato, lingua].join("|");
  if (chiave === chiaveCartello) return;
  chiaveCartello = chiave;
  canvas.parentElement.classList.toggle("emergenza", st === "emergenza");
  avvisoInceppato.hidden = !inceppato;
  avvisoInceppato.textContent = "⚠ " + t("guasto.nastro").toUpperCase();
  cartello.hidden = st === "marcia" || st === "avvio";
  if (cartello.hidden) return;
  const colore = { fermo: "--testo-tenue", allarme: "--allarme", emergenza: "--allarme", manutenzione: "--attenzione" }[st];
  cartello.style.setProperty("--colore-cartello", `var(${colore})`);
  // In allarme il consiglio dipende dalla causa: baia scarti piena oppure un guasto
  const avviso = st !== "allarme" ? "avviso." + st
    : macchina.causaAllarme === "scartiPiena" ? "avviso.scartiPiena" : "avviso.guasto";
  cartello.querySelector("strong").textContent = t("stato." + st).toUpperCase();
  cartello.querySelector("span").textContent = t(avviso);
}

// ----- Telecamera che gira attorno all'impianto ("orbita") -----
// La posizione è data da 3 numeri, come su un mappamondo:
//   az = angolo attorno all'impianto, pol = inclinazione (0 = dall'alto), raggio = distanza
// La telecamera sta sempre dentro il capannone, sotto le lampade (vedi aggiornaCamera).
// fov = quanto è "largo" l'obiettivo in gradi: la vista dall'alto usa un grandangolo,
// perché da 5 m di altezza un obiettivo normale non inquadra tutto l'impianto.
const FOV_NORMALE = 38;
const vista = { az: 0, pol: 1.16, raggio: 14.2, bersaglio: new THREE.Vector3(-0.5, 0, 0.5), fov: FOV_NORMALE };
const VISTE = {
  lato:        { az: 0,     pol: 1.16, raggio: 14.2, bersaglio: [-0.5, 0, 0.5] },
  prospettiva: { az: -0.6,  pol: 1.15, raggio: 13,   bersaglio: [-0.2, 0.2, 0.4] },
  alto:        { az: 0,     pol: 0.02, raggio: 5.4,  bersaglio: [-0.3, 0, 0.3], fov: 88 },
  capannone:   { az: 0.75,  pol: 1.38, raggio: 19,   bersaglio: [0, 1.5, -1] } // dal basso, si vede anche il tetto
};
const ALTEZZA_MAX_CAMERA = 5.7; // m: sotto le lampade (6,1 m) e il tetto (7 m)
const RAGGIO = { min: 3.5, max: 30 }, POL = { min: 0.02, max: 1.45 };
let obiettivo = null; // vista verso cui la telecamera sta scivolando

function vaiAVista(nome) {
  const v = VISTE[nome];
  obiettivo = { ...v, fov: v.fov ?? FOV_NORMALE, bersaglio: new THREE.Vector3(...v.bersaglio), tempo: 1.2 };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) obiettivo.tempo = 0;
}
const limita = (v, min, max) => Math.min(max, Math.max(min, v));
function ruota(dx, dy) {
  vista.az -= dx * 0.006;
  vista.pol = limita(vista.pol - dy * 0.006, POL.min, POL.max);
}
function zoom(fattore) { vista.raggio = limita(vista.raggio * fattore, RAGGIO.min, RAGGIO.max); }
function sposta(dx, dy) {
  // Sposta il punto guardato sul pavimento, nella direzione in cui si trascina
  const k = vista.raggio * 0.0016, sin = Math.sin(vista.az), cos = Math.cos(vista.az);
  vista.bersaglio.x = limita(vista.bersaglio.x - (cos * dx + sin * dy) * k, -18, 18); // tutto il capannone
  vista.bersaglio.z = limita(vista.bersaglio.z - (-sin * dx + cos * dy) * k, -12, 12);
}

function aggiornaCamera(dt) {
  if (obiettivo) {
    obiettivo.tempo -= dt;
    const k = obiettivo.tempo <= 0 ? 1 : 1 - Math.exp(-dt * 6);
    const dAz = Math.atan2(Math.sin(obiettivo.az - vista.az), Math.cos(obiettivo.az - vista.az)); // la via più corta
    vista.az += dAz * k;
    vista.pol += (obiettivo.pol - vista.pol) * k;
    vista.raggio += (obiettivo.raggio - vista.raggio) * k;
    vista.fov += (obiettivo.fov - vista.fov) * k;
    vista.bersaglio.lerp(obiettivo.bersaglio, k);
    if (obiettivo.tempo <= 0) obiettivo = null;
  }
  const { az, pol, raggio, bersaglio } = vista;
  camera.position.set(
    bersaglio.x + raggio * Math.sin(pol) * Math.sin(az),
    bersaglio.y + raggio * Math.cos(pol),
    bersaglio.z + raggio * Math.sin(pol) * Math.cos(az));
  // La telecamera resta sempre dentro il capannone: mai dentro un muro, mai sopra il tetto
  camera.position.x = limita(camera.position.x, -19.6, 19.6);
  camera.position.y = limita(camera.position.y, 0.3, ALTEZZA_MAX_CAMERA);
  camera.position.z = limita(camera.position.z, -13.6, 13.6);
  camera.lookAt(bersaglio);
  if (camera.fov !== vista.fov) {
    camera.fov = vista.fov;
    camera.updateProjectionMatrix();
  }
}

// Mouse e dita: trascina = ruota; tasto destro o Maiusc = sposta; rotella o due dita = zoom
const puntatori = new Map();
canvas.addEventListener("pointerdown", e => {
  canvas.setPointerCapture(e.pointerId);
  puntatori.set(e.pointerId, { x: e.clientX, y: e.clientY, sposta: e.button === 2 || e.shiftKey });
  obiettivo = null;
});
canvas.addEventListener("pointermove", e => {
  const p = puntatori.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  if (puntatori.size === 1) {
    if (p.sposta) sposta(dx, dy); else ruota(dx, dy);
  } else {
    // Due dita: la distanza tra loro decide lo zoom, il movimento sposta la vista
    const altro = [...puntatori].find(([id]) => id !== e.pointerId)[1];
    const prima = Math.hypot(p.x - altro.x, p.y - altro.y);
    const dopo = Math.hypot(e.clientX - altro.x, e.clientY - altro.y);
    if (prima > 0 && dopo > 0) zoom(prima / dopo);
    sposta(dx / 2, dy / 2);
  }
  p.x = e.clientX;
  p.y = e.clientY;
});
for (const tipo of ["pointerup", "pointercancel"]) canvas.addEventListener(tipo, e => puntatori.delete(e.pointerId));
canvas.addEventListener("contextmenu", e => e.preventDefault());
canvas.addEventListener("wheel", e => { e.preventDefault(); obiettivo = null; zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });
canvas.addEventListener("dblclick", () => vaiAVista("lato"));
// Tastiera (quando la vista ha il focus): frecce = ruota, + e - = zoom
canvas.addEventListener("keydown", e => {
  const azioni = {
    ArrowLeft: () => ruota(-25, 0), ArrowRight: () => ruota(25, 0),
    ArrowUp: () => ruota(0, -25), ArrowDown: () => ruota(0, 25),
    "+": () => zoom(0.9), "=": () => zoom(0.9), "-": () => zoom(1.1)
  };
  if (!azioni[e.key]) return;
  e.preventDefault();
  obiettivo = null;
  azioni[e.key]();
});
document.querySelectorAll("[data-vista]").forEach(b => b.addEventListener("click", () => vaiAVista(b.dataset.vista)));

// ----- Il disegno di un fotogramma -----
let ultimoFotogramma = performance.now();
// Fuori dal capannone è giorno: cielo chiaro, e in lontananza il piazzale sfuma nella foschia
const CIELO = 0xbcd3e8;
scena.background = new THREE.Color(CIELO);
scena.fog = new THREE.Fog(CIELO, 45, 110);
function disegnaImpianto() {
  if (!renderer) {
    cartello.hidden = false;
    cartello.querySelector("strong").textContent = "3D";
    cartello.querySelector("span").textContent = t("vista.noWebgl");
    return;
  }
  const adesso = performance.now();
  const dt = Math.min(0.1, (adesso - ultimoFotogramma) / 1000);
  ultimoFotogramma = adesso;
  const c = coloriTema();
  aggiornaPacchi();
  disegnaPersone(dt, adesso / 1000);
  aggiornaImpianto(c, adesso / 1000);
  aggiornaCartello();
  aggiornaCamera(dt);
  renderer.render(scena, camera);
}
