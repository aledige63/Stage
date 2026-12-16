import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PHOTO_ALIGN, store, type Aspect, type CameraState, type Vec3 } from '../store';
import { applyToCamera, aspectValue } from '../engine/cameraOps';
import { clampVisible, frameToPhoto, photoToFrame, solvePhotoMatch, toVisible, visibleWindow, type PhotoLine, type PhotoPoint } from '../engine/photoMatch';

/** "Scatta" una foto con una camera nota: dove cadono i punti del mondo sulla foto. */
function shooter(c: CameraState, aspect: Aspect, photoAspect: number) {
  const fa = aspectValue(aspect);
  const cam = new THREE.PerspectiveCamera(40, fa, 0.05, 300);
  applyToCamera(cam, c, fa);
  cam.updateMatrixWorld();
  return (p: Vec3): PhotoPoint => {
    const q = new THREE.Vector3(...p).project(cam);
    return frameToPhoto([q.x, q.y / fa], photoAspect, fa);
  };
}

/** Linee del pavimento: due lungo X, due lungo Z, origine e un segmento di 2 m lungo X. */
function floorInput(c: CameraState, aspect: Aspect = '16:9', photoAspect = 16 / 9) {
  const shot = shooter(c, aspect, photoAspect);
  const line = (a: Vec3, b: Vec3): PhotoLine => [shot(a), shot(b)];
  return {
    photoAspect,
    aspect,
    lines: [
      line([-1, 0, 0], [1, 0, 0]), line([-1, 0, -2], [1, 0, -2]),
      line([-1, 0, 0], [-1, 0, -2]), line([1, 0, 0], [1, 0, -2]),
    ] as [PhotoLine, PhotoLine, PhotoLine, PhotoLine],
    origin: shot([0, 0, 0]),
    scale: { kind: 'distance' as const, a: shot([-1, 0, -1]), b: shot([1, 0, -1]), meters: 2 },
  };
}

const close = (a: Vec3, b: Vec3, eps = 1e-3) => a.every((v, i) => Math.abs(v - b[i]) < eps);

