import * as THREE from 'three';
import type { Vec3 } from '../store';

const DEG = Math.PI / 180;

/** Valore uguale ad `a` a meno di giri interi, il più vicino possibile a `ref` (gradi). */
const nearestTurn = (a: number, ref: number) => a + 360 * Math.round((ref - a) / 360);

/**
 * Angoli di Eulero XYZ (gradi) per una rotazione, scelti vicini a quelli di prima.
 * Lo stesso orientamento ha due scomposizioni (x, y, z) e (x+180, 180-y, z+180): three.js
 * tiene sempre |y| ≤ 90, così una rotazione oltre 90° attorno all'asse verticale diventerebbe
 * [180, 80, 180]. Si tiene invece la scomposizione continua con `prev`, senza salti nei
 * numeri e senza giri strani nell'interpolazione tra keyframe.
 */
export function continuousEuler(q: THREE.Quaternion, prev: Vec3): Vec3 {
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  const a: Vec3 = [e.x / DEG, e.y / DEG, e.z / DEG];
  const b: Vec3 = [a[0] + 180, 180 - a[1], a[2] + 180];
  const fit = (c: Vec3) => c.map((v, i) => nearestTurn(v, prev[i])) as Vec3;
  const dist = (c: Vec3) => c.reduce((sum, v, i) => sum + Math.abs(v - prev[i]), 0);
  const fa = fit(a);
  const fb = fit(b);
  const best = dist(fb) < dist(fa) ? fb : fa;
  // niente -0 e niente residui di virgola mobile nei campi del pannello
  return best.map(v => Math.round(v * 1e6) / 1e6 + 0) as Vec3;
}
