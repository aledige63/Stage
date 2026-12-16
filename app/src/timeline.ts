import * as THREE from 'three';
import {
  BASE_SIZE, OBJECT_NAMES, setState, store, updateObject,
  type AppState, type BoxCell, type CameraState, type Easing, type Keyframe, type ObjectKey, type ObjectPose, type PathMode, type SceneObject, type TargetLock, type Vec3,
} from './store';
import { panDelta } from './engine/interpolation';
import { baseCameraAt, currentPose, effectiveCamera, posedSubjectScale, subjectAt, toBaseAt, toBaseCamera } from './engine/subjectMotion';
import { pan } from './engine/cameraOps';
import { cellsCenter, cellsOf, detachedBox, extrudeCell, extrudeDepth, linkedSides, localToWorld, outerCell, shiftCells, shiftSides, type BoxFace, type CellSide } from './engine/extrude';

export const DURATION_MIN = 2;
export const DURATION_MAX = 15;
export const FPS_OPTIONS = [24, 25, 30];

const newKeyId = () => 'k-' + crypto.randomUUID().slice(0, 8);
const newObjKeyId = () => 'o-' + crypto.randomUUID().slice(0, 8);

const sortKeys = <K extends { time: number }>(keys: K[]) => [...keys].sort((a, b) => a.time - b.time);

export function snap(t: number, fps = store.getState().fps) {
  return Math.round(t * fps) / fps;
}

// ---------------------------------------------------------------------------
// "Sporco": la camera è stata mossa a mano e non coincide più con la timeline
// ---------------------------------------------------------------------------

let internal = false;

/** Aggiornamenti che provengono dalla timeline stessa (non rendono la camera "sporca"). */
function setFromTimeline(patch: Partial<AppState>) {
  internal = true;
  try {
    setState(patch);
  } finally {
    internal = false;
  }
}

store.subscribe((s, prev) => {
  if (!internal && s.camera !== prev.camera && s.keyframes.length > 0 && !s.dirty) {
    setState({ dirty: true });
  }
});

const NO_POSES: Record<string, ObjectPose> = {};

const allObjectKeys = (s: AppState) => s.objects.flatMap(o => o.keys ?? []);

// ---------------------------------------------------------------------------
// Riproduzione e posizionamento
// ---------------------------------------------------------------------------

/** Sposta la testina; camera e oggetti seguono le loro timeline (e l'eventuale aggancio). */
export function seek(t: number, opts: { snap?: boolean } = {}) {
  const s = store.getState();
  let time = THREE.MathUtils.clamp(t, 0, s.duration);
  if (opts.snap !== false) time = snap(time, s.fps);
  if (s.keyframes.length || s.lock.enabled || s.objects.some(o => o.keys?.length)) {
    setFromTimeline({ time, camera: baseCameraAt({ ...s, time }, time), pendingPoses: NO_POSES, dirty: false });
  } else {
    setState({ time, pendingPoses: NO_POSES });
  }
}

/** Avanzamento durante la riproduzione (chiamato dall'engine a ogni fotogramma). */
export function advance(dt: number) {
  const s = store.getState();
  let t = s.time + dt;
  if (t >= s.duration) {
    if (s.loop) t = t % s.duration;
    else {
      seek(s.duration, { snap: false });
      setState({ playing: false });
      return;
    }
  }
  seek(t, { snap: false });
}

export function togglePlay() {
  const s = store.getState();
  if (s.playing) {
    setState({ playing: false });
    seek(s.time);
    return;
  }
  if (s.time >= s.duration) seek(0);
  setState({ playing: true });
}

export function pause() {
  if (store.getState().playing) setState({ playing: false });
}

export function jumpKey(dir: 1 | -1) {
  const s = store.getState();
  const eps = 0.5 / s.fps;
  const times = [...s.keyframes, ...allObjectKeys(s)].map(k => k.time).sort((a, b) => a - b);
  const t = dir > 0 ? times.find(x => x > s.time + eps) : [...times].reverse().find(x => x < s.time - eps);
  pause();
  seek(t ?? (dir > 0 ? s.duration : 0));
}

// ---------------------------------------------------------------------------
// Keyframe
// ---------------------------------------------------------------------------

