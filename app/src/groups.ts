import * as THREE from 'three';
import { dissolveSmallGroups, flashNotice, isGroupSel, objectHeight, objectSize, OBJECT_NAMES, setState, store, type AppState, type ObjectGroup, type SceneObject, type Vec3 } from './store';
import { currentPose } from './engine/subjectMotion';

// ---------------------------------------------------------------------------
// Gruppi di oggetti e selezione di più oggetti
// ---------------------------------------------------------------------------

export const groupMembers = (s: Pick<AppState, 'objects'>, gid: string) => s.objects.filter(o => o.groupId === gid);

export const groupOf = (s: Pick<AppState, 'groups'>, o: SceneObject | undefined) => (o?.groupId ? s.groups.find(g => g.id === o.groupId) : undefined);

/**
 * Oggetti selezionati: i membri del gruppo selezionato, oppure quelli presi con Shift (se comprendono
 * la selezione principale), oppure l'oggetto selezionato da solo.
 */
export function selectionIds(s: Pick<AppState, 'objects' | 'selectedId' | 'selectedIds'>): string[] {
  const id = s.selectedId;
  if (!id) return [];
  if (isGroupSel(id)) return groupMembers(s, id).map(o => o.id);
  if (s.selectedIds.includes(id)) return s.selectedIds.filter(x => s.objects.some(o => o.id === x));
  return s.objects.some(o => o.id === id) ? [id] : [];
}

/** Più oggetti insieme (gruppo o selezione con Shift): il gizmo li muove come un blocco unico. */
export const isMultiSelection = (s: AppState) => selectionIds(s).length > 1;

/** Oggetti che un clic prende insieme: tutto il gruppo, o l'oggetto da solo. */
function unitOf(s: AppState, o: SceneObject): string[] {
  return o.groupId ? groupMembers(s, o.groupId).map(x => x.id) : [o.id];
}

/**
 * Clic su un oggetto (vista regia o elenco).
 * - Shift: aggiunge o toglie dalla selezione l'oggetto, o il suo gruppo intero.
 * - Senza Shift: un oggetto in un gruppo seleziona il gruppo, a meno che si stia già lavorando dentro
 *   quel gruppo (un suo membro selezionato): allora seleziona il membro.
 */
export function clickObject(id: string | null, shift = false) {
  const s = store.getState();
  const o = id ? s.objects.find(x => x.id === id) : undefined;
  if (!o) {
    if (!shift) setState({ selectedId: null, selectedIds: [] });
    return;
  }
  if (shift) {
    const cur = selectionIds(s);
    const unit = unitOf(s, o);
    const has = unit.every(x => cur.includes(x));
    const next = has ? cur.filter(x => !unit.includes(x)) : [...cur, ...unit.filter(x => !cur.includes(x))];
    setState({ selectedIds: next, selectedId: next.length ? (has ? next[next.length - 1] : o.id) : null });
    return;
  }
  const current = s.objects.find(x => x.id === s.selectedId);
  const inside = !!o.groupId && (current?.groupId === o.groupId || s.selectedId === o.id);
  if (o.groupId && !inside) setState({ selectedId: o.groupId, selectedIds: [] });
  else setState({ selectedId: o.id, selectedIds: [] });
}

/** Doppio clic: seleziona proprio quell'oggetto, anche dentro un gruppo. */
export function enterObject(id: string) {
  if (store.getState().objects.some(o => o.id === id)) setState({ selectedId: id, selectedIds: [] });
}

/** Dal membro di un gruppo torna al gruppo intero. */
export function selectGroupOf(id: string) {
  const o = store.getState().objects.find(x => x.id === id);
  if (o?.groupId) setState({ selectedId: o.groupId, selectedIds: [] });
}

/**
 * Raggruppa gli oggetti selezionati (almeno due). Se fra loro c'è già un gruppo, accoglie gli altri e
 * tiene il suo ID e il suo nome (prima uno con un nome dato dall'utente): il «sofa» con un cuscino in
 * più resta il «sofa», con lo stesso ID nell'esportazione. Gli altri gruppi coinvolti si fondono in lui.
 */
export function groupSelection(): string | null {
  const s = store.getState();
  const ids = selectionIds(s);
  if (ids.length < 2) return null;
  const involved = s.groups.filter(g => s.objects.some(o => ids.includes(o.id) && o.groupId === g.id));
  const keep = involved.find(g => !g.auto) ?? involved[0];
  const g: ObjectGroup = keep ?? { id: `grp-${crypto.randomUUID().slice(0, 8)}`, name: `Gruppo ${s.groups.length + 1}`, auto: true };
  const marked = s.objects.map(o => (ids.includes(o.id) ? { ...o, groupId: g.id } : o));
  const { objects, groups } = dissolveSmallGroups(marked, keep ? s.groups : [...s.groups, g]);
  setState({ objects, groups, selectedId: g.id, selectedIds: [] });
  return g.id;
}

