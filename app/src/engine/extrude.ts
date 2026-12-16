import * as THREE from 'three';
import type { BoxCell, ObjectPose, Vec3 } from '../store';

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

/** Il blocco di base come cella: centrato sull'origine, grande quanto `base`. */
export const baseCell = (base: Vec3): BoxCell => ({ min: base.map(v => -v / 2) as Vec3, max: base.map(v => v / 2) as Vec3 });

/** Celle di un blocco: quelle modellate, o il blocco di base. */
export const cellsOf = (o: { cells?: BoxCell[] }, base: Vec3): BoxCell[] => (o.cells?.length ? o.cells : [baseCell(base)]);

const EPS = 1e-6;

/**
 * Cella a cui appartiene un punto su una faccia (punto e faccia nel sistema dell'oggetto): quella con la
 * faccia su quel piano che contiene il punto. -1 se nessuna.
 */
export function cellAt(cells: BoxCell[], p: Vec3, face: BoxFace): number {
  const i = face.axis;
  let best = -1;
  let bestErr = Infinity;
  cells.forEach((c, k) => {
    const plane = face.sign > 0 ? c.max[i] : c.min[i];
    const err = Math.abs(plane - p[i]);
    const inside = [0, 1, 2].every(j => j === i || (p[j] >= c.min[j] - 1e-4 && p[j] <= c.max[j] + 1e-4));
    if (inside && err < bestErr) { best = k; bestErr = err; }
  });
  return bestErr < 1e-3 * (1 + Math.abs(p[i])) ? best : -1;
}

/** Cella più esterna in una direzione (per i pulsanti del pannello): a pari distanza la più larga. */
export function outerCell(cells: BoxCell[], face: BoxFace): number {
  const i = face.axis;
  const reach = (c: BoxCell) => (face.sign > 0 ? c.max[i] : -c.min[i]);
  const area = (c: BoxCell) => [0, 1, 2].filter(j => j !== i).reduce((a, j) => a * (c.max[j] - c.min[j]), 1);
  let best = 0;
  cells.forEach((c, k) => {
    const d = reach(c) - reach(cells[best]);
    if (d > EPS || (Math.abs(d) <= EPS && area(c) > area(cells[best]))) best = k;
  });
  return best;
}

/** Nuova cella estrusa da una faccia di `cell`, profonda `depth` (unità del blocco di base). */
export function extrudeCell(cell: BoxCell, face: BoxFace, depth: number): BoxCell {
  const i = face.axis;
  const min = [...cell.min] as Vec3;
  const max = [...cell.max] as Vec3;
  if (face.sign > 0) { min[i] = cell.max[i]; max[i] = cell.max[i] + depth; }
  else { max[i] = cell.min[i]; min[i] = cell.min[i] - depth; }
  return { min, max };
}

/** Un lato di una cella: indice della cella e quale dei due piani lungo l'asse (max o min). */
export interface CellSide {
  cell: number;
  max: boolean;
}

/**
 * Facce che si spostano insieme a una faccia (come i vertici condivisi in un programma 3D): tutte le
 * facce delle celle sullo stesso piano, di qualunque verso, che toccano la faccia scelta o una faccia già
 * presa. Così, spostando il retro di un pezzo, si sposta anche il retro di quello montato sopra, e
 * alzando il piano di un pezzo si alza anche la base di quello che ci poggia sopra.
 * Restituisce anche lo spostamento ammesso lungo l'asse (ogni cella resta spessa almeno `minThick`).
 */
