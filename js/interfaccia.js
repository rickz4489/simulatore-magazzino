// =========================================================
// INTERFACCIA: tema chiaro/scuro, lingua, slider, pannelli
// e il ciclo principale che fa girare PLC e impianto.
// =========================================================

// Legge una preferenza salvata nel browser; se non può (alcuni browser
// la bloccano per i file aperti col doppio clic) usa il valore predefinito.
function leggiPreferenza(nome, predefinito) {
  try { return localStorage.getItem(nome) || predefinito; } catch { return predefinito; }
}
function salvaPreferenza(nome, valore) {
  try { localStorage.setItem(nome, valore); } catch { /* non salvabile: pazienza, funziona lo stesso */ }
}

// ----- LINGUA -----
let lingua = leggiPreferenza("lingua", "it");
if (!TRADUZIONI[lingua]) lingua = "it"; // valore salvato strano? torna all'italiano

// Restituisce il testo tradotto di una chiave (es. t("stato.fermo") -> "Fermo")
function t(chiave) {
  return TRADUZIONI[lingua][chiave] ?? chiave;
}

function applicaLingua() {
  document.documentElement.lang = lingua;
  // Cerca tutti gli elementi con data-i18n e ci scrive il testo nella lingua giusta
  document.querySelectorAll("[data-i18n]").forEach(el => {
    el.textContent = t(el.dataset.i18n);
  });
  // Testi con formattazione (grassetto): vengono solo dal nostro traduzioni.js, quindi sono sicuri
  document.querySelectorAll("[data-i18n-html]").forEach(el => {
    el.innerHTML = t(el.dataset.i18nHtml);
  });
  document.title = t("titolo");
  // Il pulsante mostra la lingua in cui si PASSA cliccandolo
  document.getElementById("btn-lingua").textContent = lingua === "it" ? "EN" : "IT";
}

document.getElementById("btn-lingua").addEventListener("click", () => {
  lingua = lingua === "it" ? "en" : "it";
  salvaPreferenza("lingua", lingua);
  applicaLingua();
  // Le parti scritte dal programma vanno riscritte subito nella nuova lingua
  aggiornaPannelloStato();
  aggiornaRegistro(true);
  aggiornaPannelloGuasti(true);
  costruisciPannelloPLC();
  aggiornaPannelloPid();
  aggiornaPannelloSalute();
  aggiornaLaboratorio();
});

// ----- TEMA -----
let tema = leggiPreferenza("tema", "scuro");

function applicaTema() {
  // Il CSS legge l'attributo data-theme e cambia i colori
  document.documentElement.dataset.theme = tema;
  // Sole = "passa al chiaro", luna = "passa allo scuro"
  document.getElementById("btn-tema").textContent = tema === "scuro" ? "☀" : "☾";
}

document.getElementById("btn-tema").addEventListener("click", () => {
  tema = tema === "scuro" ? "chiaro" : "scuro";
  salvaPreferenza("tema", tema);
  applicaTema();
});

// ----- SLIDER -----
// Quando muovi lo slider, il numero accanto si aggiorna subito
const sliderVelocita = document.getElementById("slider-velocita");
const sliderFlusso = document.getElementById("slider-flusso");

// e il valore passa alla simulazione
sliderVelocita.addEventListener("input", () => {
  sim.velocita = Number(sliderVelocita.value);
  document.getElementById("val-velocita").textContent = sim.velocita.toFixed(1);
});
sliderFlusso.addEventListener("input", () => {
  sim.flusso = Number(sliderFlusso.value);
  document.getElementById("val-flusso").textContent = sim.flusso;
});

// ----- PANNELLO INFORMAZIONI (ultimo pacco e contatori) -----
const scrivi = (id, testo) => { document.getElementById(id).textContent = testo; };

