import * as THREE from 'three';
import type { Aspect, CameraState, Vec3 } from '../store';
import { applyToCamera, aspectValue, cameraQuaternion, FILM_GAUGE } from './cameraOps';

// Camera ricavata da una foto con due direzioni orizzontali perpendicolari (come fSpy).
// L'utente traccia sulla foto due coppie di linee parallele nella realtà (per esempio i bordi del
// pavimento, di un tappeto o della base di un mobile): ogni coppia dà un punto di fuga. Con il
// centro ottico al centro della foto, i due punti di fuga danno focale e orientamento. Un punto
// sul pavimento fissa l'origine della scena e una distanza nota sul pavimento (o l'altezza della
// camera) fissa la scala.

/** Punto sulla foto: 0..1 da sinistra e dall'alto. */
export type PhotoPoint = [number, number];
export type PhotoLine = [PhotoPoint, PhotoPoint];

export interface PhotoMatchInput {
  /** larghezza / altezza della foto */
  photoAspect: number;
  /** formato del fotogramma di Stage */
  aspect: Aspect;
  /**
   * Due punti di fuga (predefinito): due linee parallele lungo la prima direzione, due lungo la seconda.
   * Un punto di fuga (foto frontale): le prime due linee vanno in profondità, la terza è una linea
   * orizzontale perpendicolare a loro; la quarta non si usa.
   */
  lines: [PhotoLine, PhotoLine, PhotoLine, PhotoLine];
  mode?: '2vp' | '1vp';
  /** solo con un punto di fuga: focale nota, oppure un rettangolo sul pavimento di proporzioni note */
  focal?: { kind: 'manual'; mm: number } | { kind: 'rect'; corners: [PhotoPoint, PhotoPoint, PhotoPoint, PhotoPoint]; ratio: number };
  /** punto del pavimento che diventa l'origine della scena */
  origin: PhotoPoint;
  /** scala: distanza nota fra due punti del pavimento, oppure altezza della camera */
  scale: { kind: 'distance'; a: PhotoPoint; b: PhotoPoint; meters: number } | { kind: 'height'; meters: number };
}

export type PhotoMatchError =
  | 'parallel' | 'notPerpendicular' | 'originAboveHorizon' | 'refAboveHorizon' | 'badScale'
  | 'horizontalLine' | 'rectAboveHorizon' | 'rectNoFocal';

export type PhotoMatchResult =
  | {
    ok: true;
    camera: CameraState;
    /** focale non arrotondata (mm), anche fuori dai limiti */
    focal: number;
    /** punti di fuga nel fotogramma (uno o due) */
    vps: [number, number][];
    /** due punti lontani dell'orizzonte, nel fotogramma */
    horizon: [[number, number], [number, number]];
  }
  | { ok: false; error: PhotoMatchError };

/**
 * Da un punto della foto alle coordinate del fotogramma: x da -1 a 1 sulla larghezza, y in alto,
 * con la stessa unità. La foto riempie il fotogramma (ritaglio al centro, come object-fit: cover).
 */
export function photoToFrame(p: PhotoPoint, photoAspect: number, frameAspect: number): [number, number] {
  if (photoAspect >= frameAspect) {
    // foto più larga: si taglia ai lati
    return [(p[0] - 0.5) * 2 * (photoAspect / frameAspect), -(p[1] - 0.5) * 2 / frameAspect];
  }
  // foto più alta: si taglia sopra e sotto
  return [(p[0] - 0.5) * 2, -(p[1] - 0.5) * 2 / photoAspect];
}

/**
 * La parte della foto che si vede nel fotogramma, in coordinate della foto (0..1): una foto più alta
 * del fotogramma perde una fascia sopra e una sotto, una più larga una fascia a ogni lato.
 */