describe('camera dalla foto (linee di fuga)', () => {
  it('coordinate foto ↔ fotogramma, con ritaglio della foto più larga o più alta', () => {
    for (const pa of [16 / 9, 4 / 3, 3 / 2, 21 / 9, 9 / 16]) {
      const p: PhotoPoint = [0.3, 0.7];
      const back = frameToPhoto(photoToFrame(p, pa, 16 / 9), pa, 16 / 9);
      expect(back[0]).toBeCloseTo(0.3, 9);
      expect(back[1]).toBeCloseTo(0.7, 9);
    }
    // centro della foto = centro del fotogramma
    expect(photoToFrame([0.5, 0.5], 4 / 3, 16 / 9)).toEqual([0, -0]);
  });

  it('ritrova posizione, focale e inclinazione di una camera nota', () => {
    const cams: CameraState[] = [
      { pos: [0.4, 1.5, 4], target: [0, 0.9, 0], roll: 0, focal: 35 },
      { pos: [-1.5, 1.2, 3.2], target: [0.3, 0.6, -1], roll: 0, focal: 24 },
      { pos: [1, 2.2, 5], target: [-0.5, 0.2, -1], roll: 4, focal: 50 },
    ];
    for (const c of cams) {
      const r = solvePhotoMatch(floorInput(c));
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.focal).toBeCloseTo(c.focal, 3);
      expect(close(r.camera.pos, c.pos)).toBe(true);
      expect(r.camera.roll).toBeCloseTo(c.roll, 2);
      // stessa direzione di sguardo
      const d = (k: CameraState) => new THREE.Vector3(...k.target).sub(new THREE.Vector3(...k.pos)).normalize();
      expect(d(r.camera).angleTo(d(c))).toBeLessThan(1e-4);
    }
  });

  it('con una foto 4:3 ritagliata nel 16:9 e con l\'altezza della camera come scala', () => {
    const c: CameraState = { pos: [0.6, 1.4, 3.5], target: [0, 0.8, 0], roll: 0, focal: 28 };
    const input = floorInput(c, '16:9', 4 / 3);
    const r = solvePhotoMatch({ ...input, scale: { kind: 'height', meters: 1.4 } });
    expect(r.ok && r.focal).toBeCloseTo(28, 3);
    expect(r.ok && close(r.camera.pos, c.pos)).toBe(true);
  });

  it('formato verticale 9:16', () => {
    const c: CameraState = { pos: [0.2, 1.6, 3], target: [0, 1, 0], roll: 0, focal: 30 };
    const r = solvePhotoMatch(floorInput(c, '9:16', 9 / 16));
    expect(r.ok && r.focal).toBeCloseTo(30, 3);
    expect(r.ok && close(r.camera.pos, c.pos)).toBe(true);
  });

  it('le due coppie di linee possono essere date in qualunque ordine', () => {
    const c: CameraState = { pos: [-1, 1.5, 4], target: [0.5, 0.7, 0], roll: 0, focal: 35 };
    const input = floorInput(c);
    const [a, b, cc, d] = input.lines;
    const r = solvePhotoMatch({ ...input, lines: [cc, d, a, b] });
    expect(r.ok && close(r.camera.pos, c.pos)).toBe(true);
  });

  it('errori: linee parallele, direzioni non perpendicolari, origine sopra l\'orizzonte', () => {
    const c: CameraState = { pos: [0.4, 1.5, 4], target: [0, 0.9, 0], roll: 0, focal: 35 };
    const input = floorInput(c);
    const flat: PhotoLine = [[0.1, 0.5], [0.9, 0.5]];
    const flat2: PhotoLine = [[0.1, 0.6], [0.9, 0.6]];
    expect(solvePhotoMatch({ ...input, lines: [flat, flat2, input.lines[2], input.lines[3]] })).toEqual({ ok: false, error: 'parallel' });
    // due coppie che fuggono dalla stessa parte: non possono essere perpendicolari
    const same = solvePhotoMatch({ ...input, lines: [input.lines[0], input.lines[1], input.lines[0], input.lines[1]] });
    expect(same.ok).toBe(false);
    expect(solvePhotoMatch({ ...input, origin: [0.5, 0.05] })).toEqual({ ok: false, error: 'originAboveHorizon' });
  });
});

describe('foto dell\'ambiente nel progetto', () => {
  const photo = {
    id: 'p1', fileName: 'salotto.jpg', data: 'data:image/jpeg;base64,AAAA', width: 1600, height: 1200, show: true, opacity: 0.6,
    align: DEFAULT_PHOTO_ALIGN,
  };

  it('si salva e si riapre con il progetto; un allineamento rotto è rifiutato', async () => {
    const { projectFileOf, validate } = await import('../project');
    const file = JSON.parse(JSON.stringify(projectFileOf({ ...store.getState(), photo })));
    expect(validate(file).photo).toEqual(photo);
    const bad = { ...file, data: { ...file.data, photo: { ...photo, align: { ...photo.align, lines: [] } } } };
    expect(() => validate(bad)).toThrow();
  });

  it('il progetto allegato al pacchetto non porta la foto né il nome del file, solo ID e allineamento', async () => {
    const { packageProjectFile } = await import('../export/package');
    const p = packageProjectFile({ ...store.getState(), photo }).data.photo;
    expect(p?.data).toBe('');
    expect(p?.align).toEqual(photo.align);
    expect(p?.fileName).toBe('');
    expect(p?.id).toBe('p1');
  });

  it('il progetto allegato al pacchetto non porta la scena Blender né il nome del suo file', async () => {
    const { packageProjectFile } = await import('../export/package');
    const blenderScene = { id: 's1', fileName: 'salotto.glb', glb: 'Z2xURgI=', bytes: 5, offset: [1, 0, 2] as [number, number, number], yaw: 30 };
    const b = packageProjectFile({ ...store.getState(), blenderScene }).data.blenderScene;
    expect(b).toEqual({ ...blenderScene, glb: '', fileName: '' });
  });

  it('le linee di partenza danno già una camera valida', () => {
    const r = solvePhotoMatch({
      photoAspect: 4 / 3, aspect: '16:9', lines: DEFAULT_PHOTO_ALIGN.lines, origin: DEFAULT_PHOTO_ALIGN.origin,
      scale: { kind: 'distance', a: DEFAULT_PHOTO_ALIGN.ref[0], b: DEFAULT_PHOTO_ALIGN.ref[1], meters: 1 },
    });
    expect(r.ok).toBe(true);
  });
});

