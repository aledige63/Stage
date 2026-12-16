import { describe, expect, it } from 'vitest';
import { cleanPose, posePoints } from '../engine/pose';
import { describePose } from '../engine/poseText';

describe('bacino del manichino', () => {
  it('piegato in avanti porta avanti la testa e lascia ferme le gambe', () => {
    const pts: [number, number, number][] = [[0, 1.7, 0], [0.1, 0.3, 0], [0, 0.97, 0]];
    const [head, knee, pelvis] = posePoints({ pelvisBend: 60 }, pts);
    expect(head[2]).toBeGreaterThan(0.4);
    expect(head[1]).toBeLessThan(1.4);
    // gamba: stesso punto, piedi a terra
    expect(knee[0]).toBeCloseTo(0.1, 2);
    expect(Math.abs(knee[2])).toBeLessThan(0.02);
    expect(pelvis[1]).toBeGreaterThan(0.8);
  });

  it('ruotato gira il busto, non le gambe', () => {
    const [shoulder, knee] = posePoints({ pelvisTwist: 45 }, [[0.24, 1.4, 0], [0.1, 0.3, 0]]);
    expect(shoulder[2]).toBeLessThan(-0.1);
    expect(knee[0]).toBeCloseTo(0.1, 2);
  });

  it('i valori sono puliti e nei limiti; nel testo il bacino conta come il busto', () => {
    expect(cleanPose({ pelvisBend: 200, pelvisSide: -5, pelvisTwist: 0 })).toEqual({ pelvisBend: 90, pelvisSide: -5 });
    expect(describePose({ pelvisBend: 30 })).toBe(describePose({ torsoBend: 30 }));
    expect(describePose({ pelvisBend: 30, torsoBend: 40 })).toContain('torso bent deeply forward');
    expect(describePose({ pelvisTwist: 30 })).toContain('torso twisted');
  });
});