export function visibleWindow(photoAspect: number, frameAspect: number): { u: [number, number]; v: [number, number] } {
  if (photoAspect >= frameAspect) {
    const w = frameAspect / photoAspect;
    return { u: [0.5 - w / 2, 0.5 + w / 2], v: [0, 1] };
  }
  const h = photoAspect / frameAspect;
  return { u: [0, 1], v: [0.5 - h / 2, 0.5 + h / 2] };
}

/** Un punto pensato per la foto intera (0..1) portato nella stessa posizione relativa della parte visibile. */
export function toVisible(p: PhotoPoint, photoAspect: number, frameAspect: number): PhotoPoint {
  const { u, v } = visibleWindow(photoAspect, frameAspect);
  const r = (x: number) => Number(x.toFixed(5));
  return [r(u[0] + p[0] * (u[1] - u[0])), r(v[0] + p[1] * (v[1] - v[0]))];
}

/** Un punto della foto tenuto dentro la parte visibile. */
export function clampVisible(p: PhotoPoint, photoAspect: number, frameAspect: number): PhotoPoint {
  const { u, v } = visibleWindow(photoAspect, frameAspect);
  return [Math.min(u[1], Math.max(u[0], p[0])), Math.min(v[1], Math.max(v[0], p[1]))];
}

/** Inverso di photoToFrame. */
export function frameToPhoto(q: [number, number], photoAspect: number, frameAspect: number): PhotoPoint {
  if (photoAspect >= frameAspect) return [q[0] / (2 * (photoAspect / frameAspect)) + 0.5, -q[1] * frameAspect / 2 + 0.5];
  return [q[0] / 2 + 0.5, -q[1] * photoAspect / 2 + 0.5];
}

/** Intersezione di due rette (ciascuna per due punti); null se parallele. */
function intersect(a: [number, number][], b: [number, number][]): [number, number] | null {
  const [p1, p2] = a;
  const [p3, p4] = b;
  const d = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
  const scale = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]) * Math.hypot(p3[0] - p4[0], p3[1] - p4[1]);
  if (!scale || Math.abs(d) < 1e-9 * scale) return null;
  const c1 = p1[0] * p2[1] - p1[1] * p2[0];
  const c2 = p3[0] * p4[1] - p3[1] * p4[0];
  return [(c1 * (p3[0] - p4[0]) - (p1[0] - p2[0]) * c2) / d, (c1 * (p3[1] - p4[1]) - (p1[1] - p2[1]) * c2) / d];
}

/** Metà larghezza del fotogramma in mm sul sensore (la pellicola di 36 mm va sul lato lungo). */
function halfWidthMm(aspect: Aspect) {
  const a = aspectValue(aspect);
  return a >= 1 ? FILM_GAUGE / 2 : (FILM_GAUGE / 2) * a;
}

/** Ricerca della focale (unità del fotogramma) fra questi limiti, in mm equivalenti. */
const SEARCH_MM: [number, number] = [6, 400];

interface Basis { X: THREE.Vector3; Y: THREE.Vector3; Z: THREE.Vector3; f: number; vps: [number, number][] }

/** Assi della scena visti dalla camera, con un punto di fuga e la focale data. */
function oneVpBasis(vp: [number, number], h: [number, number][], f: number): Basis | null {
  const Z = new THREE.Vector3(vp[0], vp[1], -f).normalize();
  // la linea orizzontale sta nel piano che passa per la camera e per la linea sulla foto
  const n = new THREE.Vector3().crossVectors(new THREE.Vector3(h[0][0], h[0][1], -f), new THREE.Vector3(h[1][0], h[1][1], -f));
  const X = new THREE.Vector3().crossVectors(n, Z);
  if (X.lengthSq() < 1e-12) return null;
  X.normalize();
  if (Z.z < 0) Z.negate();
  if (X.x < 0) X.negate();
  let Y = new THREE.Vector3().crossVectors(Z, X);
  if (Y.y < 0) {
    X.negate();
    Y = new THREE.Vector3().crossVectors(Z, X);
  }
  return { X, Y: Y.normalize(), Z, f, vps: [vp] };
}