function aggiornaPannelloInfo() {
  const p = sim.ultimoLetto;
  if (p) {
    scrivi("info-id", "#" + p.id);
    // Se lo scanner non ha letto il codice, la destinazione non la conosciamo
    scrivi("info-dest", p.esito !== "illeggibile" ? t("baia." + p.destinazioneVera) : "— (" + t("info.illeggibile") + ")");
    scrivi("info-peso", p.peso.toFixed(1) + " kg");
    scrivi("info-dim", `${p.lunghezza} × ${p.larghezza} cm`);
    const esito = document.getElementById("info-esito");
    esito.textContent = t("esito." + p.esito);
    esito.className = p.esito === "ok" ? "esito-ok" : "esito-ko";
  }
  scrivi("cnt-entrati", sim.contatori.entrati);
  scrivi("cnt-smistati", sim.contatori.smistati);
  scrivi("cnt-scarti", sim.contatori.scarti);
  scrivi("cnt-coda", sim.inCoda);
  scrivi("cnt-spediti", logistica.pacchiSpediti);
  scrivi("cnt-camion", logistica.camionPartiti);
  const sat = saturazioneMedia(), att = attesaMediaPallet();
  scrivi("cnt-saturazione", sat === null ? "—" : Math.round(sat * 100) + "%");
  scrivi("cnt-attesa", att === null ? "—" : Math.round(att) + " s");
}

// ----- PULSANTI DI COMANDO -----
// Ogni pulsante con data-comando="..." invia quel comando alla macchina a stati
const pulsantiComando = document.querySelectorAll("[data-comando]");
pulsantiComando.forEach(btn => btn.addEventListener("click", () => {
  comando(btn.dataset.comando);
  aggiornaPannelloStato(); // risposta immediata, senza aspettare il prossimo aggiornamento
}));

// ----- PANNELLO DELLA MACCHINA A STATI -----
function aggiornaPannelloStato() {
  const stato = macchina.stato;
  const livello = livelloStato(stato);

  // Spia in alto: testo e colore dello stato
  const spia = document.getElementById("spia-stato");
  spia.dataset.i18n = "stato." + stato;
  spia.textContent = t("stato." + stato);
  spia.className = "spia stato-" + livello + (stato === "emergenza" ? " lampeggia" : "");

  // Lista degli stati: evidenzia quello attivo
  document.querySelectorAll("#lista-stati li").forEach(li => {
    li.className = li.dataset.stato === stato ? "attivo liv-" + livello : "";
  });

  // Transizioni possibili da qui (comandate + automatiche)
  const voci = Object.entries(TRANSIZIONI[stato]).map(([cmd, a]) => `<b>${cmd}</b> → ${t("stato." + a)}`);
  for (const auto of TRANSIZIONI_AUTO[stato] ?? []) voci.push(`<i>${t(auto.evento)}</i> → ${t("stato." + auto.a)}`);
  document.getElementById("transizioni-possibili").innerHTML = voci.join(" · ");

  // Un pulsante è attivo solo se il suo comando è permesso nello stato attuale
  pulsantiComando.forEach(btn => {
    const cmd = btn.dataset.comando;
    btn.disabled = cmd === "SVUOTA" ? stato !== "manutenzione" : !prossimoStato(stato, cmd);
  });
  document.getElementById("btn-emergenza").classList.toggle("premuto", stato === "emergenza");
  const operatore = document.getElementById("btn-operatore");
  operatore.dataset.i18n = persone.tecnico.dentro ? "comandi.operatoreEsce" : "comandi.operatoreEntra";
  operatore.textContent = t(operatore.dataset.i18n);
}
document.getElementById("btn-operatore").addEventListener("click", () => { mandaTecnico(); aggiornaPannelloStato(); });

// ----- REGISTRO ALLARMI -----
// Trasforma un messaggio salvato (chiave + parametri) in testo nella lingua attuale
function formattaMessaggio(voce) {
  return t(voce.chiave).replace(/\{(\w+)\}/g, (_, nome) => {
    const v = voce.parametri[nome];
    if (nome === "baia") return t("baia." + v);
    if (nome === "da" || nome === "a") return t("stato." + v);
    if (nome === "causa" && (v === "auto" || v === "sicurezza")) return t("causa." + v);
    if (nome === "guasto") return t("guasto." + v);
    if (nome === "comp") return t("comp." + v);
    if (nome === "scenario") return t("scenario." + v);
    return v;
  });
}

