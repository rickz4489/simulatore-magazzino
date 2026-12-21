// =========================================================
// FABBRICA: il capannone attorno all'impianto (solo grafica).
// Struttura in acciaio, tetto con lucernari, finestre, lampade,
// scaffalature con pallet, baie di carico con i camion, ufficio.
// Tutto fatto con scatole e cilindri: niente modelli da scaricare.
// Usa scena, scatola, geoCubo e i materiali di disegno.js.
// Il capannone è 40 × 28 m (x da -20 a 20, z da -14 a 14), alto 7 m.
// =========================================================

// Numeri "casuali" ma sempre uguali a ogni apertura (così la fabbrica non cambia ogni volta)
let semeFabbrica = 12345;
const casualeFabbrica = () => (semeFabbrica = (semeFabbrica * 16807) % 2147483647) / 2147483647;

// Tante scatole uguali in un colpo solo: una InstancedMesh è UN oggetto per la scheda video,
// anche se contiene centinaia di copie. Ogni elemento della lista è [x, y, z, larghezza, altezza, profondità].
function scatoleIstanziate(materiale, lista, genitore = scena) {
  const m = new THREE.InstancedMesh(geoCubo, materiale, lista.length);
  const o = new THREE.Object3D();
  lista.forEach(([x, y, z, w, h, d], i) => {
    o.position.set(x, y, z);
    o.scale.set(w, h, d);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
  });
  m.receiveShadow = true;
  genitore.add(m);
  return m;
}

const colore = (c, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, ...extra });
const matStruttura = colore(0x5d6b7a, { roughness: 0.5, metalness: 0.6 }); // acciaio verniciato
const matMontante = colore(0x2458a6, { roughness: 0.5, metalness: 0.4 });  // scaffali: blu
const matCorrente = colore(0xe8731c, { roughness: 0.5, metalness: 0.4 });  // scaffali: arancione
const matLegno = colore(0xb08a57, { roughness: 0.95 });
const matLuce = new THREE.MeshBasicMaterial({ color: 0xfffaf0 });          // lampade e lucernari: "fanno luce"
const matCielo = new THREE.MeshBasicMaterial({ color: 0xcfe2f2 });         // finestre: il cielo fuori
const matVerde = new THREE.MeshStandardMaterial({ color: 0x2e9e4f, roughness: 0.7 });

// ----- Fuori: piazzale in asfalto (sta 2 cm sotto il pavimento, così non si sovrappone) -----
const piazzale = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), colore(0x46494d, { roughness: 1 }));
piazzale.rotation.x = -Math.PI / 2;
piazzale.position.y = -0.02;
piazzale.receiveShadow = true;
scena.add(piazzale);


// ----- Muri veri, spessi 20 cm, con le aperture per portoni e finestre -----
// Ogni muro è fatto a pezzi: dove c'è un'apertura si mette un pezzo sotto e uno sopra,
// e nelle finestre un vetro trasparente. Così da dentro si vede fuori, e da fuori si vede il capannone.
const H_MURO = 7, SPESSORE_MURO = 0.2, LATO_FOTO = 2.7; // la foto della lamiera copre 2,7 × 2,7 m
const matMuro = materialeFoto("lamiera", 1, 1, { roughness: 0.7, metalness: 0.1, color: 0xd5dbe1 });
const matVetro = new THREE.MeshStandardMaterial({ color: 0xa9cde6, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.22, depthWrite: false });

// Una scatola la cui foto non si deforma: le coordinate della foto crescono con le dimensioni vere
function geoMuro(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
  const facce = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]]; // ±x, ±y, ±z: 4 vertici per faccia
  for (let i = 0; i < uv.count; i++) {
    const [fu, fv] = facce[Math.floor(i / 4)];
    uv.setXY(i, uv.getX(i) * fu / LATO_FOTO, uv.getY(i) * fv / LATO_FOTO);
  }
  return g;
}

