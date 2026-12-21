// =========================================================
// PANNELLO PID: velocità voluta e misurata del nastro, tarature del regolatore,
// prova al gradino con le sue misure. Il regolatore vero è in plc.js (regolaVelocita).
// =========================================================

const graficoPid = { canvas: document.getElementById("grafico-pid"), mouseX: null };
const fmt = (v, cifre, unita) => v === null || v === undefined || !isFinite(v) ? "—" : v.toFixed(cifre) + unita;

function costruisciPannelloPid() {
  // Slider di Kp, Ki, Kd: scrivono direttamente nel regolatore del PLC
  for (const k of ["kp", "ki", "kd"]) {
    const s = document.getElementById("pid-" + k);
    s.value = pid[k];
    document.getElementById("val-" + k).textContent = pid[k].toFixed(2);
    s.oninput = () => {
      pid[k] = Number(s.value);
      document.getElementById("val-" + k).textContent = pid[k].toFixed(2);
    };
  }
  const chiuso = document.getElementById("pid-chiuso");
  chiuso.checked = pid.anelloChiuso;
  chiuso.onchange = () => { pid.anelloChiuso = chiuso.checked; pid.integrale = 0; };
  document.getElementById("pid-default").onclick = () => { Object.assign(pid, PID_DEFAULT); costruisciPannelloPid(); };
  // Gradino: cambia di colpo la velocità voluta di 0,4 m/s (in su, o in giù se è già alta)
  document.getElementById("pid-gradino").onclick = () => {
    if (macchina.stato !== "marcia") { graficoPid.avviso = true; aggiornaPannelloPid(); return; }
    graficoPid.avviso = false;
    const slider = document.getElementById("slider-velocita");
    slider.value = (sim.velocita <= 1.6 ? sim.velocita + 0.4 : sim.velocita - 0.4).toFixed(1);
    slider.dispatchEvent(new Event("input"));
  };
  graficoPid.canvas.onpointermove = e => { graficoPid.mouseX = e.clientX - graficoPid.canvas.getBoundingClientRect().left; };
  graficoPid.canvas.onpointerleave = () => { graficoPid.mouseX = null; };
}

function aggiornaPannelloPid() {
  const ultimo = pid.storico[pid.storico.length - 1];
  const scrivi = (id, testo) => { document.getElementById(id).textContent = testo; };
  scrivi("pid-sp", fmt(ultimo?.sp, 2, " m/s"));
  scrivi("pid-pv", fmt(ultimo?.pv, 2, " m/s"));
  scrivi("pid-u", fmt(ultimo ? ultimo.u * 100 : null, 0, " %"));
  scrivi("pid-massa", fmt(sim.massaSulNastro, 0, " kg"));
  const r = rispostaGradino();
  if (graficoPid.avviso && macchina.stato !== "marcia") scrivi("pid-gradino-info", t("pid.avvia"));
  else scrivi("pid-gradino-info", r ? `${r.da.toFixed(1)} → ${r.a.toFixed(1)} m/s` : t("pid.nessunGradino"));
  scrivi("pid-salita", fmt(r?.salita, 2, " s"));
  scrivi("pid-sovra", r ? fmt(r.sovraelongazione, 1, " %") : "—");
  scrivi("pid-assest", r ? (r.assestamento === null ? t("pid.inCorso") : fmt(r.assestamento, 2, " s")) : "—");
  scrivi("pid-errore", r ? (r.errore === null ? t("pid.inCorso") : fmt(r.errore, 3, " m/s")) : "—");
}

// Grafico: ultimi 30 s. Velocità voluta tratteggiata, misurata continua; una sola scala (m/s).
function disegnaGraficoPid() {
  const canvas = graficoPid.canvas;
  const larghezza = canvas.clientWidth, altezza = canvas.clientHeight;
  if (larghezza === 0) return;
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
  const area = { x: 40, y: 10, w: larghezza - 50, h: altezza - 34 };
  const punti = pid.storico;
  const adesso = punti.length ? punti[punti.length - 1].t : 0;
  const max = Math.max(0.5, Math.ceil(Math.max(...punti.map(p => Math.max(p.sp, p.pv)), 0) * 1.15 / 0.5) * 0.5);
  const X = t => area.x + (1 - (adesso - t) / PID_STORICO) * area.w;
  const Y = v => area.y + area.h - v / max * area.h;

  // Griglia e assi, discreti
  ctx.strokeStyle = c.bordo;
  ctx.fillStyle = c.tenue;
  ctx.lineWidth = 1;
  ctx.textAlign = "right";
  const passo = max <= 1 ? 0.25 : 0.5;
  for (let v = 0; v <= max + 1e-9; v += passo) {
    ctx.beginPath(); ctx.moveTo(area.x, Y(v)); ctx.lineTo(area.x + area.w, Y(v)); ctx.stroke();
    ctx.fillText(v.toFixed(passo < 0.5 ? 2 : 1), area.x - 6, Y(v) + 4);
  }
  ctx.textAlign = "center";
  for (let s = 0; s <= PID_STORICO; s += 5) ctx.fillText(s ? `−${s} s` : t("pid.ora"), area.x + area.w - s / PID_STORICO * area.w, altezza - 8);
  if (punti.length < 2) {
    ctx.fillText(t("pid.attesa"), larghezza / 2, altezza / 2);
    return;
  }
  const linea = (valore, colore, spessore, tratteggio) => {
    ctx.strokeStyle = colore;
    ctx.lineWidth = spessore;
    ctx.setLineDash(tratteggio);
    ctx.beginPath();
    punti.forEach((p, i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, X(p.t), Y(valore(p))));
    ctx.stroke();
    ctx.setLineDash([]);
  };
  linea(p => p.sp, c.tenue, 1.5, [5, 4]);  // voluta
  linea(p => p.pv, c.accento, 2, []);       // misurata

  // Passando col mouse: linea verticale e valori di quell'istante
  if (graficoPid.mouseX !== null && graficoPid.mouseX >= area.x) {
    const tMouse = adesso - (1 - (graficoPid.mouseX - area.x) / area.w) * PID_STORICO;
    const p = punti.reduce((a, b) => Math.abs(b.t - tMouse) < Math.abs(a.t - tMouse) ? b : a);
    const px = X(p.t);
    ctx.strokeStyle = c.tenue; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(px, area.y); ctx.lineTo(px, area.y + area.h); ctx.stroke();
    for (const [v, col] of [[p.sp, c.tenue], [p.pv, c.accento]]) {
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(px, Y(v), 4, 0, 2 * Math.PI); ctx.fill();
    }
    const righe = [`${(p.t - adesso).toFixed(1)} s`, `${t("pid.sp")}: ${p.sp.toFixed(2)} m/s`,
      `${t("pid.pv")}: ${p.pv.toFixed(2)} m/s`, `${t("pid.u")}: ${(p.u * 100).toFixed(0)} %`];
    const w = Math.max(...righe.map(r => ctx.measureText(r).width)) + 12;
    const bx = px + 10 + w > area.x + area.w ? px - 10 - w : px + 10;
    ctx.fillStyle = c.sfondo; ctx.strokeStyle = c.bordo;
    ctx.fillRect(bx, area.y, w, righe.length * 15 + 8);
    ctx.strokeRect(bx, area.y, w, righe.length * 15 + 8);
    ctx.fillStyle = c.testo; ctx.textAlign = "left";
    righe.forEach((r, i) => ctx.fillText(r, bx + 6, area.y + 16 + i * 15));
  }
}