// ----- GUASTI RILEVATI -----
// Ridisegna la lista solo quando cambia qualcosa (altrimenti un clic su "Ripara"
// potrebbe finire su un pulsante appena sostituito)
let chiaveGuastiMostrata = "";
function aggiornaPannelloGuasti(forza = false) {
  const inManutenzione = macchina.stato === "manutenzione";
  const chiave = [...guasti.rilevati].join(",") + "|" + inManutenzione + "|" +
    Object.entries(guasti.lavori).map(([k, l]) => k + Math.ceil(l.resta)).join(",");
  if (!forza && chiave === chiaveGuastiMostrata) return;
  chiaveGuastiMostrata = chiave;

  const lista = document.getElementById("lista-guasti");
  lista.replaceChildren();
  if (guasti.rilevati.size === 0) {
    const li = document.createElement("li");
    li.className = "nessuno";
    li.textContent = t("guasti.nessuno");
    lista.append(li);
    return;
  }
  for (const tipo of guasti.rilevati) {
    const li = document.createElement("li");
    const nome = document.createElement("span");
    nome.className = "guasto";
    nome.textContent = "⚠ " + t("guasto." + tipo) +
      (tipo === "sensore" && guasti.sensore !== null ? " (" + FOTOCELLULE[guasti.sensore].nome + ")" : "");
    const btn = document.createElement("button");
    btn.className = "btn-ripara";
    const lavoro = guasti.lavori[tipo];
    btn.textContent = lavoro ? t("salute.inCorso").replace("{s}", Math.ceil(lavoro.resta)) : t("guasti.ripara");
    btn.disabled = !inManutenzione || !!lavoro; // si ripara solo a macchina ferma in sicurezza
    btn.addEventListener("click", () => { ripara(tipo); aggiornaPannelloGuasti(true); aggiornaRegistro(); });
    li.append(nome, btn);
    lista.append(li);
  }
  if (!inManutenzione) {
    const nota = document.createElement("li");
    nota.className = "nota";
    nota.textContent = t("guasti.nota");
    lista.append(nota);
  }
}

// ----- SALUTE DELLA MACCHINA (manutenzione predittiva, logica in js/guasti.js) -----
const LIVELLO_CSS = { ok: "ok", attenzione: "attenzione", intervento: "allarme", guasto: "allarme" };
function costruisciPannelloSalute() {
  const corpo = document.getElementById("salute-componenti");
  for (const tipo of TIPI_GUASTO) {
    const riga = document.createElement("div");
    riga.className = "salute-riga";
    riga.dataset.tipo = tipo;
    riga.innerHTML = `<div class="salute-nome"><b data-comp></b><span class="tenue" data-misura></span></div>
      <div class="salute-barra"><span data-barra></span></div>
      <div class="salute-valore"><span data-valore></span> <span class="salute-badge" data-livello></span></div>
      <div class="salute-previsione tenue" data-previsione></div>
      <button class="btn-ripara" data-sostituisci></button>`;
    riga.querySelector("[data-sostituisci]").addEventListener("click", () => { sostituisci(tipo); aggiornaPannelloSalute(); aggiornaRegistro(); });
    corpo.append(riga);
  }
  document.getElementById("strategia").addEventListener("change", e => { guasti.strategia = e.target.value; });
  aggiornaPannelloSalute();
}
function aggiornaPannelloSalute() {
  for (const riga of document.querySelectorAll(".salute-riga")) {
    const tipo = riga.dataset.tipo, c = COMPONENTI[tipo], s = statoComponente(tipo), lavoro = guasti.lavori[tipo];
    riga.querySelector("[data-comp]").textContent = t("comp." + tipo);
    riga.querySelector("[data-misura]").textContent = t("misura." + tipo);
    riga.querySelector("[data-valore]").textContent = s.valore.toFixed(c.cifre) + " " + c.unita;
    const barra = riga.querySelector("[data-barra]");
    barra.style.width = (s.salute * 100).toFixed(0) + "%";
    barra.className = "liv-" + LIVELLO_CSS[s.livello];
    const badge = riga.querySelector("[data-livello]");
    badge.textContent = t("salute." + s.livello);
    badge.className = "salute-badge liv-" + LIVELLO_CSS[s.livello];
    riga.querySelector("[data-previsione]").textContent =
      s.livello === "guasto" ? t("salute.rotto") :
      s.restano !== null ? t("salute.restano").replace("{min}", Math.max(1, Math.round(s.restano / 60))) :
      s.livello === "ok" ? "" : t("salute.calcolo");
    const btn = riga.querySelector("[data-sostituisci]");
    btn.textContent = lavoro ? t("salute.inCorso").replace("{s}", Math.ceil(lavoro.resta)) : t("salute.sostituisci");
    btn.disabled = macchina.stato !== "manutenzione" || !!lavoro || s.livello === "guasto";
  }
  document.getElementById("salute-temp").textContent = sensoriSalute.temperatura.toFixed(1) + " °C";
  document.getElementById("salute-ore").textContent = (monitor.oreLavoro / 60).toFixed(1) + " min";
}

