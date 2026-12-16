import * as THREE from 'three';
import { objectHeight, MANNEQUIN_HEIGHT, type AppState, type BoxCell, type ObjectKind, type SceneObject } from '../store';
import { applyToCamera } from '../engine/cameraOps';
import { buildMannequin } from '../engine/mannequin';
import { applyPose } from '../engine/pose';
import { bodyPoseAt, cameraAt, objectAt } from '../engine/subjectMotion';
import { handheldShake } from '../engine/handheld';

/**
 * Presenza geometrica di una figura nel campo camera (contratto del pacchetto per il Compiler).
 *
 * Metodo: i vertici della sagoma che si vede nel video guida (il corpo del manichino nella sua posa,
 * o il cilindro / blocco che lo sostituisce; il solido per le forme semplici) si confrontano con i
 * piani del campo camera (quattro lati, piano vicino e lontano), con la stessa camera dell'export video:
 * vicino 0,05 m, lontano 300 m, e il tremolio a mano dello stesso istante.
 * - tutti i vertici dentro → "in_frame": esatto, perché il campo è convesso e la sagoma sta dentro i
 *   suoi vertici;
 * - alcuni dentro e altri fuori → "partially_in_frame": esatto;
 * - tutti oltre uno stesso piano → "out_of_frame": esatto;
 * - nessun vertice dentro ma non tutti oltre lo stesso piano: si ritagliano i triangoli della sagoma
 *   con i piani del campo; se ne resta un pezzo → "partially_in_frame", altrimenti "out_of_frame"
 *   (esatto anche quando la sagoma attraversa il campo senza vertici dentro).
 * "unknown" solo se la geometria non c'è: gli oggetti importati da Blender (qui non abbiamo la mesh) e
 * il manichino con il soggetto "nessuno". Solo geometria: nessuna occlusione (muri, altre figure).
 * La sfera e il cilindro sono poligoni fitti (48 lati), esattamente come si vedono nel video.
 */
export type Presence = 'in_frame' | 'partially_in_frame' | 'out_of_frame' | 'unknown';

// come la camera che disegna i fotogrammi dell'export (Engine.createFrameRenderer)
const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.05, 300);
const frustum = new THREE.Frustum();
const viewProj = new THREE.Matrix4();
const DEG = Math.PI / 180;

// stessi solidi della vista (engine/Engine.ts, makePrimitive)
const PRIMITIVES: Record<Exclude<ObjectKind, 'manichino' | 'importato'>, () => THREE.BufferGeometry> = {
  cubo: () => new THREE.BoxGeometry(1, 1, 1),
  sfera: () => new THREE.SphereGeometry(0.5, 48, 24),
  cilindro: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 48),
  pannello: () => new THREE.BoxGeometry(2, 2, 0.05),
};

/** Vertici e triangoli (terne di indici) di una sagoma. */
interface Shape { verts: THREE.Vector3[]; tris: number[] }

function shapeOf(g: THREE.BufferGeometry, m?: THREE.Matrix4, into: Shape = { verts: [], tris: [] }): Shape {
  const a = g.getAttribute('position');
  const base = into.verts.length;
  for (let i = 0; i < a.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(a, i);
    into.verts.push(m ? v.applyMatrix4(m) : v);
  }
  const idx = g.getIndex();
  if (idx) for (let i = 0; i < idx.count; i++) into.tris.push(base + idx.getX(i));
  else for (let i = 0; i < a.count; i++) into.tris.push(base + i);
  return into;
}

const primitiveCache = new Map<string, Shape>();
function primitiveShape(kind: keyof typeof PRIMITIVES) {
  let v = primitiveCache.get(kind);
  if (!v) primitiveCache.set(kind, (v = shapeOf(PRIMITIVES[kind]())));
  return v;
}

function cellsShape(cells: BoxCell[]): Shape {
  const out: Shape = { verts: [], tris: [] };
  for (const c of cells) {
    const g = new THREE.BoxGeometry(c.max[0] - c.min[0], c.max[1] - c.min[1], c.max[2] - c.min[2])
      .translate((c.max[0] + c.min[0]) / 2, (c.max[1] + c.min[1]) / 2, (c.max[2] + c.min[2]) / 2);
    shapeOf(g, undefined, out);
    g.dispose();
  }
  return out;
}