describe('camera dalla foto con un solo punto di fuga (foto frontale)', () => {
  function frontal(c: CameraState, rect: [Vec3, Vec3, Vec3, Vec3], aspect: Aspect = '16:9', photoAspect = 16 / 9) {
    const shot = shooter(c, aspect, photoAspect);
    const line = (a: Vec3, b: Vec3): PhotoLine => [shot(a), shot(b)];
    return {
      photoAspect,
      aspect,
      mode: '1vp' as const,
      lines: [
        line([-1, 0, 1], [-1, 0, -3]), line([1, 0, 1], [1, 0, -3]),
        line([-1.5, 0, 0], [1.5, 0, 0]), line([-1.5, 0, 0], [1.5, 0, 0]),
      ] as [PhotoLine, PhotoLine, PhotoLine, PhotoLine],
      origin: shot([0, 0, 0]),
      scale: { kind: 'distance' as const, a: shot([-1, 0, -1]), b: shot([1, 0, -1]), meters: 2 },
      rect: rect.map(shot) as [PhotoPoint, PhotoPoint, PhotoPoint, PhotoPoint],
    };
  }
  const square: [Vec3, Vec3, Vec3, Vec3] = [[-0.5, 0, -1], [0.5, 0, -1], [0.5, 0, -2], [-0.5, 0, -2]];
  const wide: [Vec3, Vec3, Vec3, Vec3] = [[-1, 0, -0.5], [1, 0, -0.5], [1, 0, -1.5], [-1, 0, -1.5]];
  const dirOf = (k: CameraState) => new THREE.Vector3(...k.target).sub(new THREE.Vector3(...k.pos)).normalize();

  it('focale dal quadrato di una piastrella, camera dritta o un po\' girata, con roll', () => {
    const cams: CameraState[] = [
      { pos: [0, 1.4, 4], target: [0, 0.9, 0], roll: 0, focal: 28 },
      { pos: [0.5, 1.6, 4.5], target: [0.2, 0.8, 0], roll: 1.5, focal: 40 },
      { pos: [-0.4, 1.2, 3.5], target: [-0.9, 0.7, 0], roll: 0, focal: 20 },
    ];
    for (const c of cams) {
      const { rect, ...input } = frontal(c, square);
      const r = solvePhotoMatch({ ...input, focal: { kind: 'rect', corners: rect, ratio: 1 } });
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.focal).toBeCloseTo(c.focal, 2);
      expect(close(r.camera.pos, c.pos)).toBe(true);
      expect(r.camera.roll).toBeCloseTo(c.roll, 2);
      expect(dirOf(r.camera).angleTo(dirOf(c))).toBeLessThan(1e-4);
    }
  });

  it('rettangolo non quadrato (2 × 1 m) e focale data a mano', () => {
    const c: CameraState = { pos: [0.3, 1.5, 4], target: [0, 0.8, 0], roll: 0, focal: 32 };
    const { rect, ...input } = frontal(c, wide);
    const r = solvePhotoMatch({ ...input, focal: { kind: 'rect', corners: rect, ratio: 2 } });
    expect(r.ok && r.focal).toBeCloseTo(32, 2);
    const m = solvePhotoMatch({ ...input, focal: { kind: 'manual', mm: 32 } });
    expect(m.ok && close(m.camera.pos, c.pos)).toBe(true);
  });

  it('il metodo a due punti di fuga su una foto frontale dice che le linee sono parallele', () => {
    const c: CameraState = { pos: [0, 1.4, 4], target: [0, 0.9, 0], roll: 0, focal: 28 };
    const { rect: _r, mode: _m, ...input } = frontal(c, square);
    expect(solvePhotoMatch(input)).toEqual({ ok: false, error: 'parallel' });
  });

  it('rettangolo sopra l\'orizzonte o con proporzioni impossibili', () => {
    const c: CameraState = { pos: [0, 1.4, 4], target: [0, 0.9, 0], roll: 0, focal: 28 };
    const { rect, ...input } = frontal(c, square);
    const up: [PhotoPoint, PhotoPoint, PhotoPoint, PhotoPoint] = [[0.4, 0.05], [0.6, 0.05], [0.6, 0.1], [0.4, 0.1]];
    expect(solvePhotoMatch({ ...input, focal: { kind: 'rect', corners: up, ratio: 1 } })).toEqual({ ok: false, error: 'rectAboveHorizon' });
    expect(solvePhotoMatch({ ...input, focal: { kind: 'rect', corners: rect, ratio: 1000 } })).toEqual({ ok: false, error: 'rectNoFocal' });
  });
});

