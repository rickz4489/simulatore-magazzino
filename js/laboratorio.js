// =========================================================
// LABORATORIO: ESPERIMENTI IN SERIE
// Fa girare l'impianto per ore simulate, molto più veloce del tempo vero, cambiando UNA cosa alla volta
// (flusso, magazzinieri, velocità, strategia di manutenzione, carico dei camion) e misura cosa succede.
// Regole per un confronto onesto:
//  - ogni prova riparte dallo stesso impianto vuoto (fotografia presa all'apertura della pagina);
//  - ogni prova usa gli stessi "dadi": numeri casuali con un seme fisso, così la differenza
//    tra due prove dipende solo dalla cosa cambiata e non dalla fortuna.
// Alla fine l'impianto sullo schermo torna come appena aperto.
// =========================================================

const laboratorio = { inCorso: false, interrompi: false, risultati: [], variabile: null, ore: 0, progresso: 0 };
const SEME = 2026;

// ----- Le cose che si possono far variare -----
const RIPOSI_EXTRA = [[3, 6.5], [0, -6.5], [0, 6.5]]; // dove aspettano i magazzinieri in più (sulle corsie pedonali)
function impostaMagazzinieri(n) {
  const m = persone.magazzinieri;
  while (m.length > n) m.pop();
  while (m.length < n) {
    const riposo = RIPOSI_EXTRA[m.length - 3];
    m.push({ ...structuredClone(m[0]), riposo, x: riposo[0], z: riposo[1] });
  }
}
const VARIABILI = {
  flusso:       { valori: [10, 20, 30, 40, 50, 60], applica: v => { sim.flusso = v; }, formato: v => v + " " + t("lab.pacchiMin") },
  magazzinieri: { valori: [2, 3, 4, 5], applica: impostaMagazzinieri, formato: v => String(v) },
  velocita:     { valori: [0.6, 1.0, 1.4, 1.8], applica: v => { sim.velocita = v; }, formato: v => v.toFixed(1) + " m/s" },
  strategia:    { valori: ["correttiva", "predittiva"], applica: v => { guasti.strategia = v; }, formato: v => t("strategia." + v) },
  camion:       { valori: ["consolidati", "dedicati"], applica: impostaModoCamion, formato: v => t("camion." + v) }
};

// ----- Fotografia e ripristino dello stato della simulazione -----
const statoSimulazione = () => ({ sim, plc, pid, pulsantiera, guasti, sensoriSalute, monitor, operatore,
  macchina, kpi, logistica, persone, POSTI, BANCHINE, DEVIATORI, FOTOCELLULE });
let statoIniziale = null;
const oggetto = v => v !== null && typeof v === "object" && !(v instanceof Date);

// Rimette "dest" uguale a "orig" SENZA sostituire gli oggetti (le altre parti del programma
// tengono dei riferimenti a questi oggetti: se li sostituissimo, guarderebbero quelli vecchi)
function ripristina(dest, orig) {
  if (dest instanceof Set) { dest.clear(); orig.forEach(v => dest.add(v)); return; }
  if (Array.isArray(dest)) {
    dest.length = Math.min(dest.length, orig.length);
    orig.forEach((v, i) => {
      if (oggetto(dest[i]) && oggetto(v) && Array.isArray(dest[i]) === Array.isArray(v)) ripristina(dest[i], v);
      else dest[i] = structuredClone(v);
    });
    return;
  }
  for (const k of Object.keys(dest)) if (!(k in orig)) delete dest[k];
  for (const [k, v] of Object.entries(orig)) {
    const d = dest[k];
    if (oggetto(d) && oggetto(v) && Array.isArray(d) === Array.isArray(v) && (d instanceof Set) === (v instanceof Set)) ripristina(d, v);
    else dest[k] = structuredClone(v);
  }
}
function ripristinaTutto() {
  const stato = statoSimulazione();
  for (const k in stato) ripristina(stato[k], statoIniziale[k]);
  ordineManovre = 0;
}

// Generatore di numeri casuali con seme (algoritmo "mulberry32"): stesso seme = stessa sequenza
function generatoreCasuale(seme) {
  return () => {
    seme = seme + 0x6D2B79F5 | 0;
    let x = Math.imul(seme ^ seme >>> 15, 1 | seme);
    x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x;
    return ((x ^ x >>> 14) >>> 0) / 4294967296;
  };
}