let probe: THREE.Group | null = null;
const mannequinCache = new Map<string, Shape>();
/** Sagoma del manichino alto 1,8 m nella posa data, nello spazio del manichino (piedi a terra). */
function mannequinShape(part: string, pose: SceneObject['pose']): Shape {
  const key = part + JSON.stringify(pose ?? {});
  const hit = mannequinCache.get(key);
  if (hit) return hit;
  probe ??= buildMannequin(new THREE.MeshBasicMaterial());
  const rig = probe.children.find(c => c.userData.part === 'manichino')!;
  applyPose(rig, pose);
  probe.updateMatrixWorld(true);
  const shape = probe.children.find(c => c.userData.part === part);
  const out: Shape = { verts: [], tris: [] };
  shape?.traverse(n => {
    const m = n as THREE.Mesh;
    if (m.isMesh) shapeOf(m.geometry, m.matrixWorld, out);
  });
  if (mannequinCache.size > 50) mannequinCache.clear();
  mannequinCache.set(key, out);
  return out;
}

/** Sagoma visibile nel video guida al tempo t, nel mondo; null se non si può sapere. */
function figureShape(s: AppState, o: SceneObject, t: number): Shape | null {
  const p = objectAt(o, t);
  const m = new THREE.Matrix4();
  if (o.kind === 'manichino') {
    const part = s.style.subject;
    if (part === 'nessuno') return null;
    const k = objectHeight(o) / MANNEQUIN_HEIGHT;
    m.compose(new THREE.Vector3(...p.pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.rot[1] * DEG, 0)), new THREE.Vector3(k, k, k));
    const sh = mannequinShape(part, bodyPoseAt(o, t));
    return { verts: sh.verts.map(v => v.clone().applyMatrix4(m)), tris: sh.tris };
  }
  if (o.kind === 'importato') return null;
  m.compose(new THREE.Vector3(...p.pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rot[0] * DEG, p.rot[1] * DEG, p.rot[2] * DEG)), new THREE.Vector3(...p.scale));
  // forma modellata con l'estrusione: una scatola per cella
  const sh = o.cells?.length ? cellsShape(o.cells) : primitiveShape(o.kind);
  return { verts: sh.verts.map(v => v.clone().applyMatrix4(m)), tris: sh.tris };
}

/** Un triangolo ha un pezzo dentro tutti i piani? (ritaglio di Sutherland–Hodgman) */
function triangleInside(poly: THREE.Vector3[], planes: THREE.Plane[]) {
  for (const pl of planes) {
    const next: THREE.Vector3[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const da = pl.distanceToPoint(a);
      const db = pl.distanceToPoint(b);
      if (da >= 0) next.push(a);
      if ((da >= 0) !== (db >= 0)) next.push(a.clone().lerp(b, da / (da - db)));
    }
    if (!next.length) return false;
    poly = next;
  }
  return true;
}

export function framePresence(s: AppState, o: SceneObject, t: number): Presence {
  const shape = figureShape(s, o, t);
  if (!shape?.verts.length) return 'unknown';
  const verts = shape.verts;
  applyToCamera(cam, cameraAt(s, t), s.aspect === '16:9' ? 16 / 9 : 9 / 16, handheldShake(s.handheld, t));
  cam.updateMatrixWorld();
  frustum.setFromProjectionMatrix(viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  // tutti e sei i piani: lati, lontano (300 m) e vicino (0,05 m), come nel rendering
  const planes = frustum.planes;
  let inside = 0;
  const outsideAll = planes.map(() => true);
  for (const v of verts) {
    let inAll = true;
    planes.forEach((pl, i) => {
      if (pl.distanceToPoint(v) < 0) inAll = false;
      else outsideAll[i] = false;
    });
    if (inAll) inside++;
  }
  if (inside === verts.length) return 'in_frame';
  if (inside > 0) return 'partially_in_frame';
  if (outsideAll.some(Boolean)) return 'out_of_frame';
  const t3 = shape.tris;
  for (let i = 0; i < t3.length; i += 3) {
    if (triangleInside([verts[t3[i]], verts[t3[i + 1]], verts[t3[i + 2]]], planes)) return 'partially_in_frame';
  }
  return 'out_of_frame';
}
