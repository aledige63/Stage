import * as THREE from 'three';
import { buildMannequin } from './mannequin';

/**
 * Posa del manichino: angoli in gradi delle articolazioni (cinematica diretta).
 * Convenzioni dal punto di vista del manichino, che guarda verso +Z e ha la sua sinistra su +X:
 * valori positivi = gira / inclina verso la propria sinistra, piega in avanti, alza, apre, piega.
 */
export type PoseKey =
  | 'bodyLean' | 'bodySide'
  | 'headTurn' | 'headNod' | 'headTilt'
  | 'torsoBend' | 'torsoSide' | 'torsoTwist'
  | 'pelvisBend' | 'pelvisSide' | 'pelvisTwist'
  | 'lArmForward' | 'lArmSide' | 'lArmTwist' | 'lElbow'
  | 'rArmForward' | 'rArmSide' | 'rArmTwist' | 'rElbow'
  | 'lLegForward' | 'lLegSide' | 'lKnee'
  | 'rLegForward' | 'rLegSide' | 'rKnee';

export type MannequinPose = Partial<Record<PoseKey, number>>;

export type PoseGroup = 'body' | 'head' | 'torso' | 'pelvis' | 'lArm' | 'rArm' | 'lLeg' | 'rLeg';

export interface PoseJoint {
  key: PoseKey;
  group: PoseGroup;
  min: number;
  max: number;
}

const j = (key: PoseKey, group: PoseGroup, min: number, max: number): PoseJoint => ({ key, group, min, max });

/** Articolazioni nell'ordine dei cursori, con limiti realistici. */
export const POSE_JOINTS: PoseJoint[] = [
  // tutto il corpo, attorno al bacino: ±90 = sdraiato (avanti = a pancia in giù), di lato = su un fianco
  j('bodyLean', 'body', -90, 90), j('bodySide', 'body', -90, 90),
  j('headTurn', 'head', -80, 80), j('headNod', 'head', -45, 60), j('headTilt', 'head', -40, 40),
  j('torsoBend', 'torso', -30, 90), j('torsoSide', 'torso', -40, 40), j('torsoTwist', 'torso', -60, 60),
  // bacino: busto e bacino insieme sopra le gambe ferme (inchino a schiena dritta, anche ruotati)
  j('pelvisBend', 'pelvis', -30, 90), j('pelvisSide', 'pelvis', -30, 30), j('pelvisTwist', 'pelvis', -45, 45),
  j('lArmForward', 'lArm', -60, 180), j('lArmSide', 'lArm', -10, 180), j('lArmTwist', 'lArm', -90, 90), j('lElbow', 'lArm', 0, 145),
  j('rArmForward', 'rArm', -60, 180), j('rArmSide', 'rArm', -10, 180), j('rArmTwist', 'rArm', -90, 90), j('rElbow', 'rArm', 0, 145),
  j('lLegForward', 'lLeg', -30, 120), j('lLegSide', 'lLeg', -10, 60), j('lKnee', 'lLeg', 0, 150),
  j('rLegForward', 'rLeg', -30, 120), j('rLegSide', 'rLeg', -10, 60), j('rKnee', 'rLeg', 0, 150),
];

export const POSE_GROUPS: PoseGroup[] = ['body', 'head', 'torso', 'pelvis', 'lArm', 'rArm', 'lLeg', 'rLeg'];


export const poseValue = (pose: MannequinPose | undefined, key: PoseKey) => pose?.[key] ?? 0;

/**
 * Posa pulita: solo chiavi note, numeri dentro i limiti, zeri tolti; undefined se è neutra.
 * Le articolazioni sono sempre nello stesso ordine, così due pose uguali hanno lo stesso JSON
 * (serve per riconoscere le pose pronte anche dopo un'interpolazione).
 */
export function cleanPose(raw: unknown): MannequinPose | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const out: MannequinPose = {};
  for (const joint of POSE_JOINTS) {
    const v = src[joint.key];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const n = Math.min(joint.max, Math.max(joint.min, v));
    if (Math.abs(n) > 1e-6) out[joint.key] = n;
  }
  return Object.keys(out).length ? out : undefined;
}

export const isNeutral = (pose: MannequinPose | undefined) => cleanPose(pose) === undefined;

