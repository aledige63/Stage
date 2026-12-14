import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { axisWorld, BOX_FACES, extrudeBox, faceFromNormal } from '../engine/extrude';
import { addObject, setState, store, type Vec3 } from '../store';
import { extrudeObject } from '../timeline';

describe('estrusione dei blocchi', () => {
  it('il nuovo blocco tocca la faccia, con la stessa sezione, anche ruotato e scalato', () => {
    const pose = { pos: [1, 0.6, -2] as Vec3, rot: [10, 35, -20] as Vec3, scale: [2, 1.2, 0.5] as Vec3 };
    const base: Vec3 = [1, 1, 1];
    for (const face of BOX_FACES) {
      const p = extrudeBox(pose, base, face, 0.3);
      const i = face.axis;
      const dir = axisWorld(pose.rot, i).multiplyScalar(face.sign);
      // centro della faccia del blocco di partenza = centro della faccia opposta del nuovo
      const faceA = new THREE.Vector3(...pose.pos).addScaledVector(dir, pose.scale[i] / 2);
      const faceB = new THREE.Vector3(...p.pos).addScaledVector(dir, -0.3 / 2);
      expect(faceA.distanceTo(faceB)).toBeLessThan(1e-9);
      expect(p.scale[i]).toBeCloseTo(0.3, 9);
      for (const j of [0, 1, 2]) if (j !== i) expect(p.scale[j]).toBe(pose.scale[j]);
      expect(p.rot).toEqual(pose.rot);
    }
  });

  it('la faccia si riconosce dalla normale', () => {
    expect(faceFromNormal(new THREE.Vector3(0, -0.9, 0.1))).toEqual({ axis: 1, sign: -1 });
    expect(faceFromNormal(new THREE.Vector3(0.2, 0.1, 0.95))).toEqual({ axis: 2, sign: 1 });
  });

  it('estrudere aggiunge un blocco selezionato, con colore e ruolo, pronto da tirare da un lato', () => {
    setState({ objects: [], groups: [], selectedId: null, selectedIds: [], gizmo: 'translate', scaleFromSide: false });
    addObject('cubo');
    const src = store.getState().objects[0];
    setState(s => ({ objects: s.objects.map(o => ({ ...o, pos: [0, 0.5, 0] as Vec3, color: 'rosso' as const, role: 'helper' as const })) }));
    extrudeObject(src.id, { axis: 0, sign: 1 });
    const s = store.getState();
    expect(s.objects).toHaveLength(2);
    const added = s.objects[1];
    expect(added.kind).toBe('cubo');
    expect(added.pos[0]).toBeCloseTo(0.75, 9);
    expect(added.scale[0]).toBeCloseTo(0.5, 9);
    expect(added.color).toBe('rosso');
    expect(added.role).toBe('helper');
    expect(s.selectedId).toBe(added.id);
    expect(s.gizmo).toBe('scale');
    expect(s.scaleFromSide).toBe(true);
    // il pezzo entra in un gruppo nuovo insieme al blocco di partenza
    expect(s.groups).toHaveLength(1);
    expect(s.objects.every(o => o.groupId === s.groups[0].id)).toBe(true);
    // estrudendo dal pezzo nuovo si resta nello stesso gruppo
    extrudeObject(added.id, { axis: 1, sign: 1 });
    expect(store.getState().groups).toHaveLength(1);
    expect(store.getState().objects.filter(o => o.groupId === s.groups[0].id)).toHaveLength(3);
    // con Shift (staccato) il pezzo resta fuori dal gruppo
    extrudeObject(added.id, { axis: 2, sign: 1 }, true);
    expect(store.getState().objects[3].groupId).toBeUndefined();
    // le sfere non si estrudono
    addObject('sfera');
    const sphere = store.getState().objects[4];
    extrudeObject(sphere.id, { axis: 1, sign: 1 });
    expect(store.getState().objects).toHaveLength(5);
  });
});
