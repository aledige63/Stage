import type { LightDirection } from './engine/photoMatch';
import { cleanPose } from './engine/pose';
import { dissolveSmallGroups, isGroupSel, type ObjectGroup, DEFAULT_CAMERA, DEFAULT_PHOTO_ALIGN, INITIAL_STATE, type PhotoAlign, DEFAULT_LOCK, DEFAULT_STYLE, MANNEQUIN_ID, setState, store, type AppState, type ColorId, type ObjectKey, type SceneObject, type Vec3 } from './store';
import { pickSaveTarget, sanitizeFileName } from './export/files';
import { t } from './i18n';
import { clearHistory } from './history';

// Formato del file di progetto (.stage.json). Contiene solo i dati, non lo stato
// temporaneo dell'interfaccia (testina, selezione, riproduzione).

const FORMAT = 'stage-project';
// 4: ruolo degli oggetti (role) al posto di "mapped"
const VERSION = 4;
const AUTOSAVE_KEY = 'stage:autosave';
// il file della scena può superare il limite di localStorage: nel salvataggio automatico sta in IndexedDB
const SCENE_DB = 'stage';
const SCENE_STORE = 'scene';
const PHOTO_PREFIX = 'photo:';

export const SAVED_KEYS = [
  'projectName', 'projectId', 'exportRes', 'exportAudio', 'duration', 'fps', 'keyframes', 'lock', 'subjectId', 'loop',
  'aspect', 'thirds', 'center', 'safe', 'handheld', 'camera', 'speed', 'objects', 'groups', 'blenderScene', 'photo', 'style',
] as const;

type SavedState = Pick<AppState, (typeof SAVED_KEYS)[number]>;

interface ProjectFile {
  format: typeof FORMAT;
  version: number;
  savedAt: string;
  data: SavedState;
}

function snapshot(): ProjectFile {
  return projectFileOf(store.getState());
}

/** Il file di progetto di uno stato (anche un'istantanea, per l'allegato del pacchetto). */
export function projectFileOf(s: AppState): ProjectFile {
  const data = Object.fromEntries(SAVED_KEYS.map(k => [k, s[k]])) as SavedState;
  return { format: FORMAT, version: VERSION, savedAt: new Date().toISOString(), data };
}

function isVec3(x: unknown): boolean {
  return Array.isArray(x) && x.length === 3 && x.every(n => typeof n === 'number' && Number.isFinite(n));
}

const isPoint = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every(n => typeof n === 'number' && Number.isFinite(n));
const isLine = (l: unknown) => Array.isArray(l) && l.length === 2 && l.every(isPoint);

function isPhotoAlign(a: unknown): boolean {
  const x = a as Partial<PhotoAlign> | undefined;
  return !!x && Array.isArray(x.lines) && x.lines.length === 4 && x.lines.every(isLine) && isPoint(x.origin) && isLine(x.ref)
    && typeof x.refMeters === 'number' && typeof x.height === 'number';
}

const validLight = (l: unknown) => l === undefined
  || (typeof l === 'object' && l !== null && Number.isFinite((l as { azimuth: number }).azimuth) && Number.isFinite((l as { elevation: number }).elevation));

const validPoint = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every(x => Number.isFinite(x));

/** Luce letta da un file: l'origine «foto» vale solo con i tre punti dell'ombra, altrimenti è «a mano». */
function cleanLight(l: LightDirection | undefined): LightDirection | undefined {
  if (!l || !validLight(l)) return undefined;
  const fromPhoto = l.source === 'photo_shadow' && Array.isArray(l.shadow) && l.shadow.length === 3 && l.shadow.every(validPoint);
  return fromPhoto
    ? { azimuth: l.azimuth, elevation: l.elevation, source: 'photo_shadow', ...(typeof l.photoId === 'string' ? { photoId: l.photoId } : {}), shadow: l.shadow }
    : { azimuth: l.azimuth, elevation: l.elevation, source: 'manual' };
}

/** Allineamento letto da un file: i campi mancanti (versioni precedenti) prendono i valori di partenza. */
function cleanAlign(a: PhotoAlign): PhotoAlign {
  const x = { ...DEFAULT_PHOTO_ALIGN, ...a };
  return {
    ...x,
    mode: x.mode === '1vp' ? '1vp' : '2vp',
    focalKind: x.focalKind === 'manual' ? 'manual' : 'rect',
    scaleKind: x.scaleKind === 'height' ? 'height' : 'distance',
    rect: Array.isArray(x.rect) && x.rect.length === 4 && x.rect.every(isPoint) ? x.rect : DEFAULT_PHOTO_ALIGN.rect,
    rectSides: Array.isArray(x.rectSides) && x.rectSides.length === 2 && x.rectSides.every(n => typeof n === 'number' && n > 0) ? x.rectSides : DEFAULT_PHOTO_ALIGN.rectSides,
    focalMm: typeof x.focalMm === 'number' && x.focalMm > 0 ? x.focalMm : DEFAULT_PHOTO_ALIGN.focalMm,
  };
}

