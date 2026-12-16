import { groupInfo, ownerOf, removedParts, semanticState } from './semantic';
import * as THREE from 'three';
import { applyToCamera } from '../engine/cameraOps';
import { panDelta } from '../engine/interpolation';
import { cellsSize, isMannequin, objectHeight, objectSize, subjectHeight, subjectObject, type AppState, type CameraState, type ColorId, type Easing, type Keyframe, type ObjectKey, type ObjectKind, type ObjectRole, type SceneObject, type StyleState, type Vec3 } from '../store';
import { describePose, poseMatters, postureChange, postureOf, type Posture } from '../engine/poseText';
import { framePresence } from './presence';
import { at, cameraSegmentFacts, cameraStillFact, figureFact, finalCameraFacts, objectFact, openingCameraFacts, shotFacts, span, unmodeled, whole, type FactSpec, type FactTopic, type TextSegment } from './semanticMap';
import { baseCameraAt, bodyPoseAt, bodyWorld, hasPoseAnimation, keyBodyPose, postureStep, cameraAt, followMode, headTop, lockTarget, objectAt, objectMoves, subjectAt, toBaseAt } from '../engine/subjectMotion';

// Descrive in inglese il movimento della timeline, tratto per tratto, per accompagnare
// il video guida in MiniMax H3. Tre versioni: quella originale, da usare così com'è; quella per il
// Compiler MiniMax (solo il corpo narrativo, senza sezioni né segnaposto numerati); quella per
// Ref2VA, a pezzi già pronti per le sezioni del prompt strutturato.

const RAD = 180 / Math.PI;
const v = (a: [number, number, number]) => new THREE.Vector3(...a);

export interface Subject {
  pos: THREE.Vector3;
  /** gradi: direzione in cui guarda il manichino */
  facing: number;
}

/** Come il testo nomina il soggetto, e se toglie le precisazioni superflue. */
export interface Wording {
  subject: string;
  compact: boolean;
  /** ID di ciò attorno a cui gira la camera ('frame_center' se nessuno): per la mappa dei fatti */
  pivot?: string;
}

/** Un pezzo di movimento della camera, come dato (mappa dei fatti). */
export interface SegmentFact { property: string; value: unknown; reference?: 'camera_at_interval_start' | 'world_vertical' | 'subject_facing' }

const ORIGINAL: Wording = { subject: 'the subject', compact: false };

export const DEFAULT_TOKENS = { subject: '<Subject 1>', video: '<Video 1>' };

function angleDesc(c: CameraState) {
  const dir = v(c.target).sub(v(c.pos)).normalize();
  const pitch = Math.asin(dir.y) * RAD;
  if (pitch < -50) return 'top-down overhead angle';
  if (pitch < -15) return 'high angle looking down';
  if (pitch > 15) return 'low angle looking up';
  return 'eye level';
}

/** angolo della camera attorno al soggetto, 0 = davanti, gradi */
function azimuth(c: CameraState, s: Subject) {
  const d = v(c.pos).sub(s.pos);
  return Math.atan2(d.x, d.z) * RAD - s.facing;
}

function sideDesc(c: CameraState, s: Subject, w: Wording) {
  let a = azimuth(c, s) % 360;
  if (a > 180) a -= 360;
  if (a < -180) a += 360;
  const abs = Math.abs(a);
  if (abs < 20) return 'from the front';
  if (abs > 160) return 'from behind';
  const owner = `${w.subject}'s`;
  const side = a > 0 ? `${owner} left` : `${owner} right`;
  return abs < 65 ? `three-quarter view from ${side}` : `profile view from ${side}`;
}

const wrap = (a: number) => ((a + 540) % 360) - 180;

export const EASING_TEXT: Record<Easing, string> = {
  linear: 'at constant speed',
  in: 'starting slowly and accelerating',
  out: 'decelerating to a soft stop',
  inout: 'with a smooth ease-in and ease-out',
  hold: '',
};

/** sA, sB: il soggetto all'inizio e alla fine del tratto (può essersi spostato). */
export function describeSegment(a: Keyframe, b: Keyframe, sA: Subject, sB: Subject, w: Wording, facts: SegmentFact[] = []): string {
  const A = a.camera;
  const B = b.camera;
  const pivot = w.pivot ?? 'unknown';
  if (a.easing === 'hold') {
    facts.push({ property: 'motion', value: 'stationary' });
    return 'the camera holds perfectly still';
  }

  const parts: string[] = [];
  const PA = v(A.pos);
  const PB = v(B.pos);
  const moved = PA.distanceTo(PB);

  // orbita attorno al soggetto
  // l'orbita si misura sempre rispetto alla direzione iniziale del soggetto: se lui si gira, la camera non orbita
  const dAz = wrap(azimuth(B, { pos: sB.pos, facing: sA.facing }) - azimuth(A, sA));
  if (Math.abs(dAz) > 15 && moved > 0.3 && a.path !== 'pan') {
    // azimut crescente = la camera va verso la sua destra
    parts.push(`orbits ${Math.round(Math.abs(dAz))} degrees around ${w.subject}, moving to the ${dAz > 0 ? 'right' : 'left'}`);
    facts.push({ property: 'orbit', value: { angle_deg: Math.round(Math.abs(dAz)), direction: dAz > 0 ? 'right' : 'left', pivot } });
  }

  // avvicinamento / allontanamento
  const flat = (p: THREE.Vector3, s: Subject) => Math.hypot(p.x - s.pos.x, p.z - s.pos.z);
  const ratio = flat(PB, sB) / Math.max(0.01, flat(PA, sA));
  const subjectTravels = Math.hypot(sB.pos.x - sA.pos.x, sB.pos.z - sA.pos.z) > 0.2;
  if (!subjectTravels) {
    if (ratio < 0.8) parts.push(`dollies in toward ${w.subject}${w.compact ? '' : ' (physical push-in)'}`);
    else if (ratio > 1.25) parts.push(`dollies back away from ${w.subject}${w.compact ? '' : ' (pull-out)'}`);
    if (ratio < 0.8 || ratio > 1.25) facts.push({ property: 'dolly', value: { direction: ratio < 0.8 ? 'in' : 'out', pivot } });
  } else {
    // soggetto in movimento: la direzione del carrello è quella del corpo camera, non la distanza
    // (camera che indietreggia mentre il soggetto la raggiunge = dolly back, non push-in)
    const fwd = v(A.target).sub(PA).setY(0).normalize();
    const along = PB.clone().sub(PA).dot(fwd);
    const framing = ratio < 0.8 ? `, ${w.subject} getting closer and larger in frame` : ratio > 1.25 ? `, ${w.subject} getting farther and smaller in frame` : `, keeping ${w.subject} at about the same distance`;
    if (along > 0.3) parts.push(`physically dollies forward${framing}`);
    else if (along < -0.3) parts.push(`physically dollies backward${framing}`);
    if (Math.abs(along) > 0.3) {
      facts.push({ property: 'dolly', value: { direction: along > 0 ? 'forward' : 'backward', subject_in_frame: ratio < 0.8 ? 'closer' : ratio > 1.25 ? 'farther' : 'same_distance', pivot }, reference: 'camera_at_interval_start' });
    }
  }

  // movimento verticale
  const dy = PB.y - PA.y;
  const dTargetY = B.target[1] - A.target[1];
  if (Math.abs(dy) > 0.4) {
    const pedestal = Math.abs(dy - dTargetY) < 0.25;
    const verb = dy > 0 ? 'rises' : 'lowers';
    parts.push(pedestal
      ? `${verb} vertically on a pedestal from ${PA.y.toFixed(1)} m to ${PB.y.toFixed(1)} m keeping the same tilt`
      : `${verb} on a crane from ${PA.y.toFixed(1)} m to ${PB.y.toFixed(1)} m${w.compact ? '' : ' while staying aimed at the subject'}`);
    facts.push({ property: pedestal ? 'pedestal' : 'crane', value: { direction: dy > 0 ? 'up' : 'down', from_m: +PA.y.toFixed(1), to_m: +PB.y.toFixed(1) }, reference: 'world_vertical' });
  }

  // carrello laterale (camera e target si spostano insieme)
  if (Math.abs(dAz) <= 15 || moved <= 0.3) {
    const fwd = v(A.target).sub(PA).setY(0).normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const lateral = PB.clone().sub(PA).dot(right);
    if (Math.abs(lateral) > 0.5) {
      parts.push(`trucks ${lateral > 0 ? 'right' : 'left'} by about ${Math.abs(lateral).toFixed(1)} m`);
      facts.push({ property: 'truck', value: { direction: lateral > 0 ? 'right' : 'left', distance_m: +Math.abs(lateral).toFixed(1) }, reference: 'camera_at_interval_start' });
    }
  }

  // pan / tilt con camera quasi ferma
  if (moved < 0.3 || a.path === 'pan') {
    const dA = v(A.target).sub(PA).normalize();
    const dB = v(B.target).sub(PB).normalize();
    const yaw = panDelta(A, B, a.extraTurns) * RAD;
    const pitch = (Math.asin(dB.y) - Math.asin(dA.y)) * RAD;
    if (Math.abs(yaw) > 8) {
      parts.push(`${moved < 0.01 ? 'stays fixed in place and ' : ''}pans ${yaw > 0 ? 'left' : 'right'} ${Math.round(Math.abs(yaw))} degrees`);
      facts.push({ property: 'pan', value: { direction: yaw > 0 ? 'left' : 'right', angle_deg: Math.round(Math.abs(yaw)), body_fixed: moved < 0.01 } });
    }
    if (Math.abs(pitch) > 6) {
      parts.push(`tilts ${pitch > 0 ? 'up' : 'down'} ${Math.round(Math.abs(pitch))} degrees`);
      facts.push({ property: 'tilt', value: { direction: pitch > 0 ? 'up' : 'down', angle_deg: Math.round(Math.abs(pitch)) } });
    }
  }

  // zoom ottico
  const zoom = B.focal / A.focal;
  if (zoom > 1.12) parts.push(`zooms in optically from ${Math.round(A.focal)}mm to ${Math.round(B.focal)}mm`);
  else if (zoom < 0.89) parts.push(`zooms out optically from ${Math.round(A.focal)}mm to ${Math.round(B.focal)}mm`);
  if (zoom > 1.12 || zoom < 0.89) facts.push({ property: 'zoom', value: { direction: zoom > 1 ? 'in' : 'out', from_mm: Math.round(A.focal), to_mm: Math.round(B.focal) } });

  // roll
  const dRoll = B.roll - A.roll;
  if (Math.abs(dRoll) > 5) {
    parts.push(Math.abs(dRoll) >= 300 ? `performs a ${Math.round(Math.abs(dRoll))}-degree barrel roll around the lens axis` : Math.abs(B.roll) < 2 ? 'rolls back to a level horizon' : `rolls to a ${Math.round(Math.abs(B.roll))}-degree dutch angle`);
    facts.push({ property: 'roll', value: Math.abs(dRoll) >= 300 ? { barrel_roll_deg: Math.round(Math.abs(dRoll)) } : Math.abs(B.roll) < 2 ? { to: 'level' } : { to_dutch_deg: Math.round(Math.abs(B.roll)) } });
  }

  if (!parts.length) {
    facts.push({ property: 'motion', value: 'almost_static' });
    return 'the camera stays almost static';
  }
  facts.push({ property: 'easing', value: a.easing });
  const zoomOnly = parts.length === 1 && parts[0].startsWith('zooms');
  if (zoomOnly) facts.push({ property: 'body_moves', value: false });
  const joined = parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0];
  const text = 'the camera ' + joined + ' ' + EASING_TEXT[a.easing];
  return zoomOnly ? text + ' (the camera body does not move)' : text;
}

const mannequins = (s: AppState) => s.objects.filter(o => o.kind === 'manichino' && !o.hidden).length;

