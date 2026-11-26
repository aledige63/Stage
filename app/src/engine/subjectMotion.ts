import * as THREE from 'three';
import { subjectObject, type AppState, type CameraState, type FollowMode, type ObjectKey, type ObjectPose, type SceneObject, type SubjectPose, type Vec3 } from '../store';
import { EASE, evaluate } from './interpolation';

// Movimento degli oggetti nel tempo (ognuno con la sua timeline) e camera che, se agganciata,
// resta puntata su un punto del soggetto principale.

const lerp = THREE.MathUtils.lerp;
const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const lerp3 = (a: Vec3, b: Vec3, e: number): Vec3 => [lerp(a[0], b[0], e), lerp(a[1], b[1], e), lerp(a[2], b[2], e)];

/** Posa al tempo t. I keyframe devono essere ordinati per tempo e non vuoti. */
export function evaluatePose(keys: ObjectKey[], t: number): ObjectPose {
  const pose = (k: ObjectKey): ObjectPose => ({ pos: k.pos, rot: k.rot, scale: k.scale });
  if (t <= keys[0].time) return pose(keys[0]);
  const last = keys[keys.length - 1];
  if (t >= last.time) return pose(last);
  let i = 0;
  while (i < keys.length - 2 && t >= keys[i + 1].time) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const span = b.time - a.time;
  const e = EASE[a.easing](span > 0 ? (t - a.time) / span : 1);
  // gradi senza giro breve: una rotazione di 270° resta di 270°
  return { pos: lerp3(a.pos, b.pos, e), rot: lerp3(a.rot, b.rot, e), scale: lerp3(a.scale, b.scale, e) };
}

/** Posa dalla timeline dell'oggetto o, senza keyframe, quella fissa. */
export function objectAt(o: SceneObject, t: number): ObjectPose {
  return o.keys?.length ? evaluatePose(o.keys, t) : { pos: o.pos, rot: o.rot, scale: o.scale };
}

/** Posa mostrata ora: quella spostata a mano non ancora salvata, oppure quella della timeline. */
export const currentPose = (s: AppState, o: SceneObject): ObjectPose => s.pendingPoses[o.id] ?? objectAt(o, s.time);

const toSubject = (p: ObjectPose): SubjectPose => ({ pos: p.pos, yaw: p.rot[1] });

/** Soggetto principale al tempo t (null se non c'è). */
export function subjectAt(s: AppState, t: number): SubjectPose | null {
  const o = subjectObject(s);
  return o ? toSubject(objectAt(o, t)) : null;
}

export function currentSubject(s: AppState): SubjectPose | null {
  const o = subjectObject(s);
  return o ? toSubject(currentPose(s, o)) : null;
}

/** Oggetto a cui è agganciato il target: quello scelto o, di base, il soggetto principale. */
export function lockTarget(s: AppState): SceneObject | null {
  if (s.lock.targetId) return s.objects.find(o => o.id === s.lock.targetId) ?? null;
  return subjectObject(s);
}

function targetAt(s: AppState, t: number): SubjectPose | null {
  const o = lockTarget(s);
  return o ? toSubject(objectAt(o, t)) : null;
}

function currentTarget(s: AppState): SubjectPose | null {
  const o = lockTarget(s);
  return o ? toSubject(currentPose(s, o)) : null;
}

/** Punto agganciato, nel mondo: l'offset ruota con l'oggetto. */
export function lockPoint(s: AppState, pose: SubjectPose): Vec3 {
  const o = new THREE.Vector3(...s.lock.offset).applyAxisAngle(UP, pose.yaw * DEG);
  return [pose.pos[0] + o.x, pose.pos[1] + o.y, pose.pos[2] + o.z];
}

export function withLock(s: AppState, c: CameraState, pose: SubjectPose | null): CameraState {
  return s.lock.enabled && pose ? { ...c, target: lockPoint(s, pose) } : c;
}

// Inseguimento. I keyframe e s.camera restano nello spazio "di base", dove l'oggetto seguito sta
// fermo nella posa che ha a 0 s; la camera vista è la stessa spostata (e, alle spalle, ruotata)
// come si è spostato lui. Orbite, carrelli e rotella valgono uguale nei due spazi.

