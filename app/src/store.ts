import type { MannequinPose } from './engine/pose';
import type { LightDirection, PhotoLine, PhotoPoint } from './engine/photoMatch';
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';

export type Vec3 = [number, number, number];

export interface CameraState {
  pos: Vec3;
  target: Vec3;
  /** gradi */
  roll: number;
  /** mm, formato full frame */
  focal: number;
}

export type PrimitiveKind = 'cubo' | 'sfera' | 'cilindro' | 'pannello';
export type ObjectKind = PrimitiveKind | 'manichino' | 'importato';

/** Colori degli oggetti: il grigio usa il tono, gli altri sono pieni. */
export type ColorId = 'grigio' | 'bianco' | 'nero' | 'rosso' | 'blu' | 'giallo' | 'verde' | 'arancio';

export const COLOR_IDS: ColorId[] = ['grigio', 'bianco', 'nero', 'rosso', 'blu', 'giallo', 'verde', 'arancio'];

export const COLOR_HEX: Record<Exclude<ColorId, 'grigio'>, string> = {
  bianco: '#f2f2f2', nero: '#262626', rosso: '#d33a2c', blu: '#2f6fd6', giallo: '#f2c230', verde: '#3aa655', arancio: '#e07b39',
};

/** Colore CSS di un oggetto (il grigio dipende dal tono). */
export function colorCss(o: { color?: ColorId; tone: number }) {
  if (o.color && o.color !== 'grigio') return COLOR_HEX[o.color];
  const g = Math.round((0.15 + o.tone * 0.8) * 255);
  return `rgb(${g}, ${g}, ${g})`;
}

/** Posa di un oggetto in un istante. */
export interface ObjectPose {
  pos: Vec3;
  /** gradi */
  rot: Vec3;
  scale: Vec3;
  /** posa del corpo del manichino (solo manichini) */
  pose?: MannequinPose;
}

/** Keyframe di un oggetto: la curva vale per il tratto che parte da qui. */
export interface ObjectKey extends ObjectPose {
  id: string;
  time: number;
  easing: Easing;
  /**
   * Posa del corpo del manichino in questo keyframe (pose animate). Assente = la posa fissa
   * dell'oggetto: i progetti senza pose animate restano come prima.
   */
  pose?: MannequinPose;
}

export type ObjectRole = 'subject' | 'prop' | 'helper';

/** Una cella della forma di un blocco modellato: angoli minimo e massimo nel sistema dell'oggetto. */
export interface BoxCell {
  min: Vec3;
  max: Vec3;
}

/** Gruppo di oggetti: si seleziona con un clic su un membro e si sposta tutto insieme. */
export interface ObjectGroup {
  id: string;
  name: string;
  /**
   * Nome automatico («Gruppo 3»), non dato dall'utente: il gruppo non entra nei testi né nel manifest
   * come oggetto (resta solo nel video guida). Sparisce quando l'utente lo rinomina.
   */
  auto?: true;
}

/** Dove si è aperto il menu del clic destro: su un oggetto (e su quale faccia, se è un blocco) o nel vuoto. */
export interface SceneMenuTarget {
  x: number;
  y: number;
  /** oggetto cliccato; assente = clic nel vuoto */
  objectId?: string;
  /** faccia del blocco cliccata (per estrudere) */
  face?: { axis: 0 | 1 | 2; sign: 1 | -1 };
  /** cella del blocco modellato a cui appartiene la faccia */
  cell?: number;
  /** punto del pavimento sotto il clic (per aggiungere lì un oggetto) */
  floor?: Vec3;
}

/** Id di selezione di un gruppo. */
export const isGroupSel = (id: string | null | undefined): id is string => !!id && id.startsWith('grp-');