function twoVpBasis(v1: [number, number], v2: [number, number]): Basis | null {
  // centro ottico al centro: le direzioni (v, -f) dei due punti di fuga sono perpendicolari
  const f2 = -(v1[0] * v2[0] + v1[1] * v2[1]);
  if (!(f2 > 1e-6)) return null;
  const f = Math.sqrt(f2);
  // direzioni nel riferimento della camera (x a destra, y in alto, sguardo verso -z)
  let d1 = new THREE.Vector3(v1[0], v1[1], -f).normalize();
  let d2 = new THREE.Vector3(v2[0], v2[1], -f).normalize();
  const up = new THREE.Vector3().crossVectors(d1, d2).normalize();
  if (up.y < 0) up.negate();
  // asse Z della scena: la direzione più "in profondità", verso la camera (Stage guarda verso -Z)
  if (Math.abs(d1.z) > Math.abs(d2.z)) [d1, d2] = [d2, d1];
  const Z = d2.clone();
  if (Z.z < 0) Z.negate();
  const X = new THREE.Vector3().crossVectors(up, Z).normalize();
  return { X, Y: up, Z, f, vps: [v1, v2] };
}

/** Dalla camera al mondo: le righe della matrice sono gli assi della scena visti dalla camera. */
const camToWorldOf = (b: Basis) => new THREE.Matrix3().set(b.X.x, b.X.y, b.X.z, b.Y.x, b.Y.y, b.Y.z, b.Z.x, b.Z.y, b.Z.z);

/** Punto del pavimento sotto un punto del fotogramma, con la camera ad altezza 1 sopra l'origine; null sopra l'orizzonte. */
function floorPoint(m: THREE.Matrix3, f: number, q: [number, number]): THREE.Vector3 | null {
  const r = new THREE.Vector3(q[0], q[1], -f).applyMatrix3(m);
  if (r.y >= -1e-6) return null;
  return r.multiplyScalar(1 / -r.y);
}

/** Proporzioni (primo lato / secondo lato) del rettangolo visto con questa focale; null se non sta sul pavimento. */
function rectRatio(vp: [number, number], h: [number, number][], corners: [number, number][], f: number): number | null {
  const b = oneVpBasis(vp, h, f);
  if (!b) return null;
  const m = camToWorldOf(b);
  const P = corners.map(c => floorPoint(m, f, c));
  if (P.some(p => !p)) return null;
  const [a, bb, c, d] = P as THREE.Vector3[];
  return (a.distanceTo(bb) + c.distanceTo(d)) / (bb.distanceTo(c) + d.distanceTo(a));
}

