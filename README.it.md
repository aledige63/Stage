# Stage

**Previsualizzazione dei movimenti di camera per la generazione video con l'AI.**
Costruisci movimenti di camera cinematografici attorno a un manichino neutro in una scena 3D, poi
esportali come **video guida (MP4)** insieme a un **prompt testuale in inglese** per guidare la
camera in modelli come **MiniMax H3**.

[English](README.md) · [Usala online](#usala-online) · [Installazione locale](#installazione-locale) · [Come si usa](#come-si-usa)

---

## Perché

I modelli video seguono il movimento di camera di un video di riferimento in modo molto più affidabile
di una descrizione a parole. Stage permette di progettare quel movimento con precisione (orbita, dolly,
crane, zoom, curve, tempi) e di generare in pochi secondi una clip guida pulita. Il manichino grigio e
la griglia del pavimento danno al modello riferimenti chiari di parallasse e di scala, senza finire nel
risultato.

## Funzioni

- **Movimenti di camera reali**: orbit, dolly / push-in, truck, pedestal, crane, pan, tilt, roll e
  zoom ottico (12–200 mm, equivalente full frame). Il roll arriva a ±360° per i barrel roll.
- **Due viste**: la *vista camera* (l'inquadratura finale, 16:9 o 9:16) e la *vista regia* libera,
  con la camera, il suo campo visivo, il target e il percorso.
- **Timeline a keyframe**: 2–15 s, 24/25/30 fps, curva per ogni tratto (Linear, Ease In, Ease Out,
  Ease In-Out, Hold), percorso ad arco, lineare o panoramica (con giri completi oltre 180°),
  keyframe trascinabili, riproduzione in loop.
- **11 preset**: orbita 90°/180°, panoramica 90°/180°/360°, push-in, pull-out, crane reveal,
  arc shot + push, carrello laterale, zoom in.
- **Camera a mano**: tremolio deterministico con intensità, frequenza e variante. Anteprima ed
  export coincidono fotogramma per fotogramma.
- **Camera in vista regia**: cliccala (o sceglila nell'elenco della scena) per spostarla con il gizmo,
  insieme al punto mirato come su un carrello, o ruotarla sul proprio asse (panoramica, tilt, roll,
  con l'orizzonte che resta dritto). Anche il punto mirato si può selezionare e spostare da solo.
- **Scena**: manichini, cubi, sfere, cilindri e pannelli da aggiungere, spostare, ruotare, scalare,
  nascondere e colorare (grigio, bianco, nero, rosso, blu, giallo, verde, arancio). La scena può anche
  non avere manichini. Ogni manichino ha la sua altezza, gli altri oggetti mostrano le loro dimensioni in metri. Ogni oggetto si può rinominare.
- **Scene da Blender**: importa un set GLB/glTF come oggetti separati, in grigio neutro o con i suoi
  colori, incorporato nel progetto. Vedi [Scene da Blender](#scene-da-blender).
- **Foto dell'ambiente**: una foto del luogo vero sotto la vista camera; Stage ricava focale, altezza e
  inclinazione della camera dalle linee del pavimento. Vedi [Foto dell'ambiente](#foto-dellambiente).
- **Annulla / ripeti** per keyframe, oggetti, scena e stile.
- **Stili del video guida**: griglia marcata o leggera, scacchiera; sfondo chiaro, medio o scuro;
  colore del manichino.
- **Overlay** (solo anteprima): terzi, croce centrale, aree di sicurezza azione/titoli.
- **Export**: MP4 H.264 a 720p o 1080p, generato fotogramma per fotogramma (indipendente dalla
  velocità del computer), con **traccia audio muta AAC** opzionale per i campionatori che richiedono
  l'ingresso audio.
- **Generatore di prompt**: descrive in inglese l'inquadratura iniziale e finale e ogni tratto del
  movimento, pronto da incollare nel modello video. Una versione per il **Compiler MiniMax** e un esempio **Ref2VA**, richiuso, mostra i pezzi
  già pronti per un prompt strutturato di MiniMax H3.
- **Progetti**: salva/apri file `.stage.json` (anche tra PC e Mac) e salvataggio automatico nel browser.
- **Interfaccia in italiano e in inglese**.
- **Oggetti animati**: ogni oggetto ha la sua traccia di keyframe (posizione, rotazione, scala, stesse
  curve della camera). Un oggetto può essere il **soggetto principale**, usato da inquadrature
  rapide, preset e prompt. Il target della camera si può agganciare, a scelta, a qualsiasi oggetto
  (testa, petto o vita di un manichino, oppure un punto qualsiasi, spostabile anche con il gizmo in
  vista regia).
- **Inseguimento**: la camera può viaggiare con un oggetto mantenendo la distanza, da qualsiasi
  lato (*Trasla con l'oggetto*) oppure girando anche quando l'oggetto si volta (*Trasla e gira con
  l'oggetto*). I keyframe dicono allora
  come cambia l'inquadratura rispetto all'oggetto, e il prompt descrive l'inseguimento.
- **Soggetto nel video guida**: manichino, cilindro, blocco (solo posizione, ingombro e direzione) o
  nessuno (solo pavimento e colonne di riferimento).

## Usala online

Apri **https://aledige63.github.io/Stage/** in Chrome o Edge.
Non serve installare nulla; il lavoro viene salvato automaticamente nel browser.

> L'export video usa l'API WebCodecs del browser. Usa **Chrome** o **Edge** aggiornati
> (Windows o macOS). Safari e Firefox potrebbero non supportare la codifica H.264/AAC.

## Installazione locale

Requisiti: [Node.js](https://nodejs.org) 20 o successivo (consigliata la versione LTS) e Chrome o Edge.

1. Scarica il repository (**Code → Download ZIP**, poi estrai) oppure clonalo:
   ```bash
   git clone https://github.com/aledige63/Stage.git
   ```
2. Avvia Stage:
   - **Windows**: doppio clic su `Start-Stage.bat`.
   - **macOS**: doppio clic su `Start-Stage.command`. La prima volta, se macOS non lo apre, fai clic
     destro → **Apri**. Se hai scaricato lo ZIP, rendilo eseguibile una volta dal Terminale:
     ```bash
     chmod +x Start-Stage.command
     ```
   - **Qualsiasi sistema**, da terminale:
     ```bash
     cd app
     npm install
     npm run dev
     ```
     poi apri http://localhost:5173.

I file di avvio installano le dipendenze al primo uso, avviano il server locale e aprono Stage in
Chrome. Per fermare Stage chiudi la finestra "Stage - server" (Windows) o la finestra del Terminale (macOS).

## Come si usa

### 1. Inquadra
Clicca sulla **vista camera** per attivare la tastiera, poi tieni premuti i tasti (o i pulsanti del
pannello a sinistra). Con **Shift** ti muovi più veloce da tastiera, o in modo più fine col mouse.

| Movimento | Tasti | Mouse (vista camera) |
|-----------|-------|----------------------|
| Orbit | ← → ↑ ↓ | trascina con il tasto sinistro |
| Dolly / push | W / S | rotella |
| Truck | A / D | trascina con il tasto centrale |
| Pedestal | R / F | trascina con il tasto centrale |
| Crane | T / G | Ctrl + rotella |
| Pan | J / L | trascina con il tasto destro |
| Tilt | I / K | trascina con il tasto destro |
| Roll | U / O | Alt + rotella |
| Zoom | Z / X | Shift + rotella |

**Inquadra il manichino** dà figura intera, mezza figura o primo piano con un clic.
Nella **vista regia** clicca su un oggetto per selezionarlo e spostalo con il gizmo. **M**, **R** e **S**
mettono il gizmo su sposta, ruota e scala (non quando la tastiera è sulla vista camera, dove R e S muovono
la camera); tieni premuto **Shift** mentre trascini per i movimenti fini. **Scala da un lato** tiene fermo
il lato opposto, per allungare un blocco fino a una parete o a un divano. Le ombre si tolgono a un oggetto
(**Proietta ombra**) o a tutti (**Ombre degli oggetti** nello stile del video guida).
**Clic destro** (senza trascinare) su un oggetto apre un menu con tutte queste funzioni; sul pavimento
vuoto aggiunge un oggetto in quel punto.
**Duplica** con **Ctrl+D**: la copia nasce accanto all'originale (un secondo cuscino di fianco al primo);
un gruppo intero si copia come gruppo nuovo, un pezzo copiato da dentro il suo gruppo ci resta. Le copie non
tengono il nome dato, quindi restano fuori dai prompt finché non dai loro un nome (comodo per pareti e blocchi ripetuti).
**Gruppi**: Shift+clic su più oggetti (in vista regia o nell'elenco) per muoverli insieme, **Ctrl+G** per
raggrupparli (per esempio un divano fatto di blocchi). Un clic su un membro seleziona tutto il gruppo, un
doppio clic il pezzo da solo; **Ctrl+Shift+G** separa. **Un gruppo con un nome dato da te** («sofa») è un
solo oggetto nei prompt e nel pacchetto: «The gray blocks represent a sofa …», con le misure di tutta la
forma; i pezzi vanno nel manifest come `parts`. I gruppi con nome automatico («Gruppo 3») restano fuori dai testi.
**Estrudi una faccia** di un cubo o di un pannello: mouse sulla faccia e **E**. La parte nuova segue il mouse
e il blocco resta un oggetto unico, con lo spigolo dove è avvenuta l'estrusione; ogni faccia si può estrudere
di nuovo, per forme a L, gradini o la testiera di un letto. **Ctrl+E** (o Shift+E) crea invece un blocco a sé.
**G** sposta la faccia sotto il mouse, per allungare o accorciare quella parte senza scalare tutto l'oggetto.
In entrambi i casi puoi scrivere la misura in centimetri; clic o **Invio** conferma, **Esc** annulla.
I pulsanti in alto a destra nella vista regia mostrano la scena da **sopra, sotto, sinistra, destra,
davanti o dietro**.
**Direzione della luce a scelta** (stesso punto) sposta il sole: azimut e altezza, visibile come sfera gialla
in vista regia. La luce che imposti va nel pacchetto per il Compiler solo come dato, mai nei prompt.

### 2. Costruisci il movimento
Sposta la testina, posiziona la camera e premi **Invio** (o **◆ Keyframe**). Ripeti per ogni posa.
**Shift+clic** seleziona più keyframe, anche tra la traccia della camera e quelle degli oggetti: trascinane
uno per spostarli tutti dello stesso tempo, o premi **Canc** per eliminarli insieme.
Clicca un keyframe ◆ o un tratto per sceglierne curva e percorso:
**Arco** gira attorno al soggetto (orbite), **Lineare** va in linea retta (dolly, truck, crane).
Oppure parti da un **Preset**.

Per animare un oggetto, selezionalo, premi **Shift+Invio** (o il pulsante **●** con il suo nome), sposta
la testina, sposta l'oggetto e premi di nuovo. Ogni oggetto animato ha la sua traccia sotto quella
della camera. Se vuoi, nel pannello Camera spunta **Aggancia il target** e scegli l'oggetto (di base il
soggetto principale): la camera resta puntata sul punto scelto e lo segue. In **La camera segue**
scegli *Trasla con l'oggetto* (da qualsiasi lato: davanti, accanto o dietro) o *Trasla e gira con
l'oggetto* perché la camera viaggi con quell'oggetto. Il prompt nomina gli altri
oggetti con il nome che gli dai (scrivilo in inglese, es. "the red car"), altrimenti per colore e
forma ("the red cube moves 2.0 m to the right of the frame").

| Scorciatoia | Azione |
|-------------|--------|
| Spazio | Play / pausa |
| Invio | Salva il keyframe (o aggiorna quello nel punto corrente) |
| Shift + Invio | Salva un keyframe dell'oggetto selezionato |
| Home / Fine | Inizio / fine |
| PagSu / PagGiù | Keyframe precedente / successivo |
| Canc | Elimina il keyframe selezionato |
| Clic destro su un keyframe | Menu: interpolazione, percorso, vai, duplica alla testina, aggiorna, elimina |

### 3. Esporta
Clicca **Esporta…**, scegli 720p o 1080p e premi **Esporta MP4**. Poi **Copia prompt** e usa video e
prompt insieme nel modello video (ad esempio come riferimento di camera/movimento in MiniMax H3).

La finestra mostra tre prompt:
- **Prompt originale**: la descrizione del movimento di camera, da usare così com'è o da dare a un LLM
  che la inserisce in un prompt più ampio.
- **Prompt per MiniMax Compiler**: solo il corpo narrativo, da incollare nel campo «Prompt guida ·
  inglese» del Compiler con il ruolo «Guida camera + Subject». Il manichino è nominato per colore
  (per associarlo al personaggio del cut) e non ci sono sezioni né `<Subject 1>`/`<Video 1>`.
  Ogni altra forma ha un **ruolo** nelle sue proprietà («Nel video finale è»):
  - **Soggetto**: un soggetto con un suo riferimento (l'auto protagonista, un animale): diventa
    un'altra figura da associare, nominata per colore, forma e nome (`the white box named "Hero car"`).
  - **Oggetto di scena** (predefinito): una cosa della scena finale, descritta dal nome. Rinomina la
    forma con ciò che rappresenta, in inglese: un cubo rosso chiamato `car` diventa «The red box
    represents a car in the final scene (about 4.4 m long…). Replace it with the intended car…; do not
    reproduce the red box.»
    Senza nome resta un blocco di scena da escludere, e i controlli per il Compiler lo segnalano.
  - **Solo riferimento**: un aiuto per orientarti, escluso («Exclude … the simple 3D blocks»), e i
    suoi movimenti non vengono descritti.
  Nel prompt Compiler gli oggetti di scena compaiono solo se la guida porta anche le figure, e i loro
  movimenti non si descrivono (il Compiler trasferisce solo camera e soggetti associati): un oggetto
  di scena che si muove, come un'auto di passaggio, va segnato come Soggetto per trasferirne il moto.
  Nei progetti salvati prima di questa versione le forme con un nome e senza la vecchia casella
  diventano *Solo riferimento*.
  > **Attenzione:** le mesh importate da Blender funzionano allo stesso modo; senza nome restano la
  > planimetria della scena. Se sostituisci una forma (es. il parallelepipedo dell'auto) con un
  > modello importato, reimposta ruolo e nome sul nuovo oggetto.
  Sotto il prompt, i **controlli per il Compiler** segnalano figure con la stessa etichetta, nomi
  con caratteri vietati, figure che si somigliano e riprese più corte dei 4 s minimi di un cut.
- **Prompt per Ref2VA (esempio)**, richiuso sotto il primo: pezzi con le etichette
  `subject_definitions`, `retention_analysis` e `detailed_description`, con i segnaposto che imposti
  (di base `<Subject 1>` e `<Video 1>`).

### Scene da Blender
Crea un set semplice in Blender (anche con il Blender MCP), poi usa *File → Esporta → glTF 2.0* con il
formato **glTF Binary (.glb)** e **Fotocamere** attivo sotto *Includi*. In Stage usa **Importa GLB…**
nella sezione **Scena da Blender**.

- Ogni oggetto principale di Blender diventa un oggetto di Stage, che puoi selezionare, spostare,
  ruotare, scalare o nascondere. Puoi anche spostare e ruotare tutta la scena insieme.
- **Grigio neutro / Colori di Blender** sceglie l'aspetto della scena nel video guida.
- Il file resta incorporato nel progetto `.stage.json`. **Reimporta** sostituisce la scena e mantiene
  soggetto, camera e keyframe.
- Nomi facoltativi, applicati dal primo import: **`Stage_Subject`** (un oggetto vuoto con l'origine a
  terra, o una mesh appoggiata a terra, rivolti verso −Y di Blender) posiziona il manichino;
  **`Stage_Camera`** imposta inquadratura di partenza e focale, se non ci sono ancora keyframe.
  Nessuno dei due compare nel video.

Da chiedere al Blender MCP per un set: "usa primitive semplici, 1 unità = 1 m, pavimento a Z = 0, un
oggetto con un nome per ogni elemento, luci non necessarie; aggiungi `Stage_Subject` e `Stage_Camera`".

### Foto dell'ambiente
Per mettere i blocchi dove sono gli oggetti veri, carica una foto del luogo (per esempio il soggiorno)
con **Carica foto…** nella sezione **Foto dell'ambiente**, poi premi **Allinea la camera alla foto**:

- trascina le due linee **rosse** su due bordi paralleli del pavimento (i lati di un tappeto, le fughe
  delle piastrelle, la base del divano) e le due **blu** su due bordi perpendicolari ai primi;
- metti la **croce gialla** sul punto del pavimento che diventa l'origine della scena;
- dai la scala con il **segmento arancione** (una distanza nota sul pavimento) o con l'altezza della camera.
- facoltativo, **Ricava la luce da un'ombra**: punto bianco alla base di un oggetto verticale, punto giallo
  in cima, punto viola sulla punta della sua ombra a terra; il sole di Stage si gira come nella foto.

Per una **foto frontale** (la camera guarda dritta una parete, quindi i bordi trasversali restano
paralleli) scegli **1 punto di fuga**: le due linee rosse vanno in profondità, la linea blu segue un bordo
orizzontale e la focale si ricava dal rettangolo verde messo su una forma del pavimento di misure note
(una piastrella, il tappeto), oppure la scrivi a mano.

Mentre trascini un punto, una **lente** mostra la foto ingrandita attorno a lui; tieni premuto **Shift**
per i movimenti fini.

La camera segue le linee mentre le trascini (focale, altezza, inclinazione e roll) e la griglia del
pavimento combacia con la foto. Poi piazzi i blocchi sugli oggetti veri. La foto si vede solo nella
vista camera: non entra nel video guida, nelle immagini guida né nel pacchetto, e si suppone non
ritagliata (centro ottico al centro). Resta salvata nel progetto.

## Struttura del progetto

```
app/                  l'applicazione Stage (Vite + TypeScript + React + Three.js)
  src/engine/         scena 3D, operazioni di camera, interpolazione, camera a mano
  src/export/         codifica MP4 (WebCodecs + mp4-muxer), generatore di prompt, salvataggio file
  src/ui/             pannello, timeline, finestra di export, barra del progetto
  src/i18n.ts         testi in italiano e inglese
Start-Stage.bat       avvio per Windows
Start-Stage.command   avvio per macOS
CHANGELOG.md          modifiche per versione
```

## Sviluppo

```bash
cd app
npm install
npm run dev      # server di sviluppo su http://localhost:5173
npm run build    # controllo dei tipi e build di produzione in app/dist
```

Ogni push su `main` viene compilato e pubblicato su GitHub Pages da
[.github/workflows/deploy.yml](.github/workflows/deploy.yml).

## Prossimi sviluppi

In programma (le modifiche fatte finora sono in [CHANGELOG.md](CHANGELOG.md)):

1. Maniglie spline (Bézier) sui percorsi della camera e degli oggetti.
2. Camminata ciclica del manichino (gambe e braccia articolate).
3. Un'immagine per keyframe, legenda dei tasti a scomparsa, scorciatoie per gli oggetti della scena,
   libreria dei movimenti, preset dolly zoom.
4. Fino a tre soggetti con nomi, colori e pose pronte (solo se i test ne mostrano l'utilità).

## Licenza

[MIT](LICENSE)