export interface SceneObject extends ObjectPose {
  id: string;
  kind: ObjectKind;
  name: string;
  /** tono di grigio 0 (scuro) .. 1 (chiaro), per il colore grigio */
  tone: number;
  color?: ColorId;
  /** manichino: altezza in metri */
  height?: number;
  /** manichino: angoli delle articolazioni (gradi); senza, posa neutra */
  pose?: MannequinPose;
  /** nome scelto dall'utente (compare anche nel prompt); senza, tipo e numero */
  label?: string;
  /**
   * Cosa rappresenta una forma (non i manichini, che sono sempre personaggi):
   * - 'subject': un soggetto da associare nel Compiler (l'auto protagonista, un animale…)
   * - 'prop' (predefinito): un oggetto della scena finale descritto dal nome ("car", "table")
   * - 'helper': solo riferimento, non va riprodotto
   */
  role?: ObjectRole;
  /**
   * Cubi e pannelli modellati con l'estrusione: la forma è l'unione di queste celle (scatole nel sistema
   * dell'oggetto, in unità del blocco di base, prima della scala). L'ingombro resta centrato sull'origine.
   * Assente = il blocco di base.
   */
  cells?: BoxCell[];
  /** timeline propria; senza keyframe valgono pos, rot e scale */
  keys?: ObjectKey[];
  /** non proietta ombra (assente = la proietta) */
  noShadow?: boolean;
  /** gruppo a cui appartiene (si sposta e si seleziona insieme agli altri membri) */
  groupId?: string;
  /** oggetti importati: posizione nell'elenco degli oggetti del file */
  source?: number;
  hidden?: boolean;
}

/** Scena importata da Blender: il file intero resta nel progetto. */
export interface BlenderScene {
  id: string;
  fileName: string;
  /** contenuto del file in base64; vuoto finché non è riletto dal salvataggio automatico */
  glb: string;
  bytes: number;
  /** spostamento e rotazione di tutta la scena */
  offset: Vec3;
  yaw: number;
}

/** Linee tracciate sulla foto per ricavare la camera (punti 0..1 da sinistra e dall'alto). */
export interface PhotoAlign {
  /**
   * Due punti di fuga (foto d'angolo) o uno solo (foto frontale). Con due: due linee parallele lungo una
   * direzione del pavimento, poi due lungo la direzione perpendicolare. Con uno: due linee in
   * profondità, poi una linea orizzontale perpendicolare (la quarta non si usa).
   */
  mode: '2vp' | '1vp';
  lines: [PhotoLine, PhotoLine, PhotoLine, PhotoLine];
  /** un punto di fuga: focale da un rettangolo sul pavimento o data a mano */
  focalKind: 'rect' | 'manual';
  /** angoli del rettangolo in ordine (il primo lato va dal primo al secondo angolo) */
  rect: [PhotoPoint, PhotoPoint, PhotoPoint, PhotoPoint];
  /** lati del rettangolo in metri: primo (angoli 1-2) e secondo (angoli 2-3) */
  rectSides: [number, number];
  focalMm: number;
  /** punto del pavimento che diventa l'origine della scena */
  origin: PhotoPoint;
  /** scala: segmento sul pavimento di lunghezza nota, oppure altezza della camera */
  scaleKind: 'distance' | 'height';
  ref: PhotoLine;
  refMeters: number;
  height: number;
  /** luce dall'ombra: base di un oggetto verticale, sua cima, punta della sua ombra */
  shadow?: [PhotoPoint, PhotoPoint, PhotoPoint];
}

/**
 * Foto dell'ambiente sotto la scena: si vede solo nella vista camera di Stage, mai nel video guida
 * né nelle immagini guida.
 */
export interface EnvPhoto {
  id: string;
  fileName: string;
  /** immagine (data URL); vuota finché non è riletta dal salvataggio automatico */
  data: string;
  width: number;
  height: number;
  show: boolean;
  /** 0..1 */
  opacity: number;
  align: PhotoAlign;
}

export const LINES_2VP: PhotoAlign['lines'] = [
  [[0.08, 0.72], [0.42, 0.6]], [[0.12, 0.95], [0.46, 0.76]],
  [[0.92, 0.72], [0.58, 0.6]], [[0.88, 0.95], [0.54, 0.76]],
];
export const LINES_1VP: PhotoAlign['lines'] = [
  [[0.22, 0.95], [0.4, 0.62]], [[0.78, 0.95], [0.6, 0.62]],
  [[0.3, 0.9], [0.7, 0.9]], [[0.3, 0.9], [0.7, 0.9]],
];

