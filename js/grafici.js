// =========================================================
// GRAFICI A LINEE, disegnati da zero su canvas.
// Ogni grafico mostra UNA sola misura (mai due scale diverse
// sullo stesso grafico: confonderebbe chi legge).
// Passando col mouse (o col dito) compare il valore di quel punto.
// =========================================================

const grafici = [];

// Registra un grafico: id del canvas + opzioni
//  valore(punto)  -> il numero da disegnare
//  formato(v)     -> come scrivere il numero
//  max            -> valore massimo fisso dell'asse (oppure calcolato)
//  riferimento    -> linea tratteggiata di riferimento { valore, chiaveEtichetta }
function creaGrafico(idCanvas, opzioni) {
  const canvas = document.getElementById(idCanvas);
  const g = { canvas, opzioni, mouseX: null };
  canvas.addEventListener("pointermove", e => {
    g.mouseX = e.clientX - canvas.getBoundingClientRect().left;
    disegnaGrafico(g);
  });
  canvas.addEventListener("pointerleave", () => { g.mouseX = null; disegnaGrafico(g); });
  grafici.push(g);
  return g;
}

// Arrotonda il massimo a un numero "tondo" (1, 2, 2.5, 5 × 10^n) per un asse leggibile
function massimoTondo(m) {
  if (m <= 0) return 1;
  const ordine = 10 ** Math.floor(Math.log10(m));
  for (const f of [1, 2, 2.5, 5, 10]) if (f * ordine >= m) return f * ordine;
  return 10 * ordine;
}

function disegnaGrafico(g) {
  const { canvas, opzioni: o } = g;
  const larghezza = canvas.clientWidth, altezza = canvas.clientHeight;
  if (larghezza === 0) return; // non visibile
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(larghezza * dpr)) {
    canvas.width = Math.round(larghezza * dpr);
    canvas.height = Math.round(altezza * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, larghezza, altezza);
  const c = coloriTema();
  ctx.font = "11px Segoe UI, sans-serif";

  // Area del grafico (lasciamo spazio per le etichette degli assi)
  const area = { x: 44, y: 10, w: larghezza - 54, h: altezza - 34 };
  const punti = kpi.storico;

  if (punti.length < 2) {
    ctx.fillStyle = c.tenue;
    ctx.textAlign = "center";
    ctx.fillText(t("grafico.attesa"), larghezza / 2, altezza / 2);
    return;
  }

  const valori = punti.map(o.valore);
  const yMax = o.max ?? massimoTondo(Math.max(...valori) * 1.1);
  const xMin = punti[0].minuti, xMax = Math.max(punti[punti.length - 1].minuti, xMin + 1);
  const X = m => area.x + (m - xMin) / (xMax - xMin) * area.w;
  const Y = v => area.y + area.h - Math.min(v, yMax) / yMax * area.h;

  // Griglia orizzontale leggera + etichette dell'asse Y
  ctx.strokeStyle = c.bordo;
  ctx.lineWidth = 1;
  ctx.fillStyle = c.tenue;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const v = yMax * i / 4;
    const y = Math.round(Y(v)) + 0.5;
    ctx.beginPath(); ctx.moveTo(area.x, y); ctx.lineTo(area.x + area.w, y); ctx.stroke();
    ctx.fillText(Math.round(v), area.x - 6, y);
  }
  // Etichette dell'asse X (inizio e fine, in minuti)
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillText(xMin.toFixed(0) + " min", area.x, altezza - 6);
  ctx.textAlign = "right";
  ctx.fillText(xMax.toFixed(1) + " min", area.x + area.w, altezza - 6);

  // Linea di riferimento tratteggiata (es. OEE 85% = "classe mondiale")
  if (o.riferimento) {
    const y = Y(o.riferimento.valore);
    ctx.strokeStyle = c.tenue;
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(area.x, y); ctx.lineTo(area.x + area.w, y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = c.tenue;
    ctx.textAlign = "right";
    ctx.fillText(t(o.riferimento.chiaveEtichetta), area.x + area.w, y - 4);
  }

  // La linea dei dati: 2 px, angoli arrotondati
  ctx.strokeStyle = c.accento;
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.beginPath();
  punti.forEach((p, i) => (i === 0 ? ctx.moveTo : ctx.lineTo).call(ctx, X(p.minuti), Y(valori[i])));
  ctx.stroke();

  // Mirino al passaggio del mouse: il punto più vicino, con il suo valore
  if (g.mouseX !== null && g.mouseX >= area.x) {
    let i = 0;
    punti.forEach((p, k) => { if (Math.abs(X(p.minuti) - g.mouseX) < Math.abs(X(punti[i].minuti) - g.mouseX)) i = k; });
    const px = X(punti[i].minuti), py = Y(valori[i]);
    ctx.strokeStyle = c.tenue;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(px, area.y); ctx.lineTo(px, area.y + area.h); ctx.stroke();
    // pallino con anello del colore di sfondo, così si stacca dalla linea
    ctx.fillStyle = c.accento;
    ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--card").trim();
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // etichetta con il valore, girata a sinistra se finirebbe fuori dal grafico
    const testo = `${punti[i].minuti.toFixed(1)} min · ${o.formato(valori[i])}`;
    const w = ctx.measureText(testo).width + 12;
    const bx = px + 10 + w > area.x + area.w ? px - 10 - w : px + 10;
    ctx.fillStyle = c.sfondo;
    ctx.strokeStyle = c.bordo;
    ctx.lineWidth = 1;
    ctx.fillRect(bx, area.y, w, 22);
    ctx.strokeRect(bx, area.y, w, 22);
    ctx.fillStyle = c.testo;
    ctx.textAlign = "left";
    ctx.fillText(testo, bx + 6, area.y + 15);
  }
}

function disegnaTuttiIGrafici() {
  grafici.forEach(disegnaGrafico);
}

// I due grafici del pannello KPI
creaGrafico("grafico-throughput", {
  valore: p => p.throughput,
  formato: v => Math.round(v) + " " + t("unita.pacchiOra")
});
creaGrafico("grafico-oee", {
  valore: p => p.oee * 100,
  formato: v => v.toFixed(1) + "%",
  max: 100,
  riferimento: { valore: 85, chiaveEtichetta: "kpi.classeMondiale" }
});