/** Copia il lato indicato sull'altro (braccio e gamba), così la posa diventa simmetrica. */
export function mirrorPose(pose: MannequinPose | undefined, from: 'l' | 'r'): MannequinPose | undefined {
  const to = from === 'l' ? 'r' : 'l';
  const out: MannequinPose = { ...pose };
  for (const joint of POSE_JOINTS) {
    if (!joint.key.startsWith(from)) continue;
    const other = (to + joint.key.slice(1)) as PoseKey;
    out[other] = pose?.[joint.key] ?? 0;
  }
  return cleanPose(out);
}

/** Interpola due pose (per le pose animate). */
export function lerpPose(a: MannequinPose | undefined, b: MannequinPose | undefined, k: number): MannequinPose | undefined {
  const out: MannequinPose = {};
  for (const { key } of POSE_JOINTS) out[key] = poseValue(a, key) + (poseValue(b, key) - poseValue(a, key)) * k;
  return cleanPose(out);
}

export type PosePresetId =
  | 'standing' | 'walk' | 'point' | 'handsUp' | 'armsCrossed'
  | 'crouch' | 'kneel' | 'oneKnee' | 'sitFloor' | 'sitChair' | 'lieBack' | 'lieFront' | 'lieSide';

/** Pose pronte: solo valori dei cursori, modificabili dopo. */
export const POSE_PRESETS: Record<PosePresetId, MannequinPose> = {
  standing: {},
  walk: { lLegForward: 25, rLegForward: -20, rKnee: 25, lArmForward: -20, rArmForward: 25, lElbow: 15, rElbow: 20 },
  point: { rArmForward: 90, rElbow: 5, headTurn: -15 },
  handsUp: { lArmSide: 165, rArmSide: 165, lElbow: 15, rElbow: 15, headNod: -10 },
  armsCrossed: { lArmForward: 30, lArmSide: 8, lArmTwist: -75, lElbow: 115, rArmForward: 30, rArmSide: 8, rArmTwist: -75, rElbow: 110 },
  crouch: { lLegForward: 115, lKnee: 145, lLegSide: 15, rLegForward: 115, rKnee: 145, rLegSide: 15, torsoBend: 40, lArmForward: 45, rArmForward: 45, lElbow: 40, rElbow: 40 },
  kneel: { lKnee: 90, rKnee: 90 },
  oneKnee: { lLegForward: 90, lKnee: 90, rKnee: 90, rLegForward: -5 },
  sitFloor: { lLegForward: 90, rLegForward: 90, lKnee: 10, rKnee: 10, torsoBend: -10, lArmForward: -20, rArmForward: -20 },
  // seduto su una sedia: cosce orizzontali, piedi a terra, bacino a circa 45 cm (con i piedi a terra)
  sitChair: { lLegForward: 90, rLegForward: 90, lKnee: 90, rKnee: 90, lArmForward: 10, rArmForward: 10, lElbow: 45, rElbow: 45 },
  lieBack: { bodyLean: -90, headNod: -10 },
  lieFront: { bodyLean: 90, headNod: -25, lArmForward: 160, rArmForward: 160 },
  lieSide: { bodySide: 90, lLegForward: 20, rLegForward: 30, lKnee: 30, rKnee: 40, rArmForward: 30, rElbow: 60 },
};

export const POSE_PRESET_IDS = Object.keys(POSE_PRESETS) as PosePresetId[];

// ---------------------------------------------------------------------------
// Applicazione allo scheletro costruito da buildMannequin
// ---------------------------------------------------------------------------

const DEG = Math.PI / 180;
const box = new THREE.Box3();
const tmp = new THREE.Box3();

/** Le articolazioni dello scheletro, per nome (userData.joint). */
export function rigJoints(rig: THREE.Object3D): Record<string, THREE.Object3D> {
  const out: Record<string, THREE.Object3D> = {};
  rig.traverse(o => {
    if (o.userData.joint) out[o.userData.joint as string] = o;
  });
  return out;
}

/**
 * Ruota le articolazioni e abbassa il manichino finché il punto più basso tocca il pavimento
 * ("piedi a terra": accovacciato o seduto non resta sospeso).
 */