export function solvePhotoMatch(input: PhotoMatchInput): PhotoMatchResult {
  const fa = aspectValue(input.aspect);
  const hw = halfWidthMm(input.aspect);
  const toF = (p: PhotoPoint) => photoToFrame(p, input.photoAspect, fa);
  const L = input.lines.map(l => l.map(toF));
  const v1 = intersect(L[0], L[1]);
  if (!v1) return { ok: false, error: 'parallel' };

  let basis: Basis | null;
  if (input.mode === '1vp') {
    const h = L[2];
    if (Math.hypot(h[0][0] - h[1][0], h[0][1] - h[1][1]) < 1e-6) return { ok: false, error: 'horizontalLine' };
    const spec = input.focal ?? { kind: 'manual', mm: 35 };
    let f: number;
    if (spec.kind === 'manual') {
      f = spec.mm / hw;
    } else {
      // la focale che dà al rettangolo le proporzioni giuste (ricerca sulla scala logaritmica, poi bisezione)
      const corners = spec.corners.map(toF);
      const g = (ff: number) => {
        const r = rectRatio(v1, h, corners, ff);
        return r === null ? null : Math.log(r / spec.ratio);
      };
      const lo = Math.log(SEARCH_MM[0] / hw);
      const hi = Math.log(SEARCH_MM[1] / hw);
      const N = 400;
      let found: [number, number] | null = null;
      let anyValid = false;
      let prev: [number, number] | null = null;
      for (let i = 0; i <= N; i++) {
        const x = lo + ((hi - lo) * i) / N;
        const y = g(Math.exp(x));
        if (y === null) { prev = null; continue; }
        anyValid = true;
        if (prev && Math.sign(prev[1]) !== Math.sign(y)) { found = [prev[0], x]; break; }
        prev = [x, y];
      }
      if (!anyValid) return { ok: false, error: 'rectAboveHorizon' };
      if (!found) return { ok: false, error: 'rectNoFocal' };
      let [a, b] = found;
      const ga = g(Math.exp(a))!;
      for (let k = 0; k < 60; k++) {
        const mid = (a + b) / 2;
        const gm = g(Math.exp(mid));
        if (gm === null) break;
        if (Math.sign(gm) === Math.sign(ga)) a = mid; else b = mid;
      }
      f = Math.exp((a + b) / 2);
    }
    basis = oneVpBasis(v1, h, f);
    if (!basis) return { ok: false, error: 'horizontalLine' };
  } else {
    const v2 = intersect(L[2], L[3]);
    if (!v2) return { ok: false, error: 'parallel' };
    basis = twoVpBasis(v1, v2);
    if (!basis) return { ok: false, error: 'notPerpendicular' };
  }

  const { f } = basis;
  const camToWorld = camToWorldOf(basis);

  // camera ad altezza 1: dove cadono sul pavimento i punti della foto
  const o = floorPoint(camToWorld, f, toF(input.origin));
  if (!o) return { ok: false, error: 'originAboveHorizon' };

  let h: number;
  if (input.scale.kind === 'height') {
    h = input.scale.meters;
  } else {
    const pa = floorPoint(camToWorld, f, toF(input.scale.a));
    const pb = floorPoint(camToWorld, f, toF(input.scale.b));
    if (!pa || !pb) return { ok: false, error: 'refAboveHorizon' };
    const unit = pa.distanceTo(pb);
    if (!(unit > 1e-9)) return { ok: false, error: 'badScale' };
    h = input.scale.meters / unit;
  }
  if (!(h > 0) || !Number.isFinite(h)) return { ok: false, error: 'badScale' };

  // l'origine della scena è il punto del pavimento sotto `origin`
  const C = o.multiplyScalar(-h);
  C.y = h;

  // sguardo e verticale della camera nel mondo
  const forward = new THREE.Vector3(0, 0, -1).applyMatrix3(camToWorld).normalize();
  const camUp = new THREE.Vector3(0, 1, 0).applyMatrix3(camToWorld).normalize();
  const camRight = new THREE.Vector3(1, 0, 0).applyMatrix3(camToWorld).normalize();
  // target alla distanza dell'origine, lungo lo sguardo
  const dist = Math.max(0.5, C.length());
  const target = C.clone().addScaledVector(forward, dist);
  const pos: Vec3 = [C.x, C.y, C.z];
  const tgt: Vec3 = [target.x, target.y, target.z];

  const focal = f * hw;
  // roll: confronto fra l'orientamento ricavato e quello senza roll (stessa formula di rotateCameraTo)
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(camRight, camUp, forward.clone().negate()));
  const base = cameraQuaternion({ pos, target: tgt, roll: 0, focal });
  const rel = base.invert().multiply(q);
  const roll = (-2 * Math.atan2(rel.z, rel.w)) * (180 / Math.PI);
  const r = ((roll + 540) % 360) - 180;

  // orizzonte: i punti la cui direzione è orizzontale (perpendicolare alla verticale della scena)
  const Y = basis.Y;
  const c0: [number, number] = Math.abs(Y.y) > 1e-9 ? [0, (Y.z * f) / Y.y] : [0, 0];
  const dir: [number, number] = [Y.y, -Y.x];
  const horizon: [[number, number], [number, number]] = [
    [c0[0] - dir[0] * 50, c0[1] - dir[1] * 50], [c0[0] + dir[0] * 50, c0[1] + dir[1] * 50],
  ];

  return { ok: true, camera: { pos, target: tgt, roll: r, focal }, focal, vps: basis.vps, horizon };
}