function guideText(s: AppState) {
  const n = mannequins(s);
  if (s.style.subject === 'nessuno') return 'the reference video shows only a floor grid and reference columns as a spatial guide, which must not appear';
  if (n === 0) return 'the floor grid is only a motion guide and must not appear';
  const many = n > 1;
  return {
    manichino: `the ${many ? 'mannequins' : 'mannequin'} and the floor grid are only a motion guide and must not appear`,
    cilindro: `the plain ${many ? 'cylinders only mark each figure' : "cylinder only marks the subject"}'s position and scale, and together with the floor grid ${many ? 'they are' : 'it is'} only a motion guide that must not appear`,
    blocco: `the plain ${many ? 'blocks only mark each figure' : "block only marks the subject"}'s position, scale and facing direction, and together with the floor grid ${many ? 'they are' : 'it is'} only a motion guide that must not appear`,
  }[s.style.subject];
}

const SCENE_LINE = 'The simple 3D blocks in the reference video only mark the layout of the environment and must not appear literally.';

const SUPPORT_VERB: Record<Exclude<Posture, 'standing'>, string> = {
  seated: 'sitting on', sittingFloor: 'sitting on', kneeling: 'kneeling on', crouching: 'crouching on', lying: 'lying on',
};

/**
 * Su cosa poggia un manichino seduto, sdraiato, in ginocchio…: la forma sotto il bacino, con la cima
 * poco sotto di lui (fra 30 cm sotto e 10 cm sopra) e il bacino dentro la sua base (±10 cm).
 * null se è in piedi o se poggia sul pavimento.
 */
export function supportOf(s: AppState, o: SceneObject, t = 0): SceneObject | null {
  if (!isMannequin(o) || postureOf(bodyPoseAt(o, t)) === 'standing') return null;
  const hip = bodyWorld(o, t, [[0, (0.95 * objectHeight(o)) / 1.8, 0]])[0];
  // i pezzi veri, anche quelli dentro un gruppo (la seduta è sulla base, non sull'ingombro del divano)
  for (const x of [...s.objects, ...removedParts(s)]) {
    if (x === o || x.hidden || isMannequin(x) || groupInfo(x)) continue;
    const p = objectAt(x, t);
    const d = objectSize(x, p.scale);
    if (!d) continue;
    const top = p.pos[1] + d[1] / 2;
    if (hip.y < top - 0.1 || hip.y > top + 0.3) continue;
    // il bacino nella base della forma, nel suo riferimento (solo la rotazione attorno all'asse verticale)
    const a = (-p.rot[1] * Math.PI) / 180;
    const dx = hip.x - p.pos[0];
    const dz = hip.z - p.pos[2];
    const lx = dx * Math.cos(a) + dz * Math.sin(a);
    const lz = -dx * Math.sin(a) + dz * Math.cos(a);
    if (Math.abs(lx) <= d[0] / 2 + 0.1 && Math.abs(lz) <= d[2] / 2 + 0.1) return ownerOf(s, x);
  }
  return null;
}

/**
 * La posa di un manichino in parole, con ciò su cui poggia se è un oggetto di scena o un soggetto
 * ("…, sitting on the sofa"); '' se la posa non conta (in piedi a riposo) e non poggia su nulla.
 */
export function poseSentence(s: AppState, o: SceneObject, name: (x: SceneObject) => string, t = 0, always = false): string {
  const sup = supportOf(s, o, t);
  const usable = sup && (isNamedProp(sup) || roleOf(sup) === 'subject') ? sup : null;
  const pose = bodyPoseAt(o, t);
  if (!always && !poseMatters(pose) && !usable) return '';
  const verb = SUPPORT_VERB[postureOf(pose) as Exclude<Posture, 'standing'>];
  return `${describePose(pose)}${usable && verb ? `, ${verb} ${name(usable)}` : ''}`;
}

export { postureStep };

/** Tratti in cui un manichino cambia posa (pose animate), con le pose di partenza e di arrivo. */
export function poseChanges(o: SceneObject) {
  const k = o.keys;
  if (!hasPoseAnimation(o) || !k) return [];
  const out: { t0: number; t1: number; from: ReturnType<typeof keyBodyPose>; to: ReturnType<typeof keyBodyPose> }[] = [];
  for (let i = 0; i < k.length - 1; i++) {
    if (k[i].easing === 'hold') continue;
    const from = keyBodyPose(o, k[i]);
    const to = keyBodyPose(o, k[i + 1]);
    if (JSON.stringify(from ?? {}) !== JSON.stringify(to ?? {})) out.push({ t0: k[i].time, t1: k[i + 1].time, from, to });
  }
  return out;
}

/**
 * Un cambio di posa in parole, senza soggetto: "stands up from the sofa, ending standing upright with
 * its arms relaxed at its sides", "sits down on the sofa, ending …", "changes pose, ending …".
 */
export function poseChangeText(s: AppState, o: SceneObject, c: ReturnType<typeof poseChanges>[number], name: (x: SceneObject) => string): string {
  const verb = postureChange(postureOf(c.from), postureOf(c.to));
  const usable = (x: SceneObject | null) => (x && (isNamedProp(x) || roleOf(x) === 'subject') ? x : null);
  let where = '';
  if (verb === 'stands up' || verb === 'gets up') {
    const sup = usable(supportOf(s, o, c.t0));
    if (sup) where = ` from ${name(sup)}`;
  } else if (verb) {
    const sup = usable(supportOf(s, o, c.t1));
    if (sup) where = ` on ${name(sup)}`;
  }
  return `${verb ?? 'changes pose'}${where}, ending ${describePose(c.to)}`;
}

/** Fatti di un cambio di posa (come poseChangeText); il supporto solo se il testo lo nomina. */
export function poseChangeFacts(s: AppState, o: SceneObject, c: ReturnType<typeof poseChanges>[number], named: (x: SceneObject) => boolean): FactSpec[] {
  const verb = postureChange(postureOf(c.from), postureOf(c.to));
  const usable = (x: SceneObject | null) => (x && (isNamedProp(x) || roleOf(x) === 'subject') ? x : null);
  const when = span(c.t0, c.t1);
  const ev = `pose@${when.t0}`;
  const out = [figureFact(o.id, ev, 'posture', when, 'pose_change', { verb: verb ?? 'changes pose', to_posture: postureOf(c.to), to_pose_en: describePose(c.to) })];
  const sup = verb === 'stands up' || verb === 'gets up' ? usable(supportOf(s, o, c.t0)) : verb ? usable(supportOf(s, o, c.t1)) : null;
  if (sup && named(sup)) out.push(figureFact(o.id, ev, 'posture', when, verb === 'stands up' || verb === 'gets up' ? 'support_left' : 'support_reached', sup.id, undefined, [sup.id]));
  return out;
}

/** Fatti della posa di un manichino al tempo 0 (per tutta la ripresa se è ferma), con il supporto se nominato. */
export function poseFacts(o: SceneObject, scope: 'static' | 'start' | 'opening', supportId: string | null): FactSpec[] {
  const pose = bodyPoseAt(o, 0);
  const when = scope === 'static' ? whole : at(0);
  const out = [figureFact(o.id, 'pose', 'posture', when, 'pose', { posture: postureOf(pose), pose_en: describePose(pose) })];
  if (scope === 'static') out.push(figureFact(o.id, 'pose', 'posture', whole, 'pose_static', true));
  if (supportId) out.push(figureFact(o.id, 'pose', 'posture', when, 'support', supportId, undefined, [supportId]));
  return out;
}

/** Oggetto di scena: cosa rappresenta e quanto è grande (all'apertura). */
export function propFacts(o: SceneObject): FactSpec[] {
  const out = [objectFact(o.id, 'identity', 'props', whole, 'represents', o.label!.trim())];
  const u = uprightSize(o);
  if (u) out.push(objectFact(o.id, 'size', 'props', at(0), 'size_m', { length: +u[0].toFixed(2), width: +u[1].toFixed(2), height: +u[2].toFixed(2) }));
  return out;
}

/** Lato dell'inquadratura per la coordinata x del riquadro (-1..1), come nei testi. */
export const frameSide = (x: number) => (x < -0.33 ? 'left' : x > 0.33 ? 'right' : 'center');

/**
 * Figura verso cui un oggetto si sposta nel tratto a→b: la distanza scende di almeno il 40% e la
 * direzione del movimento punta verso di lei (entro 35°). null se nessuna.
 */
export function towardOf(o: SceneObject, a: ObjectKey, b: ObjectKey, others: SceneObject[]): SceneObject | null {
  const d = new THREE.Vector2(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]);
  if (d.length() < 0.3) return null;
  let best: SceneObject | null = null;
  let bestEnd = Infinity;
  for (const f of others) {
    if (f === o || f.hidden) continue;
    const fa = objectAt(f, a.time).pos;
    const fb = objectAt(f, b.time).pos;
    const to = new THREE.Vector2(fa[0] - a.pos[0], fa[2] - a.pos[2]);
    const d0 = to.length();
    const d1 = Math.hypot(fb[0] - b.pos[0], fb[2] - b.pos[2]);
    if (d0 < 0.1 || d1 > d0 * 0.6) continue;
    if (d.clone().normalize().dot(to.normalize()) < Math.cos((35 * Math.PI) / 180)) continue;
    if (d1 < bestEnd) { best = f; bestEnd = d1; }
  }
  return best;
}

/** Righe sulla posa dei manichini per Originale e Ref2VA. */
function poseLines(s: AppState, wording: Wording): string[] {
  // come movementLines: il nome dato al soggetto principale vale al posto di "the subject"
  const given = subjectObject(s)?.label?.trim();
  const w: Wording = given ? { ...wording, subject: given } : wording;
  return s.objects.filter(o => isMannequin(o) && !o.hidden).flatMap(o => {
    const name = (x: SceneObject) => objectName(s, x, w);
    // pose animate: la posa di partenza e poi ogni cambio, con i tempi
    if (hasPoseAnimation(o)) {
      return [
        `${CAP(name(o))} starts in this pose: ${poseSentence(s, o, name, 0, true)}.`,
        ...poseChanges(o).map(c => `From ${fmt(c.t0)}s to ${fmt(c.t1)}s, ${name(o)} ${poseChangeText(s, o, c, name)}.`),
      ];
    }
    const p = poseSentence(s, o, name);
    return p ? [`${CAP(name(o))} keeps a static pose for the whole shot: ${p}.`] : [];
  });
}

/** La forma come si chiama in Originale e Ref2VA: "the red cube", "the Evoque". */
function solidName(o: SceneObject) {
  const g = groupInfo(o);
  if (g) return groupShape(g.color);
  return o.kind === 'importato' ? `the ${o.name}` : `the ${COLOR_EN[o.color ?? 'grigio']} ${KIND_EN[o.kind as Exclude<ObjectKind, 'importato'>]}`;
}

/** Righe sulla scena per Originale e Ref2VA: cosa rappresentano gli oggetti di scena, poi i blocchi da non riprodurre. */
function sceneLines(s: AppState): string[] {
  const shapes = s.objects.filter(o => !o.hidden && !isMannequin(o));
  const props = shapes.filter(isNamedProp);
  const lines = props.map(o => propLine(solidName(o), o));
  if (shapes.length > props.length) lines.push(props.length ? SCENE_LINE.replace('The simple', 'The other simple') : SCENE_LINE);
  return lines;
}

const COLOR_EN: Record<ColorId, string> = {
  grigio: 'gray', bianco: 'white', nero: 'black', rosso: 'red', blu: 'blue', giallo: 'yellow', verde: 'green', arancio: 'orange',
};
const KIND_EN: Record<Exclude<ObjectKind, 'importato'>, string> = {
  manichino: 'figure', cubo: 'cube', sfera: 'sphere', cilindro: 'cylinder', pannello: 'panel',
};

