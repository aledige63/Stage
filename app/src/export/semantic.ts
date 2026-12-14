import * as THREE from 'three';
import { objectSize, type AppState, type ColorId, type ObjectGroup, type SceneObject, type Vec3 } from '../store';
import { objectAt } from '../engine/subjectMotion';

// Oggetti come li vedono i testi e il manifest: un gruppo con un nome dato dall'utente («sofa») diventa un
// solo oggetto, grande quanto l'ingombro di tutti i suoi pezzi; i pezzi spariscono dall'elenco degli
// oggetti e restano solo come `parts` nel manifest. Il video guida invece mostra sempre i pezzi veri.
//
// Regole concordate con il Compiler:
// - un gruppo con nome automatico («Gruppo 3») non diventa un oggetto: i suoi pezzi restano come sono;
// - i manichini e le forme con ruolo «Soggetto» di un gruppo restano figure, fuori dal gruppo;
// - l'ingombro si calcola nel sistema del gruppo (la rotazione del pezzo più grande): l'unione dei pezzi,
//   non la somma delle loro misure; poi vale la regola dell'altezza (il lato più verticale);
// - misure e posizioni all'istante 0 (i gruppi sono fermi: se un pezzo si muove, c'è un avviso).

/** Un gruppo esportato come oggetto, con i suoi pezzi. */
export interface GroupInfo {
  group: ObjectGroup;
  /** i pezzi veri (forme visibili, non figure) */
  parts: SceneObject[];
  /** tutti i pezzi dello stesso colore: la forma è "the gray blocks", altrimenti "the simple 3D blocks" */
  color: ColorId | null;
}

const DEG = Math.PI / 180;
const done = new WeakSet<AppState>();
const infoOf = new WeakMap<SceneObject, GroupInfo>();
/** per ogni stato semantico: pezzo vero → oggetto del suo gruppo (per «sitting on the sofa») */
const partOwner = new WeakMap<AppState, Map<string, SceneObject>>();
/** per ogni stato semantico: i pezzi tolti dall'elenco */
const hiddenParts = new WeakMap<AppState, SceneObject[]>();
const cache = new WeakMap<AppState, AppState>();

const isFigure = (o: SceneObject) => o.kind === 'manichino' || o.role === 'subject';

/** I pezzi di un gruppo che entrano nel suo ingombro. */
export function groupParts(s: AppState, g: ObjectGroup): SceneObject[] {
  return s.objects.filter(o => o.groupId === g.id && !o.hidden && !isFigure(o) && !!objectSize(o));
}

/** Gruppo con un nome dato dall'utente e almeno un pezzo: diventa un oggetto nei testi. */
export const isSemanticGroup = (s: AppState, g: ObjectGroup) => !g.auto && !!g.name.trim() && groupParts(s, g).length > 0;

function quatOf(rot: Vec3) {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG));
}

/** Ingombro dei pezzi nel sistema del gruppo: centro nel mondo, rotazione (gradi) e misure. */
export function groupBounds(parts: SceneObject[], t = 0): { pos: Vec3; rot: Vec3; size: Vec3 } {
  // sistema del gruppo: la rotazione del pezzo più voluminoso (il divano ruotato resta "lungo e basso")
  const vol = (o: SceneObject) => { const d = objectSize(o, objectAt(o, t).scale)!; return d[0] * d[1] * d[2]; };
  const main = parts.reduce((a, b) => (vol(b) > vol(a) + 1e-12 ? b : a));
  const frameRot = objectAt(main, t).rot;
  const q = quatOf(frameRot);
  const inv = q.clone().invert();
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (const o of parts) {
    const p = objectAt(o, t);
    const d = objectSize(o, p.scale)!;
    const qo = quatOf(p.rot);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const c = new THREE.Vector3((sx * d[0]) / 2, (sy * d[1]) / 2, (sz * d[2]) / 2).applyQuaternion(qo)
        .add(new THREE.Vector3(...p.pos)).applyQuaternion(inv);
      min.min(c);
      max.max(c);
    }
  }
  const center = min.clone().add(max).multiplyScalar(0.5).applyQuaternion(q);
  const size = max.clone().sub(min);
  return { pos: center.toArray() as Vec3, rot: frameRot, size: size.toArray() as Vec3 };
}

/**
 * Lo stato visto dai testi e dal manifest: i gruppi con nome al posto dei loro pezzi. Lo stesso stato in
 * ingresso dà sempre lo stesso risultato (anche più volte di fila).
 */
export function semanticState(s: AppState): AppState {
  if (done.has(s)) return s;
  const hit = cache.get(s);
  if (hit) return hit;
  const groups = s.groups.filter(g => isSemanticGroup(s, g));
  if (!groups.length) {
    done.add(s);
    return s;
  }
  const owner = new Map<string, SceneObject>();
  const removed: SceneObject[] = [];
  const merged: SceneObject[] = [];
  for (const g of groups) {
    const parts = groupParts(s, g);
    const b = groupBounds(parts);
    const colors = new Set(parts.map(o => o.color ?? 'grigio'));
    const obj: SceneObject = {
      id: g.id,
      kind: 'cubo',
      name: g.name,
      label: g.name,
      pos: b.pos,
      rot: b.rot,
      scale: b.size,
      color: colors.size === 1 ? parts[0].color : 'grigio',
      role: 'prop',
      tone: parts[0].tone,
    };
    infoOf.set(obj, { group: g, parts, color: colors.size === 1 ? parts[0].color ?? 'grigio' : null });
    for (const o of parts) owner.set(o.id, obj);
    removed.push(...parts);
    merged.push(obj);
  }
  // l'oggetto del gruppo prende il posto del suo primo pezzo nell'elenco
  const objects: SceneObject[] = [];
  for (const o of s.objects) {
    const g = owner.get(o.id);
    if (!g) objects.push(o);
    else if (!objects.includes(g)) objects.push(g);
  }
  const out: AppState = { ...s, objects };
  done.add(out);
  cache.set(s, out);
  partOwner.set(out, owner);
  hiddenParts.set(out, removed);
  return out;
}

/** Il gruppo di un oggetto dei testi, se lo è. */
export const groupInfo = (o: SceneObject): GroupInfo | undefined => infoOf.get(o);

/** I pezzi veri tolti dall'elenco (per cercare su cosa poggia un personaggio). */
export const removedParts = (s: AppState): SceneObject[] => hiddenParts.get(s) ?? [];

/** L'oggetto dei testi che contiene un pezzo vero (o il pezzo stesso, se non è in un gruppo). */
export const ownerOf = (s: AppState, o: SceneObject): SceneObject => partOwner.get(s)?.get(o.id) ?? o;

/** Rotazione come quaternione [x, y, z, w] nel mondo di Stage (per il manifest). */
export function quatXYZW(rot: Vec3): [number, number, number, number] {
  const q = quatOf(rot);
  return [q.x, q.y, q.z, q.w];
}