/** Salva la camera attuale come keyframe nel punto corrente (aggiorna quello esistente se c'è). */
export function setKeyframe() {
  const s = store.getState();
  const time = snap(s.time, s.fps);
  const eps = 0.5 / s.fps;
  const existing = s.keyframes.find(k => Math.abs(k.time - time) < eps);
  // con l'aggancio si salva il punto mirato vero, così gli archi girano attorno al soggetto;
  // con l'inseguimento si salva la camera rispetto all'oggetto seguito
  const camera = toBaseCamera(s, effectiveCamera(s));
  if (existing) {
    setFromTimeline({
      keyframes: s.keyframes.map(k => (k === existing ? { ...k, camera } : k)),
      selectedKey: existing.id,
      selectedObjKey: null,
      dirty: false,
    });
    return;
  }
  // il nuovo tratto eredita curva e percorso dal keyframe precedente
  const prev = [...s.keyframes].reverse().find(k => k.time < time);
  const key: Keyframe = {
    id: newKeyId(),
    time,
    camera,
    easing: prev?.easing ?? 'inout',
    // la panoramica non si eredita: un nuovo tratto con la camera ferma lo diventa da solo
    path: prev && prev.path !== 'pan' ? prev.path : 'arc',
  };
  setFromTimeline({ keyframes: sortKeys([...s.keyframes, key]), selectedKey: key.id, selectedObjKey: null, dirty: false });
}

/** Sostituisce la camera di un keyframe con quella mostrata ora, ovunque sia la testina. */
export function refreshKeyframe(id: string) {
  const s = store.getState();
  if (!s.keyframes.some(k => k.id === id)) return;
  const camera = toBaseCamera(s, effectiveCamera(s));
  setFromTimeline({ keyframes: s.keyframes.map(k => (k.id === id ? { ...k, camera } : k)), selectedKey: id, selectedObjKey: null, dirty: false });
  seek(s.keyframes.find(k => k.id === id)!.time);
}

export function updateKeyframe(id: string, patch: Partial<Omit<Keyframe, 'id'>>) {
  const s = store.getState();
  if (patch.time !== undefined) patch.time = THREE.MathUtils.clamp(snap(patch.time, s.fps), 0, s.duration);
  setState({ keyframes: sortKeys(s.keyframes.map(k => (k.id === id ? { ...k, ...patch } : k))) });
  seek(store.getState().time);
}

export function deleteKeyframe(id: string) {
  const s = store.getState();
  setState({ keyframes: s.keyframes.filter(k => k.id !== id), selectedKey: s.selectedKey === id ? null : s.selectedKey });
  if (store.getState().keyframes.length) seek(s.time);
  else setState({ dirty: false });
}

/**
 * Copia un keyframe nel punto indicato (di base la testina). Un keyframe già presente in quel
 * punto viene sostituito dalla copia. Restituisce l'id della copia, o null se non serve.
 */
export function duplicateKeyframe(id: string, at = store.getState().time): string | null {
  const s = store.getState();
  const src = s.keyframes.find(k => k.id === id);
  const time = THREE.MathUtils.clamp(snap(at, s.fps), 0, s.duration);
  const eps = 0.5 / s.fps;
  if (!src || Math.abs(src.time - time) < eps) return null;
  const copy: Keyframe = { ...src, id: newKeyId(), time };
  const rest = s.keyframes.filter(k => Math.abs(k.time - time) >= eps);
  setState({ keyframes: sortKeys([...rest, copy]), selectedKey: copy.id, selectedObjKey: null });
  seek(time);
  return copy.id;
}

/** Svuota camera e oggetti; ogni oggetto resta dove si trova adesso. */
export function clearKeyframes() {
  const s = store.getState();
  setState({
    keyframes: [],
    objects: s.objects.map(o => (o.keys ? { ...o, ...currentPose(s, o), keys: undefined } : o)),
    selectedKey: null,
    selectedObjKey: null,
    pendingPoses: NO_POSES,
    dirty: false,
    playing: false,
  });
}

// ---------------------------------------------------------------------------
// Oggetti: timeline propria e aggancio del target
// ---------------------------------------------------------------------------

const mapObject = (id: string, fn: (o: SceneObject) => SceneObject) =>
  store.getState().objects.map(o => (o.id === id ? fn(o) : o));

/**
 * Sposta un oggetto. Senza keyframe cambia la sua posa fissa; con i keyframe la nuova posa
 * resta in sospeso finché non la si salva con setObjectKey (come la camera).
 */