export const DEFAULT_PHOTO_ALIGN: PhotoAlign = {
  mode: '2vp',
  focalKind: 'rect',
  rect: [[0.44, 0.84], [0.56, 0.84], [0.545, 0.77], [0.455, 0.77]],
  rectSides: [1, 1],
  focalMm: 35,
  lines: LINES_2VP,
  origin: [0.5, 0.82],
  scaleKind: 'distance',
  ref: [[0.4, 0.88], [0.6, 0.88]],
  refMeters: 1,
  height: 1.5,
};

/** Cosa rappresenta il soggetto nel video guida (anteprima ed export). */
export type SubjectMode = 'manichino' | 'cilindro' | 'blocco' | 'nessuno';

export interface StyleState {
  subject: SubjectMode;
  grid: 'marcata' | 'leggera' | 'scacchiera';
  bg: 'chiaro' | 'medio' | 'scuro';
  refs: boolean;
  /** aspetto della scena importata nel video guida */
  sceneLook: 'grigio' | 'colori';
  /** ombre degli oggetti (assente = sì) */
  shadows?: boolean;
  /** direzione della luce scelta dall'utente (assente = quella di sempre) */
  light?: LightDirection;
}

/** Luce di sempre: sole a (4, 8, 5), alto e alle spalle a destra della camera di partenza. */
export const DEFAULT_LIGHT: LightDirection = { azimuth: 38.66, elevation: 51.33 };

export interface HandheldState {
  enabled: boolean;
  /** 0..1 */
  intensity: number;
  /** moltiplicatore di velocità del tremolio, 0.3 (lento) .. 3 (nervoso) */
  frequency: number;
  /** variante del tremolio */
  seed: number;
}

export type Lang = 'it' | 'en';

/** Lingua salvata, altrimenti quella del browser (italiano se il browser è in italiano). */
function initialLang(): Lang {
  try {
    const saved = localStorage.getItem('stage:lang');
    if (saved === 'it' || saved === 'en') return saved;
  } catch {
    // archiviazione non disponibile
  }
  return (globalThis.navigator?.language ?? 'en').toLowerCase().startsWith('it') ? 'it' : 'en';
}

const LANG = initialLang();

export type Aspect = '16:9' | '9:16';
export type GizmoMode = 'translate' | 'rotate' | 'scale';

/** Curva del tratto che parte da un keyframe e arriva al successivo. */
export type Easing = 'linear' | 'in' | 'out' | 'inout' | 'hold';
/**
 * Arco: la camera gira attorno al target (orbite). Lineare: linea retta (dolly, truck, crane).
 * Panoramica: la camera ruota su se stessa (pan, tilt).
 */
export type PathMode = 'arc' | 'linear' | 'pan';

export interface Keyframe {
  id: string;
  /** secondi */
  time: number;
  camera: CameraState;
  easing: Easing;
  path: PathMode;
  /** panoramica: giri completi in più rispetto alla via breve (positivo = verso sinistra) */
  extraTurns?: number;
}

/** Posizione a terra e direzione del soggetto (gradi). */
export interface SubjectPose {
  pos: Vec3;
  yaw: number;
  /** manichino in posa: angoli e scala (altezza / 1,8 m), per i punti del corpo */
  body?: { pose: MannequinPose; k: number };
}

/**
 * Inseguimento: la camera si sposta insieme all'oggetto agganciato. Parallelo: trasla con lui
 * (carrello parallelo). Alle spalle: gira anche con lui quando si volta.
 */
export type FollowMode = 'off' | 'parallel' | 'behind';

/** Target della camera agganciato a un punto di un oggetto (facoltativo). */
export interface TargetLock {
  enabled: boolean;
  /** oggetto agganciato; null = il soggetto principale */
  targetId?: string | null;
  /** metri, nel riferimento dell'oggetto: X alla sua sinistra, Y in alto, Z davanti */
  offset: Vec3;
  /** la camera segue l'oggetto (assente = no); funziona anche senza agganciare lo sguardo */
  follow?: FollowMode;
}