// asse "x": il muro corre lungo x alla quota z = fisso; asse "z": corre lungo z alla quota x = fisso.
// aperture: [{ da, a, y0, y1, vetro }] misurate lungo il muro.
function muro(asse, fisso, da, a, aperture = []) {
  const pezzo = (u0, u1, y0, y1, materiale = matMuro, spessore = SPESSORE_MURO) => {
    if (u1 - u0 < 0.01 || y1 - y0 < 0.01) return;
    const l = u1 - u0, h = y1 - y0, u = (u0 + u1) / 2, y = (y0 + y1) / 2;
    const m = new THREE.Mesh(asse === "x" ? geoMuro(l, h, spessore) : geoMuro(spessore, h, l), materiale);
    m.position.set(asse === "x" ? u : fisso, y, asse === "x" ? fisso : u);
    m.receiveShadow = true;
    scena.add(m);
  };
  const tagli = [...new Set([da, a, ...aperture.flatMap(ap => [ap.da, ap.a])])].sort((p, q) => p - q);
  for (let i = 0; i < tagli.length - 1; i++) {
    const u0 = tagli[i], u1 = tagli[i + 1], mezzo = (u0 + u1) / 2;
    const ap = aperture.find(ap => ap.da <= mezzo && mezzo <= ap.a);
    if (!ap) { pezzo(u0, u1, 0, H_MURO); continue; }
    pezzo(u0, u1, 0, ap.y0);
    pezzo(u0, u1, ap.y1, H_MURO);
    if (ap.vetro) pezzo(u0, u1, ap.y0, ap.y1, matVetro, 0.04);
  }
}

const finestra = (centro, larg, y0, y1) => ({ da: centro - larg / 2, a: centro + larg / 2, y0, y1, vetro: true });
const portoneAp = centro => ({ da: centro - 1.5, a: centro + 1.5, y0: 0, y1: 3.2 });
const X_PILASTRI = [-18, -12, -6, 0, 6, 12, 18];
// Finestre a nastro in alto sulle pareti lunghe (tra un pilastro e l'altro)
const nastroAlto = [-15, -9, -3, 3, 9, 15].map(x => finestra(x, 4.6, 5.6, 6.6));
const E = SPESSORE_MURO / 2, MX = 20 + SPESSORE_MURO; // i muri stanno appena fuori dal pavimento
muro("x", -14 - E, -MX, MX, nastroAlto);                                   // fondo
muro("x", 14 + E, -MX, MX, nastroAlto);                                    // davanti
muro("z", -20 - E, -14, 14, [portoneAp(0), ...[-10.5, -6, 10.5].map(z => finestra(z, 2.4, 1.2, 2.8))]); // sinistra: ingresso merci
muro("z", 20 + E, -14, 14, [                                               // destra: baie di carico
  portoneAp(-7), portoneAp(0), portoneAp(7),
  ...[-11.5, -3.5, 3.5, 11.5].map(z => finestra(z, 3, 1.0, 3.0)),          // finestre basse: si vedono i camion
  ...[-7, 0, 7].map(z => finestra(z, 3, 4.6, 6.0))                          // finestre sopra i portoni
]);

// ----- Pilastri in acciaio lungo le pareti lunghe, ogni 6 m -----
scatoleIstanziate(matStruttura, X_PILASTRI.flatMap(x => [[x, 3.5, -13.8, 0.3, 7, 0.3], [x, 3.5, 13.8, 0.3, 7, 0.3]]));