/** Ruolo di una forma: i manichini sono sempre personaggi; per le altre il predefinito è "oggetto di scena". */
export function roleOf(o: SceneObject): ObjectRole | 'character' {
  return isMannequin(o) ? 'character' : o.role ?? 'prop';
}

/**
 * Oggetto di scena con un nome: rappresenta quella cosa nella scena finale ("car", "dining table").
 * Senza nome non si sa cosa sia, e resta un blocco da non riprodurre.
 */
export const isNamedProp = (o: SceneObject) => roleOf(o) === 'prop' && !!o.label?.trim();

/** "car" → "the car", "a red car" → "the red car", "Evoque" → "Evoque" (nome proprio). */
export function propRef(name: string) {
  const n = name.trim().replace(/^(a|an|the)\s+/i, '');
  return /^[A-Z0-9]/.test(n) ? n : `the ${n}`;
}

/** "car" → "a car", "armchair" → "an armchair", "the car" e "Evoque" restano come sono. */
function propIndef(name: string) {
  const n = name.trim();
  if (/^(a|an|the)\s/i.test(n) || /^[A-Z0-9]/.test(n)) return n;
  return /^[aeiou]/i.test(n) ? `an ${n}` : `a ${n}`;
}

/**
 * Misure di una forma come appare nella scena: [lunghezza, larghezza, altezza]. L'altezza è il lato
 * dell'oggetto che, con la sua rotazione, è più verticale (un pannello disteso come pavimento è basso,
 * non alto); lunghezza e larghezza sono gli altri due, il maggiore per primo. null per il manichino.
 */
export function uprightSize(o: SceneObject, t = 0): Vec3 | null {
  const p = objectAt(o, t);
  const d = objectSize(o, p.scale);
  if (!d) return null;
  const DEG = Math.PI / 180;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rot[0] * DEG, p.rot[1] * DEG, p.rot[2] * DEG));
  const up = [0, 1, 2].map(i => Math.abs(new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0).applyQuaternion(q).y));
  // a parità (es. rotazione di 45°) vince l'asse verticale dell'oggetto, poi l'ordine X, Z
  const tall = [1, 0, 2].reduce((a, b) => (up[b] > up[a] + 1e-6 ? b : a));
  const [a, b] = [0, 1, 2].filter(i => i !== tall).map(i => d[i]);
  return [Math.max(a, b), Math.min(a, b), d[tall]];
}

/** Misure di una forma che sta per qualcosa ("about 4.4 m long, 1.8 m wide and 1.5 m tall"), o ''. */
export function sizeText(o: SceneObject): string {
  const u = uprightSize(o);
  if (!u) return '';
  const [long, wide, tall] = u;
  // sotto il metro due decimali: un oggetto piccolo non deve risultare "0.0 m"
  const m = (x: number) => (x < 1 ? x.toFixed(2) : x.toFixed(1));
  return `about ${m(long)} m long, ${m(wide)} m wide and ${m(tall)} m tall`;
}

/**
 * Frase per un oggetto di scena: "The red box represents a car in the final scene (…). Replace it with
 * the intended car, consistent with the scene's visual style; do not reproduce the red box."
 * Niente "real": lo stile (realistico o no) lo danno gli altri riferimenti.
 */
function propLine(shape: string, o: SceneObject): string {
  const what = propIndef(o.label!);
  const size = sizeText(o);
  const intended = what.replace(/^(a|an|the) (.*)$/i, (_m, _a, rest: string) => `the intended ${rest}`);
  // un gruppo: la sagoma è plurale ("the gray blocks represent … Replace them"), l'oggetto resta singolare
  const many = !!groupInfo(o);
  return `${CAP(shape)} ${many ? 'represent' : 'represents'} ${what} in the final scene${size ? ` (${size})` : ''}. Replace ${many ? 'them' : 'it'} with ${intended}, consistent with the scene's visual style; do not reproduce ${shape}.`;
}

/** Sagoma di un gruppo nel video guida: "the gray blocks", o "the simple 3D blocks" se i colori sono diversi. */
function groupShape(color: ColorId | null) {
  return color ? `the ${COLOR_EN[color]} blocks` : 'the simple 3D blocks';
}

/** Oggetti di scena visibili con lo stesso nome di o (due "car"): allora il nome si accompagna alla sagoma. */
const propTwins = (s: AppState, o: SceneObject) =>
  s.objects.filter(x => x !== o && !x.hidden && isNamedProp(x) && x.label!.trim().toLowerCase() === o.label!.trim().toLowerCase()).length > 0;

/** Come il prompt chiama un oggetto: il soggetto principale, oppure per colore e forma ("the red cube"). */
function objectName(s: AppState, o: SceneObject, w: Wording) {
  if (o.id === s.subjectId) return w.subject;
  // un oggetto di scena si chiama per quello che è ("the car"); gli altri nomi valgono così come sono
  if (isNamedProp(o)) return propTwins(s, o) ? `${propRef(o.label!)} (${solidName(o)})` : propRef(o.label!);
  if (o.label?.trim()) return o.label.trim();
  if (o.kind === 'importato') return `the ${o.name}`;
  return `the ${COLOR_EN[o.color ?? 'grigio']} ${KIND_EN[o.kind]}`;
}

/** Il soggetto al tempo t, con il punto di riferimento all'altezza della testa; null senza soggetto. */
export function subjectInfo(s: AppState, t: number): Subject | null {
  const p = subjectAt(s, t);
  const o = subjectObject(s);
  // altezza della testa con la posa: un soggetto accovacciato ha la testa più in basso
  const h = o && isMannequin(o) ? headTop(o, t) : subjectHeight(s);
  return p && { pos: new THREE.Vector3(p.pos[0], p.pos[1] + h, p.pos[2]), facing: p.yaw };
}

// ---------------------------------------------------------------------------
// Chi è in campo: un oggetto può entrare o uscire dall'inquadratura durante il video
// ---------------------------------------------------------------------------

const probeCam = new THREE.PerspectiveCamera();

/** Misure di un solido per le sonde dell'inquadratura: la scala, o l'ingombro della forma modellata. */
const solidDims = (o: SceneObject, scale: Vec3): Vec3 => {
  if (!o.cells?.length) return scale;
  const d = cellsSize(o.cells);
  return [d[0] * Math.abs(scale[0]), d[1] * Math.abs(scale[1]), d[2] * Math.abs(scale[2])];
};

/** Punti di controllo di un oggetto: piedi, centro e testa, un po' a destra e a sinistra. */
function probePoints(o: SceneObject, t: number): THREE.Vector3[] {
  const pose = objectAt(o, t);
  const base = v(pose.pos);
  const h = isMannequin(o) ? objectHeight(o) : Math.max(0.2, solidDims(o, pose.scale)[1]);
  // i solidi hanno l'origine al centro, i manichini ai piedi
  const y0 = isMannequin(o) ? 0 : -h / 2;
  const half = isMannequin(o) ? 0.2 : Math.max(solidDims(o, pose.scale)[0], solidDims(o, pose.scale)[2]) / 2;
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(probeCam.quaternion).setY(0).normalize().multiplyScalar(half);
  const out: THREE.Vector3[] = [];
  // i punti del manichino seguono la posa (piedi, bacino, testa dove sono davvero)
  const centers = isMannequin(o)
    ? bodyWorld(o, t, [0.05, 0.5, 0.95].map(k => [0, h * k, 0] as Vec3))
    : [0.05, 0.5, 0.95].map(k => base.clone().setY(base.y + y0 + h * k));
  for (const p of centers) out.push(p, p.clone().add(right), p.clone().sub(right));
  return out;
}

/**
 * Bordo laterale che taglia la figura, secondo la sagoma vera (la stessa presenza del manifest): la
 * misura dell'inquadratura guarda solo dall'alto in basso, e "full shot" non deve promettere una
 * figura intera quando un lato esce dal fotogramma. null se è intera, fuori campo o tagliata solo
 * sopra o sotto (lo dice già frameCrop).
 */
export function sideCutOf(s: AppState, o: SceneObject, t: number, aspect: number): 'left' | 'right' | null {
  if (framePresence(s, o, t) !== 'partially_in_frame') return null;
  const c = cameraAt(s, t);
  applyToCamera(probeCam, c, aspect);
  probeCam.updateMatrixWorld();
  // punti del corpo (con la posa) o della forma, a più altezze e larghezze: conta solo chi esce di
  // lato restando nella fascia verticale del fotogramma (un taglio in basso non è un taglio laterale)
  const pose = objectAt(o, t);
  const h = isMannequin(o) ? objectHeight(o) : Math.max(0.2, solidDims(o, pose.scale)[1]);
  const half = isMannequin(o) ? 0.25 * h / 1.8 : Math.max(solidDims(o, pose.scale)[0], solidDims(o, pose.scale)[2]) / 2;
  const local: Vec3[] = [];
  for (let k = 0; k <= 1.0001; k += 0.05) for (const x of [-half, 0, half]) local.push([x, isMannequin(o) ? h * k : -h / 2 + h * k, 0]);
  const world = isMannequin(o) ? bodyWorld(o, t, local) : local.map(p => new THREE.Vector3(...p).add(v(pose.pos)));
  let left = false;
  let right = false;
  for (const p of world) {
    const q = p.project(probeCam);
    if (q.z >= 1 || Math.abs(q.y) > 1) continue;
    if (q.x > 1) right = true;
    if (q.x < -1) left = true;
  }
  if (left !== right) return right ? 'right' : 'left';
  if (left && right) return null;
  // nessun punto campione esce di lato: si guarda dove sta il centro, solo se la figura è quasi tutta fuori
  if (frameCrop(o, c, t, aspect)) return null;
  return v(pose.pos).project(probeCam).x > 0 ? 'right' : 'left';
}

/** Distanza massima (m, in pianta) fra un oggetto e la linea di mira perché la camera lo "miri". */
export const AIM_TOLERANCE_M = 0.4;

/**
 * La camera mira davvero l'oggetto al tempo t: target agganciato a lui, oppure linea di mira che gli
 * passa entro AIM_TOLERANCE_M in pianta, davanti alla camera. Serve a non attribuire un dolly o
 * un'orbita al soggetto principale solo perché è quello selezionato.
 */
export function aimsAt(s: AppState, o: SceneObject, t: number): boolean {
  if (s.lock.enabled && lockTarget(s) === o) return true;
  const c = cameraAt(s, t);
  const p = objectAt(o, t).pos;
  const dir = new THREE.Vector2(c.target[0] - c.pos[0], c.target[2] - c.pos[2]);
  if (dir.lengthSq() < 1e-9) return false;
  dir.normalize();
  const rel = new THREE.Vector2(p[0] - c.pos[0], p[2] - c.pos[2]);
  return rel.dot(dir) > 0 && Math.abs(rel.x * dir.y - rel.y * dir.x) < AIM_TOLERANCE_M;
}

/** Posizione dell'oggetto nell'inquadratura al tempo t, o null se è fuori campo. */
export function framePosition(s: AppState, o: SceneObject, t: number, aspect: number): { x: number } | null {
  applyToCamera(probeCam, cameraAt(s, t), aspect);
  probeCam.updateMatrixWorld();
  let sum = 0;
  let n = 0;
  for (const p of probePoints(o, t)) {
    const q = p.project(probeCam);
    if (q.z < 1 && Math.abs(q.x) <= 1 && Math.abs(q.y) <= 1) { sum += q.x; n++; }
  }
  return n ? { x: sum / n } : null;
}

const inFrame = (s: AppState, o: SceneObject, t: number, aspect: number) => framePosition(s, o, t, aspect) !== null;

/** Fuori campo per tutto l'intervallo (dopo un'uscita, fermo fuori dall'inquadratura). */
export function outOfFrameDuring(s: AppState, o: SceneObject, t0: number, t1: number, aspect: number): boolean {
  for (let t = t0; t <= t1 + 1e-6; t += 0.1) if (inFrame(s, o, Math.min(t, t1), aspect)) return false;
  return true;
}