/** Controlli minimi: un file sbagliato non deve rompere la scena. */
export function validate(raw: unknown): SavedState {
  const f = raw as Partial<ProjectFile>;
  if (!f || f.format !== FORMAT || typeof f.data !== 'object' || f.data === null) {
    throw new Error(t('err.notProject'));
  }
  if (typeof f.version === 'number' && f.version > VERSION) {
    throw new Error(t('err.newerVersion'));
  }
  const d = f.data as Partial<SavedState> & Legacy;
  // la scena può anche non avere manichini (dalla versione 3)
  if (!Array.isArray(d.objects)) throw new Error(t('err.badObject', { name: '?' }));
  if (!Array.isArray(d.keyframes)) throw new Error(t('err.noKeyframes'));
  if (d.subjectKeys !== undefined) {
    if (!Array.isArray(d.subjectKeys)) throw new Error(t('err.badKeyframe'));
    for (const k of d.subjectKeys) if (typeof k.time !== 'number' || !isVec3(k.pos) || typeof k.yaw !== 'number') throw new Error(t('err.badKeyframe'));
  }
  for (const o of d.objects) {
    for (const k of o.keys ?? []) {
      if (typeof k.time !== 'number' || !isVec3(k.pos) || !isVec3(k.rot) || !isVec3(k.scale)) throw new Error(t('err.badKeyframe'));
    }
  }
  if (d.lock !== undefined && !isVec3(d.lock?.offset)) throw new Error(t('err.badKeyframe'));
  const b = d.blenderScene;
  if (b && (typeof b.id !== 'string' || typeof b.glb !== 'string' || !isVec3(b.offset))) throw new Error(t('err.badScene'));
  const ph = d.photo;
  if (ph && (typeof ph.id !== 'string' || typeof ph.data !== 'string' || !isPhotoAlign(ph.align))) throw new Error(t('err.badPhoto'));
  for (const o of d.objects) if (!isVec3(o.pos) || !isVec3(o.rot) || !isVec3(o.scale)) throw new Error(t('err.badObject', { name: o.name }));
  for (const k of d.keyframes) {
    if (typeof k.time !== 'number' || !isVec3(k.camera?.pos) || !isVec3(k.camera?.target)) throw new Error(t('err.badKeyframe'));
  }
  // la versione del file serve alla conversione (migrateObjects), poi si toglie
  return { ...d, fileVersion: typeof f.version === 'number' ? f.version : 1 } as SavedState;
}

/** Campi dei progetti precedenti (versioni 1 e 2), convertiti all'apertura. */
interface Legacy {
  /** versione del file letto (aggiunta da validate) */
  fileVersion?: number;
  subjectHeight?: number;
  subjectKeys?: { id: string; time: number; pos: Vec3; yaw: number; easing: ObjectKey['easing'] }[];
}

const LEGACY_MANN_COLORS: Record<string, ColorId> = { grigio: 'grigio', bianco: 'bianco', arancio: 'arancio' };

