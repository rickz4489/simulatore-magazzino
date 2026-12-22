# Simulatore Magazzino Automatico

Simulatore web in 3D di un centro di smistamento pacchi, come quelli dei corrieri. Comprende:

- sensori, attuatori e macchina a stati;
- guasti con diagnostica;
- KPI e OEE.

Funziona nel browser, senza installare niente.

**▶ Prova la demo:** https://riccardosentino564-boop.github.io/simulatore-magazzino/

**📄 Report tecnico (PDF):** [report-tecnico.pdf](report-tecnico.pdf): architettura, collaudo ed esperimenti sul collo di bottiglia.

**🎬 Video demo (45 s, solo scritte):** clicca l'immagine per guardarlo.

[![Video demo: clicca per guardarlo](immagini/copertina-video.jpg)](https://riccardosentino564-boop.github.io/simulatore-magazzino/video/demo-45s.mp4)

![Impianto in marcia, tema scuro](immagini/panoramica-tema-scuro.png)

---

## Cosa fa

| | |
|---|---|
| **Impianto** | Nastro trasportatore, scanner di codici a barre, 6 fotocellule, 3 deviatori a spinta e 6 baie: Nord, Sud, Centro, Isole, Estero, Scarti. |
| **Pacchi casuali** | Ogni pacco ha destinazione, peso e dimensioni. Se il codice è illeggibile, il pacco pesa più di 30 kg o è danneggiato, va negli Scarti. Quando il nastro è pieno, i pacchi aspettano in coda. |
| **PLC simulato** | Tutta la logica gira in un PLC con ciclo di scansione di 10 ms. Il pannello mostra in tempo reale la tabella degli ingressi e delle uscite (indirizzi `%I`, `%Q`) e il programma **Ladder**, con la corrente in verde. |
| **Manutenzione predittiva** | I pezzi si consumano e prima di rompersi danno segnali (vibrazione, qualità di lettura, segnale delle fotocellule). Il PLC li confronta con due soglie e prevede il guasto con una linea di tendenza. Tre strategie a confronto: manuale, correttiva, predittiva. In un'ora simulata la predittiva ha 0 guasti e smista il 20% di pacchi in più. |
| **Laboratorio di esperimenti** | Fa girare l'impianto per ore simulate in pochi secondi (più di 1000 volte più veloce del tempo vero), cambiando una cosa alla volta: flusso, magazzinieri, velocità del nastro, strategia di manutenzione, tipo di camion. Ogni prova riparte vuota e usa gli stessi numeri casuali (seme fisso), così il confronto è giusto. Misura quanto è satura ogni risorsa e indica il **collo di bottiglia**. Grafico, tabella ed export CSV. |
| **Motore e PID** | Il nastro ha inerzia e i pacchi lo frenano. Un regolatore PID nel PLC tiene la velocità misurata dall'encoder uguale a quella voluta. Il pannello mostra il grafico voluta/misurata, permette di cambiare Kp, Ki, Kd e misura la risposta al gradino (salita, sovraelongazione, assestamento, errore a regime). |
| **Macchina a stati** | 6 stati: Fermo, Avvio, In marcia, Allarme, Emergenza, Manutenzione. Una tabella dice quali comandi sono permessi in ogni stato. |
| **Baie piene** | Il sistema reagisce per gradi: all'80% rallenta il nastro, al 100% manda i pacchi agli scarti (trabocco), e si ferma in allarme solo se si riempie anche la baia scarti. |
| **Guasti** | Fotocellula bloccata, nastro inceppato, scanner che non legge. Il sistema li **deduce dai sensori**, e l'operatore li ripara in Manutenzione. |
| **Pannello operatore (HMI)** | Pulsanti START, STOP, RESET ed EMERGENZA; regolazione di velocità e flusso; 3 scenari; registro allarmi. |
| **KPI** | Throughput, % errori, % scarti, tempo di fermo e OEE (Disponibilità × Prestazione × Qualità). Due grafici nel tempo ed export del report in CSV per Excel. |
| **Persone e logistica** | 3 magazzinieri animati portano i pacchi dalle baie ai pallet di ogni destinazione; un carrello elevatore carica i pallet pieni sui camion della loro linea; i camion pieni partono e ne arrivano di nuovi. Il carrello frena se ha una persona davanti. |
| **Sicurezza** | Area protetta sorvegliata da uno scanner laser (ingresso `%I0.5`): se un tecnico entra, il PLC ferma il motore; si riparte solo quando è uscito, con RESET e poi START. |
| **Vista 3D** | L'impianto sta dentro un capannone completo: struttura in acciaio, tetto con lucernari, scaffalature porta-pallet, 3 baie di carico con camion, corsie pedonali e ufficio. Telecamera libera (ruota, zoom, sposta) e 4 viste pronte, compresa "Capannone". Texture reali, e una torretta luminosa con i colori della norma IEC 60204-1. |
| **Accessibile ovunque** | Tema scuro "sala controllo" e tema chiaro; italiano e inglese; funziona su computer e telefono. |

Dentro il sito c'è anche la sezione **"Come funziona"**, che spiega i concetti a chi non è del settore.

<p>
  <img src="immagini/emergenza.png" alt="Emergenza: bordo rosso, cartello e pulsante RESET" width="49%">
  <img src="immagini/tema-chiaro.png" alt="Tema chiaro" width="49%">
</p>

![KPI, grafici e sezione Come funziona](immagini/kpi-e-come-funziona.png)

<img src="immagini/telefono.png" alt="Versione per telefono" width="260">

---

## Concetti di automazione dimostrati

- **Sensori e attuatori.** I sensori sono le fotocellule, lo scanner e l'encoder; gli attuatori sono il motore e i deviatori. In mezzo c'è il controllo, che legge i sensori e comanda gli attuatori.
- **PLC e ciclo di scansione.** Il controllo vede solo gli ingressi (sensori, pulsanti) e comanda solo le uscite (motore, deviatori, spie): legge, esegue, scrive, 100 volte al secondo.
- **Tracking a encoder.** Quando lo scanner legge un pacco, il PLC si annota la posizione del nastro; quando il nastro è avanzato della distanza scanner → deviatore, accende il deviatore giusto.
- **Ladder.** Le uscite sono decise da un programma a contatti, con interblocco tra i due lati di un deviatore e un contatto di emergenza in serie al motore.
- **Macchina a stati come in un PLC.** L'emergenza è raggiungibile da ogni stato. Dopo un'emergenza la macchina non riparte mai da sola: servono RESET e poi START.
- **Fail-safe.** Un pacco che nessuno devia finisce negli Scarti, mai in una baia sbagliata.
- **Isteresi.** L'avviso "baia quasi piena" si accende all'80% ma si spegne solo sotto il 70%, così non si accende e si spegne di continuo.
- **Diagnostica per plausibilità.** Il sistema confronta segnali che dovrebbero essere coerenti:
  - motore acceso ma encoder fermo → nastro inceppato;
  - fotocellula occupata per 2 m di nastro, quando il pacco più lungo è 0,9 m → sensore bloccato.
- **Lockout.** Si ripara solo in Manutenzione, con l'impianto fermo in sicurezza.
- **OEE.** Scomposto nelle sue tre parti, dice *dove* intervenire. Con il Black Friday cala la Qualità, perché i pacchi in trabocco finiscono negli scarti; con guasti frequenti cala la Disponibilità.
- **Gemello digitale.** La logica è separata dalla grafica, come un PLC è separato dal suo pannello operatore.

## Come si usa

1. Apri il sito (oppure fai doppio clic su `index.html`) e premi **START**.
2. Trascina sulla vista 3D per girare attorno all'impianto. La rotella fa lo zoom; il tasto destro (o Maiusc) sposta la vista.
3. Cambia **velocità**, **flusso** e **scenario**, e guarda come cambiano i KPI.
4. Prova **EMERGENZA** e poi **RESET**. Quando compare un guasto: **MANUTENZIONE** → **Ripara** → **RESET**.
5. Premi **Esporta report CSV** per scaricare i dati.
6. Nel **Laboratorio** scegli cosa cambiare e premi **Avvia gli esperimenti**: in circa mezzo minuto vedi quale configurazione smista di più e dov'è il collo di bottiglia.

## Struttura del codice

```
index.html            la pagina
css/stile.css         grafica, temi chiaro/scuro, versione telefono
js/traduzioni.js      testi in italiano e inglese
js/simulazione.js     nastro, pacchi, scanner, fotocellule, deviatori, baie (la fisica)
js/plc.js             il PLC: tabella I/O, ciclo di scansione, tracking, programma Ladder
js/pannelloPlc.js     tabella I/O e schema Ladder sullo schermo
js/guasti.js          usura, guasti, diagnostica e manutenzione predittiva
js/statoMacchina.js   macchina a stati, allarmi, gestione baie piene
js/kpi.js             calcolo di KPI e OEE, export CSV
js/laboratorio.js     esperimenti in serie, numeri casuali con seme, collo di bottiglia
js/disegno.js         scena 3D con Three.js (la "vista")
js/fabbrica.js        il capannone attorno all'impianto (solo grafica)
js/pannelloPid.js     pannello del regolatore PID: grafico e tarature
js/persone.js         magazzinieri, carrello elevatore, camion, area protetta
js/modelli.js         i personaggi 3D, incorporati nel file
js/grafici.js         grafici disegnati da zero su canvas
js/interfaccia.js     pulsanti, pannelli e ciclo principale
js/texture.js         foto dei materiali, incorporate nel file
lib/                  Three.js e i crediti delle texture
immagini/             screenshot di questo README
video/                video demo da 45 secondi
```

Il codice è commentato in italiano. Il ciclo principale (in `interfaccia.js`) fa sempre quattro passi:

1. il PLC fa i suoi cicli da 10 ms (legge i sensori, decide, comanda gli attuatori);
2. dopo ogni ciclo l'impianto si muove;
3. si misurano i KPI;
4. si disegna.

## Tecnologie

- HTML, CSS e JavaScript, **senza server e senza strumenti di build**: si apre anche con un doppio clic.
- [Three.js](https://threejs.org) r159 per il 3D (licenza MIT, inclusa in `lib/`), con il suo `GLTFLoader` per leggere i modelli.
- Personaggi animati "Mini Characters" di [Kenney](https://kenney.nl) (licenza CC0). Crediti in `lib/CREDITI-MODELLI.txt`.
- Logica, simulazione e grafici sono scritti da zero.

## Cosa ho imparato

- Pensare un impianto in termini di **sensori → logica → attuatori**, e che il controllo non "vede" l'impianto: conosce solo i suoi ingressi.
- Scrivere la logica come una **tabella di stati e transizioni**, prevedibile e facile da verificare.
- Collaudare con un **test di durata**: 40 ore simulate (normale, Black Friday, guasti, casi estremi, comandi casuali) controllando a ogni secondo regole che devono essere sempre vere (nessun pacco perso, baie entro la capienza, nessuno nell'area protetta col nastro in moto, nessun mezzo bloccato).
- Che un guasto non si "vede": si **deduce** confrontando segnali. Che le soglie vanno scelte con un margine, per non dare falsi allarmi.
- Che un solo numero (l'OEE) va **scomposto** per capire cosa migliorare.
- Che per migliorare un impianto bisogna trovare il **collo di bottiglia**: a 60 pacchi/min il limite era il nastro, e alzarlo da 1,0 a 1,4 m/s bastava; un quarto magazziniere invece non cambiava niente.
- Che separare modello e vista permette di rifare tutta la grafica, dal 2D al 3D, senza toccare la logica.

## Limiti e sviluppi futuri

- È una simulazione: i pacchi sono casuali, e l'OEE è una versione semplificata.
- Il PLC è simulato in JavaScript: ciclo di scansione, tabella I/O e Ladder funzionano come in un PLC industriale, ma non è programmato con TIA Portal o CODESYS.
- La sicurezza è solo logica (un contatto in serie al motore nel Ladder). In un impianto vero servono un PLC di sicurezza e circuiti a doppio canale secondo la norma ISO 13849.
- La manutenzione predittiva usa soglie e una linea di tendenza: non stima i falsi allarmi.
- Per un vero gemello digitale servirebbero dati reali, per esempio da un PLC tramite OPC UA.
- Idee per il futuro: più linee in parallelo, svuotamento delle baie con carrelli, manutenzione preventiva basata sui dati.

## Crediti

- **Three.js**: © three.js authors, licenza MIT (`lib/LICENSE-three.txt`).
- **Texture**: licenza CC0 (pubblico dominio).
  - Da [Poly Haven](https://polyhaven.com): "Hangar Concrete Floor" di Dimitrios Savva, "Blue Metal Plate" di Rob Tuytel, "Corrugated Iron 02" di Jenelle van Heerden e Sergej Majboroda.
  - Da [ambientCG](https://ambientcg.com): "Cardboard 004".
  - Dettagli in `lib/CREDITI-TEXTURE.txt`.

## Uso dell'intelligenza artificiale

Progetto ideato e guidato da **Riccardo Sentino**, sviluppato con l'aiuto di **Claude Code** (IA di Anthropic).

Io ho:
- scelto l'argomento e i requisiti (6 baie, guasti, scenari, KPI, grafica 3D);
- preso le decisioni a ogni passo;
- guidato lo sviluppo una fase alla volta;
- provato il risultato di ogni fase.

Il codice è stato scritto insieme all'IA e commentato in italiano, così da poterlo leggere e spiegare riga per riga.

---

### In English

A 3D web simulator of an automated parcel-sorting center ([45-second demo video, Italian captions](https://riccardosentino564-boop.github.io/simulatore-magazzino/video/demo-45s.mp4)). It covers:

- conveyor, barcode scanner, photocells and pusher diverters, with 6 bays;
- a simulated PLC (10 ms scan cycle, I/O table, encoder tracking, live Ladder diagram) running a state machine;
- a dynamic belt-motor model with a PID speed controller and step-response analysis;
- predictive maintenance: wear, health sensors, threshold alerts and trend-based failure prediction, with a corrective vs predictive comparison;
- sensor-based fault diagnostics;
- an operator HMI with a 3D view of the whole warehouse building;
- animated workers, a forklift and trucks that carry parcels from the bays to the loading docks, plus a safety laser scanner that stops the plant when a person enters the protected area;
- KPIs with OEE and CSV export;
- an experiment lab that runs hours of simulated work in seconds (fixed random seed, one change at a time) and finds the bottleneck. Results are in the [technical report (PDF, Italian)](report-tecnico.pdf).

It runs in the browser with plain HTML/CSS/JavaScript and Three.js, and is available in Italian and English with dark and light themes. It was conceived and guided by me and developed with the help of Claude Code (AI).