interface Crop {
  /** "full shot", "medium full shot", ... */
  size: string;
  /** cosa esce dai bordi: "the lower legs and feet extending beyond the bottom edge", o '' */
  cut: string;
  /** dove guarda la figura nell'inquadratura: "facing the left of the frame", o '' */
  facing: string;
}

/**
 * Inquadratura di una figura come appare davvero: quanta parte del corpo resta dentro i bordi
 * (dai piedi alla testa) e verso dove guarda. null se è fuori campo.
 */
export function frameCrop(o: SceneObject, c: CameraState, t: number, aspect: number): Crop | null {
  applyToCamera(probeCam, c, aspect);
  probeCam.updateMatrixWorld();
  const pose = objectAt(o, t);
  const h = isMannequin(o) ? objectHeight(o) : Math.max(0.2, solidDims(o, pose.scale)[1]);
  const y0 = isMannequin(o) ? 0 : -h / 2;
  let low = Infinity;
  let high = -Infinity;
  let yLow = 0;
  let yHigh = 0;
  const N = 40;
  // k = altezza sul corpo in piedi (0 piedi, 1 testa): per il manichino i punti seguono la posa,
  // sotto il bacino uno per gamba; così "dalle ginocchia in su" resta tale anche da accovacciato
  const ks = Array.from({ length: N + 1 }, (_, i) => i / N);
  const pts: { k: number; p: THREE.Vector3 }[] = [];
  if (isMannequin(o)) {
    const hip = 0.5;
    const local: { k: number; p: Vec3 }[] = [];
    for (const k of ks) {
      if (k < hip) for (const x of [-0.1, 0.1]) local.push({ k, p: [x * h / 1.8, h * k, 0] });
      else local.push({ k, p: [0, h * k, 0] });
    }
    const world = bodyWorld(o, t, local.map(l => l.p));
    local.forEach((l, i) => pts.push({ k: l.k, p: world[i] }));
  } else {
    for (const k of ks) pts.push({ k, p: new THREE.Vector3(pose.pos[0], pose.pos[1] + y0 + h * k, pose.pos[2]) });
  }
  for (const { k, p } of pts) {
    const q = p.clone().project(probeCam);
    if (q.z >= 1 || Math.abs(q.x) > 1 || Math.abs(q.y) > 1) continue;
    if (k < low) { low = k; yLow = q.y; }
    if (k > high) { high = k; yHigh = q.y; }
  }
  if (low === Infinity) return null;
  let size: string;
  let cut = '';
  if (low <= 0.04) {
    // figura intera: se occupa poco dell'altezza del fotogramma è un campo largo
    size = (yHigh - yLow) / 2 < 0.3 ? 'wide shot' : 'full shot';
  } else if (low < 0.4) {
    size = 'medium full shot';
    cut = low < 0.12 ? 'the feet extending beyond the bottom edge'
      : low < 0.28 ? 'the lower legs and feet extending beyond the bottom edge' : 'framed from the knees up';
  } else if (low < 0.62) size = 'medium shot';
  else if (low < 0.8) size = 'medium close-up';
  else size = 'close-up';
  if (high < 0.96 && low <= 0.4) cut = [cut, 'the top of the head beyond the top edge'].filter(Boolean).join(' and ');
  // direzione dello sguardo rispetto alla camera
  const yaw = pose.rot[1] / RAD;
  const look = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(probeCam.quaternion).setY(0).normalize();
  const camRight = new THREE.Vector3(-camFwd.z, 0, camFwd.x);
  const side = look.dot(camRight);
  const depth = look.dot(camFwd);
  const facing = depth < -0.7 ? 'facing the camera' : depth > 0.7 ? 'with its back to the camera'
    : `facing the ${side > 0 ? 'right' : 'left'} of the frame`;
  return { size, cut: cut && (cut.startsWith('framed') ? cut : `with ${cut}`), facing };
}

/**
 * Entrate e uscite dall'inquadratura (quelle che durano meno di un quarto di secondo si ignorano).
 * Il lato è quello del bordo da cui entra o da cui esce.
 */
export function frameChanges(s: AppState, o: SceneObject, aspect: number) {
  const step = 1 / s.fps;
  const samples: { t: number; pos: { x: number } | null }[] = [];
  for (let t = 0; t <= s.duration + 1e-6; t += step) samples.push({ t, pos: framePosition(s, o, t, aspect) });
  const out: { t: number; enters: boolean; side: 'left' | 'right' }[] = [];
  let shown = samples[0].pos !== null;
  for (let i = 1; i < samples.length; i++) {
    const now = samples[i].pos !== null;
    if (now === shown) continue;
    // deve restare così per almeno 0,25 s
    const until = samples.slice(i, i + Math.ceil(0.25 / step)).every(x => (x.pos !== null) === now);
    if (!until) continue;
    shown = now;
    // per il lato si guarda dove si trova appena dentro l'inquadratura
    const inside = now ? samples[i].pos! : samples[i - 1].pos!;
    out.push({ t: samples[i].t, enters: now, side: inside.x > 0 ? 'right' : 'left' });
  }
  return out;
}

/** Senza soggetto, orbite e avvicinamenti si misurano rispetto al punto mirato. */
export const aimed = (c: CameraState): Subject => ({ pos: v(c.target), facing: 0 });

// ---------------------------------------------------------------------------
// Inseguimento: la camera viaggia con un oggetto; i suoi tratti si descrivono rispetto a lui
// ---------------------------------------------------------------------------

/** Oggetto seguito dalla camera, se si vede e si muove davvero. */
export function followed(s: AppState): SceneObject | null {
  const o = lockTarget(s);
  return followMode(s) !== 'off' && o && !o.hidden && objectMoves(o) ? o : null;
}

/** Il soggetto nello spazio dei keyframe, dove l'oggetto seguito resta fermo nella posa di 0 s. */
function relInfo(s: AppState, t: number, base: CameraState): Subject {
  const info = subjectInfo(s, t);
  if (!info) return aimed(base);
  const p: [number, number, number] = [info.pos.x, info.pos.y, info.pos.z];
  const back = toBaseAt(s, { pos: p, target: p, roll: 0, focal: 50 }, t).pos;
  const o = lockTarget(s)!;
  const turn = followMode(s) === 'behind' ? objectAt(o, t).rot[1] - objectAt(o, 0).rot[1] : 0;
  return { pos: v(back), facing: info.facing - turn };
}

/** La frase dell'inseguimento e i tratti in cui la camera cambia inquadratura rispetto all'oggetto. */
export function followEvents(s: AppState, o: SceneObject, name: string, w: Wording) {
  const out: { t: number; text: string }[] = [];
  const c0 = cameraAt(s, 0);
  const p0 = objectAt(o, 0);
  const az = wrap(azimuth(c0, { pos: v(p0.pos), facing: p0.rot[1] }));
  const abs = Math.abs(az);
  const where = abs < 45 ? 'moving backward ahead of it' : abs > 135 ? 'following behind it' : `alongside it on its ${az > 0 ? 'left' : 'right'}`;
  const keys = s.keyframes.map(k => ({ ...k, camera: baseCameraAt(s, k.time) }));
  keys.slice(0, -1).forEach((k, i) => {
    if (k.easing === 'hold') return;
    const next = keys[i + 1];
    const text = describeSegment(k, next, relInfo(s, k.time, k.camera), relInfo(s, next.time, next.camera), w);
    if (text === 'the camera stays almost static') return;
    out.push({ t: k.time, text: `From ${k.time.toFixed(1)}s to ${next.time.toFixed(1)}s, while travelling with ${name}, ${text}.` });
  });
  // la distanza resta la stessa solo se nessun tratto cambia l'inquadratura rispetto all'oggetto
  const keep = out.length ? '' : ', keeping the same distance';
  const turns = followMode(s) === 'behind' ? `${keep ? ' and' : ','} turning with it when it turns` : '';
  out.unshift({ t: 0, text: `Throughout the shot, the camera travels with ${name}, ${where}${keep}${turns}.` });
  return out;
}

/** Spostamento di un oggetto, descritto rispetto alla camera all'inizio del tratto. */
function describeObjectSegment(s: AppState, name: string, a: ObjectKey, b: ObjectKey, tracked = false, inPlace = false): string {
  if (a.easing === 'hold') return '';
  const d = inPlace ? new THREE.Vector3() : v(b.pos).sub(v(a.pos));
  const moves: string[] = [];
  if (tracked) {
    // seguito dalla camera: rispetto a dove guarda l'oggetto (verso la camera non avrebbe senso)
    const yaw = a.rot[1] / RAD;
    const ahead = d.dot(new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)));
    const left = d.dot(new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)));
    if (Math.abs(ahead) > 0.2) moves.push(`${Math.abs(ahead).toFixed(1)} m ${ahead > 0 ? 'forward' : 'backward'}`);
    if (Math.abs(left) > 0.2) moves.push(`${Math.abs(left).toFixed(1)} m to its ${left > 0 ? 'left' : 'right'}`);
  } else {
    const cam = cameraAt(s, a.time);
    const fwd = v(cam.target).sub(v(cam.pos)).setY(0).normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const along = d.dot(fwd);
    const side = d.dot(right);
    if (Math.abs(along) > 0.2) moves.push(`${Math.abs(along).toFixed(1)} m ${along < 0 ? 'toward' : 'away from'} the camera`);
    if (Math.abs(side) > 0.2) moves.push(`${Math.abs(side).toFixed(1)} m to the ${side > 0 ? 'right' : 'left'} of the frame`);
  }
  if (Math.abs(d.y) > 0.2) moves.push(`${Math.abs(d.y).toFixed(1)} m ${d.y > 0 ? 'up' : 'down'}`);
  // yaw crescente = l'oggetto si gira verso la sua sinistra
  const turn = b.rot[1] - a.rot[1];
  const turning = Math.abs(turn) > 10 ? `${Math.round(Math.abs(turn))} degrees to its ${turn > 0 ? 'left' : 'right'}` : '';
  let text = '';
  if (moves.length) text = `${name} moves ${moves.join(' and ')}${turning ? `, turning ${turning}` : ''}`;
  else if (turning) text = `${name} turns ${turning}`;
  return text && `${text} ${EASING_TEXT[a.easing]}`.trim();
}

/** Punto agganciato: "the subject's head", "the red cube", ... */
function lockedAim(s: AppState, target: SceneObject, w: Wording) {
  const name = objectName(s, target, w);
  if (!isMannequin(target)) return name;
  const k = s.lock.offset[1] / objectHeight(target);
  const part = k > 0.82 ? 'head' : k > 0.62 ? 'chest' : 'waist';
  // "the subject" diventa "the subject's"; un segnaposto come <Subject 1> diventa "<Subject 1>'s"
  return `${name}'s ${part}`;
}