// ----- Tetto: travi, arcarecci, lucernari e lampade -----
// La telecamera resta sempre sotto le lampade (disegno.js), quindi il tetto si vede sempre da sotto.
const tetto = new THREE.Group();
scena.add(tetto);
scatoleIstanziate(matStruttura, X_PILASTRI.map(x => [x, 6.75, 0, 0.25, 0.5, 27.6]), tetto);          // travi principali
scatoleIstanziate(matStruttura, [-10.5, -7, -3.5, 0, 3.5, 7, 10.5].map(z => [0, 7.07, z, 40, 0.14, 0.14]), tetto); // arcarecci
const copertura = new THREE.Mesh(new THREE.PlaneGeometry(40, 28), colore(0x6f757c, { roughness: 0.9 }));
copertura.rotation.x = Math.PI / 2; // guarda verso il basso: da sopra è invisibile
copertura.position.y = 7.15;
tetto.add(copertura);
for (const z of [-5.25, 5.25]) {
  const lucernario = new THREE.Mesh(new THREE.PlaneGeometry(34, 1.6), matCielo);
  lucernario.rotation.x = Math.PI / 2;
  lucernario.position.set(0, 7.13, z);
  tetto.add(lucernario);
}
const lampade3d = [];
for (let x = -15; x <= 15; x += 5) for (const z of [-9, -3, 3, 9]) lampade3d.push([x, 6.1, z, 1.5, 0.08, 0.28]);
scatoleIstanziate(matLuce, lampade3d, tetto);
scatoleIstanziate(matScuro, lampade3d.map(([x, , z]) => [x, 6.6, z, 0.02, 0.9, 0.02]), tetto); // cavi

// ----- Scaffalature porta-pallet lungo la parete di fondo -----
// 13 campate da 2,7 m, 3 piani di correnti + il pavimento, 3 pallet per piano (alcuni posti vuoti)
const CAMPATA = 2.7, N_CAMPATE = 13, X0_SCAFFALE = -N_CAMPATE * CAMPATA / 2;
const Z_SCAFFALE = -13.1, PIANI = [0, 1.55, 3.1, 4.65];
const montanti = [], correnti = [], pallet = [], carichi = [];
for (let i = 0; i <= N_CAMPATE; i++) {
  const x = X0_SCAFFALE + i * CAMPATA;
  for (const dz of [-0.5, 0.5]) montanti.push([x, 3, Z_SCAFFALE + dz, 0.09, 6, 0.09]);
}
for (let i = 0; i < N_CAMPATE; i++) {
  const xc = X0_SCAFFALE + (i + 0.5) * CAMPATA;
  PIANI.forEach((y, livello) => {
    if (livello > 0) for (const dz of [-0.5, 0.5]) correnti.push([xc, y, Z_SCAFFALE + dz, CAMPATA, 0.12, 0.06]);
    for (let k = -1; k <= 1; k++) {
      if (casualeFabbrica() < 0.18) continue; // posto vuoto
      const x = xc + k * 0.88, yp = y + (livello > 0 ? 0.13 : 0.072);
      pallet.push([x, yp, Z_SCAFFALE, 0.8, 0.144, 1.2]);
      const h = 0.55 + casualeFabbrica() * 0.55;
      carichi.push([x, yp + 0.072 + h / 2, Z_SCAFFALE, 0.76, h, 1.1]);
    }
  });
}
scatoleIstanziate(matMontante, montanti);
scatoleIstanziate(matCorrente, correnti);

// ----- Baie di carico sulla parete destra (x = 20) -----
// Ogni baia ha un portone sezionale, i paracolpi neri e un semaforo:
// verde = camion attraccato, si può caricare; rosso = baia chiusa.
const BAIE_CARICO = [{ z: -7, camion: true, aperta: false }, { z: 0, camion: true, aperta: true }, { z: 7, camion: false, aperta: false }];
// Portone sezionale: le doghe orizzontali sono disegnate su un piccolo canvas usato come immagine
// (così da fuori, dove il muro non si vede, non restano pezzi sospesi a mezz'aria)
const canvasPortone = Object.assign(document.createElement("canvas"), { width: 8, height: 64 });
const gp = canvasPortone.getContext("2d");
gp.fillStyle = "#a4abb2"; gp.fillRect(0, 0, 8, 64);
gp.fillStyle = "#5b6168"; for (let y = 7; y < 64; y += 8) gp.fillRect(0, y, 8, 1);
const texPortone = new THREE.CanvasTexture(canvasPortone);
texPortone.colorSpace = THREE.SRGBColorSpace;
const matPortone = new THREE.MeshStandardMaterial({ map: texPortone, roughness: 0.5, metalness: 0.3, side: THREE.DoubleSide });
const semaforoAcceso = { rosso: new THREE.MeshBasicMaterial({ color: 0xff3b30 }), verde: new THREE.MeshBasicMaterial({ color: 0x2ecc40 }) };