// ----- Misura del collo di bottiglia -----
// Ogni secondo simulato guardiamo chi non ce la fa. La risorsa più "satura" è il collo di bottiglia:
//  nastro       = c'è coda all'ingresso mentre il nastro va a piena velocità (il nastro non ce la fa)
//  magazzinieri = il nastro è rallentato perché una baia è quasi piena (i magazzinieri non stanno dietro ai pacchi).
//                 NON si usa "quanto sono occupati": si autoregolano (con più colleghi fanno più viaggi con meno pacchi)
//  carrello     = quota di tempo in cui il carrello elevatore ha un compito
//  camion       = un pallet pieno aspetta e il carrello è libero: manca un camion in banchina
//  guasti       = quota di tempo con l'impianto fermo per guasti, emergenze o ripartenze
const RISORSE = ["nastro", "magazzinieri", "carrello", "camion", "guasti"];
function nuovaMisura() {
  return { s: 0, marcia: 0, coda: 0, rallentato: 0, carrello: 0, camion: 0, codaMax: 0 };
}
function campiona(m) {
  m.s++;
  if (macchina.stato === "marcia") {
    m.marcia++;
    if (macchina.rallentato) m.rallentato++;
    else if (sim.inCoda > 0) m.coda++;
  }
  if (persone.carrello.compito !== null) m.carrello++;
  else if (Object.values(POSTI).some(p => p.pacchi >= PACCHI_PER_PALLET)) m.camion++;
  m.codaMax = Math.max(m.codaMax, sim.inCoda);
}
function risultatoProva(valore, m, ore) {
  const v = calcolaKPI(), tp = kpi.tempoPerStato;
  const saturazione = {
    nastro: m.marcia ? m.coda / m.marcia : 0,
    magazzinieri: m.marcia ? m.rallentato / m.marcia : 0,
    carrello: m.carrello / m.s,
    camion: m.camion / m.s,
    guasti: v.fermoNonProgrammato / m.s
  };
  // Domanda servita = disponibilità × prestazione: quanti dei pacchi richiesti sono stati lavorati,
  // contando anche quelli persi durante allarmi e guasti. Se è almeno il 97%, nessuna risorsa sta limitando l'impianto
  const peggiore = RISORSE.reduce((a, b) => saturazione[b] > saturazione[a] ? b : a);
  const servita = v.disponibilita * v.prestazione;
  const collo = servita >= 0.97 ? null : peggiore;
  return {
    valore, smistatiOra: sim.contatori.smistati / ore, speditiOra: logistica.pacchiSpediti / ore,
    oee: v.oee, disponibilita: v.disponibilita, prestazione: v.prestazione, qualita: v.qualita, servita,
    baieQuasiPiene: m.marcia ? m.rallentato / m.marcia : 0, codaMax: m.codaMax,
    camionPartiti: logistica.camionPartiti, saturazioneCamion: saturazioneMedia() ?? 0,
    fermoMin: (tp.allarme + tp.emergenza + tp.manutenzione + (tp.ripartenza ?? 0)) / 60,
    saturazione, collo
  };
}

// ----- Esecuzione -----
// La base delle prove: quello che è impostato adesso sul pannello (tranne la variabile da far variare)
function leggiBase() {
  const strategia = document.getElementById("strategia").value;
  return {
    flusso: sim.flusso, velocita: sim.velocita, modo: logistica.modo, mtbf: guasti.mtbf,
    strategia: strategia === "manuale" ? "predittiva" : strategia // senza operatore l'impianto resterebbe fermo al primo guasto
  };
}
function applicaBase(b) {
  sim.flusso = b.flusso; sim.velocita = b.velocita; guasti.mtbf = b.mtbf; guasti.strategia = b.strategia;
  impostaModoCamion(b.modo);
}
const passoSimulazione = () => { cicloPLC(); aggiornaSimulazione(PLC_CICLO); muoviPersone(PLC_CICLO); };
// Pausa brevissima per lasciar aggiornare la pagina. Con MessageChannel e non setTimeout:
// se la scheda è in secondo piano il browser rallenta i setTimeout fino a 1 s, i messaggi no
const respira = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
const PASSI_PER_PAUSA = 30000; // ogni 5 minuti simulati si lascia respirare la pagina (barra di avanzamento, pulsante Interrompi)