export const followMode = (s: AppState): FollowMode => (lockTarget(s) ? s.lock.follow ?? 'off' : 'off');

interface Follow { from: Vec3; to: Vec3; turn: number }

function followOf(s: AppState, now: SubjectPose | null): Follow | null {
  const mode = followMode(s);
  const o = lockTarget(s);
  if (mode === 'off' || !o || !now) return null;
  const start = toSubject(objectAt(o, 0));
  return { from: start.pos, to: now.pos, turn: mode === 'behind' ? (now.yaw - start.yaw) * DEG : 0 };
}

function movePoint(p: Vec3, from: Vec3, to: Vec3, turn: number): Vec3 {
  const d = new THREE.Vector3(p[0] - from[0], p[1] - from[1], p[2] - from[2]).applyAxisAngle(UP, turn);
  return [to[0] + d.x, to[1] + d.y, to[2] + d.z];
}

function follow(s: AppState, c: CameraState, pose: SubjectPose | null, back = false): CameraState {
  const f = followOf(s, pose);
  if (!f) return c;
  const [from, to, turn] = back ? [f.to, f.from, -f.turn] : [f.from, f.to, f.turn];
  return { ...c, pos: movePoint(c.pos, from, to, turn), target: movePoint(c.target, from, to, turn) };
}

/** Camera al tempo t, con l'eventuale inseguimento e aggancio del target. */
export function cameraAt(s: AppState, t: number): CameraState {
  const base = s.keyframes.length ? evaluate(s.keyframes, t) : s.camera;
  const pose = targetAt(s, t);
  return withLock(s, follow(s, base, pose), pose);
}

/** Camera mostrata ora (segue anche un soggetto spostato a mano). */
export function effectiveCamera(s: AppState): CameraState {
  const pose = currentTarget(s);
  return withLock(s, follow(s, s.camera, pose), pose);
}

/** Una camera vista al tempo t riportata nello spazio dei keyframe. */
export const toBaseAt = (s: AppState, c: CameraState, t: number): CameraState => follow(s, c, targetAt(s, t), true);

/** Una camera vista ora (es. mossa con il gizmo) riportata nello spazio dei keyframe. */
export const toBaseCamera = (s: AppState, c: CameraState): CameraState => follow(s, c, currentTarget(s), true);

/** Camera di base al tempo t, con il punto agganciato vero (così gli archi girano attorno all'oggetto). */
export const baseCameraAt = (s: AppState, t: number): CameraState => toBaseAt(s, cameraAt(s, t), t);

/** Percorso della camera vista, per la vista regia. */
export function sampleCameraPath(s: AppState, samples: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i <= samples; i++) out.push(cameraAt(s, (s.duration * i) / samples).pos);
  return out;
}

/** Punto agganciato spostato a mano (in vista regia): nuovo offset nel riferimento dell'oggetto. */
export function lockOffsetFor(s: AppState, p: Vec3): Vec3 | null {
  const pose = currentTarget(s);
  if (!pose) return null;
  const d = new THREE.Vector3(p[0] - pose.pos[0], p[1] - pose.pos[1], p[2] - pose.pos[2]).applyAxisAngle(UP, -pose.yaw * DEG);
  return [d.x, d.y, d.z];
}

/** Punti del percorso di un oggetto, per la vista regia. */
export function sampleObjectPath(keys: ObjectKey[], samples: number): Vec3[] {
  if (keys.length < 2) return [];
  const t0 = keys[0].time;
  const t1 = keys[keys.length - 1].time;
  const out: Vec3[] = [];
  for (let i = 0; i <= samples; i++) {
    const p = evaluatePose(keys, lerp(t0, t1, i / samples)).pos;
    out.push([p[0], p[1] + 0.02, p[2]]);
  }
  return out;
}

/** true se l'oggetto si muove davvero nella sua timeline. */
export function objectMoves(o: SceneObject) {
  const k = o.keys;
  if (!k || k.length < 2) return false;
  const differs = (a: Vec3, b: Vec3, eps: number) => a.some((n, i) => Math.abs(n - b[i]) > eps);
  return k.some(x => differs(x.pos, k[0].pos, 0.05) || differs(x.rot, k[0].rot, 1) || differs(x.scale, k[0].scale, 0.02));
}