// ----- SCENARI -----
// Ogni scenario imposta flusso, velocità e frequenza dei guasti (MTBF)
const SCENARI = {
  normale:     { flusso: 20, velocita: 1.0, mtbf: 900 },
  blackfriday: { flusso: 55, velocita: 1.6, mtbf: 900 },
  guasto:      { flusso: 25, velocita: 1.0, mtbf: 120, guastoSubito: true }
};

document.getElementById("modo-camion").addEventListener("change", e => impostaModoCamion(e.target.value));
document.getElementById("scenario").addEventListener("change", e => {
  const nome = e.target.value;
  const s = SCENARI[nome];
  sliderFlusso.value = s.flusso;
  sliderVelocita.value = s.velocita;
  // Facciamo finta che l'utente abbia mosso gli slider: così si aggiornano numeri e simulazione
  sliderFlusso.dispatchEvent(new Event("input"));
  sliderVelocita.dispatchEvent(new Event("input"));
  guasti.mtbf = s.mtbf;
  azzeraKPI(); // ogni scenario ha la sua misura, che parte da zero
  disegnaTuttiIGrafici();
  // "Guasto critico": un guasto c'è già. Premi START e la diagnostica lo scoprirà
  if (s.guastoSubito) provocaGuasto(TIPI_GUASTO[Math.floor(Math.random() * TIPI_GUASTO.length)]);
  registra("info", "msg.scenario", { scenario: nome });
  aggiornaRegistro();
});

let versioneRegistroMostrata = -1;
function aggiornaRegistro(forza = false) {
  if (!forza && versioneRegistroMostrata === macchina.versioneRegistro) return; // niente di nuovo
  versioneRegistroMostrata = macchina.versioneRegistro;
  const lista = document.getElementById("registro-allarmi");
  lista.replaceChildren();
  if (macchina.registro.length === 0) {
    const li = document.createElement("li");
    li.className = "vuoto";
    li.textContent = t("allarmi.vuoto");
    lista.append(li);
    return;
  }
  for (const voce of macchina.registro) {
    const li = document.createElement("li");
    li.className = "liv-" + voce.livello;
    const ora = document.createElement("time");
    ora.textContent = voce.ora.toLocaleTimeString(lingua === "it" ? "it-IT" : "en-GB");
    li.append(ora, formattaMessaggio(voce));
    lista.append(li);
  }
}

// ----- KPI -----
const percentuale = (x, cifre = 1) => (x * 100).toFixed(cifre);