export interface AppState {
  /** lingua dell'interfaccia (preferenza del browser, non fa parte del progetto) */
  lang: Lang;
  projectName: string;
  /** identità del progetto, stabile fra salvataggi, rinomine ed export (pacchetto per il Compiler) */
  projectId: string;
  exportRes: 720 | 1080;
  /** traccia audio muta nel video esportato */
  exportAudio: boolean;
  // timeline
  duration: number;
  fps: number;
  keyframes: Keyframe[];
  time: number;
  playing: boolean;
  loop: boolean;
  selectedKey: string | null;
  /** keyframe di oggetto selezionato (gli id sono unici in tutta la scena) */
  selectedObjKey: string | null;
  /** keyframe selezionati insieme con Shift (camera e oggetti); vale solo se contiene la selezione principale */
  selectedKeys: string[];
  /** oggetti con keyframe spostati a mano e non ancora salvati */
  pendingPoses: Record<string, ObjectPose>;
  /** oggetto che fa da soggetto principale (inquadrature, preset, aggancio, prompt); null = nessuno */
  subjectId: string | null;
  lock: TargetLock;
  /** la camera è stata mossa e differisce dalla timeline nel punto corrente */
  dirty: boolean;

  aspect: Aspect;
  thirds: boolean;
  /** croce al centro dell'inquadratura (solo anteprima) */
  center: boolean;
  /** aree di sicurezza azione 93% e titoli 90% (solo anteprima) */
  safe: boolean;
  handheld: HandheldState;
  camera: CameraState;
  /** moltiplicatore di velocità per tastiera e pulsanti */
  speed: number;
  /** avviso breve sopra la vista camera (chiave di traduzione), con l'istante in cui è apparso */
  notice: { key: string; at: number } | null;
  /** estrusione (E) o spostamento di una faccia (G) in corso nella vista regia: misura in cm e cifre scritte */
  faceEdit: { kind: 'extrude' | 'move'; cm: number; typed: string | null } | null;
  objects: SceneObject[];
  /** gruppi di oggetti (i membri lo dicono con groupId) */
  groups: ObjectGroup[];
  /** oggetti selezionati insieme con Shift; vale solo se comprende selectedId */
  selectedIds: string[];
  /** menu del clic destro sulla scena (vista regia o elenco), aperto in questo punto dello schermo */
  sceneMenu: SceneMenuTarget | null;
  blenderScene: BlenderScene | null;
  /** foto dell'ambiente (solo vista camera) */
  photo: EnvPhoto | null;
  /** strumento di allineamento alla foto aperto (non salvato) */
  photoEditing: boolean;
  /** scala dal gizmo con il lato opposto fermo (preferenza dell'interfaccia, non salvata) */
  scaleFromSide: boolean;
  /** strumento "luce dall'ombra" sulla foto aperto (non salvato) */
  photoLightTool: boolean;
  selectedId: string | null;
  gizmo: GizmoMode;
  style: StyleState;
}

export const MANNEQUIN_ID = 'manichino';

/** Selezioni speciali in vista regia: la camera e il suo punto mirato (non sono oggetti). */
export const CAMERA_SEL = '@camera';
export const TARGET_SEL = '@target';
export const isCameraSel = (id: string | null) => id === CAMERA_SEL || id === TARGET_SEL;
/** altezza del modello del manichino: l'altezza del soggetto la scala in proporzione */
export const MANNEQUIN_HEIGHT = 1.8;
export const SUBJECT_HEIGHT_MIN = 1.0;
export const SUBJECT_HEIGHT_MAX = 2.1;

const BASE_HEIGHT: Record<PrimitiveKind, number> = { cubo: 1, sfera: 1, cilindro: 1, pannello: 2 };

