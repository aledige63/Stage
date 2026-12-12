import * as THREE from 'three';
import { MANNEQUIN_HEIGHT, objectHeight, subjectObject, type AppState, type CameraState, type FollowMode, type ObjectKey, type ObjectPose, type SceneObject, type SubjectPose, type Vec3 } from '../store';
import { EASE, evaluate } from './interpolation';
import { cleanPose, lerpPose, posePoints, poseValue, unposePoint, type MannequinPose } from './pose';
import { postureChange, postureOf } from './poseText';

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
  if (!o.keys?.length) return { pos: o.pos, rot: o.rot, scale: o.scale };
  const p = evaluatePose(o.keys, t);
  // alzarsi o sedersi: il bacino avanza (o arretra) quanto serve a tenere i piedi piantati
  const seg = segmentAt(o.keys, t);
  if (seg && postureStep(o, seg.a, seg.b)) {
    const f0 = feetAhead(keyBodyPose(o, seg.a));
    const f1 = feetAhead(keyBodyPose(o, seg.b));
    if (Math.abs(f1 - f0) > 0.05) {
      const g = Math.min(1, Math.max(0, (feetAhead(bodyPoseAt(o, t)) - f0) / (f1 - f0)));
      return { ...p, pos: lerp3(seg.a.pos, seg.b.pos, g) };
    }
  }
  return p;
}

/** Il tratto di keyframe che contiene t (strettamente dentro), o null. */
function segmentAt(keys: ObjectKey[], t: number): { a: ObjectKey; b: ObjectKey; e: number } | null {
  if (keys.length < 2 || t <= keys[0].time || t >= keys[keys.length - 1].time) return null;
  let i = 0;
  while (i < keys.length - 2 && t >= keys[i + 1].time) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const span = b.time - a.time;
  return { a, b, e: EASE[a.easing](span > 0 ? (t - a.time) / span : 1) };
}

/** Quanto i piedi sono avanti rispetto al bacino, nel verso in cui guarda il manichino (m, alto 1,8 m). */
function feetAhead(pose: MannequinPose | undefined): number {
  return (legReach(pose, 'l').d + legReach(pose, 'r').d) / 2;
}

/** Da seduto a in piedi o viceversa (il tratto che riceve la meccanica naturale). */
function sitStand(from: MannequinPose | undefined, to: MannequinPose | undefined): 'up' | 'down' | null {
  const a = postureOf(from);
  const b = postureOf(to);
  if (a === 'seated' && b === 'standing') return 'up';
  if (a === 'standing' && b === 'seated') return 'down';
  return null;
}

/**
 * Alzarsi o sedersi porta il bacino sopra i piedi (o lo riporta sul sedile): uno spostamento fino a
 * 0,6 m nello stesso tratto fa parte del cambio di posa e non si descrive come spostamento.
 */
export function postureStep(o: SceneObject, a: ObjectKey, b: ObjectKey): boolean {
  if (o.kind !== 'manichino' || a.easing === 'hold') return false;
  if (!postureChange(postureOf(keyBodyPose(o, a)), postureOf(keyBodyPose(o, b)))) return false;
  return Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]) <= 0.6 && Math.abs(b.pos[1] - a.pos[1]) <= 0.2;
}

const smooth = (x: number) => {
  const k = Math.min(1, Math.max(0, x));
  return k * k * (3 - 2 * k);
};

const THIGH = 0.4;
const SHIN = 0.44;

/** Gamba in posa: piedi avanti (d) e sotto (h) rispetto all'anca, in metri. */
function legReach(pose: MannequinPose | undefined, side: 'l' | 'r') {
  const lf = poseValue(pose, `${side}LegForward`) * DEG;
  const kn = poseValue(pose, `${side}Knee`) * DEG;
  return { d: THIGH * Math.sin(lf) + SHIN * Math.sin(lf - kn), h: THIGH * Math.cos(lf) + SHIN * Math.cos(lf - kn) };
}