export function linkedSides(cells: BoxCell[], cell: number, face: BoxFace, minThick = 1e-3): { sides: CellSide[]; lo: number; hi: number } {
  const i = face.axis;
  const others = [0, 1, 2].filter(j => j !== i);
  const plane = face.sign > 0 ? cells[cell].max[i] : cells[cell].min[i];
  const tol = 1e-6 * (1 + Math.abs(plane));
  const all: CellSide[] = [];
  cells.forEach((c, k) => {
    if (Math.abs(c.max[i] - plane) <= tol) all.push({ cell: k, max: true });
    if (Math.abs(c.min[i] - plane) <= tol) all.push({ cell: k, max: false });
  });
  const touch = (a: BoxCell, b: BoxCell) => others.every(j => a.min[j] <= b.max[j] + 1e-6 && b.min[j] <= a.max[j] + 1e-6);
  const sides: CellSide[] = [{ cell, max: face.sign > 0 }];
  let grown = true;
  while (grown) {
    grown = false;
    for (const sd of all) {
      if (sides.some(x => x.cell === sd.cell && x.max === sd.max)) continue;
      if (sides.some(x => touch(cells[x.cell], cells[sd.cell]))) { sides.push(sd); grown = true; }
    }
  }
  let lo = -Infinity;
  let hi = Infinity;
  for (const sd of sides) {
    const c = cells[sd.cell];
    const room = c.max[i] - c.min[i] - minThick;
    if (sd.max) lo = Math.max(lo, -room);
    else hi = Math.min(hi, room);
  }
  return { sides, lo, hi };
}

/** Celle con alcuni lati spostati di `shift` lungo l'asse. */
export function shiftSides(cells: BoxCell[], axis: 0 | 1 | 2, sides: CellSide[], shift: number): BoxCell[] {
  return cells.map((c, k) => {
    const mine = sides.filter(sd => sd.cell === k);
    if (!mine.length) return c;
    const min = [...c.min] as Vec3;
    const max = [...c.max] as Vec3;
    for (const sd of mine) (sd.max ? max : min)[axis] += shift;
    return { min, max };
  });
}

/** Centro dell'ingombro delle celle. */
export function cellsCenter(cells: BoxCell[]): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) c[i] = (Math.max(...cells.map(x => x.max[i])) + Math.min(...cells.map(x => x.min[i]))) / 2;
  return c;
}

/** Celle spostate di `-offset` (per riportare l'ingombro al centro). */
export const shiftCells = (cells: BoxCell[], offset: Vec3): BoxCell[] =>
  cells.map(c => ({ min: c.min.map((v, i) => v - offset[i]) as Vec3, max: c.max.map((v, i) => v - offset[i]) as Vec3 }));

/** Un punto del sistema dell'oggetto (unità del blocco di base) nel mondo, per una posa. */
export function localToWorld(pose: ObjectPose, p: Vec3): Vec3 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pose.rot[0] * DEG, pose.rot[1] * DEG, pose.rot[2] * DEG));
  return new THREE.Vector3(p[0] * pose.scale[0], p[1] * pose.scale[1], p[2] * pose.scale[2]).applyQuaternion(q).add(new THREE.Vector3(...pose.pos)).toArray() as Vec3;
}

/**
 * Nuovo blocco a sé attaccato a una faccia di una cella (Ctrl+E): stessa rotazione, la sezione della
 * cella, profondità `depth` (unità del blocco di base) lungo l'asse della faccia.
 */
export function detachedBox(pose: ObjectPose, base: Vec3, cell: BoxCell, face: BoxFace, depth: number): ObjectPose {
  const c = extrudeCell(cell, face, depth);
  const center = c.min.map((v, i) => (v + c.max[i]) / 2) as Vec3;
  const scale = [0, 1, 2].map(i => ((c.max[i] - c.min[i]) / base[i]) * pose.scale[i]) as Vec3;
  return { pos: localToWorld(pose, center), rot: [...pose.rot] as Vec3, scale };
}

/** Faccia di un blocco da una normale nel sistema dell'oggetto: l'asse con la componente maggiore. */
export function faceFromNormal(n: THREE.Vector3): BoxFace {
  const a = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
  const axis = (a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2) as 0 | 1 | 2;
  return { axis, sign: n.getComponent(axis) >= 0 ? 1 : -1 };
}