/** Altezza di un oggetto in metri (per inquadrature e prompt). */
export function objectHeight(o: SceneObject) {
  if (o.kind === 'manichino') return o.height ?? MANNEQUIN_HEIGHT;
  if (o.kind === 'importato') return MANNEQUIN_HEIGHT;
  if (o.cells?.length) return cellsSize(o.cells)[1] * Math.abs(o.scale[1]);
  return BASE_HEIGHT[o.kind] * Math.abs(o.scale[1]);
}

/** Ingombro delle celle lungo gli assi dell'oggetto (unità del blocco di base). */
export function cellsSize(cells: BoxCell[]): Vec3 {
  const d: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) d[i] = Math.max(...cells.map(c => c.max[i])) - Math.min(...cells.map(c => c.min[i]));
  return d;
}

/** Ingombro degli oggetti importati a scala 1 (asse x, y, z), per id; lo riempie la lettura del file. */
export const importedBaseSize = new Map<string, Vec3>();
export const BASE_SIZE: Record<PrimitiveKind, Vec3> = { cubo: [1, 1, 1], sfera: [1, 1, 1], cilindro: [1, 1, 1], pannello: [2, 2, 0.05] };

/** Dimensioni in metri lungo gli assi dell'oggetto (x, y, z); null per i manichini o se non note. */
export function objectSize(o: SceneObject, scale: Vec3 = o.scale): Vec3 | null {
  const base = o.kind === 'manichino' ? null : o.kind === 'importato' ? importedBaseSize.get(o.id) : o.cells?.length ? cellsSize(o.cells) : BASE_SIZE[o.kind];
  return base ? [base[0] * Math.abs(scale[0]), base[1] * Math.abs(scale[1]), base[2] * Math.abs(scale[2])] : null;
}

export const subjectObject = (s: AppState): SceneObject | null =>
  (s.subjectId ? s.objects.find(o => o.id === s.subjectId) : undefined) ?? null;

/** Altezza del soggetto principale; senza soggetto quella di una persona. */
export function subjectHeight(s: AppState) {
  const o = subjectObject(s);
  return o ? objectHeight(o) : MANNEQUIN_HEIGHT;
}

/** Fattore di scala del soggetto rispetto al modello del manichino. */
export const subjectScale = (s: AppState) => subjectHeight(s) / MANNEQUIN_HEIGHT;

export const isMannequin = (o: SceneObject | null | undefined) => o?.kind === 'manichino';

export const DEFAULT_STYLE: StyleState = { subject: 'manichino', grid: 'marcata', bg: 'chiaro', refs: false, sceneLook: 'grigio' };

export const DEFAULT_MANNEQUIN: SceneObject = {
  id: 'manichino', kind: 'manichino', name: 'Manichino', pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], tone: 0.6, color: 'grigio',
};

export const DEFAULT_LOCK: TargetLock = { enabled: false, targetId: null, offset: [0, 1.3, 0] };

export const DEFAULT_CAMERA: CameraState = { pos: [0, 1.5, 5], target: [0, 1.1, 0], roll: 0, focal: 35 };

export const store = createStore<AppState>()(() => ({
  lang: LANG,
  projectName: LANG === 'it' ? 'Nuovo movimento' : 'New shot',
  projectId: crypto.randomUUID(),
  exportRes: 1080,
  exportAudio: true,
  duration: 5,
  fps: 24,
  keyframes: [],
  time: 0,
  playing: false,
  loop: true,
  selectedKey: null,
  selectedKeys: [],
  selectedObjKey: null,
  pendingPoses: {},
  subjectId: 'manichino',
  lock: DEFAULT_LOCK,
  dirty: false,
  aspect: '16:9',
  thirds: false,
  center: false,
  safe: false,
  handheld: { enabled: false, intensity: 0.35, frequency: 1, seed: 1 },
  camera: DEFAULT_CAMERA,
  speed: 1,
  notice: null,
  faceEdit: null,
  objects: [DEFAULT_MANNEQUIN],
  groups: [],
  selectedIds: [],
  sceneMenu: null,
  blenderScene: null,
  photo: null,
  photoEditing: false,
  scaleFromSide: false,
  photoLightTool: false,
  selectedId: null,
  gizmo: 'translate',
  style: DEFAULT_STYLE,
}));