export function moveObject(id: string, patch: Partial<ObjectPose>) {
  const s = store.getState();
  const o = s.objects.find(x => x.id === id);
  if (!o) return;
  // il manichino non scende sotto il pavimento (con la posa il suo punto più basso è all'origine)
  if (o.kind === 'manichino' && patch.pos && patch.pos[1] < 0) patch = { ...patch, pos: [patch.pos[0], 0, patch.pos[2]] };
  if (o.keys?.length) setState({ pendingPoses: { ...s.pendingPoses, [id]: { ...currentPose(s, o), ...patch } } });
  else updateObject(id, patch);
}

/** Sposta più oggetti in un solo passo (gruppo o selezione multipla), con le stesse regole di moveObject. */
export function moveObjects(patches: Record<string, Partial<ObjectPose>>) {
  const s = store.getState();
  let pendingPoses = s.pendingPoses;
  const objects = s.objects.map(o => {
    let patch = patches[o.id];
    if (!patch) return o;
    if (o.kind === 'manichino' && patch.pos && patch.pos[1] < 0) patch = { ...patch, pos: [patch.pos[0], 0, patch.pos[2]] };
    if (o.keys?.length) {
      pendingPoses = { ...pendingPoses, [o.id]: { ...currentPose(s, o), ...patch } };
      return o;
    }
    return { ...o, ...patch };
  });
  setState({ objects, pendingPoses });
}

/** Salva la posa attuale dell'oggetto come keyframe nel punto corrente. */
export function setObjectKey(id = store.getState().selectedId) {
  const s = store.getState();
  const o = s.objects.find(x => x.id === id);
  if (!o) return;
  const time = snap(s.time, s.fps);
  const eps = 0.5 / s.fps;
  const { pos, rot, scale, pose } = currentPose(s, o);
  // il manichino salva anche la posa del corpo (pose animate)
  // posa neutra = {} (non undefined, che nel file sparirebbe e farebbe tornare la posa fissa)
  const body = o.kind === 'manichino' ? { pose: pose ?? {} } : {};
  const keys = o.keys ?? [];
  const existing = keys.find(k => Math.abs(k.time - time) < eps);
  let keyId: string;
  let next: ObjectKey[];
  if (existing) {
    keyId = existing.id;
    next = keys.map(k => (k === existing ? { ...k, pos, rot, scale, ...body } : k));
  } else {
    keyId = newObjKeyId();
    const prev = [...keys].reverse().find(k => k.time < time);
    next = sortKeys([...keys, { id: keyId, time, pos, rot, scale, ...body, easing: prev?.easing ?? 'inout' }]);
  }
  const { [o.id]: _saved, ...pendingPoses } = s.pendingPoses;
  setFromTimeline({ objects: mapObject(o.id, x => ({ ...x, keys: next })), selectedObjKey: keyId, selectedKey: null, pendingPoses });
  seek(store.getState().time);
}

/** Sostituisce la posa di un keyframe dell'oggetto con quella mostrata ora. */
export function refreshObjectKey(objId: string, keyId: string) {
  const s = store.getState();
  const o = s.objects.find(x => x.id === objId);
  const key = o?.keys?.find(k => k.id === keyId);
  if (!o || !key) return;
  const { pos, rot, scale, pose } = currentPose(s, o);
  const body = o.kind === 'manichino' ? { pose: pose ?? {} } : {};
  const { [objId]: _saved, ...pendingPoses } = s.pendingPoses;
  setFromTimeline({
    objects: mapObject(objId, x => ({ ...x, keys: (x.keys ?? []).map(k => (k.id === keyId ? { ...k, pos, rot, scale, ...body } : k)) })),
    selectedObjKey: keyId,
    selectedKey: null,
    pendingPoses,
  });
  seek(key.time);
}

export function updateObjectKey(objId: string, keyId: string, patch: Partial<Omit<ObjectKey, 'id'>>) {
  const s = store.getState();
  if (patch.time !== undefined) patch.time = THREE.MathUtils.clamp(snap(patch.time, s.fps), 0, s.duration);
  setState({ objects: mapObject(objId, o => ({ ...o, keys: sortKeys((o.keys ?? []).map(k => (k.id === keyId ? { ...k, ...patch } : k))) })) });
  seek(store.getState().time);
}