async function eseguiEsperimenti(variabile, ore) {
  const def = VARIABILI[variabile], base = leggiBase(), casualeVero = Math.random;
  Object.assign(laboratorio, { inCorso: true, interrompi: false, risultati: [], variabile, ore, progresso: 0 });
  // Mentre girano le prove il resto dell'impianto non si tocca: un clic su START o uno slider le falserebbe
  const altre = document.querySelectorAll("main > section:not(#laboratorio)");
  altre.forEach(s => { s.inert = true; });
  aggiornaLaboratorio();
  const passi = Math.round(ore * 3600 / PLC_CICLO), totale = passi * def.valori.length;
  try {
    for (const [n, valore] of def.valori.entries()) {
      ripristinaTutto();
      const casuale = generatoreCasuale(SEME);
      // Anche la durata dei pezzi nuovi si estrae col seme (all'apertura della pagina era stata estratta a caso)
      Math.random = casuale;
      try { TIPI_GUASTO.forEach(pezzoNuovo); } finally { Math.random = casualeVero; }
      applicaBase(base);
      def.applica(valore);
      comando("START");
      const misura = nuovaMisura();
      for (let i = 0; i < passi; i += PASSI_PER_PAUSA) {
        Math.random = casuale; // solo durante la prova: il resto della pagina usa i numeri casuali veri
        try {
          for (let k = i; k < Math.min(passi, i + PASSI_PER_PAUSA); k++) {
            passoSimulazione();
            if (k % 100 === 99) { aggiornaKPI(1); campiona(misura); } // ogni secondo simulato (i KPI non servono più spesso)
          }
        } finally { Math.random = casualeVero; }
        laboratorio.progresso = (n * passi + Math.min(passi, i + PASSI_PER_PAUSA)) / totale;
        aggiornaLaboratorio();
        await respira();
        if (laboratorio.interrompi) return;
      }
      laboratorio.risultati.push(risultatoProva(valore, misura, ore));
      disegnaGraficoLaboratorio();
    }
  } finally {
    // L'impianto sullo schermo torna come appena aperto, con le impostazioni del pannello
    ripristinaTutto();
    applicaBase({ ...base, strategia: document.getElementById("strategia").value });
    laboratorio.inCorso = false;
    altre.forEach(s => { s.inert = false; });
    registra("info", "msg.laboratorioFinito");
    aggiornaLaboratorio();
    aggiornaRegistro(true);
    aggiornaPannelloGuasti(true);
  }
}

// ----- Pannello -----
const pct = x => (x * 100).toFixed(0) + "%";
function costruisciLaboratorio() {
  statoIniziale = structuredClone(statoSimulazione());
  document.getElementById("lab-avvia").addEventListener("click", () => {
    if (laboratorio.inCorso) { laboratorio.interrompi = true; return; }
    eseguiEsperimenti(document.getElementById("lab-variabile").value, +document.getElementById("lab-durata").value);
  });
  document.getElementById("lab-csv").addEventListener("click", scaricaCSVLaboratorio);
  const canvas = document.getElementById("grafico-lab");
  canvas.addEventListener("pointermove", e => { canvas.mouseX = e.clientX - canvas.getBoundingClientRect().left; disegnaGraficoLaboratorio(); });
  canvas.addEventListener("pointerleave", () => { canvas.mouseX = null; disegnaGraficoLaboratorio(); });
  aggiornaLaboratorio();
}

