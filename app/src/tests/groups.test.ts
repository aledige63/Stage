import { describe, expect, it } from 'vitest';
import { addObject, removeObject, setState, store } from '../store';
import { clickObject, deleteGroup, enterObject, groupSelection, leaveGroup, selectionIds, ungroup } from '../groups';
import { moveObjects } from '../timeline';
import { openProject, projectFileOf } from '../project';

function three() {
  setState({ objects: [], groups: [], selectedId: null, selectedIds: [], pendingPoses: {} });
  addObject('cubo'); addObject('cubo'); addObject('sfera');
  return store.getState().objects.map(o => o.id);
}

describe('gruppi di oggetti', () => {
  it('Shift+clic prende più oggetti, Ctrl+G li raggruppa, un clic su un membro prende il gruppo', () => {
    const [a, b, c] = three();
    clickObject(a);
    clickObject(b, true);
    expect(selectionIds(store.getState()).sort()).toEqual([a, b].sort());
    const gid = groupSelection()!;
    let s = store.getState();
    expect(s.groups).toHaveLength(1);
    expect(s.selectedId).toBe(gid);
    expect(s.objects.filter(o => o.groupId === gid).map(o => o.id).sort()).toEqual([a, b].sort());
    // clic su un membro dall'esterno: il gruppo; poi dentro il gruppo: il membro
    clickObject(c);
    clickObject(a);
    expect(store.getState().selectedId).toBe(gid);
    enterObject(b);
    clickObject(a);
    expect(store.getState().selectedId).toBe(a);
    // Shift+clic su un membro prende tutto il gruppo
    clickObject(c);
    clickObject(a, true);
    s = store.getState();
    expect(selectionIds(s).sort()).toEqual([a, b, c].sort());
  });

  it('separa, esci dal gruppo, elimina: i gruppi con un membro solo si sciolgono', () => {
    const [a, b, c] = three();
    clickObject(a); clickObject(b, true); clickObject(c, true);
    const gid = groupSelection()!;
    leaveGroup(c);
    expect(store.getState().objects.find(o => o.id === c)!.groupId).toBeUndefined();
    removeObject(b);
    // rimasto solo a: il gruppo si scioglie
    let s = store.getState();
    expect(s.groups).toHaveLength(0);
    expect(s.objects.find(o => o.id === a)!.groupId).toBeUndefined();
    // separa
    clickObject(a); clickObject(c, true);
    const g2 = groupSelection()!;
    ungroup(g2);
    s = store.getState();
    expect(s.groups).toHaveLength(0);
    expect(selectionIds(s).sort()).toEqual([a, c].sort());
    // elimina gruppo con gli oggetti
    const g3 = groupSelection()!;
    deleteGroup(g3);
    expect(store.getState().objects.map(o => o.id)).toEqual([]);
    expect(gid).not.toBe(g3);
  });

  it('i gruppi si salvano nel progetto; voci non valide e gruppi di un solo oggetto si scartano', async () => {
    const [a, b] = three();
    clickObject(a); clickObject(b, true);
    const gid = groupSelection()!;
    moveObjects({ [a]: { pos: [1, 2, 3] }, [b]: { pos: [4, 5, 6] } });
    const d = JSON.parse(JSON.stringify(projectFileOf(store.getState())));
    expect(d.data.groups).toEqual([{ id: gid, name: 'Gruppo 1', auto: true }]);
    expect(store.getState().objects.find(o => o.id === b)!.pos).toEqual([4, 5, 6]);
    // file con un gruppo valido, uno senza membri e uno con nome mancante
    d.data.groups.push({ id: 'grp-vuoto', name: 'x' }, { id: 'grp-rotto' });
    setState({ groups: [], objects: [] });
    await openProject(new File([JSON.stringify(d)], 'p.stage.json'));
    const s = store.getState();
    expect(s.groups).toEqual([{ id: gid, name: 'Gruppo 1', auto: true }]);
    expect(s.objects.filter(o => o.groupId === gid)).toHaveLength(2);
  });
});

describe('duplica', () => {
  it('copia un oggetto accanto all\'originale, un gruppo in un gruppo nuovo, un pezzo dentro il suo gruppo', async () => {
    const { duplicateSelection } = await import('../groups');
    const { updateObject } = await import('../store');
    const [a, b] = three();
    updateObject(a, { pos: [0, 0.5, 0], scale: [0.6, 1, 1], label: 'cushion', color: 'rosso' });
    clickObject(a);
    const [c1] = duplicateSelection();
    let s = store.getState();
    const copy = s.objects.find(o => o.id === c1)!;
    expect(copy.pos[0]).toBeCloseTo(0.6, 9);
    // la copia è solo geometria: senza il nome dato, quindi niente nomi doppi nei testi
    expect(copy.label).toBeUndefined();
    expect(copy.color).toBe('rosso');
    expect(s.selectedId).toBe(c1);
    // gruppo intero: copia in un gruppo nuovo con lo stesso nome
    clickObject(a); clickObject(b, true);
    const gid = groupSelection()!;
    const before = store.getState().objects.length;
    duplicateSelection();
    s = store.getState();
    expect(s.objects.length).toBe(before + 2);
    expect(s.groups).toHaveLength(2);
    expect(s.groups[1].name).not.toBe(s.groups[0].name);
    expect(s.selectedId).toBe(s.groups[1].id);
    // un pezzo copiato da dentro il gruppo resta nel gruppo
    enterObject(a);
    const [c2] = duplicateSelection();
    s = store.getState();
    expect(s.objects.find(o => o.id === c2)!.groupId).toBe(gid);
  });
});

describe('menu del clic destro', () => {
  it('il destro su un oggetto fuori dalla selezione lo seleziona; dentro la selezione la tiene', async () => {
    const { openSceneMenu, deleteSelection } = await import('../groups');
    const [a, b, c] = three();
    clickObject(a); clickObject(b, true);
    openSceneMenu(10, 20, b);
    let s = store.getState();
    expect(selectionIds(s).sort()).toEqual([a, b].sort());
    expect(s.sceneMenu).toMatchObject({ x: 10, y: 20, objectId: b });
    openSceneMenu(10, 20, c);
    s = store.getState();
    expect(selectionIds(s)).toEqual([c]);
    // elimina la selezione multipla in un colpo
    clickObject(a); clickObject(b, true);
    deleteSelection();
    expect(store.getState().objects.map(o => o.id)).toEqual([c]);
  });
});