export function deleteObjectKey(objId: string, keyId: string) {
  const s = store.getState();
  setState({
    objects: mapObject(objId, o => {
      const keys = (o.keys ?? []).filter(k => k.id !== keyId);
      // l'ultimo keyframe eliminato lascia l'oggetto dove si trovava
      return keys.length ? { ...o, keys } : { ...o, ...currentPose(s, o), keys: undefined };
    }),
    selectedObjKey: s.selectedObjKey === keyId ? null : s.selectedObjKey,
  });
  seek(s.time);
}

/** Come duplicateKeyframe, per i keyframe di un oggetto. */
export function duplicateObjectKey(objId: string, keyId: string, at = store.getState().time): string | null {
  const s = store.getState();
  const o = s.objects.find(x => x.id === objId);
  const src = o?.keys?.find(k => k.id === keyId);
  const time = THREE.MathUtils.clamp(snap(at, s.fps), 0, s.duration);
  const eps = 0.5 / s.fps;
  if (!o || !src || Math.abs(src.time - time) < eps) return null;
  const copy: ObjectKey = { ...src, id: newObjKeyId(), time };
  const rest = (o.keys ?? []).filter(k => Math.abs(k.time - time) >= eps);
  const { [objId]: _dropped, ...pendingPoses } = s.pendingPoses;
  setState({
    objects: mapObject(objId, x => ({ ...x, keys: sortKeys([...rest, copy]) })),
    selectedObjKey: copy.id,
    selectedKey: null,
    selectedId: objId,
    pendingPoses,
  });
  seek(time);
  return copy.id;
}

/** Proprietario di un keyframe di oggetto. */
export function keyOwner(s: AppState, keyId: string | null) {
  return keyId ? s.objects.find(o => o.keys?.some(k => k.id === keyId)) ?? null : null;
}

export function setLock(patch: Partial<TargetLock>) {
  const before = store.getState();
  const seen = effectiveCamera(before);
  setState(s => ({ lock: { ...s.lock, ...patch } }));
  // senza keyframe, attivare o cambiare l'inseguimento non deve far saltare l'inquadratura
  if (!before.keyframes.length && (patch.follow !== undefined || patch.targetId !== undefined)) {
    setFromTimeline({ camera: toBaseCamera(store.getState(), seen) });
  }
  seek(store.getState().time);
}

/** Cambiare durata riscala i keyframe, così il movimento mantiene le sue proporzioni. */
export function setDuration(d: number) {
  const s = store.getState();
  const duration = THREE.MathUtils.clamp(d, DURATION_MIN, DURATION_MAX);
  const k = duration / s.duration;
  setState({
    duration,
    keyframes: s.keyframes.map(key => ({ ...key, time: key.time * k })),
    objects: s.objects.map(o => (o.keys ? { ...o, keys: o.keys.map(key => ({ ...key, time: key.time * k })) } : o)),
  });
  seek(s.time * k, { snap: false });
}

export function setFps(fps: number) {
  setState({ fps });
  const s = store.getState();
  setState({
    keyframes: s.keyframes.map(k => ({ ...k, time: snap(k.time, fps) })),
    objects: s.objects.map(o => (o.keys ? { ...o, keys: o.keys.map(k => ({ ...k, time: snap(k.time, fps) })) } : o)),
  });
  seek(s.time);
}

// ---------------------------------------------------------------------------
// Preset di movimento (costruiti attorno al manichino, rispettando dove guarda)
// ---------------------------------------------------------------------------

export type PanPresetId = 'pan90' | 'pan180' | 'pan360';
export type PresetId = PanPresetId | 'orbita90' | 'orbita180' | 'push' | 'pull' | 'crane' | 'arcpush' | 'truck' | 'zoom';

export const PRESETS: PresetId[] = ['orbita90', 'orbita180', 'pan90', 'pan180', 'pan360', 'push', 'pull', 'crane', 'arcpush', 'truck', 'zoom'];

const PAN_DEGREES: Record<PanPresetId, number> = { pan90: 90, pan180: 180, pan360: 360 };

interface Shot {
  /** angolo attorno al soggetto in gradi, 0 = davanti, positivo = alla sua sinistra (destra di inquadratura) */
  az: number;
  dist: number;
  height: number;
  targetY: number;
  focal: number;
  /** spostamento laterale in metri, nel riferimento del soggetto */
  side?: number;
}