function aggiornaLaboratorio() {
  const l = laboratorio;
  const btn = document.getElementById("lab-avvia");
  btn.textContent = t(l.inCorso ? "lab.interrompi" : "lab.avvia");
  btn.classList.toggle("btn-grigio", l.inCorso);
  document.getElementById("lab-variabile").disabled = l.inCorso;
  document.getElementById("lab-durata").disabled = l.inCorso;
  document.getElementById("lab-csv").disabled = l.inCorso || !l.risultati.length;
  document.getElementById("lab-barra").style.width = (l.progresso * 100).toFixed(1) + "%";
  document.getElementById("lab-stato").textContent = l.inCorso ? t("lab.inCorso").replace("{p}", pct(l.progresso))
    : l.risultati.length ? t("lab.fatto").replace("{n}", l.risultati.length).replace("{h}", l.ore) : t("lab.pronto");
  // Tabella dei risultati
  const corpo = document.getElementById("lab-righe");
  corpo.replaceChildren();
  const def = VARIABILI[l.variabile];
  for (const r of l.risultati) {
    const tr = document.createElement("tr");
    const celle = [def.formato(r.valore), Math.round(r.smistatiOra), pct(r.oee), pct(r.qualita), r.fermoMin.toFixed(0) + " min",
      ...RISORSE.map(k => pct(r.saturazione[k])), r.collo ? t("lab.risorsa." + r.collo) : t("lab.nessuno")];
    celle.forEach((c, i) => {
      const td = document.createElement("td");
      td.textContent = c;
      if (i >= 5 && i < 5 + RISORSE.length && RISORSE[i - 5] === r.collo) td.className = "lab-collo";
      tr.append(td);
    });
    corpo.append(tr);
  }
  document.getElementById("lab-tabella").hidden = !l.risultati.length;
  document.getElementById("lab-conclusione").textContent = conclusione();
  disegnaGraficoLaboratorio();
}

// Una frase che riassume l'esperimento: la prova migliore e il collo di bottiglia più frequente
function conclusione() {
  const r = laboratorio.risultati;
  if (r.length < 2 || laboratorio.inCorso) return "";
  const def = VARIABILI[laboratorio.variabile];
  const migliore = r.reduce((a, b) => b.smistatiOra > a.smistatiOra ? b : a);
  const peggiore = r.reduce((a, b) => b.smistatiOra < a.smistatiOra ? b : a);
  const colli = r.map(x => x.collo).filter(Boolean);
  const frequente = colli.sort((a, b) => colli.filter(x => x === b).length - colli.filter(x => x === a).length)[0];
  return t("lab.conclusione")
    .replace("{migliore}", def.formato(migliore.valore)).replace("{n}", Math.round(migliore.smistatiOra))
    .replace("{diff}", pct(migliore.smistatiOra / Math.max(1, peggiore.smistatiOra) - 1)).replace("{peggiore}", def.formato(peggiore.valore))
    + " " + (frequente ? t("lab.colloFrequente").replace("{r}", t("lab.risorsa." + frequente)) : t("lab.nessunCollo"));
}