// ---------------------------------------------------------------------------
// Luce dall'ombra: con la camera già allineata alla foto, tre punti danno la direzione del sole
// ---------------------------------------------------------------------------

export interface LightDirection {
  /** gradi attorno alla verticale: 0 = la luce viene da +Z (alle spalle della camera di partenza), 90 = da +X */
  azimuth: number;
  /** gradi sopra l'orizzonte */
  elevation: number;
  /**
   * Da dove viene la direzione attuale: impostata a mano ('manual') o ricavata da un'ombra nella foto
   * ('photo_shadow'). Una modifica a mano dopo la foto la riporta a 'manual'. Assente = 'manual'.
   */
  source?: 'manual' | 'photo_shadow';
  /** solo per 'photo_shadow': id della foto e i tre punti usati (base, cima, punta dell'ombra) */
  photoId?: string;
  shadow?: [PhotoPoint, PhotoPoint, PhotoPoint];
}

export type LightMatchResult = { ok: true; light: LightDirection; height: number } | { ok: false; error: 'baseAboveHorizon' | 'tipAboveHorizon' | 'topBelowBase' | 'noLight' };

/**
 * Direzione della luce da tre punti della foto: la base di un oggetto verticale (sul pavimento), la sua
 * cima sulla stessa verticale e la punta della sua ombra sul pavimento. La luce va dalla punta
 * dell'ombra verso la cima, e oltre.
 */
export function lightFromShadow(camera: CameraState, aspect: Aspect, photoAspect: number, base: PhotoPoint, top: PhotoPoint, tip: PhotoPoint): LightMatchResult {
  const fa = aspectValue(aspect);
  const cam = new THREE.PerspectiveCamera(40, fa, 0.05, 300);
  applyToCamera(cam, camera, fa);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  const C = cam.position.clone();
  const ray = (p: PhotoPoint) => {
    const q = photoToFrame(p, photoAspect, fa);
    return new THREE.Vector3(q[0], q[1] * fa, 0.5).unproject(cam).sub(C).normalize();
  };
  const onFloor = (r: THREE.Vector3) => (r.y < -1e-6 ? C.clone().addScaledVector(r, -C.y / r.y) : null);
  const B = onFloor(ray(base));
  if (!B) return { ok: false, error: 'baseAboveHorizon' };
  const S = onFloor(ray(tip));
  if (!S) return { ok: false, error: 'tipAboveHorizon' };
  // cima: il punto della verticale per B più vicino al raggio della camera
  const r = ray(top);
  const w0 = C.clone().sub(B);
  const up = new THREE.Vector3(0, 1, 0);
  const b = r.dot(up);
  const denom = 1 - b * b;
  if (denom < 1e-9) return { ok: false, error: 'topBelowBase' };
  const d = r.dot(w0);
  const e = up.dot(w0);
  const h = (e - b * d) / denom;
  if (!(h > 1e-3)) return { ok: false, error: 'topBelowBase' };
  const T = B.clone().addScaledVector(up, h);
  const L = T.clone().sub(S);
  if (L.lengthSq() < 1e-9 || L.y <= 0) return { ok: false, error: 'noLight' };
  L.normalize();
  const azimuth = (((Math.atan2(L.x, L.z) * 180) / Math.PI) + 360) % 360;
  const elevation = (Math.asin(Math.min(1, L.y)) * 180) / Math.PI;
  return { ok: true, light: { azimuth, elevation }, height: h };
}

/** Vettore verso la luce (unitario) da azimut ed elevazione. */
export function lightVector(l: LightDirection): [number, number, number] {
  const a = (l.azimuth * Math.PI) / 180;
  const e = (l.elevation * Math.PI) / 180;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
}
