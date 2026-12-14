import { describe, expect, it } from 'vitest';
import { addObject, setState, store, type Keyframe, type ObjectKey } from '../store';
import { deleteKeys, keyTimes, selectedKeyIds, selectSingleKey, shiftKeys, toggleKeySelection } from '../timeline';

const cam = { pos: [0, 1.5, 4] as [number, number, number], target: [0, 1, 0] as [number, number, number], roll: 0, focal: 35 };
const key = (id: string, time: number): Keyframe => ({ id, time, camera: cam, easing: 'inout', path: 'auto' } as unknown as Keyframe);

function setup() {
  setState({ objects: [], keyframes: [], selectedKey: null, selectedObjKey: null, selectedKeys: [], duration: 5, fps: 24, time: 0 });
  addObject('cubo');
  const o = store.getState().objects[0];
  const oKeys = [{ id: 'o1', time: 1, pos: [0, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1], easing: 'inout' }, { id: 'o2', time: 3, pos: [1, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1], easing: 'inout' }] as unknown as ObjectKey[];
  setState(s => ({ keyframes: [key('c1', 0), key('c2', 2), key('c3', 4)], objects: s.objects.map(x => x.id === o.id ? { ...x, keys: oKeys } : x) }));
  return o.id;
}

describe('più keyframe selezionati insieme', () => {
  it('Shift+clic aggiunge e toglie, anche tra camera e oggetti; un clic singolo torna a uno solo', () => {
    setup();
    selectSingleKey('c2');
    toggleKeySelection('o1');
    toggleKeySelection('c3');
    expect(selectedKeyIds(store.getState()).sort()).toEqual(['c2', 'c3', 'o1']);
    toggleKeySelection('c3');
    expect(selectedKeyIds(store.getState()).sort()).toEqual(['c2', 'o1']);
    // una selezione singola fatta altrove scioglie il gruppo
    setState({ selectedKey: 'c1', selectedObjKey: null });
    expect(selectedKeyIds(store.getState())).toEqual(['c1']);
    selectSingleKey('o2');
    expect(selectedKeyIds(store.getState())).toEqual(['o2']);
  });

  it('il gruppo si sposta dello stesso tempo, a passi di fotogramma, fermandosi ai bordi', () => {
    setup();
    const start = keyTimes(store.getState(), ['c2', 'o1']);
    shiftKeys(start, 0.51);
    let s = store.getState();
    expect(s.keyframes.find(k => k.id === 'c2')!.time).toBeCloseTo(2.5, 9);
    expect(s.objects[0].keys!.find(k => k.id === 'o1')!.time).toBeCloseTo(1.5, 9);
    // verso sinistra il gruppo si ferma quando o1 arriva a 0, senza schiacciarsi
    shiftKeys(start, -3);
    s = store.getState();
    expect(s.objects[0].keys!.find(k => k.id === 'o1')!.time).toBe(0);
    expect(s.keyframes.find(k => k.id === 'c2')!.time).toBeCloseTo(1, 9);
    // l'ordine dei keyframe resta coerente con i tempi
    const times = s.keyframes.map(k => k.time);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('Canc elimina tutto il gruppo; un oggetto senza più keyframe resta dov\'era', () => {
    const id = setup();
    deleteKeys(['c1', 'o1', 'o2']);
    const s = store.getState();
    expect(s.keyframes.map(k => k.id)).toEqual(['c2', 'c3']);
    const o = s.objects.find(x => x.id === id)!;
    expect(o.keys).toBeUndefined();
    expect(selectedKeyIds(s)).toEqual([]);
  });
});
