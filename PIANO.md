# Stage — Previsualizzatore di movimenti camera per MiniMax H3

Applicazione browser (PC + Mac) per costruire movimenti di camera su una scena 3D con manichino,
ed esportarli come **video guida MP4** + **prompt testuale** da usare in MiniMax H3.

---

## Stato delle fasi

Versione attuale: **v0.10.0** (vedi [CHANGELOG.md](CHANGELOG.md)).

| Fase | Descrizione | Stato |
|------|-------------|-------|
| 0 | Prova di fattibilità con H3 (stile del video guida) | ✅ Completata |
| 1 | Scena, primitive, viste, camera rig | ✅ Completata |
| 2 | Timeline, keyframe, easing, preset | ✅ Completata |
| 3 | Camera a mano e overlay | ✅ Completata |
| 4 | Export MP4, prompt testuale, progetto JSON | ✅ Completata |
| — | Interfaccia IT/EN, pubblicazione GitHub, soggetto nel video guida | ✅ Completata (v0.5.0) |
| 5 | Fondamenta e interfaccia: annulla/ripeti, test, pannello destro, misure camera e soggetto | ✅ Completata (v0.6.0) |
| 6 | Import di scene da Blender (GLB) | ✅ Completata (v0.7.0) |
| 7 | Prompt per Ref2VA (accanto all'originale) | ✅ Completata (v0.8.0) |
| 8 | Soggetto in movimento e target agganciato al soggetto | ✅ Completata (8a in v0.9.0, 8b testata in H3 il 2026-12-10) |
| 9 | Spline sui percorsi di camera e oggetti, interpolazione dal keyframe | ⏳ Da iniziare |
| 10 | Strumenti: export immagini, legenda tasti, scorciatoie solidi, libreria movimenti | ⏳ Da iniziare |
| 11 | Più personaggi e pose pronte (solo se i test della fase 8 lo giustificano) | ⏳ Condizionata |

Legenda: ⏳ da iniziare · 🔄 in corso · ✅ completata

Piano rivisto il 2026-10-18 dopo la revisione critica concordata con l'utente
(vedi "Escluse" e il Registro).

---

## Decisioni prese

- **Piattaforma:** web app nel browser, uguale su PC e Mac: online su GitHub Pages oppure in locale
  con doppio clic. Niente PWA. Browser consigliato: Chrome o Edge.
- **Flusso di lavoro dell'utente:** soprattutto **Ref2VA** in MiniMax H3 (character sheet,
  abbigliamento, props, sfondo come riferimenti). Il video di Stage è `<Video 1>`, che "guida solo
  il movimento di camera". Raramente c'è un'immagine di partenza.