// Grafico a barre: pacchi smistati all'ora per ogni prova (una sola misura, un solo asse)
function disegnaGraficoLaboratorio() {
  const canvas = document.getElementById("grafico-lab");
  const larghezza = canvas.clientWidth, altezza = canvas.clientHeight;
  if (!larghezza) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(larghezza * dpr); canvas.height = Math.round(altezza * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, larghezza, altezza);
  const c = coloriTema(), r = laboratorio.risultati, def = VARIABILI[laboratorio.variabile];
  ctx.font = "11px Segoe UI, sans-serif";
  if (!r.length) {
    ctx.fillStyle = c.tenue; ctx.textAlign = "center";
    ctx.fillText(t(laboratorio.inCorso ? "lab.primaProva" : "lab.vuoto"), larghezza / 2, altezza / 2);
    return;
  }
  const area = { x: 48, y: 12, w: larghezza - 58, h: altezza - 40 };
  // Asse: il primo numero "tondo" (1, 1,5, 2, 2,5, 3, 4, 5, 6, 8 × 10^n) sopra il valore più alto
  const alto = Math.max(1, ...r.map(x => x.smistatiOra)) * 1.08, ordine = 10 ** Math.floor(Math.log10(alto));
  const max = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(f => f * ordine >= alto) * ordine;
  const Y = v => area.y + area.h * (1 - v / max);
  ctx.strokeStyle = c.bordo; ctx.fillStyle = c.tenue; ctx.textAlign = "right"; ctx.lineWidth = 1;
  for (let k = 0; k <= 4; k++) {
    const v = max * k / 4;
    ctx.beginPath(); ctx.moveTo(area.x, Y(v)); ctx.lineTo(area.x + area.w, Y(v)); ctx.stroke();
    ctx.fillText(Math.round(v), area.x - 6, Y(v) + 4);
  }
  const n = def.valori.length, slot = area.w / n, larga = Math.min(56, slot * 0.6);
  let sopra = null;
  def.valori.forEach((valore, i) => {
    const cx = area.x + slot * (i + 0.5);
    ctx.fillStyle = c.tenue; ctx.textAlign = "center";
    ctx.fillText(def.formato(valore), cx, area.y + area.h + 16);
    const ris = r[i];
    if (!ris) return;
    const y = Y(ris.smistatiOra), h = area.y + area.h - y;
    ctx.fillStyle = c.accento;
    ctx.beginPath(); ctx.roundRect(cx - larga / 2, y, larga, h, [4, 4, 0, 0]); ctx.fill();
    ctx.fillStyle = c.testo;
    ctx.fillText(Math.round(ris.smistatiOra), cx, y - 5);
    if (canvas.mouseX != null && Math.abs(canvas.mouseX - cx) < slot / 2) sopra = { cx, y, ris, valore };
  });
  if (sopra) {
    const righe = [def.formato(sopra.valore), `${Math.round(sopra.ris.smistatiOra)} ${t("lab.pacchiOra")}`, `OEE ${pct(sopra.ris.oee)}`,
      `${t("lab.collo")}: ${sopra.ris.collo ? t("lab.risorsa." + sopra.ris.collo) : t("lab.nessuno")}`];
    const w = Math.max(...righe.map(s => ctx.measureText(s).width)) + 16, h = righe.length * 15 + 10;
    const x = Math.min(larghezza - w - 2, Math.max(2, sopra.cx + 12)), y = Math.max(2, sopra.y - h / 2);
    ctx.fillStyle = c.sfondo; ctx.strokeStyle = c.bordo;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = c.testo; ctx.textAlign = "left";
    righe.forEach((s, k) => ctx.fillText(s, x + 8, y + 18 + k * 15));
  }
}

function scaricaCSVLaboratorio() {
  const it = lingua === "it", sep = it ? ";" : ",";
  const num = (x, cifre) => it ? x.toFixed(cifre).replace(".", ",") : x.toFixed(cifre);
  const def = VARIABILI[laboratorio.variabile];
  const intestazione = [laboratorio.variabile, "smistati_ora", "spediti_ora", "oee_%", "disponibilita_%", "prestazione_%", "qualita_%",
    "fermo_non_programmato_min", "coda_max", "camion_partiti", "saturazione_camion_%", "baie_quasi_piene_%",
    ...RISORSE.map(k => "saturazione_" + k + "_%"), "collo_di_bottiglia"];
  const righe = laboratorio.risultati.map(r => [def.formato(r.valore), num(r.smistatiOra, 0), num(r.speditiOra, 0),
    num(r.oee * 100, 1), num(r.disponibilita * 100, 1), num(r.prestazione * 100, 1), num(r.qualita * 100, 1),
    num(r.fermoMin, 1), r.codaMax, r.camionPartiti, num(r.saturazioneCamion * 100, 0), num(r.baieQuasiPiene * 100, 0),
    ...RISORSE.map(k => num(r.saturazione[k] * 100, 0)), r.collo ? t("lab.risorsa." + r.collo) : t("lab.nessuno")].join(sep));
  const file = new Blob(["\uFEFF" + [intestazione.join(sep), ...righe].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = `esperimento-${laboratorio.variabile}-${laboratorio.ore}h.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

// ----- Autotest -----
(function autotest() {
  const a = generatoreCasuale(7), b = generatoreCasuale(7);
  console.assert(a() === b() && a() === b(), "stesso seme = stessi numeri");
  const dest = { x: 1, lista: [{ v: 1 }, { v: 2 }], insieme: new Set([1]), via: 3 };
  const tieni = dest.lista[0];
  ripristina(dest, { x: 5, lista: [{ v: 9 }], insieme: new Set([2]) });
  console.assert(dest.x === 5 && dest.lista.length === 1 && dest.lista[0] === tieni && tieni.v === 9 && dest.insieme.has(2) && !("via" in dest),
    "ripristino senza sostituire gli oggetti");
})();
