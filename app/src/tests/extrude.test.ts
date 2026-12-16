import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { axisWorld, baseCell, BOX_FACES, cellAt, detachedBox, extrudeCell, faceFromNormal, localToWorld, outerCell } from '../engine/extrude';
import { addObject, objectSize, setState, store, type Vec3 } from '../store';
import { extrudeObject, removeCell, setExtrudeDepth } from '../timeline';

const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));

describe('estrusione dei blocchi', () => {
  it('una cella estrusa parte dalla faccia, con la stessa sezione', () => {
    const c = baseCell([1, 1, 1]);
    near(extrudeCell(c, { axis: 0, sign: 1 }, 0.3).min, [0.5, -0.5, -0.5]);
    near(extrudeCell(c, { axis: 0, sign: 1 }, 0.3).max, [0.8, 0.5, 0.5]);
    near(extrudeCell(c, { axis: 1, sign: -1 }, 0.2).min, [-0.5, -0.7, -0.5]);
    near(extrudeCell(c, { axis: 1, sign: -1 }, 0.2).max, [0.5, -0.5, 0.5]);
  });

  it('il blocco a sé (Ctrl+E) tocca la faccia, anche ruotato e scalato', () => {
    const pose = { pos: [1, 0.6, -2] as Vec3, rot: [10, 35, -20] as Vec3, scale: [2, 1.2, 0.5] as Vec3 };
    for (const face of BOX_FACES) {
      const p = detachedBox(pose, [1, 1, 1], baseCell([1, 1, 1]), face, 0.3);
      const i = face.axis;
      const dir = axisWorld(pose.rot, i).multiplyScalar(face.sign);
      const faceA = new THREE.Vector3(...pose.pos).addScaledVector(dir, pose.scale[i] / 2);
      const faceB = new THREE.Vector3(...p.pos).addScaledVector(dir, -p.scale[i] / 2);
      expect(faceA.distanceTo(faceB)).toBeLessThan(1e-9);
      expect(p.scale[i]).toBeCloseTo(0.3 * pose.scale[i], 9);
      for (const j of [0, 1, 2]) if (j !== i) expect(p.scale[j]).toBeCloseTo(pose.scale[j], 9);
    }
  });

  it('la faccia si riconosce dalla normale, la cella dal punto', () => {
    expect(faceFromNormal(new THREE.Vector3(0, -0.9, 0.1))).toEqual({ axis: 1, sign: -1 });
    expect(faceFromNormal(new THREE.Vector3(0.2, 0.1, 0.95))).toEqual({ axis: 2, sign: 1 });
    const a = baseCell([1, 1, 1]);
    const b = extrudeCell(a, { axis: 0, sign: 1 }, 0.5);
    // faccia superiore: sulla cella di partenza o su quella estrusa
    expect(cellAt([a, b], [0.2, 0.5, 0], { axis: 1, sign: 1 })).toBe(0);
    expect(cellAt([a, b], [0.7, 0.5, 0], { axis: 1, sign: 1 })).toBe(1);
    expect(cellAt([a, b], [1, 0.1, 0], { axis: 0, sign: 1 })).toBe(1);
    expect(outerCell([a, b], { axis: 0, sign: 1 })).toBe(1);
    expect(outerCell([a, b], { axis: 0, sign: -1 })).toBe(0);
  });

  it('E fa crescere lo stesso oggetto: resta uno solo, con il suo nome, e si estrude ancora', () => {
    setState({ objects: [], groups: [], selectedId: null, selectedIds: [], gizmo: 'translate', scaleFromSide: false });
    addObject('cubo');
    const src = store.getState().objects[0];
    setState(s => ({ objects: s.objects.map(o => ({ ...o, pos: [0, 0.5, 0] as Vec3 })) }));
    const r = extrudeObject(src.id, { axis: 0, sign: 1 }, false, 0)!;
    expect(r).toEqual({ cell: 1, depth: 0.5 });
    let s = store.getState();
    expect(s.objects).toHaveLength(1);
    expect(s.groups).toHaveLength(0);
    let o = s.objects[0];
    expect(o.name).toBe(src.name);
    expect(o.cells).toHaveLength(2);
    // l'ingombro resta centrato: l'oggetto si sposta, la forma nel mondo no
    near(o.pos, [0.25, 0.5, 0]);
    near(objectSize(o)!, [1.5, 1, 1]);
    near(localToWorld(o, o.cells![0].min), [-0.5, 0, -0.5]);
    // si tira la profondità: la faccia di partenza resta ferma
    setExtrudeDepth(o.id, 1, { axis: 0, sign: 1 }, 1);
    o = store.getState().objects[0];
    near(objectSize(o)!, [2, 1, 1]);
    near(localToWorld(o, o.cells![1].min), [0.5, 0, -0.5]);
    // estrusione verticale della parte estrusa
    extrudeObject(o.id, { axis: 1, sign: 1 }, false, 1);
    o = store.getState().objects[0];
    expect(o.cells).toHaveLength(3);
    near(objectSize(o)!, [2, 1.5, 1]);
    near(localToWorld(o, o.cells![2].min), [0.5, 1, -0.5]);
    near(localToWorld(o, o.cells![2].max), [1.5, 1.5, 0.5]);
    // Esc: la cella sparisce e la forma torna come prima
    removeCell(o.id, 2);
    near(objectSize(store.getState().objects[0])!, [2, 1, 1]);
    // Ctrl+E: un blocco nuovo, a sé, fuori da ogni gruppo
    expect(extrudeObject(o.id, { axis: 2, sign: 1 }, true, 0)).toBeNull();
    s = store.getState();
    expect(s.objects).toHaveLength(2);
    expect(s.objects[1].cells).toBeUndefined();
    expect(s.objects[1].groupId).toBeUndefined();
    expect(s.selectedId).toBe(s.objects[1].id);
    // le sfere non si estrudono
    addObject('sfera');
    expect(extrudeObject(store.getState().objects[2].id, { axis: 1, sign: 1 })).toBeNull();
    expect(store.getState().objects).toHaveLength(3);
  });

  it('su un blocco animato la forma cresce in tutta la clip', () => {
    setState({ objects: [], groups: [], selectedId: null, selectedIds: [], time: 0 });
    addObject('cubo');
    const src = store.getState().objects[0];
    const key = (id: string, time: number, x: number) => ({ id, time, easing: 'linear' as const, pos: [x, 0.5, 0] as Vec3, rot: [0, 90, 0] as Vec3, scale: [1, 1, 1] as Vec3 });
    setState(s => ({ objects: s.objects.map(o => ({ ...o, keys: [key('k1', 0, 0), key('k2', 2, 3)] })) }));
    extrudeObject(src.id, { axis: 0, sign: 1 }, false, 0);
    const o = store.getState().objects[0];
    expect(o.keys).toHaveLength(2);
    // ruotato di 90° attorno a Y: l'asse X locale punta verso -Z, il centro si sposta di 25 cm
    near(o.keys![0].pos, [0, 0.5, -0.25]);
    near(o.keys![1].pos, [3, 0.5, -0.25]);
  });
});