/** scale = altezza del soggetto / altezza del manichino: altezze e punti mirati seguono il soggetto. */
function shotCamera(subject: Vec3, facing: number, s: Shot, scale: number): CameraState {
  const a = (facing + s.az) * (Math.PI / 180);
  const side = s.side ?? 0;
  const f = facing * (Math.PI / 180);
  // destra del soggetto vista dalla camera frontale = asse X ruotato
  const rx = Math.cos(f);
  const rz = -Math.sin(f);
  const sx = subject[0] + rx * side;
  const sz = subject[2] + rz * side;
  return {
    pos: [sx + Math.sin(a) * s.dist, subject[1] + s.height * scale, sz + Math.cos(a) * s.dist],
    target: [sx, subject[1] + s.targetY * scale, sz],
    roll: 0,
    focal: s.focal,
  };
}

const PRESET_SHOTS: Record<Exclude<PresetId, PanPresetId>, { from: Shot; to: Shot; easing: Easing; path: PathMode }> = {
  orbita90: {
    from: { az: -45, dist: 4, height: 1.5, targetY: 1.1, focal: 35 },
    to: { az: 45, dist: 4, height: 1.5, targetY: 1.1, focal: 35 },
    easing: 'inout', path: 'arc',
  },
  orbita180: {
    from: { az: -90, dist: 4, height: 1.5, targetY: 1.1, focal: 35 },
    to: { az: 90, dist: 4, height: 1.5, targetY: 1.1, focal: 35 },
    easing: 'inout', path: 'arc',
  },
  push: {
    from: { az: 0, dist: 6, height: 1.55, targetY: 1.0, focal: 35 },
    to: { az: 0, dist: 1.6, height: 1.6, targetY: 1.55, focal: 35 },
    easing: 'inout', path: 'linear',
  },
  pull: {
    from: { az: 0, dist: 1.6, height: 1.6, targetY: 1.55, focal: 35 },
    to: { az: 0, dist: 6, height: 1.55, targetY: 1.0, focal: 35 },
    easing: 'inout', path: 'linear',
  },
  crane: {
    from: { az: 0, dist: 4, height: 0.4, targetY: 1.0, focal: 28 },
    to: { az: 0, dist: 5.5, height: 4.5, targetY: 0.9, focal: 28 },
    easing: 'inout', path: 'linear',
  },
  arcpush: {
    from: { az: -40, dist: 5, height: 1.5, targetY: 1.15, focal: 35 },
    to: { az: 25, dist: 2.4, height: 1.55, targetY: 1.4, focal: 35 },
    easing: 'inout', path: 'arc',
  },
  truck: {
    from: { az: 0, dist: 4, height: 1.4, targetY: 1.1, focal: 35, side: -2.5 },
    to: { az: 0, dist: 4, height: 1.4, targetY: 1.1, focal: 35, side: 2.5 },
    easing: 'linear', path: 'linear',
  },
  zoom: {
    from: { az: 0, dist: 6, height: 1.5, targetY: 1.5, focal: 24 },
    to: { az: 0, dist: 6, height: 1.5, targetY: 1.5, focal: 85 },
    easing: 'inout', path: 'linear',
  },
};

/** Panoramica verso destra dalla posizione e dall'inquadratura attuali della camera. */
function applyPanPreset(id: PanPresetId) {
  const s = store.getState();
  const want = -PAN_DEGREES[id] * (Math.PI / 180);
  const end = pan(s.camera, want);
  const extraTurns = Math.round((want - panDelta(s.camera, end)) / (Math.PI * 2));
  const keyframes: Keyframe[] = [
    { id: newKeyId(), time: 0, camera: s.camera, easing: 'inout', path: 'pan', extraTurns },
    { id: newKeyId(), time: s.duration, camera: end, easing: 'inout', path: 'arc' },
  ];
  setState({ keyframes, selectedKey: null, playing: false });
  seek(0);
}