// Portone chiuso: un pannello nell'apertura del muro, visibile da dentro e da fuori.
// Quello aperto è arrotolato in alto: resta il buco, e si vede dentro il camion.
function portone(x, z, aperto) {
  if (aperto) { scatola(0.5, 0.5, 3.1, matPortone, x, 3.45, z); return; }
  const p = new THREE.Mesh(new THREE.PlaneGeometry(3, 3.2), matPortone);
  p.position.set(x, 1.6, z);
  p.rotation.y = Math.PI / 2;
  scena.add(p);
}

// Un camion fatto di scatole: semirimorchio (13,6 m) e motrice, con le ruote
function camion(z, coloreRimorchio, coloreCabina) {
  const g = new THREE.Group();
  const matRim = colore(coloreRimorchio, { roughness: 0.5 }), matCab = colore(coloreCabina, { roughness: 0.4, metalness: 0.3 });
  const xr = 20.3 + 6.8; // centro del rimorchio, appoggiato al muro
  // Il rimorchio è aperto dietro (verso il capannone): pavimento, tetto e due fianchi
  scatola(13.6, 0.08, 2.5, matScuro, xr, 1.2, z, g);
  scatola(13.6, 0.05, 2.5, matRim, xr, 3.9, z, g);
  for (const dz of [-1.25, 1.25]) scatola(13.6, 2.7, 0.05, matRim, xr, 2.55, z + dz, g);
  scatola(0.05, 2.7, 2.5, matRim, xr + 6.8, 2.55, z, g);
  scatola(13.6, 0.3, 0.06, matCab, xr, 3.6, z + 1.28, g); // fascia colorata
  scatola(12, 0.25, 1.2, matScuro, xr + 0.5, 0.95, z, g);  // telaio
  // Motrice
  const xm = xr + 6.8 + 1.6;
  scatola(2.2, 2.4, 2.45, matCab, xm + 0.5, 2.25, z, g);
  scatola(0.05, 0.9, 2.1, new THREE.MeshStandardMaterial({ color: 0x1b2836, roughness: 0.1, metalness: 0.5 }), xm + 1.62, 2.75, z, g); // parabrezza
  scatola(3.6, 0.35, 1.2, matScuro, xm, 0.85, z, g);
  // Ruote: 3 assi sotto il rimorchio, 2 sotto la motrice
  for (const x of [xr + 3.2, xr + 4.5, xr + 5.8, xm - 1.2, xm + 1.0])
    for (const dz of [-1.0, 1.0]) cilindro(0.5, 0.35, matScuro, "z", x, 0.5, z + dz, g);
  g.traverse(o => { o.castShadow = false; });
  scena.add(g);
}

