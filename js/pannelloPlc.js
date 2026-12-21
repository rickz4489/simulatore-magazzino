// =========================================================
// PANNELLO PLC: mostra sullo schermo la tabella degli ingressi e
// delle uscite e il programma Ladder, in tempo reale.
// È solo una "finestra" sul PLC: legge plc.js e non cambia niente.
// =========================================================

let celleIO = [];       // celle della tabella da aggiornare: { area, segnale, riga, cella }
let chiaveLadder = "";  // ridisegniamo il Ladder solo quando cambia qualche contatto

function valoreSegnale(s, v) {
  if (s.tipo === "mm") return Math.round((v ?? 0) * 1000).toLocaleString(lingua) + " mm";
  if (s.tipo === "mms") return (v ?? 0) + " mm/s";
  if (s.tipo === "n") return String(v ?? 0);
  if (s.tipo === "pct") return (v ?? 0).toFixed(1) + " %";
  if (s.tipo === "num") return (v ?? 0).toFixed(s.cifre) + " " + s.unita;
  return v ? "1" : "0";
}

// Costruisce le due tabelle (all'avvio e quando cambia la lingua)
function costruisciPannelloPLC() {
  celleIO = [];
  for (const [id, segnali, area] of [["tab-ingressi", INGRESSI, "I"], ["tab-uscite", USCITE, "Q"]]) {
    const tabella = document.getElementById(id);
    tabella.replaceChildren();
    const intestazione = tabella.insertRow();
    for (const chiave of ["plc.indirizzo", "plc.tag", "plc.descrizione", "plc.valore"]) {
      const th = document.createElement("th");
      th.textContent = t(chiave);
      intestazione.append(th);
    }
    for (const s of segnali) {
      const riga = tabella.insertRow();
      for (const testo of [s.ind, s.tag, s.desc()]) riga.insertCell().textContent = testo;
      const cella = riga.insertCell();
      cella.className = "valore";
      celleIO.push({ area, segnale: s, riga, cella });
    }
  }
  chiaveLadder = "";
  aggiornaPannelloPLC();
}

// Aggiorna valori, contatori e Ladder (4 volte al secondo, da interfaccia.js)
function aggiornaPannelloPLC() {
  for (const c of celleIO) {
    const v = plc[c.area][c.segnale.tag];
    c.cella.textContent = valoreSegnale(c.segnale, v);
    c.riga.classList.toggle("acceso", !c.segnale.tipo && Boolean(v)); // bit a 1: riga evidenziata
  }
  scrivi("plc-cicli", plc.cicli.toLocaleString(lingua));
  scrivi("plc-durata", (plc.durataProgramma * 1000).toFixed(1) + " µs");
  scrivi("plc-inseguiti", plc.inseguiti.length);

  const chiave = lingua + LADDER.map(r => [...(r.serie ?? []), ...(r.rami ?? []).flat()].map(contattoChiuso).join("")).join("|");
  if (chiave === chiaveLadder) return;
  chiaveLadder = chiave;
  document.getElementById("ladder").innerHTML = LADDER.map((r, i) =>
    `<div class="rung"><p><b>${i + 1}</b> · ${notaRung(r)}</p>${svgRung(r)}</div>`).join("");
}

function notaRung(r) {
  const u = USCITE_DEVIATORI.find(u => u.tag === r.bobina);
  return t(r.nota).replace("{dev}", u ? u.dev + 1 : "").replace("{baia}", u ? t("baia." + u.baia.id) : "");
}

// ----- Disegno di un rung in SVG -----
// Le linee in cui "passa corrente" sono verdi: si parte dalla barra di sinistra (sempre alimentata)
// e la corrente attraversa un contatto solo se è chiuso.
const L_CONT = 96, Y_RIGA = 30, PASSO_RAMO = 54;

function svgRung(r) {
  const parti = [];
  const linea = (x1, y1, x2, y2, on) =>
    parti.push(`<line class="${on ? "on" : "off"}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`);
  // Disegna un contatto e restituisce se la corrente passa dopo di lui
  const contatto = (nome, x, y, prima) => {
    const neg = nome.startsWith("/"), tag = nome.replace("/", "");
    const chiuso = contattoChiuso(nome), dopo = prima && chiuso, cx = x + L_CONT / 2;
    linea(x, y, cx - 7, y, prima);
    linea(cx + 7, y, x + L_CONT, y, dopo);
    const cls = chiuso ? "contatto chiuso" : "contatto";
    parti.push(`<g class="${cls}"><line x1="${cx - 7}" y1="${y - 10}" x2="${cx - 7}" y2="${y + 10}"/>` +
      `<line x1="${cx + 7}" y1="${y - 10}" x2="${cx + 7}" y2="${y + 10}"/>` +
      (neg ? `<line x1="${cx - 9}" y1="${y + 10}" x2="${cx + 9}" y2="${y - 10}"/>` : "") + `</g>`,
      `<text x="${cx}" y="${y - 15}">${tag}</text><text class="ind" x="${cx}" y="${y + 23}">${INDIRIZZI[tag]}</text>`);
    return dopo;
  };

  let x = 8, corrente = true;
  for (const c of r.serie ?? []) { corrente = contatto(c, x, Y_RIGA, corrente); x += L_CONT; }
  let righe = 1;
  if (r.rami) {
    // Rami in parallelo: la corrente arriva a destra se passa da ALMENO un ramo
    righe = r.rami.length;
    const larghezza = Math.max(...r.rami.map(ramo => ramo.length)) * L_CONT;
    const yUltimo = Y_RIGA + (righe - 1) * PASSO_RAMO;
    const ingresso = corrente;
    let uscita = false;
    r.rami.forEach((ramo, i) => {
      const y = Y_RIGA + i * PASSO_RAMO;
      let c = ingresso, xx = x;
      for (const nome of ramo) { c = contatto(nome, xx, y, c); xx += L_CONT; }
      if (xx < x + larghezza) linea(xx, y, x + larghezza, y, c);
      uscita = uscita || c;
    });
    linea(x, Y_RIGA, x, yUltimo, ingresso);
    linea(x + larghezza, Y_RIGA, x + larghezza, yUltimo, uscita);
    x += larghezza;
    corrente = uscita;
  }
  // La bobina (uscita): ( )
  const xb = x + 40;
  linea(x, Y_RIGA, xb - 11, Y_RIGA, corrente);
  parti.push(`<g class="bobina${corrente ? " eccitata" : ""}"><circle cx="${xb}" cy="${Y_RIGA}" r="11"/></g>`,
    `<text x="${xb}" y="${Y_RIGA - 17}">${r.bobina}</text><text class="ind" x="${xb}" y="${Y_RIGA + 25}">${INDIRIZZI[r.bobina]}</text>`);
  const larghezzaTot = xb + 11 + 40;
  linea(xb + 11, Y_RIGA, larghezzaTot - 4, Y_RIGA, corrente);
  const altezza = Y_RIGA + (righe - 1) * PASSO_RAMO + 30;
  return `<svg viewBox="0 0 ${larghezzaTot} ${altezza}" width="${larghezzaTot}" height="${altezza}" role="img" aria-label="Rung ${r.bobina}">` +
    `<line class="barra" x1="2" y1="0" x2="2" y2="${altezza}"/><line class="barra" x1="${larghezzaTot - 2}" y1="0" x2="${larghezzaTot - 2}" y2="${altezza}"/>` +
    parti.join("") + `</svg>`;
}