function aggiornaPannelloKPI() {
  const v = kpi.valori;
  if (!v) return; // non ancora avviato: restano i trattini
  scrivi("kpi-throughput", Math.round(v.throughput));
  scrivi("kpi-errori", percentuale(v.percErrori, 2));
  scrivi("kpi-scarti", percentuale(v.percScarti));
  const min = Math.floor(v.fermoNonProgrammato / 60), sec = Math.floor(v.fermoNonProgrammato % 60);
  scrivi("kpi-fermo", `${min}:${String(sec).padStart(2, "0")}`);
  scrivi("kpi-oee", percentuale(v.oee) + "%");
  scrivi("kpi-a", percentuale(v.disponibilita) + "%");
  scrivi("kpi-p", percentuale(v.prestazione) + "%");
  scrivi("kpi-q", percentuale(v.qualita) + "%");
  // Giudizio con simbolo + parola + colore (mai solo il colore: chi non distingue i colori capisce lo stesso)
  const [classe, chiave] = v.oee >= 0.85 ? ["ok", "kpi.ottimo"] : v.oee >= 0.6 ? ["attenzione", "kpi.medio"] : ["allarme", "kpi.basso"];
  const giudizio = document.getElementById("kpi-giudizio");
  giudizio.textContent = { ok: "▲ ", attenzione: "■ ", allarme: "▼ " }[classe] + t(chiave);
  giudizio.className = "liv-" + classe;
}

document.getElementById("btn-csv").addEventListener("click", scaricaCSV);

// ----- CICLO PRINCIPALE -----
// requestAnimationFrame chiede al browser di richiamare "ciclo" al prossimo
// fotogramma (circa 60 volte al secondo). A ogni giro: aggiorna e disegna.
let ultimoIstante = performance.now();
let timerPannello = 0;
let tempoDaSimulare = 0; // secondi accumulati, da consumare a passi di 10 ms

function ciclo(adesso) {
  // Mentre girano gli esperimenti (js/laboratorio.js) l'impianto sullo schermo è in pausa
  if (laboratorio.inCorso) {
    ultimoIstante = adesso;
    requestAnimationFrame(ciclo);
    return;
  }
  // dt = secondi passati dall'ultimo fotogramma. Massimo 0.1 s: se la scheda
  // era nascosta, evitiamo che i pacchi "teletrasportino" in avanti.
  const dt = Math.min(0.1, (adesso - ultimoIstante) / 1000);
  ultimoIstante = adesso;

  // Il PLC lavora a cicli fissi di 10 ms, mentre lo schermo va a circa 16 ms per fotogramma:
  // a ogni fotogramma facciamo tutti i cicli PLC che "ci stanno" nel tempo passato
  tempoDaSimulare += dt;
  while (tempoDaSimulare >= PLC_CICLO) {
    cicloPLC();                      // 1. il PLC legge i sensori, decide e comanda gli attuatori
    aggiornaSimulazione(PLC_CICLO);  // 2. l'impianto si muove di conseguenza
    muoviPersone(PLC_CICLO);         //    e anche le persone e il carrello elevatore
    tempoDaSimulare -= PLC_CICLO;
  }
  aggiornaKPI(dt);          // 3. misuriamo come sta andando
  disegnaImpianto();        // 4. lo mostriamo
  disegnaGraficoPid();      //    il grafico della velocità si muove fluido

  // Il testo dei pannelli non serve aggiornarlo 60 volte al secondo: 4 bastano
  timerPannello -= dt;
  if (timerPannello <= 0) {
    aggiornaPannelloInfo();
    aggiornaPannelloStato();
    aggiornaRegistro();
    aggiornaPannelloGuasti();
    aggiornaPannelloKPI();
    disegnaTuttiIGrafici();
    aggiornaPannelloPLC();
    aggiornaPannelloPid();
    aggiornaPannelloSalute();
    timerPannello = 0.25;
  }

  requestAnimationFrame(ciclo);
}

// ----- AVVIO DELLA PAGINA -----
applicaTema();
applicaLingua();
// Il browser a volte ricorda la posizione degli slider dopo un ricaricamento: allineiamo la simulazione
sliderVelocita.dispatchEvent(new Event("input"));
sliderFlusso.dispatchEvent(new Event("input"));
aggiornaPannelloStato(); // così i pulsanti sono giusti fin dal primo istante
aggiornaPannelloGuasti();
costruisciPannelloPLC();
costruisciPannelloPid();
costruisciPannelloSalute();
costruisciLaboratorio();
requestAnimationFrame(ciclo);