- **Prompt:** il testo di Stage viene rielaborato da un LLM locale (Gemma 4 12B, programma
  dell'utente) e inserito nelle "Movement instructions" di un prompt strutturato. Più il testo è
  articolato, peggiore è il risultato: il prompt di Stage deve essere **breve e strutturato**.
- **Export:** MP4 (guida camera per H3, con traccia audio muta opzionale) + prompt + progetto `.json`.
- **Formati:** 16:9 e 9:16 · durata 2–15 s · 24/25/30 fps · 720p o 1080p.
- **Soggetto:** manichino, cilindro, blocco o nessuno (con colonne di riferimento).
- **Animazione:** keyframe con easing Linear / Ease In / Ease Out / Ease In-Out (+ Hold).
- **Ottiche:** solo zoom (focale animabile).
- **Versioni:** numerate (MAJOR.MINOR.PATCH), tag su GitHub e [CHANGELOG.md](CHANGELOG.md).
- **Tecnologie:** TypeScript, Three.js, React, WebCodecs. Nessun server.

---

## Dettaglio fasi

### Fase 0 — Prova di fattibilità con H3
- [x] Prototipo minimo (`prototipo-fase0/`): piano, manichino, 4 movimenti predefiniti
      (orbita, push-in, crane up, zoom), 4 curve di easing, export MP4 + prompt testuale
- [x] Varianti di stile del video guida (pavimento, sfondo, colore manichino, elementi di riferimento)
- [x] Test in H3 dei video esportati (utente) — esito positivo
- [x] Scelta dello stile standard del video guida — si conferma lo stile del prototipo

**Come avviare il prototipo:** dalla cartella del progetto
`python -m http.server 8765 --directory prototipo-fase0`, poi aprire `http://localhost:8765`
in Chrome o Edge (serve internet: Three.js è caricato da CDN).

### Fase 1 — Scena e camera
- [x] Installare Node.js LTS e creare il progetto (`app/`: Vite + TypeScript + React + Three.js)
- [x] Piano con griglia, manichino neutro (spostabile e ruotabile), stili del video guida
- [x] Primitive: cubo, sfera, cilindro, pannello — aggiungi / sposta / ruota / scala / tono di grigio
- [x] Vista camera (16:9 / 9:16, overlay terzi) + vista regia con camera, campo visivo e target
      (il percorso arriverà con la timeline in fase 2)
- [x] Movimenti: orbit, dolly/push, truck, pedestal, crane, pan, tilt, roll, zoom —
      da mouse, rotella, tastiera e pulsanti "tieni premuto"; inquadrature rapide
      (figura intera, mezza figura, primo piano)

**Come avviare l'app:** doppio clic su `Start-Stage.bat` (Windows): avvia il server se serve
e apre Stage in Chrome. Per fermarlo, chiudere la finestra "Stage - server".
In alternativa, dalla cartella `app/`: `npm run dev` e aprire `http://localhost:5173`.

**Comandi nella vista camera** (clic sulla vista per attivare la tastiera, Shift = più veloce):

| Movimento | Tasti | Mouse |
|-----------|-------|-------|
| Orbit | ← → ↑ ↓ | trascina con il tasto sinistro |
| Dolly / push | W / S | rotella |
| Truck | A / D | trascina con il tasto centrale |
| Pedestal | R / F | trascina con il tasto centrale |
| Crane | T / G | Ctrl + rotella |
| Pan | J / L | trascina con il tasto destro |
| Tilt | I / K | trascina con il tasto destro |
| Roll | U / O | Alt + rotella |
| Zoom | Z / X | Shift + rotella |

### Fase 2 — Timeline e keyframe
- [x] Durata 2–15 s (cambiandola i keyframe si riscalano), fps 24/25/30, loop
- [x] Keyframe: posizione, target, focale, roll — trascinabili, agganciati ai fotogrammi
- [x] Easing per tratto: Linear, Ease In, Ease Out, Ease In-Out, Hold
- [x] Interpolazione ad arco (orbite) o lineare (dolly/truck/crane); zoom su scala logaritmica
- [x] Play / pausa / scrub, percorso e keyframe visibili in vista regia
- [x] Preset: orbita 90°/180°, push-in, pull-out, crane reveal, arc shot + push,
      carrello laterale, zoom in (costruiti attorno al manichino, rispettando dove guarda)
- [x] Avviso "camera modificata" quando la camera non coincide con la timeline

**Come si costruisce un movimento:** posiziona la camera → porta la testina al tempo voluto →
**Invio** (o ◆ Keyframe). Ripeti per ogni posa. Clicca un ◆ o un tratto per sceglierne curva e percorso.

| Scorciatoia | Azione |
|-------------|--------|
| Spazio | Play / pausa |
| Invio | Salva keyframe (o aggiorna quello nel punto corrente) |
| Home / Fine | Inizio / fine |
| PagSu / PagGiù | Keyframe precedente / successivo |
| Canc | Elimina il keyframe selezionato |

### Fase 3 — Camera a mano e overlay
- [x] Camera a mano: switch, intensità, frequenza, variante — deterministica: dipende solo
      dal tempo della timeline (verificato: due export identici fotogramma per fotogramma)
- [x] Il prompt segnala la camera a mano (intensità e ritmo del tremolio)
- [x] Overlay: terzi, croce centrale, aree di sicurezza azione 93% / titoli 90%
      (solo anteprima, esclusi dall'export)

### Fase 4 — Export
- [x] MP4 16:9 / 9:16, 720p/1080p, render fotogramma per fotogramma, senza aiuti visivi
- [x] Prompt testuale in inglese generato dalla timeline (inquadratura iniziale/finale,
      descrizione di ogni tratto: orbita, dolly, crane/pedestal, truck, pan/tilt, zoom, roll,
      curva), modificabile, da copiare o salvare in `.txt`
- [x] Salva/apri progetto `.stage.json` (validato all'apertura) + autosalvataggio nel browser
- [x] Scelta della cartella di salvataggio su Chrome/Edge; download classico altrove
- [x] Traccia audio muta opzionale (AAC stereo 48 kHz, stessa durata del video), attiva di
      default: serve ai campionatori che richiedono entrambi gli ingressi audio e video

**Esportare:** pulsante **Esporta…** in alto a destra → risoluzione → **Esporta MP4**,
poi **Copia prompt**. I progetti si spostano tra PC e Mac con **Salva…** / **Apri…**.

### Soggetto nel video guida (fatto, v0.5.0)
- [x] Scelta del soggetto: **Manichino**, **Cilindro**, **Blocco** (indica anche la direzione), **Nessuno**
      — nel pannello Stile e nella finestra Esporta; vale per anteprima ed export
- [x] Senza soggetto: colonne di riferimento sempre attive per la spazialità; in vista regia il
      manichino resta visibile in trasparenza
- [x] Il prompt cambia la prima riga in base al soggetto scelto
- [x] Test in H3 (stesso seed e prompt): tutte le varianti funzionano allo stesso modo; la
      rigidità vista in precedenza non si ripresenta. Resta un'opzione utile, soprattutto in vista
      del soggetto in movimento (fase 8)

### Fase 5 — Fondamenta e interfaccia
Prima delle modifiche grosse al cuore dell'interpolazione (fasi 8 e 9).
- [x] **Prossima release**: rinominare i file di avvio `Avvia-Stage.bat` → `Start-Stage.bat` e
      `Avvia-Stage.command` → `Start-Stage.command` (richiesta utente), aggiornando README e PIANO
      e mantenendo il permesso di esecuzione del file macOS
- [x] **Annulla / ripeti** (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z e pulsanti ↶ ↷) per keyframe, oggetti,
      preset, soggetto, stile e impostazioni della timeline; modifiche ravvicinate raggruppate in un
      passo; la camera dal vivo è esclusa (conta ciò che è nei keyframe)
- [x] **Test automatici** (Vitest, 25 test, `npm test`) per interpolazione, operazioni di camera, camera a mano, prompt e
      validazione dei progetti; eseguiti anche nel workflow GitHub prima della pubblicazione
- [x] **Interfaccia su due pannelli** (richiesta utente: il pannello sinistro è troppo lungo):
      a sinistra formato, camera e camera a mano; a destra scena e oggetti, soggetto, stile del
      video guida (e, dalla fase 6, la scena importata da Blender). Sezioni richiudibili
- [x] **Elevazione della camera** (richiesta utente), tutte e tre le forme:
      a) in vista regia, linea verticale tratteggiata dalla camera al pavimento con la misura;
      b) angolo di inclinazione della camera (es. "−12°, guarda in basso") accanto all'altezza;
      c) campo per scrivere l'altezza esatta della camera