export function applyPose(rig: THREE.Object3D, pose: MannequinPose | undefined) {
  // si ricalcola solo quando la posa cambia (il calcolo dei piedi a terra legge i vertici)
  const sig = JSON.stringify(pose ?? {});
  if (rig.userData.poseSig === sig) return;
  rig.userData.poseSig = sig;
  const J = (rig.userData.joints ??= rigJoints(rig)) as Record<string, THREE.Object3D>;
  const p = (k: PoseKey) => poseValue(pose, k) * DEG;
  // tutto il corpo ruota attorno al bacino; poi i piedi a terra lo appoggiano al pavimento
  J.hips.rotation.set(p('bodyLean'), 0, -p('bodySide'), 'XZY');
  // testa e torso: prima l'inclinazione laterale, poi in avanti, poi la rotazione
  J.neck.rotation.set(p('headNod'), p('headTurn'), -p('headTilt'), 'YXZ');
  J.torso.rotation.set(p('torsoBend'), p('torsoTwist'), -p('torsoSide'), 'YXZ');
  J.pelvis?.rotation.set(p('pelvisBend'), p('pelvisTwist'), -p('pelvisSide'), 'YXZ');
  for (const [side, s] of [['l', 1], ['r', -1]] as const) {
    // braccio: rotazione sul proprio asse, poi apertura, poi in avanti
    J[`${side}Shoulder`].rotation.set(-p(`${side}ArmForward`), s * p(`${side}ArmTwist`), s * p(`${side}ArmSide`), 'XZY');
    J[`${side}Elbow`].rotation.set(-p(`${side}Elbow`), 0, 0);
    J[`${side}Hip`].rotation.set(-p(`${side}LegForward`), 0, s * p(`${side}LegSide`), 'XZY');
    J[`${side}Knee`].rotation.set(p(`${side}Knee`), 0, 0);
    // caviglia automatica: con lo stinco quasi verticale il piede resta piatto (accovacciato, in
    // cammino, mentre si alza); con lo stinco molto inclinato (in ginocchio) segue lo stinco
    const shin = poseValue(pose, `${side}LegForward`) - poseValue(pose, `${side}Knee`);
    const flat = poseValue(pose, 'bodyLean') || poseValue(pose, 'bodySide') ? 0 : 1 - Math.min(1, Math.max(0, (Math.abs(shin) - 45) / 25));
    J[`${side}Ankle`]?.rotation.set(shin * flat * DEG, 0, 0);
  }
  // piedi a terra: misura il punto più basso nello spazio del manichino
  rig.position.y = 0;
  rig.updateMatrix();
  rig.updateMatrixWorld(true);
  const inverse = rig.parent ? new THREE.Matrix4().copy(rig.parent.matrixWorld).invert() : null;
  box.makeEmpty();
  rig.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    // ingombro esatto dai vertici: il riquadro di un pezzo ruotato scenderebbe sotto il vero piede
    tmp.setFromObject(mesh, true);
    if (inverse) tmp.applyMatrix4(inverse);
    box.union(tmp);
  });
  rig.position.y = box.isEmpty() ? 0 : -box.min.y;
  placeProxies(rig, J);
}

/**
 * Sagome sostitutive (blocco, cilindro) come il corpo in posa: girate come tutto il corpo (sdraiato =
 * sagoma sdraiata, su un fianco = di taglio) e lunghe quanto il corpo lungo il suo asse (da seduto o
 * accovacciato si accorciano; in piedi restano alte 1,8 m; le braccia non contano). Poi appoggiate a terra.
 */