/** Scioglie un gruppo: i membri restano selezionati insieme, liberi. */
export function ungroup(gid: string) {
  const s = store.getState();
  const ids = groupMembers(s, gid).map(o => o.id);
  setState({
    objects: s.objects.map(o => (o.groupId === gid ? { ...o, groupId: undefined } : o)),
    groups: s.groups.filter(g => g.id !== gid),
    selectedId: ids[0] ?? null,
    selectedIds: ids,
  });
}

/** Toglie un oggetto dal suo gruppo (un gruppo con un solo membro rimasto si scioglie). */
export function leaveGroup(id: string) {
  const s = store.getState();
  const { objects, groups } = dissolveSmallGroups(s.objects.map(o => (o.id === id ? { ...o, groupId: undefined } : o)), s.groups);
  setState({ objects, groups, selectedId: id, selectedIds: [] });
}

export function renameGroup(gid: string, name: string) {
  setState(s => ({ groups: s.groups.map(g => (g.id === gid ? { id: g.id, name } : g)) }));
}

/** Cambia insieme alcune proprietà di tutti i membri (colore, visibilità, ombra). */
export function updateMembers(gid: string, patch: Partial<SceneObject>) {
  setState(s => ({ objects: s.objects.map(o => (o.groupId === gid ? { ...o, ...patch } : o)) }));
}

/** Elimina il gruppo con tutti i suoi oggetti, in un solo passo di Annulla. */
export function deleteGroup(gid: string) {
  const s = store.getState();
  const gone = new Set(groupMembers(s, gid).map(o => o.id));
  const objects = s.objects.filter(o => !gone.has(o.id));
  const pendingPoses = Object.fromEntries(Object.entries(s.pendingPoses).filter(([k]) => !gone.has(k)));
  setState({
    objects,
    groups: s.groups.filter(g => g.id !== gid),
    pendingPoses,
    selectedId: null,
    selectedIds: [],
    subjectId: s.subjectId && gone.has(s.subjectId) ? objects.find(o => o.kind === 'manichino')?.id ?? null : s.subjectId,
    lock: s.lock.targetId && gone.has(s.lock.targetId) ? { ...s.lock, targetId: null } : s.lock,
  });
}

// ---------------------------------------------------------------------------
// Duplica
// ---------------------------------------------------------------------------

/** Estensione lungo X (nel mondo) di un oggetto ruotato: serve ad affiancare la copia. */
function extentX(s: AppState, o: SceneObject): [number, number] {
  const p = currentPose(s, o);
  const h = objectHeight(o);
  const d: Vec3 = objectSize(o, p.scale) ?? [0.5 * (h / 1.8), h, 0.3];
  const DEG = Math.PI / 180;
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(p.rot[0] * DEG, p.rot[1] * DEG, p.rot[2] * DEG)).elements;
  // riga X della rotazione: m[0], m[4], m[8]
  const half = (Math.abs(m[0]) * d[0] + Math.abs(m[4]) * d[1] + Math.abs(m[8]) * d[2]) / 2;
  return [p.pos[0] - half, p.pos[0] + half];
}

/**
 * Duplica la selezione (un oggetto, un gruppo o più oggetti): le copie stanno accanto agli originali,
 * spostate lungo X di quanto è larga la selezione, così non si sovrappongono (un secondo cuscino nasce
 * di fianco al primo). Un gruppo diventa un gruppo nuovo; le animazioni si copiano spostate allo stesso
 * modo. Gli oggetti importati da Blender non si duplicano (vengono dal file).
 * Le copie sono solo geometria: nascono **senza il nome dato** dall'utente (e un gruppo copiato con un
 * nome automatico), così non entrano nei testi e non creano nomi doppi. Se una copia deve comparire
 * nel prompt, le si dà un nome suo.
 */