export function applyPreset(id: PresetId) {
  if (id === 'pan90' || id === 'pan180' || id === 'pan360') {
    applyPanPreset(id);
    return;
  }
  const s = store.getState();
  // la camera segue la posizione del soggetto ma non le sue rotazioni
  // senza soggetto i preset girano attorno al centro della scena
  const center = { pos: [0, 0, 0] as Vec3, yaw: 0 };
  const start = subjectAt(s, 0) ?? center;
  const end = subjectAt(s, s.duration) ?? center;
  const p = PRESET_SHOTS[id];
  const k = posedSubjectScale(s, 0);
  const keyframes: Keyframe[] = [
    { id: newKeyId(), time: 0, camera: toBaseAt(s, shotCamera(start.pos, start.yaw, p.from, k), 0), easing: p.easing, path: p.path },
    { id: newKeyId(), time: s.duration, camera: toBaseAt(s, shotCamera(end.pos, start.yaw, p.to, k), s.duration), easing: p.easing, path: p.path },
  ];
  setState({ keyframes, selectedKey: null, playing: false });
  seek(0);
}

// ---------------------------------------------------------------------------
// Scorciatoie globali (fuori dai campi di testo)
// ---------------------------------------------------------------------------

export function bindTimelineShortcuts(signal: AbortSignal) {
  window.addEventListener('keydown', e => {
    if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
    const s = store.getState();
    switch (e.code) {
      case 'Space': togglePlay(); break;
      case 'Enter': case 'NumpadEnter': pause(); if (e.shiftKey) setObjectKey(); else setKeyframe(); break;
      case 'Home': pause(); seek(0); break;
      case 'End': pause(); seek(s.duration); break;
      case 'PageUp': jumpKey(-1); break;
      case 'PageDown': jumpKey(1); break;
      // modo del gizmo: M sposta, R ruota, S scala. Non nella vista camera, dove R e S muovono la camera
      case 'KeyM': case 'KeyR': case 'KeyS':
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.target instanceof Element && e.target.closest('.shot-area')) return;
        setState({ gizmo: e.code === 'KeyM' ? 'translate' : e.code === 'KeyR' ? 'rotate' : 'scale' });
        break;
      case 'Delete':
        if (selectedKeyIds(s).length > 1) deleteKeys(selectedKeyIds(s));
        else if (s.selectedKey) deleteKeyframe(s.selectedKey);
        else if (s.selectedObjKey) {
          const owner = keyOwner(s, s.selectedObjKey);
          if (owner) deleteObjectKey(owner.id, s.selectedObjKey);
        }
        else return;
        break;
      default: return;
    }
    e.preventDefault();
  }, { signal });
}

/** Oggetti che si possono estrudere: i blocchi (cubi e pannelli). */
export const canExtrude = (o: SceneObject | undefined | null): o is SceneObject & { kind: 'cubo' | 'pannello' } =>
  !!o && (o.kind === 'cubo' || o.kind === 'pannello');

/**
 * Nuova forma di un blocco: le celle si riportano con l'ingombro al centro e l'oggetto si sposta di
 * conseguenza (posa, keyframe, posa in sospeso), così nel mondo la forma resta dov'è.
 */
function setCells(id: string, cells: BoxCell[], extra: Partial<AppState> = {}) {
  const s = store.getState();
  const o = s.objects.find(x => x.id === id);
  if (!o) return;
  const c = cellsCenter(cells);
  const centred = shiftCells(cells, c);
  const move = <T extends ObjectPose>(p: T): T => ({ ...p, pos: localToWorld(p, c) });
  const pending = s.pendingPoses[id];
  const single = centred.length === 1 && o.kind in BASE_SIZE
    && centred[0].max.every((v, i) => Math.abs(v - BASE_SIZE[o.kind as 'cubo'][i] / 2) < 1e-9);
  setState({
    objects: s.objects.map(x => (x.id === id ? { ...move(x), cells: single ? undefined : centred, keys: x.keys?.map(move) } : x)),
    pendingPoses: pending ? { ...s.pendingPoses, [id]: move(pending) } : s.pendingPoses,
    ...extra,
  });
}

/**
 * Estrude una faccia di un blocco, come in un programma 3D.
 * - Di base (E) la forma dello stesso oggetto cresce: si aggiunge una cella attaccata alla faccia della
 *   cella `cell` (stessa sezione), con lo spigolo dove è avvenuta l'estrusione. L'oggetto resta uno solo,
 *   con il suo nome; ogni faccia di ogni cella si può estrudere ancora. Vale per tutta la clip.
 * - Con `detached` (Ctrl+E) si aggiunge invece un blocco nuovo, a sé, attaccato alla faccia.
 * Senza `cell` si usa la cella più esterna in quella direzione (pulsanti del pannello).
 * Restituisce la cella aggiunta e la sua profondità (unità del blocco di base), per poterla poi tirare.
 */