- [x] **Altezza del soggetto** (richiesta utente): campo/cursore 1,00–2,10 m con valori rapidi
      (bambino 1,20 · donna 1,65 · uomo 1,78 · alto 1,90); manichino, cilindro e blocco si
      ridimensionano in proporzione; inquadrature rapide e preset si adattano (il primo piano resta
      sul volto); salvata nel progetto e, se utile, citata nel prompt

### Fase 6 — Import di scene da Blender (richiesta utente)
Flusso: foto del set → **Blender MCP** ricrea la scena come previz con primitive semplici →
export GLB → import in Stage, dove si lavora la camera (più intuitiva di quella di Blender).
- [x] Import **GLB / glTF** (Blender: *File → Export → glTF 2.0*); unità in metri e assi già
      compatibili con Stage
- [x] Ogni oggetto della scena diventa un oggetto di Stage: selezionabile, spostabile, ruotabile,
      nascondibile; in più movimento dell'intera scena come gruppo
- [x] Interruttore **colori di Blender / grigio neutro** (il grigio per il video guida)
- [x] Scena **incorporata nel `.stage.json`** (file piccoli): un unico file anche tra PC e Mac
- [x] **Reimportazione**: sostituisce la scena mantenendo camera, keyframe e soggetto
- [x] **Convenzione sui nomi** in Blender: `Stage_Subject` → posizione e orientamento del manichino;
      `Stage_Camera` → inquadratura di partenza con la stessa focale
- [x] Breve guida nel README per il flusso Blender (e indicazioni da dare al Blender MCP)
- [x] Test in H3 di uno shot con scena importata: ok (riscontro utente)
- Alternativa scartata per ora: generare direttamente un progetto Stage dall'LLM, saltando
  Blender (più fragile e meno comodo da ritoccare)

### Fase 7 — Prompt "per LLM"
Contesto: il prompt dell'utente (Ref2VA) ha sezioni `subject_definitions`, `summary`,
`retention_analysis`, `detailed_description`; il testo di Stage finisce in
"Movement instructions for <Video 1>". Il prompt dell'utente dichiara già che `<Video 1>` guida
solo camera e ritmo.
Deciso dopo l'esempio di prompt riuscito dell'utente (2026-11-03): Gemma ricopia quasi parola per
parola il testo di Stage, quindi il testo descrittivo resta; l'utente lo incolla a mano.
- [x] Due testi nella finestra Esporta: prima il **Prompt originale** (invariato), poi il **Prompt per
      Ref2VA** come esempio, richiuso
- [x] Il testo per Ref2VA dà i pezzi già pronti con le etichette delle sezioni: riga di `<Video 1>` per
      `subject_definitions` (con la durata), riga per `retention_analysis`, blocco per
      `detailed_description`
- [x] Segnaposto modificabili (`<Subject 1>`, `<Video 1>`), ricordati dal browser
- [x] Niente ripetizioni: una sola frase "Use only the camera movement from `<Video 1>`" al posto di
      "Follow exactly…"; tolte "(physical push-in)", "(pull-out)" e "while staying aimed at the subject";
      nessuna riga di formato e durata (la durata è nella definizione)
- [x] Tratto finale fermo ("holds still") indicato solo se dura più di 0,3 s
- [x] Verifica sul flusso reale dell'utente: all'LLM basta il prompt originale; l'esempio Ref2VA resta come riferimento

