import type { AppState, SceneObject, Vec3 } from '../store';
import { bodyPoseAt, cameraAt, objectAt } from '../engine/subjectMotion';
import { type PosePresetId } from '../engine/pose';
import { describePose, presetOf } from '../engine/poseText';
import { framePresence, type Presence } from './presence';

// Dati per il manifest del pacchetto Stage → Compiler (contratto v1). Tutto si calcola sui fotogrammi
// che l'export video produce davvero: campionamento "endpoint_inclusive", la scena del fotogramma i
// è valutata a i/(N−1) × durata, il suo timestamp nel video è i/fps.

/** Fotogrammi dell'export: numero e istanti (di scena e del video). Come export/video.ts. */
export function exportFrames(s: AppState) {
  const count = Math.max(2, Math.round(s.duration * s.fps));
  return {
    count,
    sceneTime: (i: number) => (i / (count - 1)) * s.duration,
    videoTime: (i: number) => i / s.fps,
  };
}

const EPS_POS = 1e-4; // m
const EPS_DIR = 1e-5; // differenza fra direzioni unitarie (circa 0,0006°)
const EPS_NUM = 1e-3; // gradi di roll, mm di focale

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * Movimento di base della camera, sui fotogrammi esportati: "static" solo se posizione, direzione
 * di mira, roll e focale restano uguali per tutta la ripresa (il numero di keyframe non conta;
 * inseguimento e aggancio contano perché entrano in cameraAt). Il tremolio a mano si dichiara a parte.
 */
export function cameraMotion(s: AppState) {
  const f = exportFrames(s);
  const c0 = cameraAt(s, 0);
  const d0 = unit(sub(c0.target, c0.pos));
  let moving = false;
  for (let i = 1; i < f.count && !moving; i++) {
    const c = cameraAt(s, f.sceneTime(i));
    moving = len(sub(c.pos, c0.pos)) > EPS_POS || len(sub(unit(sub(c.target, c.pos)), d0)) > EPS_DIR
      || Math.abs(c.roll - c0.roll) > EPS_NUM || Math.abs(c.focal - c0.focal) > EPS_NUM;
  }
  const focals = Array.from({ length: f.count }, (_, i) => cameraAt(s, f.sceneTime(i)).focal);
  return {
    motion_intent: moving ? 'moving' as const : 'static' as const,
    handheld_enabled: s.handheld.enabled && s.handheld.intensity > 0,
    // inseguimento o target agganciato a un oggetto
    tracking_enabled: !!s.lock.enabled && !!s.lock.targetId,
    lens: {
      focal_mm: round(c0.focal, 2),
      ...(Math.max(...focals) - Math.min(...focals) > EPS_NUM ? { focal_end_mm: round(focals[focals.length - 1], 2) } : {}),
      reference: 'full_frame_equivalent' as const,
    },
  };
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** ID della posa pronta se la posa è ancora esattamente quella; altrimenti undefined (posa modificata). */
export function posePresetOf(o: SceneObject, t = 0): PosePresetId | undefined {
  return o.kind === 'manichino' ? presetOf(bodyPoseAt(o, t)) : undefined;
}

export interface FigureState {
  time_s: number;
  /** solo campo camera, senza occlusioni */
  presence: Presence;
  position_m: Vec3;
  rotation_deg: Vec3;
  /** id solo se la posa pronta è intatta; description_en sempre (frase fissa o generata dagli angoli) */
  pose?: { id?: PosePresetId; description_en: string };
}

/** Stato di una figura a un istante della scena. */
export function figureState(s: AppState, o: SceneObject, t: number): FigureState {
  const p = objectAt(o, t);
  const id = posePresetOf(o, t);
  return {
    time_s: round(t, 6),
    presence: framePresence(s, o, t),
    position_m: p.pos.map(x => round(x, 4)) as Vec3,
    rotation_deg: p.rot.map(x => round(x, 3)) as Vec3,
    ...(o.kind === 'manichino' ? { pose: { ...(id ? { id } : {}), description_en: describePose(bodyPoseAt(o, t)) } } : {}),
  };
}

/**
 * Primo fotogramma esportato in cui la figura tocca il campo camera (in campo o in parte).
 * undefined se non entra mai, oppure se prima di quel fotogramma ce n'è uno incerto ("unknown"):
 * l'ingresso non si può fissare, e i campi si omettono (mai zero al posto di un valore).
 */
export function firstEntry(s: AppState, o: SceneObject) {
  const f = exportFrames(s);
  for (let i = 0; i < f.count; i++) {
    const p = framePresence(s, o, f.sceneTime(i));
    if (p === 'unknown') return undefined;
    if (p !== 'out_of_frame') {
      return { first_visible_time_s: round(f.videoTime(i), 6), first_visible_frame_index: i, first_visible_scene_time_s: round(f.sceneTime(i), 6) };
    }
  }
  return undefined;
}