export function extrudeObject(id: string, face: BoxFace, detached = false, cell?: number): { cell: number; depth: number } | null {
  const s = store.getState();
  const o = s.objects.find(x => x.id === id);
  if (!canExtrude(o)) return null;
  const pose = currentPose(s, o) ?? o;
  const base = BASE_SIZE[o.kind];
  const cells = cellsOf(o, base);
  const k = cell !== undefined && cells[cell] ? cell : outerCell(cells, face);
  const src = cells[k];
  // profondità di partenza: quella della cella lungo l'asse, al massimo 50 cm
  const scaleI = Math.abs(pose.scale[face.axis]) || 1;
  const depth = extrudeDepth((src.max[face.axis] - src.min[face.axis]) * scaleI) / scaleI;
  if (!detached) {
    setCells(o.id, [...cells, extrudeCell(src, face, depth)], { selectedId: o.id, selectedIds: [] });
    return { cell: cells.length, depth };
  }
  const p = detachedBox(pose, base, src, face, depth);
  const n = s.objects.filter(x => x.kind === o.kind).length + 1;
  const obj: SceneObject = {
    id: `${o.kind}-${crypto.randomUUID().slice(0, 8)}`,
    kind: o.kind,
    name: `${OBJECT_NAMES[o.kind]} ${n}`,
    pos: p.pos,
    rot: p.rot,
    scale: p.scale,
    tone: o.tone,
    color: o.color,
    role: o.role,
    noShadow: o.noShadow,
  };
  setState({ objects: [...s.objects, obj], selectedId: obj.id, selectedIds: [], gizmo: 'scale', scaleFromSide: true });
  return null;
}

/**
 * Profondità di una cella estrusa (unità del blocco di base, minimo 1 mm), mentre la si tira: la faccia
 * da cui è partita resta ferma.
 */
export function setExtrudeDepth(id: string, cell: number, face: BoxFace, depth: number) {
  const o = store.getState().objects.find(x => x.id === id);
  const c = o?.cells?.[cell];
  if (!o || !c) return;
  const d = Math.max(1e-3, depth);
  const i = face.axis;
  const min = [...c.min] as Vec3;
  const max = [...c.max] as Vec3;
  if (face.sign > 0) max[i] = min[i] + d;
  else min[i] = max[i] - d;
  setCells(id, o.cells!.map((x, k) => (k === cell ? { min, max } : x)));
}

/**
 * Spostamento di una faccia (tasto G): la faccia scelta e quelle attaccate sullo stesso piano (vedi
 * linkedSides) si spostano lungo la normale della faccia di `move` (unità del blocco di base; positivo =
 * verso l'esterno), da dove erano rispetto al passo precedente `prev`. Così la parte si allunga o si
 * accorcia senza scalare l'oggetto intero. Restituisce lo spostamento davvero applicato (limitato perché
 * nessuna cella si annulli).
 */
export function moveFace(id: string, sides: CellSide[], face: BoxFace, range: { lo: number; hi: number }, move: number, prev: number): number {
  const o = store.getState().objects.find(x => x.id === id);
  if (!o) return prev;
  const base = BASE_SIZE[o.kind as 'cubo'];
  if (!base) return prev;
  const shift = Math.min(range.hi, Math.max(range.lo, move * face.sign));
  const applied = shift * face.sign;
  if (applied !== prev) setCells(id, shiftSides(cellsOf(o, base), face.axis, sides, shift - prev * face.sign));
  return applied;
}

/** Facce che si muovono con una faccia e quanto possono muoversi (per il tasto G). */
export function faceMoveInfo(id: string, cell: number, face: BoxFace) {
  const o = store.getState().objects.find(x => x.id === id);
  if (!canExtrude(o)) return null;
  const cells = cellsOf(o, BASE_SIZE[o.kind]);
  if (!cells[cell]) return null;
  return linkedSides(cells, cell, face);
}

/** Toglie una cella (estrusione annullata con Esc). */
export function removeCell(id: string, cell: number) {
  const o = store.getState().objects.find(x => x.id === id);
  if (!o?.cells?.[cell]) return;
  setCells(id, o.cells.filter((_, k) => k !== cell));
}

// ---------------------------------------------------------------------------
// Più keyframe selezionati insieme (Shift+clic), da spostare o eliminare in blocco
// ---------------------------------------------------------------------------