### Fase 8 — Soggetto in movimento e target agganciato (vitale)
Divisa in due parti (accordo con l'utente, 2026-11-19).

**8a — soggetto e aggancio**
- [x] **Keyframe del soggetto** nella timeline (posizione e rotazione), su una traccia separata da
      quella della camera, con le stesse curve; Shift+Invio o "● Soggetto"; percorso in vista regia
- [x] **Target agganciato al soggetto**, facoltativo (richiesta utente): testa, petto, vita o punto
      libero con i campi X/Y/Z nel riferimento del soggetto; segue posizione e rotazione
- [x] Target sganciabile; i preset partono e arrivano dove si trova il soggetto (senza seguirne le
      rotazioni)
- [x] Il prompt descrive il soggetto rispetto alla camera ("moves 3.0 m toward the camera", "turns 90
      degrees to its left") e l'aggancio ("stays aimed at the subject's head")
- [x] **Test H3** di 8a

**8a bis — oggetti animati e colori** (richiesta utente, 2026-11-19, per il test H3)
- [x] Colori per oggetti e manichini: grigio (con tono), bianco, nero, rosso, blu, giallo, verde, arancio
- [x] Il manichino è un oggetto come gli altri: se ne possono aggiungere più d'uno, eliminare, oppure
      fare una scena di soli oggetti; ognuno ha altezza e colore propri
- [x] Ogni oggetto ha la sua timeline (posizione, rotazione, scala); una traccia per oggetto animato
- [x] Soggetto principale scelto tra gli oggetti (o nessuno): inquadrature, preset, aggancio, prompt
- [x] Prompt: oggetti nominati per colore e forma ("the red cube"); funziona anche senza soggetto
- [x] Progetti precedenti convertiti all'apertura (colore, altezza e keyframe del vecchio manichino)
- [x] Nome modificabile per ogni oggetto e manichino, usato anche nel prompt così com'è scritto
- [x] Target della camera agganciabile a qualsiasi oggetto (di base il soggetto principale)

**8b — inseguimento**
- [x] Camera che accompagna il soggetto mantenendo la distanza (carrello parallelo, inseguimento
      alle spalle), oltre al solo aggancio dello sguardo
- [x] Punto di aggancio spostabile con il gizmo in vista regia
- [x] Varianti per i test: manichino che scivola, cilindro/blocco al suo posto (già disponibili)
- [ ] Camminata ciclica (manichino articolato): rinviata, lavoro a parte (accordo con l'utente, 2026-11-26)
- [x] **Test H3**, es. manichino che va verso la camera mentre la camera gli va incontro:
      verificare che il personaggio non "scivoli" e che il movimento venga letto correttamente
      (2026-12-10: ok dopo la correzione della direzione del dolly)

### Fase 9 — Spline sui percorsi di camera e oggetti
- [ ] **Maniglie sul percorso** (vista regia): ogni keyframe ha due maniglie trascinabili che curvano
      la traiettoria nello spazio (archi asimmetrici, curve a S, aggiramenti di ostacoli)
- [ ] **Su tutti gli oggetti in scena** (richiesta utente, 2026-11-20): non solo la camera, anche
      manichini e solidi animati usano le stesse maniglie sul proprio percorso
- [ ] Maniglie allineate (movimento senza scatti) o spezzate
- [x] **Clic destro su un keyframe** nella timeline (camera e oggetti) per scegliere l'interpolazione
      del tratto che parte da lì: lineare, accelera, rallenta, accelera e rallenta, fermo; per la
      camera anche il percorso; vai, duplica alla testina, aggiorna, elimina (richiesta utente,
      anticipato il 2026-11-20, esce con la v0.9.0)
- [ ] Nel menu del clic destro, voce "spline" quando ci saranno le maniglie
- [ ] Le maniglie si salvano nel progetto; i progetti esistenti restano validi (maniglie automatiche)
- [ ] Il prompt descrive anche i percorsi curvi, della camera e degli oggetti

### Fase 10 — Strumenti
- [ ] **Export di immagini**: fotogramma corrente, primo e ultimo fotogramma, un'immagine per keyframe
- [ ] **Legenda dei tasti a scomparsa** (richiesta utente)
- [ ] **Scorciatoie per i solidi**: sposta / ruota / scala / duplica / elimina (richiesta utente)
- [ ] **Libreria dei movimenti**: preset personali salvati con un nome e riutilizzabili tra progetti
- [ ] Preset **dolly zoom** (effetto Vertigo)
- [ ] Tavola storyboard con i fotogrammi dei keyframe (opzionale)

### Fase 11 — Più personaggi e pose pronte (condizionata)
Si fa solo se i test della fase 8 mostrano che posa e movimento del soggetto influenzano H3.
- [ ] Fino a **3 soggetti**, ciascuno con nome e colore distinto
- [ ] **Pose pronte** (in piedi, seduto, cammina, braccia incrociate, indica…), senza cinematica inversa
- [ ] Prompt multi-soggetto coerente con lo schema dell'utente (`<Subject 1>`, `<Subject 2>`…)

### Escluse (decise il 2026-10-18)
- **Cinematica inversa**: eccessiva rispetto al beneficio; sostituita dal soggetto in movimento (fase 8)
  e dalle pose pronte (fase 11)
- **PWA** (app installabile offline): bastano la versione online e l'avvio locale
- **Immagine di riferimento in sovrapposizione**: il flusso Ref2VA raramente ha un'immagine di partenza
- **Maniglie sulla curva di velocità**: rimandate, si riconsiderano solo se un test mostra che H3
  segue sfumature di accelerazione oltre ai preset di easing

### Pubblicazione su GitHub
- [x] Interfaccia in italiano e inglese con menu lingua
- [x] Licenza MIT, `.gitignore`, `.gitattributes` (fine riga corretti per gli script di avvio)
- [x] README in inglese (`README.md`) e italiano (`README.it.md`): funzioni, uso online,
      installazione locale, comandi, struttura, sviluppo
- [x] Avvio con doppio clic per macOS (`Start-Stage.command`, prima `Avvia-Stage.command`); messaggi degli avvii bilingui
- [x] Workflow GitHub Pages (`.github/workflows/deploy.yml`): build e pubblicazione a ogni push su `main`
      (verificata la build pulita servita in sottocartella, come su Pages)
- [x] Repository pubblico: https://github.com/aledige63/Stage
- [x] Titolare del copyright in `LICENSE` (Aledige63); indirizzi GitHub nei README
- [x] Primo commit e push (sopra il commit iniziale con la licenza creato da GitHub)
- [x] GitHub Pages attivo: app online su https://aledige63.github.io/Stage/ (verificata)
- [x] Esclusi dal repository: `video__00001_.mp4` (output H3 di prova), `.claude/`, `node_modules/`, `dist/`
- [x] Versioni numerate: `CHANGELOG.md` e tag Git (prima versione numerata: **v0.5.0**)

---

## Registro

- **2026-10-17** — Piano approvato. Node.js non presente sulla macchina: la fase 0 è un
  prototipo senza build (HTML + Three.js da CDN), servito con `python -m http.server`.
- **2026-10-17** — Prototipo fase 0 completato e verificato nel browser: anteprima, stili,
  overlay terzi, export MP4 H.264 verificato (1280×720 e 1080×1920, durata corretta).
  In attesa dei test su H3.
- **2026-10-17** — Test H3 positivo (`video__00001_.mp4`, push-in, 5 s): H3 riproduce il
  movimento fedelmente — da figura intera a primo piano del volto, con parallasse reale
  sui tavoli (dolly vero, non zoom) e curva ease-in-out rispettata (partenza lenta, arrivo morbido).
  Nessun elemento della scena guida (griglia, manichino) è finito nel risultato. **Fase 0 chiusa.**
- **2026-10-17** — Installato Node.js 24 LTS. Fase 1 completata e verificata nel browser:
  vista camera e vista regia, comandi camera (tastiera, mouse, pulsanti), inquadrature rapide,
  primitive con gizmo, formato 9:16, overlay terzi. Type-check e build di produzione senza errori.
- **2026-10-17** — Test utente della fase 1: positivo (movimento fluido, tasti e controllo ok).
  Aggiunte in fase 5: legenda tasti a scomparsa e scorciatoie per i solidi.
- **2026-10-17** — Fase 2 completata e verificata nel browser: preset, riproduzione,
  keyframe manuali con Invio, scrub, trascinamento keyframe, percorso in vista regia.
- **2026-10-17** — Su proposta concordata, fase 4 anticipata rispetto alla 3 per rendere l'app
  subito utilizzabile con H3. Completata e verificata nel browser: MP4 1920×1080 di 5 s
  (fotogrammi controllati: movimento corretto, nessun aiuto visivo), prompt coerente con il
  movimento, salvataggio/riapertura progetto, rifiuto di file non validi, autosalvataggio.
- **2026-10-17** — Aggiunto `Avvia-Stage.bat`, provato con avvio a freddo: server attivo e
  scheda aperta in Chrome (confermato dall'utente). In attesa del test H3 dell'export dall'app.
- **2026-10-17** — Test H3 dell'export dall'app: riuscito. Aggiunta su richiesta la traccia audio
  muta nell'MP4 (verificata: AAC stereo 48 kHz, 5,013 s come il video, picco 0), per collegare
  gli ingressi audio/video del sampler e provare a eliminare un effetto audio indesiderato.
- **2026-10-17** — Il sampler accetta il video con la traccia audio muta e l'effetto audio
  indesiderato è sparito (riscontro utente).
- **2026-10-17** — Fase 3 completata e verificata nel browser: tremolio camera a mano
  deterministico in anteprima ed export, prompt aggiornato, overlay croce centrale e aree di sicurezza.
- **2026-10-17** — Concordata la fase 6 "Personaggi in posa e storyboard": max 3 manichini con
  nomi e colori, posa libera con cinematica inversa, export di immagini singole e storyboard.
- **2026-10-17** — Ordine deciso: prima la fase 5 (rifiniture), poi la fase 6. In fase 5 le
  animazioni del manichino slittano a dopo la 6c, perché saranno costruite sullo scheletro.
  Si parte dopo il test H3 della camera a mano.
- **2026-10-17** — Test H3 della camera a mano: ok. Aggiunta l'interfaccia in inglese con menu
  lingua (🌐 nella barra in alto; preferenza salvata nel browser, predefinita dalla lingua del
  sistema). Il prompt per H3 resta sempre in inglese. Prossimo passo: pubblicazione su GitHub.
- **2026-10-17** — Preparati in locale i file per GitHub (licenza MIT, README IT/EN, avvio macOS,
  workflow Pages). Pubblicazione in attesa della decisione pubblico/privato.
- **2026-10-17** — Pubblicato su GitHub (repository pubblico aledige63/Stage, commit 8fddd19).
  In attesa dell'attivazione di GitHub Pages per l'app online.
- **2026-10-17** — GitHub Pages attivato: l'app è online su https://aledige63.github.io/Stage/ e
  si aggiorna da sola a ogni push su `main`. Prossimo passo: fase 5 (rifiniture).
- **2026-10-17** — Aggiunta in pipeline (fase 5b) la timeline con maniglie spline: sul percorso
  della camera in vista regia e sulla curva di velocità di ogni tratto.
- **2026-10-18** — Corretto l'avviso di Three.js sulle ombre (PCFShadowMap) e caricato su GitHub.
- **2026-10-18** — Aggiunta la scelta del soggetto nel video guida (manichino / cilindro / blocco /
  nessuno con colonne), perché in alcuni shot H3 sembra imitare il manichino irrigidendo il
  personaggio. Verificato nel browser ed export. **Non ancora caricato su GitHub** (su richiesta:
  andrà con il prossimo avanzamento).
- **2026-10-18** — Test H3 del soggetto (stesso seed e prompt, variabili cambiate una alla volta):
  tutte le varianti funzionano; la rigidità del giorno prima non si ripresenta.
- **2026-10-18** — Revisione critica del piano concordata con l'utente. Nuovo ordine: fondamenta
  (annulla/ripeti, test automatici) → prompt "per LLM" → soggetto in movimento con target
  agganciato → spline sul percorso → strumenti → più personaggi (condizionata). Escluse: IK, PWA,
  immagine di riferimento, maniglie sulla curva di velocità. Analizzato il prompt Ref2VA dell'utente
  (rielaborato da Gemma 4 12B): il blocco di Stage va reso breve e strutturato.
- **2026-10-18** — Prima versione numerata **v0.5.0** pubblicata su GitHub (include il soggetto nel
  video guida).
- **2026-10-18** — Release v0.5.0 pubblicata anche nella pagina Releases di GitHub (utente).
  Annotata per la prossima release la rinomina dei file di avvio da "Avvia" a "Start".
- **2026-10-19** — Corretto `Avvia-Stage.bat`: le parentesi aggiunte nei messaggi bilingui ("(LTS)",
  "(first run)") chiudevano i blocchi `if ( … )` e il prompt dei comandi si chiudeva con un errore di
  sintassi. Ora sono protette con `^`; provato con avvio a freddo: server attivo in 2 s.
  Il difetto è presente nella v0.5.0 pubblicata.
- **2026-10-19** — Pubblicata la correzione come **v0.5.1**.
- **2026-10-19** — Aggiunta la fase 6 "Import di scene da Blender" (GLB, oggetti separati, colori o
  grigio, scena incorporata nel progetto, reimportazione, nomi `Stage_Subject` / `Stage_Camera`),
  per lavorare la camera su previz create con il Blender MCP. Le fasi successive scalano di un
  numero (prompt per LLM = 7, soggetto in movimento = 8, spline = 9, strumenti = 10,
  più personaggi = 11). Nulla pubblicato.
- **2026-10-19** — In pipeline (fase 5, ora "Fondamenta e interfaccia"): interfaccia su due pannelli
  (sinistra camera, destra scena/soggetto/stile), elevazione della camera (linea con misura in vista
  regia, angolo di inclinazione, campo altezza) e altezza del soggetto regolabile. Nulla pubblicato.
- **2026-10-19** — Fase 5 completata e verificata nel browser (non pubblicata): file di avvio
  rinominati `Start-Stage.bat` / `Start-Stage.command`; interfaccia su due pannelli con sezioni
  richiudibili; altezza della camera modificabile, inclinazione e linea con misura in vista regia;
  altezza del soggetto 1,00–2,10 m (inquadrature, preset e prompt si adattano); annulla/ripeti;
  25 test automatici, eseguiti anche nel workflow prima della pubblicazione. L'export resta privo
  di aiuti visivi. Prossima: fase 6 (import da Blender).
- **2026-10-31** — Interfaccia della fase 5 confermata dall'utente e pubblicata come **v0.6.0**.
  Prossima: fase 6 (import da Blender).
- **2026-11-01** — Corretta la panoramica tra keyframe (la camera si spostava con Arco e ruotava in modo
  irregolare con Lineare): percorso "Panoramica" riconosciuto da solo a camera ferma, giri oltre 180°,
  preset 90/180/360. Roll fino a ±360° con Alt + rotella; overlay scuri su sfondo chiaro. Non pubblicato.
- **2026-11-01** — Fase 6 realizzata con Blender 5.2 collegato via MCP. Provata con un GLB vero:
  posizione, roll e focale di `Stage_Camera`, posizione e direzione di `Stage_Subject`, colori/grigio,
  oggetti nascosti, reimportazione, annulla, salvataggio, ricaricamento pagina ed export MP4.
  Il file della scena sta in IndexedDB per il salvataggio automatico e nel `.stage.json` per i progetti.
  Manca il test in H3 con scena importata. Non pubblicato.
- **2026-11-01** — Import confermato dall'utente ("funziona") e pubblicato come **v0.7.0**, insieme a
  panoramica, roll ±360° e overlay scuri. Documentazione inglese allineata. Prossima: fase 7.
- **2026-11-01** — Test in H3 con scena importata: ok (riscontro utente). Fase 6 chiusa.
- **2026-11-03** — Fase 7 realizzata sul prompt Ref2VA riuscito dell'utente: nella finestra Esporta ci
  sono ora il prompt per Ref2VA (pezzi per le sezioni, segnaposto modificabili, senza ripetizioni) e il
  prompt originale. Resta da provare nel flusso Stage → Gemma → H3. Test in H3 di panoramiche e barrel
  roll rimandato dall'utente. Non pubblicato.
- **2026-11-03** — Dubbio dell'utente: all'LLM basta probabilmente la descrizione del movimento, che poi
  inserisce nel contesto del prompt. Il prompt originale torna primo; quello per Ref2VA resta come
  esempio, richiuso, sotto. Non pubblicato.
- **2026-11-19** — Test in H3 di panoramica e barrel roll: ok (riscontro utente). Fase 7 chiusa:
  si usa il prompt originale. Pubblicato come **v0.8.0**. Prossima: fase 8 (soggetto in movimento).
- **2026-11-19** — Fase 8a realizzata: traccia del soggetto nella timeline, aggancio facoltativo del
  target (testa/petto/vita/punto libero), percorso del soggetto in vista regia, preset e prompt che
  tengono conto del movimento. Provata nel browser con export. Manca il test in H3. Non pubblicato.
- **2026-11-19** — Richiesta dell'utente prima del test H3: colori, manichino come oggetto qualsiasi (anche
  più di uno o nessuno), timeline per ogni oggetto. Realizzato come "8a bis" con soggetto principale
  scelto tra gli oggetti; formato progetto v3 con conversione dei vecchi file. 50 test, provato nel
  browser con export (cubo rosso animato e manichino blu). Non pubblicato.
- **2026-11-19** — Nomi modificabili per oggetti e manichini (usati nel prompt) e target agganciabile a
  qualsiasi oggetto. 51 test, provato nel browser. Non pubblicato.
- **2026-11-20** — Fase 9 ampliata su richiesta dell'utente: le spline valgono per tutti gli oggetti
  in scena, non solo per la camera; clic destro sui keyframe per scegliere l'interpolazione.
- **2026-11-20** — Anticipato il menu del clic destro sui keyframe (camera e oggetti, anche sui
  tratti): interpolazione, percorso, vai, duplica alla testina, aggiorna, elimina. Corretto
  "Aggiorna con camera attuale", che salvava i valori vecchi del keyframe. 55 test, provato nel
  browser. Non pubblicato.
- **2026-11-20** — Segnalazione dell'utente: la camera non si poteva selezionare in vista regia.
  Ora si seleziona con un clic (o dall'elenco della scena) e il gizmo la sposta insieme al punto
  mirato o la ruota sul proprio asse (panoramica e tilt con l'orizzonte dritto, roll sull'asse
  dell'obiettivo); anche il target si seleziona e si sposta da solo. Con il target agganciato si
  cambiano solo posizione e roll. 59 test, provato nel browser. Non pubblicato.
- **2026-11-26** — Test H3 dell'utente (Anna fuori campo all'inizio, entra dopo circa 1 s): il prompt
  descriveva un primo piano iniziale inesistente. Cause: grandezza dell'inquadratura calcolata sulla
  distanza dal punto mirato, nessun controllo di chi è in campo, frasi non in ordine di tempo e
  camera ferma iniziale non descritta. Corretto: apertura "static view of the scene … not in frame
  yet", frasi "At 0.5s … enters the frame from the right" (anche uscite e oggetti in movimento),
  tutto in ordine di tempo, grandezza sulla distanza del soggetto. 62 test. Non pubblicato; da
  ripetere il test in H3.
- **2026-11-26** — Analisi dell'export per il Compiler MiniMax (fatta dall'utente con un altro
  strumento): il TXT Ref2VA viene rifiutato perché contiene sezioni riservate; servono ruolo
  combinato camera + Subject, mapping del manichino per colore, niente `<Subject 1>`/`<Video 1>`
  fissi, inquadratura finale reale (i piedi erano fuori campo ma il testo diceva "full shot") e
  direzioni chiarite. Fatto: terzo prompt "Prompt per MiniMax Compiler" (solo corpo narrativo,
  `_compiler.txt`); grandezza dell'inquadratura misurata su quanto del corpo resta nei bordi, con
  la parte tagliata e la direzione dello sguardo; vale anche per gli altri due prompt. 64 test.
  Da fare più avanti (proposta dell'analisi): "Importa guida Stage" nel Compiler con MP4 + dati
  strutturati (JSON con durata, ruolo, timeline, figure da associare).
- **2026-11-26** — Seconda verifica nel Compiler: testo accettato dal validatore (1.943/2.500
  caratteri), associazione per colore valida anche con slot diversi da 1. Correzioni: mentre la
  camera si muove per oltre metà del tratto, il percorso della figura non dice più "da destra a
  sinistra" ma chiede di conservare posizione sullo schermo e distanza come nel video guida;
  figura ferma con ruolo combinato (posizione e orientamento), non "camera e posizione"; i blocchi
  "non vanno riprodotti, l'ambiente arriva dai riferimenti". I metri del carrello restano (dato
  di Stage; la guida §4.3 chiede ampiezza e velocità quando significative). Da concordare nel
  futuro formato di scambio: il caso della figura ferma e il trasferimento formale del layout dei
  blocchi. Prossimo passo: prompt completo dal Compiler e prova in H3.
- **2026-11-26** — L'utente anima il parallelepipedo "Auto" (arriva e si ferma a 4,4 s): deve essere
  un secondo soggetto in MiniMax, ma il prompt Compiler lo trattava come blocco di scena. Aggiunta
  l'opzione oggetto "Rappresenta un soggetto nel video finale" (`mapped`): nel prompt Compiler
  diventa "the white box", associato come soggetto, con percorso, arresto ("comes to a stop and
  remains still"), posizione in apertura e chiusura. Con la camera in movimento il percorso
  conserva "approaching the camera" (la profondità resta vera), toglie solo il lato. Pause che
  finiscono insieme unite ("the camera and … remain stationary"). 66 test.
- **2026-11-26** — Terza verifica nel Compiler (due associazioni nello stesso Video guida: funziona):
  il testo era 2.510 caratteri, oltre il limite di 2.500 del campo guida. Corretto: formulazione
  più corta suggerita ("The red mannequin and white box represent their assigned subjects'
  movement, position and orientation… Render the assigned subjects, not the mannequin or box
  shapes. Exclude the floor grid…"), righe separate da un solo a capo, "the character" dopo la
  prima menzione se è l'unico personaggio, frase finale "Transfer…" solo con soli manichini e solo
  se ci sta; contatore caratteri con avviso nella finestra di export. Posizione degli oggetti
  calcolata sull'ingombro visibile (prima diceva "al centro", nella clip è a sinistra) e rispetto al
  personaggio. Arresto: "remains stationary in the scene while the camera continues moving until
  6.0s". Testo d'esempio: 2.328 caratteri. 65 test.
- **2026-11-26** — Test H3 dal prompt del Compiler (personaggio + auto associata al parallelepipedo,
  export_00003.mp4): risultato soddisfacente secondo l'utente. L'unico difetto notato era nel
  Compiler, non nel testo di Stage. Pubblicato come **v0.9.0**.
- **2026-11-26** — Fase 8b (scelte dell'utente: entrambi i modi di inseguimento, camminata
  rinviata). "La camera segue": in parallelo (trasla con l'oggetto) o alle spalle (trasla e gira).
  I keyframe e la camera del pannello restano in uno spazio "di base" dove l'oggetto seguito sta
  fermo nella posa di 0 s; la camera vista è la stessa spostata (e ruotata) come lui. Così orbite,
  carrelli, rotella e tastiera funzionano senza modifiche; gizmo, campi numerici, inquadrature
  rapide, preset e camera da Blender riportano la camera nello spazio di base. Senza keyframe,
  attivare l'inseguimento non fa saltare l'inquadratura. Il percorso in vista regia è quello vero.
  Punto di aggancio spostabile con il gizmo (selezionando il target in vista regia). Prompt:
  "the camera travels with the subject, moving backward ahead of it / following behind it /
  alongside it", tratti di camera descritti rispetto all'oggetto ("while travelling with the subject,
  the camera dollies in"), percorso del soggetto seguito nella sua direzione ("moves 3.0 m
  forward"); nel Compiler niente "Preserve its changing screen position" per la figura seguita.
  71 test. Da fare: test H3 (manichino verso la camera mentre la camera gli va incontro, ecc.).
- **2026-11-26** — Il Compiler ora accetta 10.000 caratteri nel campo guida (prima 2.500): nella
  finestra di esportazione resta solo il conteggio dei caratteri, senza avviso; COMPILER_LIMIT
  portato a 10.000 (serve solo a decidere se aggiungere la frase finale facoltativa).
- **2026-11-26** — Prompt per il Compiler: "Render the assigned subjects, not the red mannequin or
  blue box shapes": le forme da non riprodurre ora hanno il colore, come nella frase precedente.
- **2026-11-26** — Dimensioni degli oggetti: nelle proprietà "Dimensioni: x × y × z m" (forme
  semplici dalla scala, pannello 2×2×0,05; oggetti importati dal loro ingombro nei propri assi, misurato
  alla lettura del file); nel prompt per il Compiler le misure delle forme mappate ("The white box is
  about 3.9 m long, 2.4 m wide and 0.9 m tall", lunghezza = lato orizzontale maggiore). 72 test.
- **2026-11-26** — Gizmo degli oggetti: ruotando oltre 90° attorno alla verticale gli angoli di
  Eulero di three.js (|y| ≤ 90) diventavano 180/80/180, con campi illeggibili e capriole su X e Z
  nell'interpolazione tra keyframe. Ora si sceglie la scomposizione più vicina agli angoli di prima
  (`continuousEuler` in engine/rotation.ts). 74 test.
- **2026-11-26** — Campi numerici: le frecce native del browser coprivano il valore nei campi stretti
  di posizione/rotazione/scala (l'utente intendeva queste, non il gizmo: riportato a 0,8 dopo averlo
  ingrandito per errore). Frecce nascoste in tutti i campi numerici; restano i tasti ↑/↓ e si
  trascina la lettera dell'asse per cambiare il valore (un passo ogni 4 px, Shift = un decimo).
- **2026-11-26** — Nei campi numerici lo 0 era incancellabile: l'`<input type="number">` controllato
  mandava 0 appena il campo si svuotava (e "-" da solo vale vuoto), quindi "-90" non si scriveva.
  Nuovo `NumInput` (ui/NumInput.tsx), campo di testo che tiene ciò che si digita finché è attivo e
  manda il valore solo quando è un numero (accetta la virgola); ↑/↓ di un passo, Invio conferma.
  Usato in posizione/rotazione/scala, altezza camera e durata. 75 test.
- **2026-11-27** — L'utente ha sostituito il parallelepipedo blu con una mesh da Blender: nel prompt per
  il Compiler non la ritrovava. Causa: per un oggetto importato segnato come soggetto il Compiler usava
  il nome del nodo nel GLB (es. "Object_2"), mentre Originale e Ref2VA usano il nome dato in Stage.
  Ora anche il Compiler usa quel nome (in associazione, "Render … not the … shapes", entrate e
  movimenti). 76 test.
- **2026-11-27** — Su proposta dell'utente: nel Compiler l'oggetto importato associato diventa "the white
  Evoque blockout": "blockout" perché è una sagoma provvisoria (il nome di un'auto vera poteva passare
  come indicazione d'aspetto), il colore perché con l'aspetto "grigio" la mesh si vede tutta di quel
  colore e aiuta ad abbinarla. Con l'aspetto "colori" (materiali di Blender) niente colore. Originale e
  Ref2VA invariati (lì la mesh compare solo se si muove, senza abbinamento). 77 test.
- **2026-12-05** — "Nuovo" ora riporta tutto allo stato iniziale (prima restavano durata, fps,
  formato, stile, camera a mano e overlay): riparte da INITIAL_STATE per tutti i campi del progetto.
  Conferma più chiara e suggerimento sul pulsante. 78 test.
- **2026-12-07** — Test in H3 dell'utente (prompt Compiler, "La camera segue" spenta): camera in dolly
  all'indietro, manichino che le cammina incontro. H3 ha fatto un dolly in. Causa nel prompt, non in
  H3: `describeSegment` sceglieva dolly in/back dal rapporto delle distanze camera–soggetto, e qui il
  soggetto accorcia la distanza più di quanto la camera la allunghi, quindi "dollies in toward the
  character". Ora, se il soggetto si sposta nel tratto, la direzione viene dal corpo camera lungo la
  direzione di sguardo ("physically dollies backward/forward") e l'inquadratura si dice a parte
  ("the subject getting closer and larger in frame"). Soggetto fermo e inseguimento (dove nello
  spazio dei keyframe il soggetto è fermo) invariati. 79 test. Da rifare il test in H3.
  Nota dell'utente: "La camera segue" offre solo parallelo/alle spalle, mentre il test era "frontale";
  "parallelo" con la camera davanti al soggetto è già il caso frontale ("moving backward ahead of it"),
  ma il nome non lo fa capire.
- **2026-12-07** — Su richiesta dell'utente rinominate le scelte di "La camera segue": "In parallelo" →
  "Trasla con l'oggetto", "Alle spalle" → "Trasla e gira con l'oggetto" (nomi brevi: quelli
  con la parentesi venivano tagliati nel menu), perché i vecchi nomi indicavano una posizione (di lato, dietro) mentre la
  differenza è solo se la camera gira con l'oggetto. La nota spiega che vale da qualsiasi lato.
  Valori interni (`parallel`/`behind`) e progetti salvati invariati. README e CHANGELOG allineati.
- **2026-12-10** — L'utente ha rifatto le prove in H3 con il prompt corretto (dolly all'indietro con il
  manichino che va incontro alla camera): esito ok. **Fase 8 chiusa.** Resta rinviata, fuori dalla
  fase, la camminata ciclica del manichino. Prossimo: pubblicazione v0.10.0 quando l'utente lo chiede,
  poi fase 9 (spline).
- **2026-12-10** — Pubblicato come **v0.10.0** (inseguimento, direzione del dolly corretta, misure
  degli oggetti, blockout nel Compiler, campi numerici, Nuovo che azzera tutto). 79 test.