/** Inquadratura iniziale, tratti, inquadratura finale e stile del movimento. */
function movementLines(s: AppState, wording: Wording): string[] {
  const aspect = s.aspect === '16:9' ? 16 / 9 : 9 / 16;
  const subject = subjectObject(s);
  // senza soggetto le frasi sulla camera parlano del centro della scena
  // il nome dato in Stage vale così com'è scritto (es. "Subject 1"), anche al posto del segnaposto di Ref2VA
  const given = subject?.label?.trim();
  const w: Wording = subject ? (given ? { ...wording, subject: given } : wording) : { ...wording, subject: 'the center of the scene' };
  // camere come appaiono davvero, con l'eventuale aggancio al soggetto
  const keys = s.keyframes.map(k => ({ ...k, camera: cameraAt(s, k.time) }));
  const first = keys[0]?.camera ?? cameraAt(s, 0);
  const target = s.lock.enabled ? lockTarget(s) : null;
  const targetMoving = target !== null && !target.hidden && objectMoves(target);
  const lines: string[] = [];
  const lens = (c: CameraState) => `${angleDesc(c)}, ${Math.round(c.focal)}mm lens`;
  const dutch = (c: CameraState) => (Math.abs(c.roll) > 3 ? `, ${Math.round(Math.abs(c.roll))}-degree dutch angle` : '');
  /** "medium shot of the subject, profile view from ..., " oppure niente se il soggetto è fuori campo */
  const framing = (c: CameraState, t: number, named: boolean) => {
    const info = subjectInfo(s, t);
    const crop = subject && info ? frameCrop(subject, c, t, aspect) : null;
    if (!crop || !info) return '';
    return `${crop.size}${named ? ` of ${w.subject}` : ''}${crop.cut ? ` ${crop.cut}` : ''}, ${sideDesc(c, info, w)}, ${crop.facing}, `;
  };
  const notInFrame = (t: number) => subject && !subject.hidden && !inFrame(s, subject, t, aspect);

  // inquadratura di partenza: se il soggetto non c'è ancora la camera inquadra la scena
  const opening = framing(first, 0, true);
  const waiting = notInFrame(0) ? `; ${w.subject} is not in frame yet` : '';
  lines.push(`Opening frame: ${opening || (subject && !subject.hidden ? 'static view of the scene, ' : '')}${lens(first)}${dutch(first)}${waiting}.`);

  // il resto in ordine di tempo: a parità di tempo prima la camera, poi entrate/uscite, poi gli oggetti
  const events: { t: number; order: number; text: string }[] = [];
  const minGap = w.compact ? 0.3 : 0.05;
  const fol = followed(s);
  if (fol) {
    for (const e of followEvents(s, fol, objectName(s, fol, w), w)) events.push({ t: e.t, order: 0, text: e.text });
  } else if (keys.length < 2) {
    const shaky = s.handheld.enabled && s.handheld.intensity > 0;
    lines.push(targetMoving || shaky ? 'The camera body stays in place.' : 'Static locked-off camera, no movement.');
  } else {
    if (keys[0].time > minGap) events.push({ t: 0, order: 0, text: `From 0.0s to ${keys[0].time.toFixed(1)}s the camera holds still.` });
    keys.slice(0, -1).forEach((k, i) => {
      const next = keys[i + 1];
      const sA = subjectInfo(s, k.time) ?? aimed(k.camera);
      const sB = subjectInfo(s, next.time) ?? aimed(next.camera);
      events.push({ t: k.time, order: 0, text: `From ${k.time.toFixed(1)}s to ${next.time.toFixed(1)}s ${describeSegment(k, next, sA, sB, w)}.` });
    });
    const last = keys[keys.length - 1];
    // nella versione compatta una pausa finale brevissima non merita una riga
    if (last.time < s.duration - minGap) events.push({ t: last.time, order: 0, text: `From ${last.time.toFixed(1)}s to the end the camera holds still.` });
  }
  // prima il soggetto, poi gli altri oggetti animati
  const moving = s.objects.filter(o => !o.hidden && roleOf(o) !== 'helper' && objectMoves(o)).sort((a, b) => Number(b.id === s.subjectId) - Number(a.id === s.subjectId));
  moving.forEach((o, rank) => {
    const k = o.keys!;
    const name = objectName(s, o, w);
    for (let i = 0; i < k.length - 1; i++) {
      const text = describeObjectSegment(s, name, k[i], k[i + 1], o === fol, postureStep(o, k[i], k[i + 1]));
      if (text) events.push({ t: k[i].time, order: 2 + rank, text: `From ${k[i].time.toFixed(1)}s to ${k[i + 1].time.toFixed(1)}s ${text}.` });
    }
  });
  // entrate e uscite dall'inquadratura del soggetto e degli oggetti che si muovono (o se la camera si muove)
  const watched = subject && !subject.hidden && !moving.includes(subject) ? [subject, ...moving] : moving;
  if (keys.length >= 2 || moving.length) {
    for (const o of watched) {
      const name = objectName(s, o, w);
      for (const c of frameChanges(s, o, aspect)) {
        const text = c.enters ? `${name} enters the frame from the ${c.side}` : `${name} leaves the frame on the ${c.side}`;
        events.push({ t: c.t, order: 1, text: `At ${c.t.toFixed(1)}s ${text}.` });
      }
    }
  }
  events.sort((a, b) => a.t - b.t || a.order - b.order);
  lines.push(...events.map(e => e.text));

  if (targetMoving) {
    lines.push(`Throughout the shot the camera stays aimed at ${lockedAim(s, target, w)}, following its movement.`);
  }
  if (keys.length >= 2 || moving.length) {
    const end = keys.length >= 2 ? keys[keys.length - 1] : { time: s.duration, camera: first };
    const t = Math.max(end.time, ...moving.map(o => o.keys![o.keys!.length - 1].time));
    const out = notInFrame(t) ? `; ${w.subject} is out of frame` : '';
    const last = cameraAt(s, t);
    if (keys.length >= 2 || out || fol) lines.push(`Final frame: ${framing(last, t, false)}${lens(last)}${dutch(last)}${out}.`);
  }
  const h = s.handheld;
  if (h.enabled && h.intensity > 0) {
    const amount = h.intensity < 0.3 ? 'subtle' : h.intensity < 0.65 ? 'noticeable' : 'strong';
    const pace = h.frequency < 0.7 ? 'slow, floating' : h.frequency > 1.6 ? 'quick, nervous' : 'natural';
    lines.push(`Handheld camera feel with ${amount}, ${pace} operator shake on top of the movement; cinematic.`);
  } else if (fol || targetMoving || (keys.length >= 2 && keys.slice(0, -1).some(k => k.easing !== 'hold'))) {
    // solo se la camera si muove: con la camera ferma la frase suggerirebbe un movimento
    lines.push('Smooth, stable, cinematic camera motion.');
  }
  return lines;
}


/** Versione originale, da usare direttamente nel modello video. */
export function generatePrompt(s: AppState): string {
  s = semanticState(s);
  const lines: string[] = [`Follow exactly the camera movement of the reference video; ${guideText(s)}.`];
  lines.push(...sceneLines(s));
  lines.push(`${s.aspect === '16:9' ? 'Horizontal 16:9' : 'Vertical 9:16'} framing, ${s.duration} seconds.`);
  lines.push(...poseLines(s, ORIGINAL));
  lines.push(...movementLines(s, ORIGINAL));
  return lines.join('\n');
}

/**
 * Versione per Ref2VA: i pezzi per subject_definitions, retention_analysis e detailed_description,
 * con i segnaposto del prompt strutturato.
 */
export function generateRef2vaPrompt(s: AppState, tokens = DEFAULT_TOKENS): string {
  s = semanticState(s);
  const video = tokens.video.trim() || DEFAULT_TOKENS.video;
  const w: Wording = { subject: tokens.subject.trim() || DEFAULT_TOKENS.subject, compact: true };
  const shot = [`Use only the camera movement from ${video}; ${guideText(s)}.`];
  shot.push(...sceneLines(s));
  shot.push(...poseLines(s, w));
  shot.push(...movementLines(s, w));
  return [
    'subject_definitions:',
    `${video} is the declared motion guide, used as the camera-movement guide (${s.duration}s).`,
    '',
    'retention_analysis:',
    `${video} (camera-movement guide): fully_preserved - only the declared guide role and mapped motion; no appearance, background or audio transfer.`,
    '',
    'detailed_description:',
    ...shot,
  ].join('\n');
}


// ---------------------------------------------------------------------------
// Versione per il Compiler MiniMax
// ---------------------------------------------------------------------------

const CAP = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const fmt = (t: number) => t.toFixed(1);

/** Angolo della camera come aggettivo: "eye-level", "high-angle", ... */
export function angleAdj(c: CameraState) {
  return {
    'eye level': 'eye-level',
    'high angle looking down': 'high-angle',
    'low angle looking up': 'low-angle',
    'top-down overhead angle': 'top-down overhead',
  }[angleDesc(c)] ?? 'eye-level';
}

const GUIDE_SHAPE = { manichino: 'mannequin', cilindro: 'cylinder', blocco: 'block', nessuno: '' } as const;

/** Figure da associare nel Compiler: i manichini (se si vedono nel video) e gli oggetti segnati come soggetto. */
export function compilerFigures(s: AppState): SceneObject[] {
  const shape = GUIDE_SHAPE[s.style.subject];
  return s.objects.filter(o => !o.hidden && (isMannequin(o) ? !!shape : roleOf(o) === 'subject'));
}

/** Sagoma della figura nel video guida: "the red mannequin", "the white box", "the white Evoque blockout". */
export function guideNameOf(s: AppState, o: SceneObject): string {
  const g = groupInfo(o);
  if (g) return groupShape(g.color);
  return isMannequin(o) ? `the ${COLOR_EN[o.color ?? 'grigio']} ${GUIDE_SHAPE[s.style.subject]}`
    : o.kind === 'importato' ? importedGuideName(o, s.style.sceneLook) : `the ${COLOR_EN[o.color ?? 'grigio']} ${GUIDE_KIND[o.kind as keyof typeof GUIDE_KIND]}`;
}

/**
 * Nome dato in Stage che entra nell'etichetta (es. "Subject 1"), con le virgolette doppie rese singole.
 * Gli oggetti importati no: il loro nome è già quello della sagoma.
 */