/** Il contrario di legReach: gli angoli di anca e ginocchio che portano il piede in (d, h). */
function legAngles(d: number, h: number): { forward: number; knee: number } {
  const L = Math.min(THIGH + SHIN - 1e-6, Math.max(Math.abs(THIGH - SHIN) + 1e-6, Math.hypot(d, h)));
  const inner = Math.acos(Math.min(1, Math.max(-1, (THIGH * THIGH + SHIN * SHIN - L * L) / (2 * THIGH * SHIN))));
  const alpha = Math.acos(Math.min(1, Math.max(-1, (THIGH * THIGH + L * L - SHIN * SHIN) / (2 * THIGH * L))));
  return { forward: (Math.atan2(d, h) + alpha) / DEG, knee: (Math.PI - inner) / DEG };
}

/**
 * Alzata naturale, con i piedi piantati: il busto si piega in avanti dalle anche e il bacino avanza
 * fin sopra i piedi (il peso passa sui piedi), poi le gambe si distendono e il busto si raddrizza; la
 * testa compensa in parte, così lo sguardo resta in avanti. Le gambe seguono il bacino (cinematica
 * inversa). s = avanzamento da seduto (0) a in piedi (1); la seduta usa la stessa curva al contrario.
 */
function naturalSitStand(seated: MannequinPose | undefined, standing: MannequinPose | undefined, s: number): MannequinPose | undefined {
  const ahead = smooth(s / 0.6);
  const up = smooth((s - 0.25) / 0.75);
  const lean = 38 * (s < 0.4 ? smooth(s / 0.4) : 1 - smooth((s - 0.4) / 0.6));
  const out = lerpPose(seated, standing, s) ?? {};
  for (const side of ['l', 'r'] as const) {
    const a = legReach(seated, side);
    const b = legReach(standing, side);
    const leg = legAngles(a.d + (b.d - a.d) * ahead, a.h + (b.h - a.h) * up);
    out[`${side}LegForward`] = leg.forward;
    out[`${side}Knee`] = leg.knee;
  }
  out.torsoBend = (out.torsoBend ?? 0) + lean;
  out.headNod = (out.headNod ?? 0) - lean * 0.5;
  return cleanPose(out);
}

/** Posa mostrata ora: quella spostata a mano non ancora salvata, oppure quella della timeline. */
export const currentPose = (s: AppState, o: SceneObject): ObjectPose =>
  s.pendingPoses[o.id] ?? (o.kind === 'manichino' ? { ...objectAt(o, s.time), pose: bodyPoseAt(o, s.time) } : objectAt(o, s.time));

/** Posa del corpo di un keyframe: la sua, oppure la posa fissa del manichino. */
export const keyBodyPose = (o: SceneObject, k: ObjectKey): MannequinPose | undefined => ('pose' in k ? k.pose : o.pose);

/** Il manichino cambia posa nel tempo (almeno un keyframe ne porta una diversa dalle altre). */
export function hasPoseAnimation(o: SceneObject): boolean {
  const k = o.keys;
  if (o.kind !== 'manichino' || !k || k.length < 2) return false;
  const first = JSON.stringify(keyBodyPose(o, k[0]) ?? {});
  return k.some(x => JSON.stringify(keyBodyPose(o, x) ?? {}) !== first);
}

/**
 * Posa del corpo del manichino al tempo t: interpolata fra i keyframe con la stessa curva della
 * posizione (un tratto "fermo" tiene la posa di partenza); senza keyframe, la posa fissa.
 */
export function bodyPoseAt(o: SceneObject, t: number): MannequinPose | undefined {
  if (o.kind !== 'manichino') return undefined;
  const keys = o.keys;
  if (!keys?.length || !keys.some(k => 'pose' in k)) return o.pose;
  if (t <= keys[0].time) return keyBodyPose(o, keys[0]);
  const last = keys[keys.length - 1];
  if (t >= last.time) return keyBodyPose(o, last);
  let i = 0;
  while (i < keys.length - 2 && t >= keys[i + 1].time) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const span = b.time - a.time;
  const e = EASE[a.easing](span > 0 ? (t - a.time) / span : 1);
  const from = keyBodyPose(o, a);
  const to = keyBodyPose(o, b);
  const dir = a.easing === 'hold' ? null : sitStand(from, to);
  // La curva naturale ha già la sua accelerazione: usa il tempo lineare, non l'easing del keyframe
  // (sommati, l'80% della salita cadeva in un quinto del segmento).
  const u = span > 0 ? (t - a.time) / span : 1;
  if (dir === 'up') return naturalSitStand(from, to, u);
  if (dir === 'down') return naturalSitStand(to, from, 1 - u);
  return lerpPose(from, to, e);
}