export function migrateObjects(d: SavedState & Legacy): SceneObject[] {
  const mann = LEGACY_MANN_COLORS[(d.style as { mann?: string } | undefined)?.mann ?? ''] ?? 'grigio';
  return d.objects.map(o => {
    // posa del manichino: solo articolazioni note e dentro i limiti (progetti vecchi = posa neutra)
    if (o.pose !== undefined) o = { ...o, pose: cleanPose(o.pose) };
    // pose animate: la posa di ogni keyframe, con le stesse regole
    if (o.keys?.some(k => k.pose !== undefined)) o = { ...o, keys: o.keys.map(k => (k.pose !== undefined ? { ...k, pose: cleanPose(k.pose) ?? {} } : k)) };
    // la vecchia casella "rappresenta un soggetto" (file fino alla versione 3) diventa il ruolo. Le forme
    // non segnate erano escluse dal prompt: quelle con un nome diventano "solo riferimento", così non
    // compaiono di colpo come oggetti della scena finale; l'utente le promuove a mano. Senza nome
    // restano oggetti di scena senza nome, che si trattano già come blocchi esclusi.
    const { mapped, ...rest } = o as SceneObject & { mapped?: boolean };
    if (mapped !== undefined) o = { ...rest, role: rest.role ?? (mapped ? 'subject' : undefined) };
    if ((d.fileVersion ?? VERSION) < 4 && o.kind !== 'manichino' && !mapped && !o.role && o.label?.trim()) o = { ...o, role: 'helper' };
    if (o.role !== undefined && !['subject', 'prop', 'helper'].includes(o.role)) o = { ...o, role: undefined };
    // forma modellata: solo celle valide (tre numeri per angolo, max > min), e solo su cubi e pannelli
    if (o.cells !== undefined) {
      const vec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === 'number' && Number.isFinite(n));
      const cells = (o.kind === 'cubo' || o.kind === 'pannello') && Array.isArray(o.cells)
        ? o.cells.filter(c => !!c && vec(c.min) && vec(c.max) && c.min.every((v, i) => c.max[i] > v)) : [];
      o = { ...o, cells: cells.length ? cells.map(c => ({ min: [...c.min] as Vec3, max: [...c.max] as Vec3 })) : undefined };
    }
    if (o.id !== MANNEQUIN_ID || o.color) return o;
    // il vecchio manichino unico: colore dallo stile, altezza e keyframe del soggetto
    const keys = d.subjectKeys?.map(k => ({ id: k.id, time: k.time, easing: k.easing, pos: k.pos, rot: [0, k.yaw, 0] as Vec3, scale: [1, 1, 1] as Vec3 }));
    return { ...o, color: mann, height: d.subjectHeight, keys: keys?.length ? keys : undefined };
  });
}

/** Gruppi letti da un file: solo voci valide, e solo quelli con almeno due membri. */
function cleanGroups(objects: SceneObject[], raw: unknown): { objects: SceneObject[]; groups: ObjectGroup[] } {
  const groups = (Array.isArray(raw) ? raw : [])
    .filter((g): g is ObjectGroup => !!g && typeof g.id === 'string' && isGroupSel(g.id) && typeof g.name === 'string')
    .map(g => (g.auto === true ? { id: g.id, name: g.name, auto: true as const } : { id: g.id, name: g.name }));
  return dissolveSmallGroups(objects.map(o => (typeof o.groupId === 'string' ? o : { ...o, groupId: undefined })), groups);
}

function applyData(raw: SavedState) {
  const d = raw as SavedState & Legacy;
  const { objects, groups } = cleanGroups(migrateObjects(d), d.groups);
  const { subjectHeight: _h, subjectKeys: _k, fileVersion: _v, ...rest } = d;
  const { mann: _m, ...style } = { ...DEFAULT_STYLE, ...d.style } as typeof DEFAULT_STYLE & { mann?: string };
  setState({
    ...rest,
    // progetti salvati prima dell'ID: lo ricevono adesso e lo tengono dal prossimo salvataggio
    projectId: typeof d.projectId === 'string' && d.projectId.trim() ? d.projectId : crypto.randomUUID(),
    blenderScene: d.blenderScene ?? null,
    photo: d.photo ? { ...d.photo, align: cleanAlign(d.photo.align) } : null,
    photoEditing: false,
    photoLightTool: false,
    lock: { ...DEFAULT_LOCK, ...d.lock, follow: d.lock?.follow === 'parallel' || d.lock?.follow === 'behind' ? d.lock.follow : undefined },
    subjectId: d.subjectId !== undefined ? d.subjectId : objects.some(o => o.id === MANNEQUIN_ID) ? MANNEQUIN_ID : null,
    selectedObjKey: null,
    pendingPoses: {},
    ...dissolveSmallGroups(d.blenderScene ? objects : objects.filter(o => o.kind !== 'importato'), groups),
    selectedIds: [],
    exportAudio: d.exportAudio ?? true,
    center: d.center ?? false,
    safe: d.safe ?? false,
    handheld: d.handheld ?? store.getState().handheld,
    // progetti salvati prima dell'opzione "soggetto": manichino
    // una luce non valida torna quella di sempre
    style: { ...style, light: cleanLight(style.light) },
    camera: d.camera ?? d.keyframes[0]?.camera ?? DEFAULT_CAMERA,
    time: 0,
    playing: false,
    selectedId: null,
    selectedKey: null,
    dirty: false,
  });
}

export async function saveProject() {
  const s = store.getState();
  const name = sanitizeFileName(s.projectName) + '.stage.json';
  const target = await pickSaveTarget(name, t('file.project'), 'application/json', '.json');
  if (!target) return false;
  // all'avvio foto e scena tornano dall'archivio del browser con un attimo di ritardo: senza
  // aspettarle il file uscirebbe senza immagine né modello
  await restoring;
  const blob = new Blob([JSON.stringify(snapshot(), null, 2)], { type: 'application/json' });
  await target.write(blob);
  return true;
}