/** Stato all'avvio: "Nuovo" riparte da qui. */
export const INITIAL_STATE: AppState = store.getState();

export const useApp = <T,>(selector: (s: AppState) => T): T => useStore(store, selector);

export const setState = store.setState;

export function setStyle(patch: Partial<StyleState>) {
  setState(s => ({ style: { ...s.style, ...patch } }));
}

export function setCamera(patch: Partial<CameraState>) {
  setState(s => ({ camera: { ...s.camera, ...patch } }));
}

export function updateObject(id: string, patch: Partial<SceneObject>) {
  setState(s => ({ objects: s.objects.map(o => (o.id === id ? { ...o, ...patch } : o)) }));
}

export type AddableKind = PrimitiveKind | 'manichino';

export const OBJECT_NAMES: Record<AddableKind, string> = {
  manichino: 'Manichino',
  cubo: 'Cubo',
  sfera: 'Sfera',
  cilindro: 'Cilindro',
  pannello: 'Pannello',
};

export function addObject(kind: AddableKind) {
  const s = store.getState();
  const n = s.objects.filter(o => o.kind === kind).length + 1;
  const angle = s.objects.length * 0.9;
  const y = kind === 'manichino' ? 0 : kind === 'pannello' ? 1 : 0.5;
  const pos: Vec3 = [Math.sin(angle) * 2.2, y, -Math.abs(Math.cos(angle)) * 2.2 - 0.5];
  const obj: SceneObject = {
    id: `${kind}-${crypto.randomUUID().slice(0, 8)}`,
    kind,
    name: `${OBJECT_NAMES[kind]} ${n}`,
    pos,
    rot: [0, 0, 0],
    scale: [1, 1, 1],
    tone: kind === 'manichino' ? 0.6 : 0.55,
    color: 'grigio',
  };
  setState({
    objects: [...s.objects, obj],
    selectedId: obj.id,
    // il primo manichino in una scena senza soggetto lo diventa
    subjectId: s.subjectId ?? (kind === 'manichino' ? obj.id : null),
  });
}

export function removeObject(id: string) {
  setState(s => {
    // un gruppo rimasto con un solo membro si scioglie
    const { objects, groups } = dissolveSmallGroups(s.objects.filter(o => o.id !== id), s.groups);
    const { [id]: _removed, ...pendingPoses } = s.pendingPoses;
    const gone = s.selectedId === id || (isGroupSel(s.selectedId) && !groups.some(g => g.id === s.selectedId));
    return {
      objects,
      groups,
      pendingPoses,
      selectedId: gone ? null : s.selectedId,
      selectedIds: s.selectedIds.filter(x => x !== id),
      subjectId: s.subjectId === id ? objects.find(o => o.kind === 'manichino')?.id ?? null : s.subjectId,
      lock: s.lock.targetId === id ? { ...s.lock, targetId: null } : s.lock,
    };
  });
}

/** Mostra un avviso breve sopra la vista camera (ripetuto di continuo, non ridisegna l'interfaccia). */
export function flashNotice(key: string) {
  const n = store.getState().notice;
  const now = performance.now();
  if (n && n.key === key && now - n.at < 1000) return;
  setState({ notice: { key, at: now } });
}

/** Gruppi con meno di due membri si sciolgono: i membri restano liberi. */
export function dissolveSmallGroups(objects: SceneObject[], groups: ObjectGroup[]): { objects: SceneObject[]; groups: ObjectGroup[] } {
  const count = new Map<string, number>();
  for (const o of objects) if (o.groupId) count.set(o.groupId, (count.get(o.groupId) ?? 0) + 1);
  const keep = groups.filter(g => (count.get(g.id) ?? 0) >= 2);
  if (keep.length === groups.length && objects.every(o => !o.groupId || keep.some(g => g.id === o.groupId))) return { objects, groups };
  const ids = new Set(keep.map(g => g.id));
  return {
    groups: keep,
    objects: objects.map(o => (o.groupId && !ids.has(o.groupId) ? { ...o, groupId: undefined } : o)),
  };
}
