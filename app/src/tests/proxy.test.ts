import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildMannequin } from '../engine/mannequin';
import { applyPose, POSE_PRESETS, type MannequinPose } from '../engine/pose';

/** Ingombro della sagoma `part` del manichino nella posa data. */
function proxyBox(pose: MannequinPose | undefined, part = 'blocco') {
  const root = buildMannequin(new THREE.MeshBasicMaterial());
  const rig = root.children.find(c => c.userData.part === 'manichino')!;
  applyPose(rig, pose);
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(root.children.find(c => c.userData.part === part)!, true);
}

describe('sagome sostitutive del manichino', () => {
  it('in piedi il blocco resta alto 1,8 m, a terra', () => {
    const b = proxyBox(undefined);
    expect(b.min.y).toBeCloseTo(0, 6);
    expect(b.max.y).toBeCloseTo(1.8, 2);
  });

  it('sdraiato il blocco è sdraiato: basso e lungo quanto il corpo', () => {
    for (const id of ['lieBack', 'lieFront'] as const) {
      const b = proxyBox(POSE_PRESETS[id]);
      expect(b.min.y).toBeCloseTo(0, 6);
      expect(b.max.y).toBeLessThan(0.6);
      expect(b.max.z - b.min.z).toBeGreaterThan(1.4);
    }
    // su un fianco: di taglio, alto quanto le spalle
    const side = proxyBox(POSE_PRESETS.lieSide);
    expect(side.max.y).toBeLessThan(0.7);
    expect(side.max.x - side.min.x).toBeGreaterThan(1.0);
    // il cilindro allo stesso modo
    expect(proxyBox(POSE_PRESETS.lieBack, 'cilindro').max.y).toBeLessThan(0.6);
  });

  it('seduto il blocco si accorcia ma resta in piedi', () => {
    const b = proxyBox(POSE_PRESETS.sitChair);
    expect(b.max.y).toBeLessThan(1.5);
    expect(b.max.y).toBeGreaterThan(1.0);
    expect(b.max.z - b.min.z).toBeLessThan(0.5);
  });
});