function placeProxies(rig: THREE.Object3D, J: Record<string, THREE.Object3D>) {
  const root = rig.parent;
  const proxies = root?.children.filter(c => c !== rig && c.userData.part) ?? [];
  if (!root || !proxies.length) return;
  rig.updateMatrixWorld(true);
  const hipsInv = J.hips.matrixWorld.clone().invert();
  const arms = [J.lShoulder, J.rShoulder].filter(Boolean);
  const inArm = (o: THREE.Object3D) => { for (let n: THREE.Object3D | null = o; n; n = n.parent) if (arms.includes(n)) return true; return false; };
  // ingombro del corpo (senza braccia) nel sistema del bacino, dai vertici
  const body = new THREE.Box3();
  const v = new THREE.Vector3();
  const m = new THREE.Matrix4();
  rig.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || inArm(mesh)) return;
    m.multiplyMatrices(hipsInv, mesh.matrixWorld);
    const pos = mesh.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) body.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(m));
  });
  const k = body.isEmpty() ? 1 : Math.min(1, (body.max.y - body.min.y) / STANDING_BODY);
  const rootInv = root.matrixWorld.clone().invert();
  const hipsInRoot = new THREE.Matrix4().multiplyMatrices(rootInv, J.hips.matrixWorld);
  const q = new THREE.Quaternion();
  new THREE.Matrix4().extractRotation(hipsInRoot).decompose(new THREE.Vector3(), q, new THREE.Vector3());
  const mid = body.isEmpty() ? 0 : (body.min.y + body.max.y) / 2;
  const center = new THREE.Vector3(0, mid, 0).applyMatrix4(hipsInRoot);
  const box = new THREE.Box3();
  for (const proxy of proxies) {
    proxy.scale.set(1, k, 1);
    proxy.quaternion.copy(q);
    proxy.position.copy(center);
    // a terra: il punto più basso della sagoma tocca il pavimento
    proxy.updateMatrixWorld(true);
    box.setFromObject(proxy, true).applyMatrix4(rootInv);
    proxy.position.y -= box.min.y;
  }
}

/** Altezza del corpo in posa neutra (le sagome sostitutive, alte 1,8 m, restano così da in piedi). */
const STANDING_BODY = 1.78;

// ---------------------------------------------------------------------------
// Punti del corpo con la posa (per inquadrature, aggancio e preset)
// ---------------------------------------------------------------------------

type P3 = [number, number, number];

let probe: { root: THREE.Group; rig: THREE.Object3D; joints: Record<string, THREE.Object3D>; rest: Map<string, THREE.Vector3> } | null = null;

/** Scheletro di prova, fuori dalla scena, con le posizioni degli snodi in posa neutra. */
function probeRig() {
  if (probe) return probe;
  const root = buildMannequin(new THREE.MeshBasicMaterial());
  const rig = root.children.find(c => c.userData.part === 'manichino')!;
  applyPose(rig, undefined);
  root.updateMatrixWorld(true);
  const joints = rigJoints(rig);
  const rest = new Map(Object.entries(joints).map(([k, o]) => [k, o.getWorldPosition(new THREE.Vector3())]));
  probe = { root, rig, joints, rest };
  return probe;
}

/** Parte del corpo che porta un punto del manichino in piedi (alto 1,8 m, piedi a 0, sinistra su +X). */
function segmentOf(p: P3): string {
  const [x, y] = p;
  if (y >= 1.47) return 'neck';
  if (y >= 1.05) return 'torso';
  if (y >= 0.9) return 'pelvis';
  const side = x >= 0 ? 'l' : 'r';
  return y >= 0.5 ? `${side}Hip` : `${side}Knee`;
}

/**
 * Dove finiscono dei punti del manichino in piedi con la posa data (stesse coordinate: manichino
 * alto 1,8 m, senza rotazione né spostamento). Ogni punto segue la parte del corpo su cui si trova.
 */
export function posePoints(pose: MannequinPose | undefined, pts: P3[]): P3[] {
  if (isNeutral(pose)) return pts.map(p => [...p] as P3);
  const r = probeRig();
  applyPose(r.rig, pose);
  r.root.updateMatrixWorld(true);
  return pts.map(p => {
    const seg = segmentOf(p);
    const local = new THREE.Vector3(...p).sub(r.rest.get(seg)!);
    const w = r.joints[seg].localToWorld(local);
    return [w.x, w.y, w.z];
  });
}

/** Il contrario di posePoints per un punto spostato a mano: resta sulla parte del corpo di `near`. */
export function unposePoint(pose: MannequinPose | undefined, p: P3, near: P3): P3 {
  if (isNeutral(pose)) return [...p] as P3;
  const r = probeRig();
  applyPose(r.rig, pose);
  r.root.updateMatrixWorld(true);
  const seg = segmentOf(near);
  const local = r.joints[seg].worldToLocal(new THREE.Vector3(...p)).add(r.rest.get(seg)!);
  return [local.x, local.y, local.z];
}
