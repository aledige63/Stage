import * as THREE from 'three';
import type { ObjectPose, Vec3 } from '../store';

/** Faccia di un blocco: asse dell'oggetto (0 = X, 1 = Y, 2 = Z) e verso. */
export interface BoxFace {
  axis: 0 | 1 | 2;
  sign: 1 | -1;
}

export const BOX_FACES: BoxFace[] = [
  { axis: 0, sign: 1 }, { axis: 0, sign: -1 },
  { axis: 1, sign: 1 }, { axis: 1, sign: -1 },
  { axis: 2, sign: 1 }, { axis: 2, sign: -1 },
];

/** Profondità di partenza di un pezzo estruso: quella del blocco lungo l'asse, al massimo 50 cm. */
export const extrudeDepth = (size: number) => Math.min(0.5, Math.max(0.05, size));

const DEG = Math.PI / 180;

/** Direzione (nel mondo) dell'asse locale di un oggetto ruotato come Stage (Euler XYZ in gradi). */
export function axisWorld(rot: Vec3, axis: 0 | 1 | 2): THREE.Vector3 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG));
  return new THREE.Vector3(axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0).applyQuaternion(q);
}

/**
 * Nuovo blocco attaccato a una faccia: stessa rotazione e stessa sezione, profondità `depth` (metri)
 * lungo l'asse della faccia, appoggiato alla faccia dal lato esterno.
 */
export function extrudeBox(pose: ObjectPose, base: Vec3, face: BoxFace, depth: number): ObjectPose {
  const i = face.axis;
  const half = (base[i] * Math.abs(pose.scale[i])) / 2;
  const dir = axisWorld(pose.rot, i).multiplyScalar(face.sign);
  const pos = new THREE.Vector3(...pose.pos).addScaledVector(dir, half + depth / 2);
  const scale = [...pose.scale] as Vec3;
  scale[i] = depth / base[i];
  return { pos: pos.toArray() as Vec3, rot: [...pose.rot] as Vec3, scale };
}

/** Faccia di un blocco da una normale nel sistema dell'oggetto: l'asse con la componente maggiore. */
export function faceFromNormal(n: THREE.Vector3): BoxFace {
  const a = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
  const axis = (a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2) as 0 | 1 | 2;
  return { axis, sign: n.getComponent(axis) >= 0 ? 1 : -1 };
}