for (const b of BAIE_CARICO) {
  portone(20.1, b.z, b.aperta);
  for (const dz of [-1.65, 1.65]) scatola(0.15, 0.4, 0.25, matScuro, 19.9, 1.0, b.z + dz);     // paracolpi
  scatola(0.12, 0.25, 0.12, matScuro, 19.9, 3.55, b.z - 1.2);                                  // semaforo
  const s = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), b.camion ? semaforoAcceso.verde : semaforoAcceso.rosso);
  s.position.set(19.82, 3.55, b.z - 1.2);
  scena.add(s);
  // Striscia gialla a terra davanti alla baia
  const striscia = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.12), matGiallo);
  striscia.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
  striscia.position.set(18.4, 0.004, b.z);
  scena.add(striscia);
  if (b.camion) camion(b.z, b.aperta ? 0xe9ecef : 0xdfe3e8, b.aperta ? 0x2f5f9e : 0xb3261e);
  if (b.aperta) {
    // Rampa (piano di carico) tra pavimento e camion, con dentro qualche pallet
    scatola(1.8, 0.05, 2.2, matMetallo, 19.1, 0.03, b.z);
    for (const [dx, dz] of [[1.5, -0.6], [1.5, 0.6], [3, -0.6], [3, 0.6]]) {
      scatola(1.2, 0.144, 0.8, matLegno, 20 + dx, 1.2 + 0.072, b.z + dz);
      scatola(1.1, 1.0, 0.76, matCartone, 20 + dx, 1.344 + 0.5, b.z + dz);
    }
  }
}

// ----- Pallet in attesa davanti alle baie (pronti da caricare) e in arrivo a sinistra -----
const AREE_PALLET = [
  ...[-7, 0, 7].flatMap(z => [15.4, 16.8].flatMap(x => [-1.05, 0, 1.05].map(dz => [x, z + dz]))),
  ...[-17.5, -16, -14.5].flatMap(x => [-2.2, -1.1, 0, 1.1, 2.2].map(z => [x, z]))
];
for (const [x, z] of AREE_PALLET) {
  if (casualeFabbrica() < 0.25) continue;
  pallet.push([x, 0.072, z, 1.2, 0.144, 0.8]);
  const h = 0.6 + casualeFabbrica() * 0.7;
  carichi.push([x, 0.144 + h / 2, z, 1.12, h, 0.76]);
}
scatoleIstanziate(matLegno, pallet);
scatoleIstanziate(matCartone, carichi);
// Portone di ingresso merci sulla parete sinistra
portone(-20.1, 0, false);

// ----- Corsie pedonali verdi (dove si cammina in sicurezza) -----
for (const z of [-5.9, -7.1, 5.9, 7.1]) {
  const s = new THREE.Mesh(new THREE.PlaneGeometry(34, 0.1), matVerde);
  s.rotation.x = -Math.PI / 2;
  s.position.set(0, 0.004, z);
  s.receiveShadow = true;
  scena.add(s);
}

// ----- Ufficio con pareti di vetro nell'angolo davanti a sinistra -----
scatola(5, 3, 0.04, matVetro, -17.5, 1.5, 10).castShadow = false;
scatola(0.04, 3, 4, matVetro, -15, 1.5, 12).castShadow = false;
scatoleIstanziate(matStruttura, [
  [-17.5, 3, 10, 5, 0.08, 0.08], [-15, 3, 12, 0.08, 0.08, 4], [-15, 1.5, 10, 0.08, 3, 0.08],
  [-17.5, 3.05, 12, 5, 0.06, 4]
]);
scatola(1.6, 0.05, 0.8, matLegno, -17.8, 0.75, 12.4);                 // scrivania
scatola(0.6, 0.38, 0.03, matScuro, -17.8, 1.0, 12.7);                // monitor
scatola(0.5, 0.5, 0.5, matScuro, -17.8, 0.25, 11.6);                 // sedia

// ----- Sicurezza: estintori sui pilastri e uscita di emergenza -----
const matRosso = colore(0xc62828, { roughness: 0.4 });
for (const x of [-12, 0, 12]) {
  cilindro(0.09, 0.5, matRosso, "y", x, 0.95, 13.55);
  scatola(0.3, 0.3, 0.02, matRosso, x, 1.6, 13.64); // cartello
}
scatola(0.05, 2.3, 1.2, colore(0x2e7d32), -19.95, 1.15, 6.5);                          // porta di emergenza
scatola(0.04, 0.25, 0.6, new THREE.MeshBasicMaterial({ color: 0x1fbf4a }), -19.93, 2.55, 6.5); // cartello luminoso