describe('luce dall\'ombra', () => {
  it('ritrova azimut ed elevazione del sole da base, cima e punta dell\'ombra', async () => {
    const { lightFromShadow, lightVector } = await import('../engine/photoMatch');
    const c: CameraState = { pos: [0.5, 1.5, 4], target: [0, 0.8, 0], roll: 0, focal: 30 };
    for (const light of [{ azimuth: 40, elevation: 50 }, { azimuth: 250, elevation: 30 }, { azimuth: 120, elevation: 65 }]) {
      const shot = shooter(c, '16:9', 16 / 9);
      const B: Vec3 = [0.8, 0, -1];
      const T: Vec3 = [0.8, 1.2, -1];
      const L = lightVector(light);
      const k = T[1] / L[1];
      const S: Vec3 = [T[0] - L[0] * k, 0, T[2] - L[2] * k];
      const r = lightFromShadow(c, '16:9', 16 / 9, shot(B), shot(T), shot(S));
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.light.azimuth).toBeCloseTo(light.azimuth, 2);
      expect(r.light.elevation).toBeCloseTo(light.elevation, 2);
      expect(r.height).toBeCloseTo(1.2, 3);
    }
  });
});

describe('parte visibile di una foto non 16:9', () => {
  const fa = 16 / 9;
  it('una foto più alta perde una fascia sopra e sotto; le maniglie di partenza vi rientrano', () => {
    const pa = 2000 / 1400;
    const { u, v } = visibleWindow(pa, fa);
    expect(u).toEqual([0, 1]);
    expect(v[0]).toBeCloseTo(0.0982, 3);
    expect(v[1]).toBeCloseTo(0.9018, 3);
    // la maniglia a 0,95 della foto intera cade fuori dal fotogramma; portata nella parte visibile ci rientra
    expect(Math.abs(photoToFrame([0.12, 0.95], pa, fa)[1])).toBeGreaterThan(1 / fa);
    const q = photoToFrame(toVisible([0.12, 0.95], pa, fa), pa, fa);
    expect(Math.abs(q[1])).toBeLessThanOrEqual(1 / fa);
    expect(clampVisible([0.5, 0.99], pa, fa)[1]).toBeCloseTo(v[1], 6);
  });
  it('una foto più larga perde una fascia a ogni lato; una foto 16:9 si vede tutta', () => {
    const { u, v } = visibleWindow(21 / 9, fa);
    expect(v).toEqual([0, 1]);
    expect(u[0]).toBeGreaterThan(0.1);
    expect(toVisible([0.5, 0.5], 21 / 9, fa)).toEqual([0.5, 0.5]);
    expect(visibleWindow(fa, fa)).toEqual({ u: [0, 1], v: [0, 1] });
  });
});