export async function openProject(file: File) {
  const data = validate(JSON.parse(await file.text()));
  applyData(data);
  clearHistory();
}

/** Svuota la scena e riporta tutto il progetto (durata, formato, stile, camera a mano...) allo stato iniziale. */
export function newProject() {
  setState({
    ...Object.fromEntries(SAVED_KEYS.map(k => [k, INITIAL_STATE[k]])),
    projectName: t('project.defaultName'),
    projectId: crypto.randomUUID(),
    selectedObjKey: null,
    pendingPoses: {},
    photoEditing: false,
    photoLightTool: false,
    gizmo: 'translate',
    selectedIds: [],
    time: 0,
    playing: false,
    selectedId: null,
    selectedKey: null,
    dirty: false,
  });
  clearHistory();
}

// ---------------------------------------------------------------------------
// Salvataggio automatico nel browser (resta solo su questo computer e browser)
// ---------------------------------------------------------------------------

function withSceneStore<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(SCENE_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(SCENE_STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const req = run(open.result.transaction(SCENE_STORE, mode).objectStore(SCENE_STORE));
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        open.result.close();
        resolve(req.result);
      };
    };
  });
}

/** File grandi (scena, foto) ancora in lettura dall'archivio dopo l'avvio; Salva li aspetta. */
let restoring: Promise<unknown> = Promise.resolve();

/** Riporta il file della scena nel progetto ripristinato; se manca, la scena viene tolta. */
async function restoreSceneFile(id: string) {
  let glb: string | undefined;
  try {
    glb = await withSceneStore<string | undefined>('readonly', s => s.get(id));
  } catch {
    // archivio non disponibile: come se il file mancasse
  }
  setState(s => {
    if (s.blenderScene?.id !== id) return s;
    return glb
      ? { blenderScene: { ...s.blenderScene, glb } }
      : { blenderScene: null, objects: s.objects.filter(o => o.kind !== 'importato') };
  });
  clearHistory();
}

/** Riporta la foto dell'ambiente nel progetto ripristinato; se manca, la foto viene tolta. */
async function restorePhotoFile(id: string) {
  let data: string | undefined;
  try {
    data = await withSceneStore<string | undefined>('readonly', s => s.get(PHOTO_PREFIX + id));
  } catch {
    // archivio non disponibile: come se il file mancasse
  }
  setState(s => {
    if (s.photo?.id !== id) return s;
    return data ? { photo: { ...s.photo, data } } : { photo: null };
  });
  clearHistory();
}

export function restoreAutosave() {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return;
    const data = validate(JSON.parse(raw));
    applyData(data);
    restoring = Promise.all([
      data.blenderScene ? restoreSceneFile(data.blenderScene.id) : null,
      data.photo ? restorePhotoFile(data.photo.id) : null,
    ]);
  } catch {
    // salvataggio assente o illeggibile: si parte da un progetto vuoto
  }
}

export function startAutosave() {
  let timer = 0;
  let last = '';
  let lastFiles = '';
  return store.subscribe(s => {
    // durante la riproduzione cambia solo la testina: niente da salvare
    if (s.playing) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      try {
        const file = snapshot();
        const scene = file.data.blenderScene;
        const photo = file.data.photo;
        // file grandi (scena e foto) in IndexedDB, ciascuno una volta sola; gli altri si tolgono
        const blobs: [string, string][] = [];
        if (scene?.glb) blobs.push([scene.id, scene.glb]);
        if (photo?.data) blobs.push([PHOTO_PREFIX + photo.id, photo.data]);
        const ids = blobs.map(b => b[0]).join('|');
        // finché un file non è ancora riletto dall'archivio non si riscrive niente (si perderebbe)
        const waiting = (scene && !scene.glb) || (photo && !photo.data);
        if (!waiting && blobs.length && ids !== lastFiles) {
          lastFiles = ids;
          void (async () => {
            await withSceneStore('readwrite', st => st.clear());
            for (const [id, value] of blobs) await withSceneStore('readwrite', st => st.put(value, id));
          })().catch(() => {
            // archiviazione non disponibile: scena e foto restano nei file di progetto salvati
          });
        }
        if (scene) file.data = { ...file.data, blenderScene: { ...scene, glb: '' } };
        if (photo) file.data = { ...file.data, photo: { ...photo, data: '' } };
        const json = JSON.stringify(file);
        if (json.length && json.slice(json.indexOf('"data"')) !== last) {
          last = json.slice(json.indexOf('"data"'));
          localStorage.setItem(AUTOSAVE_KEY, json);
        }
      } catch {
        // archiviazione non disponibile (navigazione privata): si continua senza
      }
    }, 800);
  });
}