/**
 * Punti nel riferimento dell'oggetto (metri, prima della rotazione) spostati dalla posa del manichino:
 * per un manichino in piedi o per gli altri oggetti restano dove sono.
 */
export function bodyLocal(o: SceneObject, t: number, pts: Vec3[]): Vec3[] {
  const pose = bodyPoseAt(o, t);
  if (!pose) return pts;
  const k = objectHeight(o) / MANNEQUIN_HEIGHT;
  return posePoints(pose, pts.map(p => p.map(x => x / k) as Vec3)).map(p => p.map(x => x * k) as Vec3);
}

/** Gli stessi punti nel mondo, con la posizione e la rotazione dell'oggetto al tempo t. */
export function bodyWorld(o: SceneObject, t: number, pts: Vec3[]): THREE.Vector3[] {
  const p = objectAt(o, t);
  return bodyLocal(o, t, pts).map(q => new THREE.Vector3(...q).applyAxisAngle(UP, p.rot[1] * DEG).add(new THREE.Vector3(...p.pos)));
}

/** Altezza della sommità della testa con la posa, rispetto ai piedi (in piedi = altezza del manichino). */
export const headTop = (o: SceneObject, t: number) => bodyLocal(o, t, [[0, objectHeight(o), 0]])[0][1];

/** Scala delle inquadrature rapide e dei preset: segue la testa del soggetto (più bassa se accovacciato). */
export function posedSubjectScale(s: AppState, t = s.time): number {
  const o = subjectObject(s);
  if (!o) return 1;
  return (o.kind === 'manichino' ? headTop(o, t) : objectHeight(o)) / MANNEQUIN_HEIGHT;
}

function toSubject(p: ObjectPose, o?: SceneObject, t = 0): SubjectPose {
  const pose = o ? bodyPoseAt(o, t) : undefined;
  return { pos: p.pos, yaw: p.rot[1], ...(pose && o ? { body: { pose, k: objectHeight(o) / MANNEQUIN_HEIGHT } } : {}) };
}

/** Soggetto principale al tempo t (null se non c'è). */
export function subjectAt(s: AppState, t: number): SubjectPose | null {
  const o = subjectObject(s);
  return o ? toSubject(objectAt(o, t), o, t) : null;
}

export function currentSubject(s: AppState): SubjectPose | null {
  const o = subjectObject(s);
  return o ? toSubject(currentPose(s, o), o, s.time) : null;
}

/** Oggetto a cui è agganciato il target: quello scelto o, di base, il soggetto principale. */
export function lockTarget(s: AppState): SceneObject | null {
  if (s.lock.targetId) return s.objects.find(o => o.id === s.lock.targetId) ?? null;
  return subjectObject(s);
}

function targetAt(s: AppState, t: number): SubjectPose | null {
  const o = lockTarget(s);
  return o ? toSubject(objectAt(o, t), o, t) : null;
}

function currentTarget(s: AppState): SubjectPose | null {
  const o = lockTarget(s);
  return o ? toSubject(currentPose(s, o), o, s.time) : null;
}

/** Punto agganciato, nel mondo: l'offset ruota con l'oggetto. */
export function lockPoint(s: AppState, pose: SubjectPose): Vec3 {
  // su un manichino in posa il punto segue la parte del corpo (la testa se si china, ...)
  const b = pose.body;
  const local = b ? posePoints(b.pose, [s.lock.offset.map(x => x / b.k) as Vec3])[0].map(x => x * b.k) as Vec3 : s.lock.offset;
  const o = new THREE.Vector3(...local).applyAxisAngle(UP, pose.yaw * DEG);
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
  const b = pose.body;
  if (!b) return [d.x, d.y, d.z];
  // riportato sul manichino in piedi, sulla stessa parte del corpo del punto di prima
  const k = b.k;
  return unposePoint(b.pose, [d.x / k, d.y / k, d.z / k], s.lock.offset.map(x => x / k) as Vec3).map(x => x * k) as Vec3;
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