const keyExists = (s: AppState, id: string) => s.keyframes.some(k => k.id === id) || !!keyOwner(s, id);

/**
 * Keyframe selezionati: quelli aggiunti con Shift se comprendono la selezione principale, altrimenti
 * solo quella (una selezione singola fatta altrove annulla da sola la selezione multipla).
 */
export function selectedKeyIds(s: AppState): string[] {
  const primary = s.selectedKey ?? s.selectedObjKey;
  if (!primary) return [];
  if (!s.selectedKeys.includes(primary)) return [primary];
  return s.selectedKeys.filter(id => keyExists(s, id));
}

/** Selezione principale su un keyframe di camera o di oggetto. */
function primaryPatch(s: AppState, id: string | null): Partial<AppState> {
  if (!id) return { selectedKey: null, selectedObjKey: null };
  if (s.keyframes.some(k => k.id === id)) return { selectedKey: id, selectedObjKey: null };
  const owner = keyOwner(s, id);
  return { selectedKey: null, selectedObjKey: id, selectedId: owner?.id ?? s.selectedId };
}

/** Shift+clic: aggiunge il keyframe alla selezione, o lo toglie se c'era già. */
export function toggleKeySelection(id: string) {
  const s = store.getState();
  const cur = selectedKeyIds(s);
  if (cur.includes(id)) {
    const rest = cur.filter(x => x !== id);
    setState({ selectedKeys: rest, ...primaryPatch(s, rest[rest.length - 1] ?? null) });
  } else {
    setState({ selectedKeys: [...cur, id], ...primaryPatch(s, id) });
  }
}

/** Porta la selezione principale su un keyframe già nel gruppo, senza sciogliere il gruppo. */
export function focusKey(id: string) {
  const s = store.getState();
  setState({ selectedKeys: selectedKeyIds(s), ...primaryPatch(s, id) });
}

/** Seleziona un solo keyframe (clic senza Shift). */
export function selectSingleKey(id: string) {
  const s = store.getState();
  setState({ selectedKeys: [], ...primaryPatch(s, id) });
}

/** Tempi di partenza dei keyframe indicati, per spostarli insieme. */
export function keyTimes(s: AppState, ids: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const k of s.keyframes) if (ids.includes(k.id)) m.set(k.id, k.time);
  for (const o of s.objects) for (const k of o.keys ?? []) if (ids.includes(k.id)) m.set(k.id, k.time);
  return m;
}

/**
 * Sposta insieme i keyframe di `start` (id → tempo di partenza) dello stesso intervallo, a passi di
 * fotogramma; il gruppo si ferma ai bordi della timeline senza schiacciarsi.
 */
export function shiftKeys(start: Map<string, number>, delta: number) {
  const s = store.getState();
  if (!start.size) return;
  const times = [...start.values()];
  const d = THREE.MathUtils.clamp(snap(delta, s.fps), -Math.min(...times), s.duration - Math.max(...times));
  const at = (id: string, t: number) => (start.has(id) ? snap(start.get(id)! + d, s.fps) : t);
  setState({
    keyframes: sortKeys(s.keyframes.map(k => (start.has(k.id) ? { ...k, time: at(k.id, k.time) } : k))),
    objects: s.objects.map(o => (o.keys?.some(k => start.has(k.id))
      ? { ...o, keys: sortKeys(o.keys.map(k => (start.has(k.id) ? { ...k, time: at(k.id, k.time) } : k))) }
      : o)),
  });
  seek(store.getState().time);
}

/** Elimina insieme più keyframe (camera e oggetti), in un solo passo di Annulla. */
export function deleteKeys(ids: string[]) {
  const s = store.getState();
  const objects = s.objects.map(o => {
    if (!o.keys?.some(k => ids.includes(k.id))) return o;
    const keys = o.keys.filter(k => !ids.includes(k.id));
    // come per un keyframe solo: senza più keyframe l'oggetto resta dove si trovava
    return keys.length ? { ...o, keys } : { ...o, ...currentPose(s, o), keys: undefined };
  });
  const keyframes = s.keyframes.filter(k => !ids.includes(k.id));
  setState({ keyframes, objects, selectedKey: null, selectedObjKey: null, selectedKeys: [] });
  if (keyframes.length) seek(s.time);
  else setState({ dirty: false });
}