export function duplicateSelection(): string[] {
  const s = store.getState();
  const ids = selectionIds(s);
  const src = s.objects.filter(o => ids.includes(o.id));
  const copyable = src.filter(o => o.kind !== 'importato');
  if (!copyable.length) {
    if (src.length) flashNotice('notice.noDuplicateImported');
    return [];
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const o of copyable) {
    const [a, b] = extentX(s, o);
    lo = Math.min(lo, a);
    hi = Math.max(hi, b);
  }
  const dx = hi - lo;
  const shift = (v: Vec3): Vec3 => [v[0] + dx, v[1], v[2]];
  // gruppi copiati interi (gruppo selezionato, o preso con Shift): ognuno diventa un gruppo nuovo con lo
  // stesso nome. Un pezzo copiato da dentro il suo gruppo (doppio clic) resta nello stesso gruppo: il
  // secondo bracciolo fa parte del divano
  const whole = (gid: string) => s.objects.filter(o => o.groupId === gid).every(o => ids.includes(o.id));
  const groupMap = new Map<string, ObjectGroup>();
  const count: Record<string, number> = {};
  for (const o of s.objects) count[o.kind] = (count[o.kind] ?? 0) + 1;
  const copies = copyable.map(o => {
    const p = currentPose(s, o);
    let groupId: string | undefined = o.groupId && !whole(o.groupId) ? o.groupId : undefined;
    if (o.groupId && !groupId) {
      let g = groupMap.get(o.groupId);
      if (!g) {
        g = { id: `grp-${crypto.randomUUID().slice(0, 8)}`, name: `Gruppo ${s.groups.length + groupMap.size + 1}`, auto: true };
        groupMap.set(o.groupId, g);
      }
      groupId = g.id;
    }
    count[o.kind] = (count[o.kind] ?? 0) + 1;
    const copy: SceneObject = {
      ...o,
      ...p,
      id: `${o.kind}-${crypto.randomUUID().slice(0, 8)}`,
      name: o.kind in OBJECT_NAMES ? `${OBJECT_NAMES[o.kind as keyof typeof OBJECT_NAMES]} ${count[o.kind]}` : o.name,
      pos: shift(p.pos),
      label: undefined,
      groupId,
      keys: o.keys?.map(k => ({ ...k, id: crypto.randomUUID(), pos: shift(k.pos) })),
    };
    return copy;
  });
  // un gruppo copiato solo in parte (selezione dentro il gruppo) non diventa un gruppo da un pezzo solo
  const { objects, groups } = dissolveSmallGroups([...s.objects, ...copies], [...s.groups, ...groupMap.values()]);
  const newIds = copies.map(c => c.id);
  const newGroup = isGroupSel(s.selectedId) ? groupMap.get(s.selectedId) : undefined;
  setState({
    objects,
    groups,
    selectedId: newGroup && groups.some(g => g.id === newGroup.id) ? newGroup.id : newIds[newIds.length - 1],
    selectedIds: newGroup || newIds.length < 2 ? [] : newIds,
  });
  return newIds;
}

/** Elimina ciò che è selezionato (un gruppo con i suoi oggetti, o più oggetti) in un solo passo di Annulla. */
export function deleteSelection() {
  const s = store.getState();
  if (isGroupSel(s.selectedId)) { deleteGroup(s.selectedId); return; }
  const gone = new Set(selectionIds(s));
  if (!gone.size) return;
  const { objects, groups } = dissolveSmallGroups(s.objects.filter(o => !gone.has(o.id)), s.groups);
  setState({
    objects,
    groups,
    pendingPoses: Object.fromEntries(Object.entries(s.pendingPoses).filter(([k]) => !gone.has(k))),
    selectedId: null,
    selectedIds: [],
    subjectId: s.subjectId && gone.has(s.subjectId) ? objects.find(o => o.kind === 'manichino')?.id ?? null : s.subjectId,
    lock: s.lock.targetId && gone.has(s.lock.targetId) ? { ...s.lock, targetId: null } : s.lock,
  });
}

/**
 * Clic destro su un oggetto: se non fa già parte della selezione lo seleziona (con le regole del clic
 * normale), poi apre il menu.
 */
export function openSceneMenu(x: number, y: number, objectId?: string, extra: { face?: { axis: 0 | 1 | 2; sign: 1 | -1 }; cell?: number; floor?: Vec3 } = {}) {
  const s = store.getState();
  if (objectId && !selectionIds(s).includes(objectId)) clickObject(objectId);
  setState({ sceneMenu: { x, y, objectId, ...extra } });
}

/** Ctrl+G raggruppa, Ctrl+Shift+G separa, Ctrl+D duplica. */
export function bindGroupShortcuts(signal: AbortSignal) {
  window.addEventListener('keydown', e => {
    if ((e.code !== 'KeyG' && e.code !== 'KeyD') || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const el = e.target as Element | null;
    if (el?.closest?.('input, textarea, select')) return;
    const s = store.getState();
    if (e.code === 'KeyD') {
      if (e.shiftKey || !selectionIds(s).length) return;
      // anche se la copia non si può fare: Ctrl+D del browser aggiungerebbe un segnalibro
      e.preventDefault();
      duplicateSelection();
      return;
    }
    if (e.shiftKey) {
      const gid = isGroupSel(s.selectedId) ? s.selectedId : s.objects.find(o => o.id === s.selectedId)?.groupId;
      if (!gid) return;
      ungroup(gid);
    } else if (!groupSelection()) return;
    e.preventDefault();
  }, { signal });
}