export function givenNameOf(o: SceneObject): string {
  return (o.kind !== 'importato' && o.label?.trim().replace(/"/g, "'")) || '';
}

/** Etichetta della figura (guide_label del pacchetto): `the red mannequin named "Subject 1"`. */
export function guideLabelOf(s: AppState, o: SceneObject): string {
  const n = givenNameOf(o);
  return n ? `${guideNameOf(s, o)} named "${n}"` : guideNameOf(s, o);
}

/** Spostamento di una figura senza metri: direzioni come si vedono nel video guida. */
function describeFigureSegment(s: AppState, a: ObjectKey, b: ObjectKey, first: boolean, tracked = false, toward = '', inPlace = false,
  o?: SceneObject, near?: SceneObject | null, facts: FactSpec[] = []): string {
  if (a.easing === 'hold') return '';
  const cam = cameraAt(s, a.time);
  const fwd = v(cam.target).sub(v(cam.pos)).setY(0).normalize();
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const d = inPlace ? new THREE.Vector3() : v(b.pos).sub(v(a.pos));
  const along = d.dot(fwd);
  const side = d.dot(right);
  const path: string[] = [];
  if (Math.abs(along) > 0.2) path.push(along < 0 ? 'approaching the camera' : 'moving away from the camera');
  if (Math.abs(side) > 0.2) path.push(`crossing the scene from ${side > 0 ? 'left toward right' : 'right toward left'}`);
  if (Math.abs(d.y) > 0.2) path.push(d.y > 0 ? 'rising' : 'descending');
  const turn = b.rot[1] - a.rot[1];
  const turning = Math.abs(turn) > 10 ? `gradually turns approximately ${Math.round(Math.abs(turn))} degrees to its own ${turn > 0 ? 'left' : 'right'}` : '';
  const ease = a.easing === 'linear' ? '' : `, ${EASING_TEXT[a.easing]}`;
  // fatti (mappa): direzioni rispetto alla camera all'inizio del tratto, svolta rispetto al proprio corpo
  const when = span(a.time, b.time);
  const ev = `seg@${when.t0}`;
  const topic: FactTopic = path.length ? 'subject_path' : 'turn';
  const fact = (property: string, value: unknown, reference?: 'own_body' | 'camera_at_interval_start' | 'world_vertical', objs?: string[]) =>
    o && facts.push(figureFact(o.id, ev, topic, when, property, value, reference, objs));
  const turnFacts = () => {
    if (turning) fact('turn', { angle_deg: Math.round(Math.abs(turn)), direction: turn > 0 ? 'left' : 'right' }, 'own_body');
    if (ease) fact('easing', a.easing);
  };
  const towardFact = () => { if (toward && near) fact('toward', near.id); };
  const refTrajectory = () => facts.push(unmodeled('guide', 'reference_trajectory'));
  // seguita dalla camera: sullo schermo resta quasi ferma, conta il percorso nella scena
  if (tracked && (path.length || turning)) {
    refTrajectory();
    turnFacts();
    return `${first ? 'follows' : 'continues along'} the reference trajectory${turning ? ` and ${turning}` : ''}${ease}`;
  }
  // se la camera si muove per buona parte del tratto, direzione nella scena e spostamento sullo
  // schermo possono non coincidere: niente "da destra a sinistra", si rimanda al video guida
  if (path.length && cameraMovingShare(s, a.time, b.time) > 0.5) {
    // avvicinarsi o allontanarsi resta vero anche con la camera in movimento; il lato no
    const depth = `${Math.abs(along) > 0.5 ? `, ${path[0]}` : ''}${toward ? `, toward ${toward}` : ''}`;
    refTrajectory();
    facts.push(unmodeled('guide', 'preserve_screen_position'));
    if (Math.abs(along) > 0.5) fact('depth_direction', along < 0 ? 'toward_camera' : 'away_from_camera', 'camera_at_interval_start');
    towardFact();
    turnFacts();
    return `${first ? 'follows' : 'continues along'} the reference trajectory${depth}${turning ? `${depth ? ',' : ''} and ${turning}` : ''}${ease}. `
      + 'Preserve its changing screen position and distance from the camera as shown in the reference';
  }
  if (path.length) {
    const route = `${first ? 'follows' : 'continues along'} the reference trajectory, ${path.length > 1 ? `${path[0]} while ${path.slice(1).join(' and ')}` : path[0]}${toward ? `, toward ${toward}` : ''}`;
    refTrajectory();
    if (Math.abs(along) > 0.2) fact('depth_direction', along < 0 ? 'toward_camera' : 'away_from_camera', 'camera_at_interval_start');
    if (Math.abs(side) > 0.2) fact('lateral_direction', side > 0 ? 'right' : 'left', 'camera_at_interval_start');
    if (Math.abs(d.y) > 0.2) fact('vertical_direction', d.y > 0 ? 'up' : 'down', 'world_vertical');
    towardFact();
    turnFacts();
    return `${route}${turning ? `, and ${turning}` : ''}${ease}`;
  }
  if (turning) turnFacts();
  return turning ? `${turning}${ease}` : '';
}

/** Quota del tratto [t0, t1] in cui la camera è in movimento (0..1). */
export function cameraMovingShare(s: AppState, t0: number, t1: number) {
  // con l'inseguimento la camera si muove insieme all'oggetto seguito
  const fol = followed(s);
  if (fol && fol.keys!.some((k, i) => i < fol.keys!.length - 1 && k.easing !== 'hold' && k.time < t1 && fol.keys![i + 1].time > t0)) return 1;
  const k = s.keyframes;
  let moving = 0;
  for (let i = 0; i < k.length - 1; i++) {
    if (k[i].easing === 'hold') continue;
    moving += Math.max(0, Math.min(t1, k[i + 1].time) - Math.max(t0, k[i].time));
  }
  return t1 > t0 ? moving / (t1 - t0) : 0;
}

/**
 * Corpo narrativo per il campo "Prompt guida" del Compiler MiniMax: niente intestazioni di sezione,
 * niente <Subject n> / <Video n> (li assegna il Compiler), il manichino nominato per colore (e per nome,
 * se l'utente gliel'ha dato) così si può associare al personaggio del cut.
 */
/** Nomi, etichette e descrizione nel quadro delle figure: condivisi dal testo Video e dai testi Picture. */
function compilerContext(s: AppState) {
  const aspect = s.aspect === '16:9' ? 16 / 9 : 9 / 16;
  const shape = GUIDE_SHAPE[s.style.subject];
  const figures = compilerFigures(s);
  const many = figures.length > 1;
  const allMann = figures.every(isMannequin);
  /** personaggio (manichino) o soggetto (auto, animale, oggetto...) */
  const noun = (o: SceneObject) => (isMannequin(o) ? 'character' : 'subject');
  const group = allMann ? 'characters' : 'subjects';
  const guideName = (o: SceneObject) => guideNameOf(s, o);
  // nome dato in Stage (es. "Subject 1"): entra nell'etichetta della figura, `the red mannequin named
  // "Subject 1"` (guide_label del pacchetto per il Compiler). È un alias della sagoma, non un Subject del
  // Compiler: l'associazione la sceglie l'utente. Gli oggetti importati no: il loro nome è già la sagoma.
  const given = givenNameOf;
  const label = (o: SceneObject) => guideLabelOf(s, o);
  // con più figure, o con un nome, ogni menzione cita la sagoma così il Compiler la ritrova
  const cite = many || figures.some(given);
  const charName = (o: SceneObject) => (cite ? `the ${noun(o)} mapped to ${label(o)}` : `the mapped ${noun(o)}`);
  // dopo la prima menzione basta "the character" se il manichino è l'unico personaggio e non ha nome
  const onlyChar = figures.filter(isMannequin).length === 1;
  const short = (o: SceneObject) => (cite && !(isMannequin(o) && onlyChar && !given(o)) ? `the ${noun(o)} of ${label(o)}` : `the ${noun(o)}`);
  // come appare un soggetto nell'inquadratura: misura del corpo per i manichini, posizione per gli altri
  const lens = (c: CameraState) => `${Math.round(c.focal)}mm lens`;
  const sideOf = (o: SceneObject, c: CameraState, t: number) => {
    const p = objectAt(o, t);
    const top = isMannequin(o) ? headTop(o, t) : objectHeight(o);
    return sideDesc(c, { pos: v(p.pos).setY(p.pos[1] + top), facing: p.rot[1] }, { subject: '@', compact: true }).replace("@'s", 'its');
  };
  const looks = (o: SceneObject, c: CameraState, t: number, named: string): string | null => {
    if (isMannequin(o)) {
      const crop = frameCrop(o, c, t, aspect);
      const edge = sideCutOf(s, o, t, aspect);
      // dentro solo un pezzo della sagoma (un braccio, una spalla): in parte in campo, come nel manifest
      if (!crop && edge) return `partial view${named ? ` of ${named}` : ''} at the ${edge} edge of the frame`;
      if (crop && edge) return `partial view${named ? ` of ${named}` : ''} at the ${edge} edge of the frame, ${sideOf(o, c, t)}, ${crop.facing}`;
      return crop && `${crop.size}${named ? ` of ${named}` : ''}, ${sideOf(o, c, t)}, ${crop.facing}${crop.cut ? `, ${crop.cut}` : ''}`;
    }
    if (!framePosition(s, o, t, aspect)) return null;
    const box = boxInFrame(o, c, t, aspect);
    const where = box.x < -0.33 ? 'on the left' : box.x > 0.33 ? 'on the right' : 'in the center';
    // rispetto al primo personaggio in campo
    const m = figures.find(f => isMannequin(f) && f !== o);
    const mx = m ? framePosition(s, m, t, aspect)?.x : undefined;
    const rel = mx === undefined ? '' : `, to the ${box.x < mx ? 'left' : 'right'} of ${short(m!)}`;
    return `${named || short(o)} ${box.whole ? 'fully visible' : 'partly visible'} ${where}${rel}`;
  };
  /** I fatti di looks(): ciò che la frase dice di quella figura in quell'istante. */
  const lookFacts = (o: SceneObject, c: CameraState, t: number, event: string, topic: FactTopic): FactSpec[] => {
    const when = at(t);
    const f = (property: string, value: unknown, reference?: 'frame' | 'subject_facing') => figureFact(o.id, event, topic, when, property, value, reference);
    if (isMannequin(o)) {
      const crop = frameCrop(o, c, t, aspect);
      const edge = sideCutOf(s, o, t, aspect);
      if (!crop && !edge) return [f('frame_presence', 'out_of_frame')];
      if (edge) return [f('frame_presence', { state: 'partial', edge }, 'frame'), ...(crop ? [f('view_side', sideOf(o, c, t), 'subject_facing'), f('facing', crop.facing)] : [])];
      return [f('frame_presence', 'in_frame'), f('shot_size', crop!.size), f('view_side', sideOf(o, c, t), 'subject_facing'), f('facing', crop!.facing), ...(crop!.cut ? [f('frame_cut', crop!.cut)] : [])];
    }
    if (!framePosition(s, o, t, aspect)) return [f('frame_presence', 'out_of_frame')];
    const box = boxInFrame(o, c, t, aspect);
    const m = figures.find(x => isMannequin(x) && x !== o);
    const mx = m ? framePosition(s, m, t, aspect)?.x : undefined;
    return [f('visibility', box.whole ? 'whole' : 'partial'), f('frame_side', frameSide(box.x), 'frame'),
      ...(mx === undefined ? [] : [figureFact(o.id, event, topic, when, 'side_of_figure', { figure: m!.id, side: box.x < mx ? 'left' : 'right' }, 'frame', undefined)])];
  };

  return { aspect, shape, figures, many, allMann, noun, group, guideName, given, label, cite, charName, short, lens, looks, lookFacts };
}

export function generateCompilerPrompt(s: AppState): string {
  return compilerPromptLines(s).map(l => l.text).join('\n');
}

/** Gradi di inclinazione (dutch) come li dice il testo; 0 se la camera è dritta. */
export const dutchDeg = (c: CameraState) => (Math.abs(c.roll) > 3 ? Math.round(Math.abs(c.roll)) : 0);

/** Il testo guida riga per riga, con i fatti che ogni riga esprime (mappa dei fatti). */
export function compilerPromptLines(s: AppState): TextSegment[] {
  s = semanticState(s);
  const { aspect, shape, figures, many, allMann, noun, group, guideName, label, charName, short, lens, looks, lookFacts } = compilerContext(s);
  const figureMoves = figures.filter(objectMoves);
  const keys = s.keyframes.map(k => ({ ...k, camera: cameraAt(s, k.time) }));
  const fol = followed(s);
  const keyMoves = keys.length >= 2 && keys.slice(0, -1).some(k => k.easing !== 'hold');
  const camMoves = !!fol || keyMoves;
  const first = keys[0]?.camera ?? cameraAt(s, 0);
  const lines: string[] = [];
  const lineFacts: FactSpec[][] = [];
  const push = (text: string, facts: FactSpec[]) => { lines.push(text); lineFacts.push(facts); };
  const guideOnly = (label: string) => unmodeled('guide', label);
  // camera a mano su una base ferma: non è un'immagine immobile, si dice "base"
  const shaky = s.handheld.enabled && s.handheld.intensity > 0;
  const still = shaky ? 'the camera base stays in place' : 'the camera remains stationary';
  const mapped = many ? `the mapped ${group}` : figures.length ? charName(figures[0]) : '';

  // ruolo della guida
  if (figureMoves.length) {
    push(`Use the reference video as a combined guide for camera movement and the movement of ${mapped}. Follow its timing, trajectory, changes of orientation and evolving framing.`, [guideOnly('reference_video_role')]);
  } else if (figures.length) {
    // nel Compiler non esiste un ruolo "camera + posizione": anche una figura ferma va associata
    const whose = `the ${many ? `${group}’ positions` : `${noun(figures[0])}’s position`}`;
    push(`Use the reference video as a combined guide for camera movement and ${mapped}. Follow its timing and evolving framing, and ${whose} and orientation.`, [guideOnly('reference_video_role')]);
  } else {
    push('Use the reference video as a guide for camera movement only. Follow its timing, trajectory and evolving framing.', [guideOnly('reference_video_role')]);
  }

  // associazione figura → soggetto, e cosa non va riprodotto
  // (testo compatto: il campo guida del Compiler accetta al massimo COMPILER_LIMIT caratteri)
  // oggetti di scena con un nome: si dice cosa rappresentano; gli altri blocchi (e i riferimenti) non si riproducono
  // con una guida "solo camera" (nessuna figura) il testo non impone nulla sulla scena: niente frasi sugli oggetti
  const props = figures.length ? s.objects.filter(o => !o.hidden && isNamedProp(o)) : [];
  const blocks = s.objects.some(o => !o.hidden && !isMannequin(o) && !figures.includes(o) && !props.includes(o));
  if (figures.length) {
    const what = figureMoves.length ? 'movement, position and orientation' : 'position and orientation';
    const look = allMann ? 'identity, appearance, clothing' : 'identity, appearance';
    // "The red mannequin and white box": l'articolo solo sul primo
    const shapeNames = listOf(figures.map((o, i) => (i ? label(o).replace(/^the /, '') : label(o))), 'and');
    push(many
      ? `${CAP(shapeNames)} represent their assigned ${group}' ${what}. Their ${look} and environment come from separate references.`
      : `${CAP(shapeNames)} represents its assigned ${noun(figures[0])}'s ${what}. Its ${look} and environment come from separate references.`, [guideOnly('figure_mapping')]);
    // la forma con il suo colore ("red mannequin", "blue box"), oppure il nome dell'oggetto importato
    const shapes = [...new Set(figures.map(o => guideName(o).replace(/^the /, '')))];
    // misure delle forme che stanno per un soggetto (un'auto...): danno a H3 la scala
    const sizes = figures.filter(o => !isMannequin(o)).map(o => {
      const d = sizeText(o);
      return d ? `${guideName(o)} is ${d}` : null;
    }).filter((x): x is string => !!x);
    if (sizes.length) lines[lines.length - 1] += ` ${sizes.map(x => CAP(x)).join('. ')}.`;
    push(`Render the assigned ${many ? group : noun(figures[0])}, not the ${listOf(shapes, 'or')} ${shapes.length > 1 || many ? 'shapes' : 'shape'}.`, [guideOnly('render_not_shapes')]);
  }
  for (const o of props) push(propLine(guideName(o), o), [...propFacts(o), guideOnly('replace_proxy_shape')]);
  const grid = s.style.subject === 'nessuno' ? 'the floor grid and reference columns' : 'the floor grid';
  push(`Exclude ${grid}${blocks ? ` and the ${props.length ? 'other ' : ''}simple 3D blocks` : ''} and do not transfer the reference video's audio.${blocks && !figures.length ? ' The target environment comes from separate references.' : ''}`, [guideOnly('exclusions')]);
  push(`${/^(8|11|18)(\D|$)/.test(String(s.duration)) ? 'An' : 'A'} ${s.duration}-second continuous shot in ${s.aspect === '16:9' ? 'horizontal 16:9' : 'vertical 9:16'} framing, with no cuts.`, shotFacts(s.duration, s.aspect));

  // inquadratura di partenza
  const startStill = fol ? !(fol.keys![0].time < 0.05 && fol.keys![0].easing !== 'hold')
    : !camMoves || keys[0].time > 0.05 || keys[0].easing === 'hold';
  const view = `${startStill ? 'a static' : 'an'} ${angleAdj(first)}${dutchText(first)} view with a ${lens(first)}`;
  const who = figures.map(o => looks(o, first, 0, charName(o))).filter((x): x is string => !!x);
  let open = `Opening: ${view}${who.length ? `: ${who.join('; ')}` : ''}.`;
  const outside = figures.filter(o => !looks(o, first, 0, ''));
  if (outside.length) open += ` ${CAP(listOf(outside.map(charName), 'and'))} ${outside.length > 1 ? 'are' : 'is'} initially outside the frame.`;
  push(open, [...openingCameraFacts(startStill, angleAdj(first), dutchDeg(first), first.focal), ...figures.flatMap(o => lookFacts(o, first, 0, 'opening', 'opening'))]);
  // la posa dei personaggi (ferma per tutta la ripresa: Stage non ha ancora pose animate) e ciò su cui poggiano
  const poseName = (x: SceneObject) => (figures.includes(x) ? short(x) : objectName(s, x, ORIGINAL));
  for (const o of figures.filter(isMannequin)) {
    // pose animate: posa di partenza qui, i cambi fra gli eventi in ordine di tempo
    const sup = poseSupport(s, o);
    if (hasPoseAnimation(o)) {
      push(`${CAP(short(o))} starts in this pose: ${poseSentence(s, o, poseName, 0, true)}.`, poseFacts(o, 'start', sup?.id ?? null));
      continue;
    }
    const p = poseSentence(s, o, poseName);
    if (p) push(`${CAP(short(o))} keeps a static pose for the whole shot: ${p}.`, poseFacts(o, 'static', sup?.id ?? null));
  }

  // eventi in ordine di tempo
  const events: { t: number; order: number; text: string; facts: FactSpec[] }[] = [];
  const lastKey = (o: SceneObject) => o.keys![o.keys!.length - 1].time;
  const figureBusy = (t0: number, t1: number) => figureMoves.some(o => o.keys!.some((k, i) => i < o.keys!.length - 1 && k.easing !== 'hold' && k.time < t1 - 1e-3 && o.keys![i + 1].time > t0 + 1e-3));
  const camEnd = Math.max(keyMoves ? keys[keys.length - 1].time : 0, fol ? lastKey(fol) : 0);
  const figEnd = Math.max(0, ...figureMoves.map(lastKey));
  const movingWord = many ? `moving ${group}` : figures.length ? `moving ${noun(figures[0])}` : '';
  if (fol) {
    const w: Wording = { subject: figures.includes(fol) ? short(fol) : objectName(s, fol, ORIGINAL), compact: true };
    for (const e of followEvents(s, fol, w.subject, w)) events.push({ t: e.t, order: 0, text: e.text, facts: [guideOnly('travelling_camera')] });
  } else if (!camMoves) {
    if (!s.lock.enabled || !figureMoves.length) events.push({ t: 0, order: 0, text: `${CAP(still)} for the whole shot.`, facts: [cameraStillFact(shaky)] });
  } else {
    if (keys[0].time > 0.05) events.push({ t: 0, order: 0, text: `From 0.0s to ${fmt(keys[0].time)}s, ${still}.`, facts: [cameraStillFact(shaky, 0, keys[0].time)] });
    keys.slice(0, -1).forEach((k, i) => {
      const next = keys[i + 1];
      if (k.easing === 'hold') {
        events.push({ t: k.time, order: 0, text: `From ${fmt(k.time)}s to ${fmt(next.time)}s, ${still}.`, facts: [cameraStillFact(shaky, k.time, next.time)] });
        return;
      }
      // il movimento si attribuisce al soggetto solo se la camera lo mira davvero
      const subj = subjectObject(s);
      const onSubject = !!subj && aimsAt(s, subj, k.time) && aimsAt(s, subj, next.time);
      const sA = (onSubject && subjectInfo(s, k.time)) || aimed(k.camera);
      const sB = (onSubject && subjectInfo(s, next.time)) || aimed(next.camera);
      const w: Wording = { subject: !onSubject ? 'the center of the frame' : figures.includes(subj!) ? short(subj!) : objectName(s, subj!, ORIGINAL), compact: true, pivot: onSubject ? subj!.id : 'frame_center' };
      const keep = figureBusy(k.time, next.time) ? ` Preserve the changing relationship between the camera and the ${movingWord} shown in the reference.` : '';
      const seg: SegmentFact[] = [];
      const text = `From ${fmt(k.time)}s to ${fmt(next.time)}s, ${describeSegment(k, next, sA, sB, w, seg)}.${keep}`;
      events.push({ t: k.time, order: 0, text, facts: [...cameraSegmentFacts(k.time, next.time, seg), ...(keep ? [guideOnly('preserve_camera_subject_relation')] : [])] });
    });
  }
  const end = s.duration - 0.05;
  // i soggetti che si fermano insieme alla camera si dicono nella stessa frase
  // insieme alla camera solo se l'inizio della pausa si scrive uguale: 5,94 e 5,96 s diventano 5.9 e 6.0, due eventi
  const withCam = camMoves && camEnd < end ? figureMoves.filter(o => Math.abs(lastKey(o) - camEnd) < 0.05 && fmt(lastKey(o)) === fmt(camEnd)) : [];
  figureMoves.forEach((o, rank) => {
    const k = o.keys!;
    let firstMove = true;
    for (let i = 0; i < k.length - 1; i++) {
      const inPlace = postureStep(o, k[i], k[i + 1]);
      const near = inPlace ? null : towardOf(o, k[i], k[i + 1], figures);
      const facts: FactSpec[] = [];
      const text = describeFigureSegment(s, k[i], k[i + 1], firstMove, o === fol, near ? short(near) : '', inPlace, o, near, facts);
      if (!text) continue;
      events.push({ t: k[i].time, order: 2 + rank, text: `From ${fmt(k[i].time)}s to ${fmt(k[i + 1].time)}s, ${firstMove ? charName(o) : short(o)} ${text}.`, facts });
      firstMove = false;
    }
    // si ferma prima della fine (se non si ferma insieme alla camera, detto sotto)
    if (!withCam.includes(o) && lastKey(o) < end) {
      // fermo nella scena, non sullo schermo: se la camera si muove ancora va detto
      const t0 = lastKey(o);
      const camGoing = camMoves && t0 < camEnd - 0.05 ? ` while the camera continues moving until ${fmt(camEnd)}s` : '';
      const gone = outOfFrameDuring(s, o, t0, end, aspect);
      const rest = restFact(o, t0, s.duration, gone);
      events.push({ t: t0, order: 2 + rank, facts: [rest, ...(camGoing ? [guideOnly('camera_continues_moving')] : [])], text: gone
        ? `From ${fmt(t0)}s onward, ${charName(o)} remains out of frame${camGoing}.`
        : `From ${fmt(t0)}s onward, ${charName(o)} remains stationary in the scene${camGoing}.` });
    }
  });
  // cambi di posa (pose animate)
  figures.filter(isMannequin).forEach((o, rank) => {
    for (const c of poseChanges(o)) events.push({ t: c.t0, order: 2 + rank, text: `From ${fmt(c.t0)}s to ${fmt(c.t1)}s, ${short(o)} ${poseChangeText(s, o, c, poseName)}.`, facts: poseChangeFacts(s, o, c, () => true) });
  });
  // le forme che non sono figure non hanno movimenti descritti: il contratto v1 del Compiler trasferisce
  // solo camera e figure associate (un oggetto di scena che si muove va segnato come Soggetto)
  // entrate e uscite dall'inquadratura
  if (camMoves || figureMoves.length) {
    for (const o of figures) {
      for (const c of frameChanges(s, o, aspect)) {
        const text = c.enters ? `${short(o)} begins entering the frame from the ${c.side}` : `${short(o)} leaves the frame on the ${c.side}`;
        events.push({ t: c.t, order: 1, text: `At approximately ${fmt(c.t)}s, ${text}.`, facts: [frameChangeFact(o, c)] });
      }
    }
  }
  // pausa finale della camera, insieme ai soggetti se si fermano nello stesso momento
  if (withCam.length) {
    const all = withCam.length === figureMoves.length && figureMoves.length === figures.length;
    const who = all ? (many ? `the ${group}` : `the ${noun(figures[0])}`) : listOf(withCam.map(short), 'and');
    events.push({ t: camEnd, order: 0, text: `From ${fmt(camEnd)}s to ${fmt(s.duration)}s, ${all && !many ? 'both ' : ''}${shaky ? 'the camera base' : 'the camera'} and ${who} remain stationary.`,
      facts: [cameraStillFact(shaky, camEnd, s.duration), ...withCam.map(o => restFact(o, lastKey(o), s.duration, false))] });
  } else if (camMoves && camEnd < end) {
    events.push({ t: camEnd, order: 0, text: `From ${fmt(camEnd)}s to ${fmt(s.duration)}s, ${still}.`, facts: [cameraStillFact(shaky, camEnd, s.duration)] });
  }
  events.sort((a, b) => a.t - b.t || a.order - b.order);
  for (const e of events) push(e.text, e.facts);

  const target = s.lock.enabled ? lockTarget(s) : null;
  if (target && !target.hidden && objectMoves(target)) {
    const aim = figures.includes(target) ? short(target) : objectName(s, target, ORIGINAL);
    push(`Throughout the shot, the camera stays aimed at ${aim}, following its movement.`, [aimFact(target)]);
  }

  // inquadratura finale
  if (camMoves || figureMoves.length) {
    const tEnd = Math.max(camEnd, figEnd);
    const last = cameraAt(s, tEnd);
    // personaggi nella frase dell'inquadratura; gli altri soggetti in una frase propria ciascuno
    const parts = figures.filter(isMannequin).map(o => looks(o, last, tEnd, many ? short(o) : '') ?? `${short(o)} out of frame`);
    push(`Final composition: ${angleAdj(last)}${dutchText(last)}, ${lens(last)}${parts.length ? `; ${parts.join('; ')}` : ''}, matching the reference.`,
      [...finalCameraFacts(tEnd, angleAdj(last), dutchDeg(last), last.focal), ...figures.filter(isMannequin).flatMap(o => lookFacts(o, last, tEnd, 'final', 'final_framing')), guideOnly('matching_reference')]);
    for (const o of figures.filter(f => !isMannequin(f))) {
      const seen = looks(o, last, tEnd, charName(o));
      const was = framePosition(s, o, Math.max(0, tEnd - 0.5), aspect) !== null;
      push(seen
        ? `${CAP(seen.replace(/ (fully|partly) visible/, was ? ' remains $1 visible' : ' is $1 visible'))}, matching the reference.`
        : `${CAP(charName(o))} is out of frame at the end.`, [...lookFacts(o, last, tEnd, 'final', 'final_framing'), ...(seen ? [guideOnly('matching_reference')] : [])]);
    }
  }

  // stile
  const h = s.handheld;
  if (h.enabled && h.intensity > 0) {
    const amount = h.intensity < 0.3 ? 'subtle' : h.intensity < 0.65 ? 'noticeable' : 'strong';
    const pace = h.frequency < 0.7 ? 'slow, floating' : h.frequency > 1.6 ? 'quick, nervous' : 'natural';
    push(`Handheld camera feel with ${amount}, ${pace} operator shake on top of ${camMoves ? 'the movement' : 'the fixed camera base'}.`, [handheldFact(amount, pace, camMoves)]);
  } else if (camMoves) {
    // solo se la camera si muove: con la camera ferma contraddirebbe "stationary"
    push('Maintain smooth, stable camera movement.', [smoothFact()]);
  }
  // facoltativa (con forme miste basta "Render the assigned…"): si toglie se il testo è troppo lungo
  if (figureMoves.length && allMann && shape === 'mannequin') {
    const paths = figureMoves.length > 1 ? 'the characters’ paths' : 'the character’s path';
    const extra = `Transfer ${paths} and orientation without reproducing the ${shape}${many ? 's’' : '’s'} rigid mechanical appearance.`;
    if (lines.join('\n').length + extra.length + 1 <= COMPILER_LIMIT) push(extra, [guideOnly('transfer_without_mechanical_look')]);
  }
  return lines.map((text, i) => ({ text, facts: lineFacts[i] }));
}

/** Supporto della posa che il testo nomina (oggetto di scena o soggetto), come poseSentence. */
export function poseSupport(s: AppState, o: SceneObject): SceneObject | null {
  const sup = supportOf(s, o, 0);
  const usable = sup && (isNamedProp(sup) || roleOf(sup) === 'subject') ? sup : null;
  const verb = SUPPORT_VERB[postureOf(bodyPoseAt(o, 0)) as Exclude<Posture, 'standing'>];
  return usable && verb ? usable : null;
}

/** Figura ferma (o fuori campo) da t0 alla fine o fino a t1. */
export function restFact(o: SceneObject, t0: number, t1: number, outOfFrame: boolean): FactSpec {
  const when = span(t0, t1);
  return figureFact(o.id, `still@${when.t0}`, 'still', when, outOfFrame ? 'frame_presence' : 'motion', outOfFrame ? 'out_of_frame' : 'stationary', outOfFrame ? 'frame' : undefined);
}

/** Entrata o uscita dall'inquadratura. */
export function frameChangeFact(o: SceneObject, c: { t: number; enters: boolean; side: string }): FactSpec {
  const when = at(c.t);
  return figureFact(o.id, `frame@${when.t}`, 'subject_path', when, 'frame_presence_change', { change: c.enters ? 'enters' : 'leaves', side: c.side }, 'frame');
}

/** Camera agganciata a un bersaglio che si muove. */
export function aimFact(target: SceneObject): FactSpec {
  const fig = isMannequin(target) || roleOf(target) === 'subject';
  return { key: 'camera/aim', topic: 'camera_move', ...whole, property: 'aim_lock', value: target.id, ...(fig ? { figure_ids: [target.id] } : { object_ids: [target.id] }) };
}

export const handheldFact = (amount: string, pace: string, camMoves: boolean): FactSpec =>
  ({ key: 'camera/handheld', topic: 'camera_move', ...whole, property: 'handheld_shake', value: { amount, pace, over: camMoves ? 'movement' : 'fixed_base' } });

export const smoothFact = (): FactSpec => ({ key: 'camera/stability', topic: 'camera_move', ...whole, property: 'stability', value: 'smooth' });

/** Limite di caratteri del campo "Prompt guida" del Compiler MiniMax (era 2.500, ora 10.000). */
export const COMPILER_LIMIT = 10000;

/** "a, b and c" */
function listOf(items: string[], last: 'and' | 'or') {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} ${last} ${items[items.length - 1]}` : items[0] ?? '';
}

/**
 * Oggetto importato che rappresenta un soggetto: il nome scelto in Stage (o quello del nodo), come
 * "blockout" perché è una sagoma provvisoria e non un'auto vera, con il colore solo se nel video
 * guida si vede in un colore unico (aspetto "grigio"; con "colori" ha i materiali di Blender).
 * "the white Evoque blockout"
 */
function importedGuideName(o: SceneObject, look: StyleState['sceneLook']) {
  const base = (o.label?.trim() || o.name).replace(/^(the|a|an)\s+/i, '');
  const noun = /\bblockout\b/i.test(base) ? base : `${base} blockout`;
  return look === 'grigio' ? `the ${COLOR_EN[o.color ?? 'grigio']} ${noun}` : `the ${noun}`;
}

/** Nomi delle forme semplici quando rappresentano un soggetto: un cubo allungato è una scatola. */
const GUIDE_KIND: Record<Exclude<ObjectKind, 'importato' | 'manichino'>, string> = {
  cubo: 'box', sfera: 'sphere', cilindro: 'cylinder', pannello: 'panel',
};

/**
 * Ingombro dell'oggetto nell'inquadratura: se è tutto dentro (gli 8 spigoli) e il centro orizzontale
 * della parte visibile (-1 sinistra .. 1 destra).
 */
export function boxInFrame(o: SceneObject, c: CameraState, t: number, aspect: number) {
  applyToCamera(probeCam, c, aspect);
  probeCam.updateMatrixWorld();
  const p = objectAt(o, t);
  const box = new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5));
  const m = new THREE.Matrix4().compose(v(p.pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rot[0] / RAD, p.rot[1] / RAD, p.rot[2] / RAD)), v(p.scale));
  box.applyMatrix4(m);
  let whole = true;
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    const q = new THREE.Vector3(x, y, z).project(probeCam);
    if (q.z >= 1 || Math.abs(q.x) > 1 || Math.abs(q.y) > 1) whole = false;
    if (q.z >= 1) continue;
    lo = Math.min(lo, q.x);
    hi = Math.max(hi, q.x);
  }
  lo = Math.max(-1, lo);
  hi = Math.min(1, hi);
  return { whole, x: lo <= hi ? (lo + hi) / 2 : 0 };
}

export function dutchText(c: CameraState) {
  return Math.abs(c.roll) > 3 ? `, ${Math.round(Math.abs(c.roll))}-degree dutch angle` : '';
}

/**
 * Testo inglese per un'immagine guida (Picture del Compiler) con ruolo `composition_previz`: è un
 * fotogramma del video guida con sagome semplici, da reinterpretare, non un vero frame anchor.
 * initial/final dicono la fase (apertura o chiusura della ripresa); "frame" (questo frame) è un istante
 * qualsiasi e non diventa apertura o chiusura. `time` = tempo della scena del fotogramma (stillFrame).
 */
export function generatePicturePrompt(s: AppState, kind: 'initial' | 'final' | 'frame', time: number): string {
  s = semanticState(s);
  const { figures, many, allMann, noun, group, guideName, label, charName, short, lens, looks } = compilerContext(s);
  const lines: string[] = [];
  const what = kind === 'initial' ? 'the opening frame of the shot' : kind === 'final' ? 'the closing frame of the shot' : `the frame at ${time.toFixed(2)} s of the shot`;
  lines.push(`Use this image as a composition guide for ${what}. It is a simple 3D previsualization with stand-in shapes, not a finished frame: keep its framing, camera angle and lens${figures.length ? `, and the position, orientation and pose of ${many ? `the mapped ${group}` : charName(figures[0])}` : ''}.`);
  if (figures.length) {
    const look = allMann ? 'identity, appearance, clothing' : 'identity, appearance';
    const shapeNames = listOf(figures.map((o, i) => (i ? label(o).replace(/^the /, '') : label(o))), 'and');
    lines.push(many
      ? `${CAP(shapeNames)} stand in for their assigned ${group}. Their ${look} and environment come from separate references.`
      : `${CAP(shapeNames)} stands in for its assigned ${noun(figures[0])}. Its ${look} and environment come from separate references.`);
    const shapes = [...new Set(figures.map(o => guideName(o).replace(/^the /, '')))];
    lines.push(`Render the assigned ${many ? group : noun(figures[0])}, not the ${listOf(shapes, 'or')} ${shapes.length > 1 || many ? 'shapes' : 'shape'}.`);
  }
  const props = figures.length ? s.objects.filter(o => !o.hidden && isNamedProp(o)) : [];
  const blocks = s.objects.some(o => !o.hidden && !isMannequin(o) && !figures.includes(o) && !props.includes(o));
  for (const o of props) lines.push(propLine(guideName(o), o));
  const grid = s.style.subject === 'nessuno' ? 'the floor grid and reference columns' : 'the floor grid';
  lines.push(`Exclude ${grid}${blocks ? ` and the ${props.length ? 'other ' : ''}simple 3D blocks` : ''}.`);
  // composizione nell'istante del fotogramma
  const c = cameraAt(s, time);
  const who = figures.map(o => looks(o, c, time, charName(o))).filter((x): x is string => !!x);
  let frame = `${s.aspect === '16:9' ? 'Horizontal 16:9' : 'Vertical 9:16'} framing, ${/^[aeiou]/i.test(angleAdj(c)) ? 'an' : 'a'} ${angleAdj(c)}${dutchText(c)} view with a ${lens(c)}${who.length ? `: ${who.join('; ')}` : ''}.`;
  const outside = figures.filter(o => !looks(o, c, time, ''));
  if (outside.length) frame += ` ${CAP(listOf(outside.map(charName), 'and'))} ${outside.length > 1 ? 'are' : 'is'} not in this frame.`;
  lines.push(frame);
  for (const o of figures.filter(f => isMannequin(f) && !outside.includes(f))) {
    const p = poseSentence(s, o, x => (figures.includes(x) ? short(x) : objectName(s, x, ORIGINAL)), time);
    if (p) lines.push(`Pose of ${short(o)}: ${p}.`);
  }
  return lines.join('\n');
}
