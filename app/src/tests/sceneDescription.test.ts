import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CAMERA, DEFAULT_STYLE, MANNEQUIN_ID, setState, store, type SceneObject } from '../store';
import { POSE_PRESETS } from '../engine/pose';
import { generateCompilerPrompt } from '../export/prompt';
import { composeDescription, descriptionOverLimits, descriptionRefs, generateSceneDescription } from '../export/sceneDescription';

const red: SceneObject = { id: MANNEQUIN_ID, kind: 'manichino', name: 'Manichino', pos: [-0.7, 0, 0], rot: [0, 25, 0], scale: [1, 1, 1], tone: 0.6, color: 'rosso', label: 'Anna', pose: POSE_PRESETS.sitChair };
const blue: SceneObject = { ...red, id: 'manichino-b', color: 'blu', pos: [0.9, 0, 0.3], rot: [0, -20, 0], label: 'Marco', pose: undefined };
const sofa: SceneObject = { id: 'cubo-s', kind: 'cubo', name: 'Cubo 1', pos: [-0.7, 0.22, -0.1], rot: [0, 0, 0], scale: [1.8, 0.44, 0.8], tone: 0.6, color: 'bianco', label: 'sofa' };
const cam = { ...DEFAULT_CAMERA, pos: [0.1, 1.25, 4.1] as [number, number, number], target: [0.05, 0.85, 0] as [number, number, number], focal: 35 };

beforeEach(() => {
  setState({
    objects: [red, blue, sofa], subjectId: MANNEQUIN_ID, style: DEFAULT_STYLE, keyframes: [], duration: 5, fps: 24, aspect: '16:9',
    camera: cam, handheld: { enabled: false, intensity: 0.5, frequency: 1, seed: 1 },
    lock: { enabled: false, targetId: null, offset: [0, 1.3, 0] }, projectName: 'Prova', projectId: '11111111-2222-4333-8444-555555555555',
  });
});

const walking = (): SceneObject => ({ ...blue, keys: [
  { id: 'k1', time: 0, pos: [2.5, 0, 0.3], rot: [0, -90, 0], scale: [1, 1, 1], easing: 'linear' },
  { id: 'k2', time: 1, pos: [2.5, 0, 0.3], rot: [0, -90, 0], scale: [1, 1, 1], easing: 'inout' },
  { id: 'k3', time: 3.5, pos: [0.9, 0, 0.3], rot: [0, -20, 0], scale: [1, 1, 1], easing: 'linear' },
] });
const dolly = () => [
  { time: 0, camera: cam, easing: 'inout' },
  { time: 3, camera: { ...cam, pos: [0.1, 1.25, 3.2] }, easing: 'linear' },
] as never;

/** Righe del testo composto, ognuna con le sezioni delle parti che la compongono. */
function lines(d: ReturnType<typeof generateSceneDescription>) {
  const out: { text: string; sections: Set<string> }[] = [{ text: '', sections: new Set() }];
  for (const p of d.parts) {
    const t = p.kind === 'text' ? p.text : p.kind === 'figure' ? `<${p.figure_id}>` : p.text_en;
    const chunks = t.split('\n');
    chunks.forEach((c, i) => {
      if (i) out.push({ text: '', sections: new Set() });
      const cur = out[out.length - 1];
      cur.text += c;
      if (c || i < chunks.length - 1 || p.kind !== 'text') cur.sections.add(p.section);
    });
  }
  return out.filter(l => l.text);
}

describe('descrizione autonoma della scena', () => {
  it('scena statica 1B: completa, autonoma, con riferimenti per ID', () => {
    const s = store.getState();
    const d = generateSceneDescription(s);
    expect(d).toMatchObject({ format: 'stage-scene-description', schema_version: 1, language: 'English', duration_s: 5, includes_camera: true, completeness: 'complete', limitations: [] });
    const text = composeDescription(s, d);
    expect(text).toContain('Anna keeps a static pose for the whole shot: seated upright');
    expect(text).toContain('sitting on the sofa');
    expect(text).toContain('Marco keeps a static pose');
    expect(text).toContain('The camera remains stationary for the whole shot.');
    expect(text).toContain('35mm lens');
    // niente sagome, colori, griglia o rimandi ai media
    expect(text).not.toMatch(/mannequin|\bred\b|\bblue\b|white|grid|reference|video|image|block/i);
    // riferimenti strutturati, nessun nome dentro le parti di testo
    expect(descriptionRefs(d)).toEqual({ figure_ids: [MANNEQUIN_ID, 'manichino-b'], scene_object_ids: ['cubo-s'] });
    expect(d.parts.filter(p => p.kind === 'text').map(p => (p as { text: string }).text).join('')).not.toMatch(/Anna|Marco|sofa/);
    expect(d.parts.find(p => p.kind === 'scene_object')).toMatchObject({ object_id: 'cubo-s', text_en: 'the sofa' });
  });

  it('ogni frase appartiene a una sola sezione; senza camera resta un testo leggibile', () => {
    setState({ objects: [red, walking(), sofa], keyframes: dolly() });
    const s = store.getState();
    const d = generateSceneDescription(s);
    for (const l of lines(d)) expect(l.sections.size).toBe(1);
    const noCam = composeDescription(s, d, ['camera']);
    expect(noCam).not.toMatch(/\bcamera (dollies|remains)|Final framing/);
    expect(noCam).toContain('Marco moves toward Anna, about 1.6 m to the left');
    // l'entrata in campo nasce dal movimento di Marco: resta nelle azioni
    expect(noCam).toContain('Marco begins entering the frame from the right');
    expect(noCam.split('\n').every(l => /[.]$/.test(l))).toBe(true);
  });

  it('scena con movimento: inizio, sviluppo e arresto con i tempi; limite dichiarato', () => {
    setState({ objects: [red, walking(), sofa], keyframes: dolly() });
    const s = store.getState();
    const d = generateSceneDescription(s);
    const text = composeDescription(s, d);
    expect(text).toContain('At the opening, Marco is outside the frame.');
    expect(text).toContain('From 0.0s to 1.0s, Marco stays out of frame.');
    expect(text).toMatch(/From 1\.0s to 3\.5s, Marco moves toward Anna, about 1\.6 m to the left \(as seen in the opening frame, about 0\.6 m\/s\), with a smooth ease-in and ease-out, turning about 70 degrees to their own left\./);
    expect(text).toContain('From 3.5s to 5.0s, Marco stays still.');
    // la camera mira al centro della scena, non ad Anna: il movimento non le viene attribuito
    expect(text).toContain('From 0.0s to 3.0s, the camera dollies in toward the center of the frame');
    expect(text).not.toContain('dollies in toward Anna');
    // stesso criterio nel testo Compiler della guida video
    expect(generateCompilerPrompt(s)).toContain('the camera dollies in toward the center of the frame');
    expect(text).toContain('Marco begins entering the frame from the right');
    expect(text).toContain('Final framing:');
    expect(text).not.toMatch(/reference|trajectory|mannequin/i);
    // chi si sposta non "tiene una posa ferma"
    expect(text).toContain('Marco is standing upright');
    expect(d.completeness).toBe('approximate');
    expect(d.limitations).toEqual([
      expect.objectContaining({ code: 'frame_change_depends_on_camera', section: 'action', blocking: false, figure_id: 'manichino-b' }),
      expect.objectContaining({ code: 'camera_subject_relation_approximate', section: 'camera', blocking: false, figure_id: 'manichino-b' }),
    ]);
  });

  it('figura in movimento con camera ferma: completa, senza "as seen in the opening frame"', () => {
    setState({ objects: [red, walking(), sofa] });
    const s = store.getState();
    const d = generateSceneDescription(s);
    expect(d.completeness).toBe('complete');
    expect(composeDescription(s, d)).toContain('Marco moves toward Anna, about 1.6 m to the left (about 0.6 m/s)');
  });

  it('limitazioni: appoggio senza nome (non bloccante), sagome nascoste (bloccante)', () => {
    setState({ objects: [red, blue, { ...sofa, label: '' }] });
    let s = store.getState();
    let d = generateSceneDescription(s);
    expect(d.completeness).toBe('approximate');
    expect(d.limitations[0]).toMatchObject({ code: 'support_not_described', blocking: false, figure_id: MANNEQUIN_ID });
    expect(composeDescription(s, d)).not.toContain('sitting on');

    setState({ objects: [red, blue, sofa], style: { ...DEFAULT_STYLE, subject: 'nessuno' } });
    s = store.getState();
    d = generateSceneDescription(s);
    expect(d.completeness).toBe('incomplete');
    expect(d.limitations.some(l => l.code === 'figure_not_exported' && l.blocking)).toBe(true);
  });

  it('dolly attribuito al soggetto solo se la camera lo mira davvero', () => {
    const aimAnna = { ...cam, target: [-0.7, 0.8, 0] as [number, number, number] };
    setState({ keyframes: [
      { id: 'a', time: 0, camera: aimAnna, easing: 'inout', path: 'arc' },
      { id: 'b', time: 3, camera: { ...aimAnna, pos: [-0.5, 1.25, 3.0] }, easing: 'linear', path: 'arc' },
    ] as never });
    const s = store.getState();
    expect(composeDescription(s, generateSceneDescription(s))).toContain('the camera dollies in toward Anna');
  });

  it('figura tagliata da un bordo laterale: "partially visible", niente "full shot"', () => {
    setState({ objects: [red, { ...blue, pos: [2.05, 0, 0.6] }, sofa] });
    const s = store.getState();
    const text = composeDescription(s, generateSceneDescription(s));
    expect(text).toContain('At the opening, Marco is partially visible at the right edge of the frame');
    expect(text).toContain('partial view of Marco at the right edge of the frame');
    expect(text).not.toContain('full shot of Marco');
  });

  it('entrata in campo dovuta solo alla camera: sezione camera', () => {
    setState({ keyframes: [
      { id: 'a', time: 0, camera: { ...cam, target: [-3, 0.85, 0] }, easing: 'inout', path: 'pan' },
      { id: 'b', time: 3, camera: cam, easing: 'linear', path: 'pan' },
    ] as never });
    const s = store.getState();
    const d = generateSceneDescription(s);
    const line = lines(d).find(l => l.text.includes('entering the frame'));
    expect(line?.sections).toEqual(new Set(['camera']));
  });

  it('limiti concordati rispettati dalla scena di prova', () => {
    const s = store.getState();
    expect(descriptionOverLimits(s, generateSceneDescription(s))).toEqual([]);
  });
  it('dopo l\'uscita di campo resta fuori campo, non "fermo"', () => {
    const k = (id: string, time: number, x: number, ry: number) => ({ id, time, pos: [x, 0, 0.6] as [number, number, number], rot: [0, ry, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number], easing: 'linear' as const, pose: {} });
    const going: SceneObject = { ...red, pos: [0, 0, 0.6], rot: [0, 0, 0], pose: {}, keys: [k('a0', 0, 0, 0), k('a1', 1, 0, 0), k('a2', 1.5, 0, -90), k('a3', 4.2, -3.8, -90)] };
    setState({ objects: [going, { ...sofa, pos: [0, 0.22, -0.1] }], camera: { ...cam, pos: [2.3, 1.25, 3.9], target: [0, 0.85, 0] } });
    const s = store.getState();
    const c = generateCompilerPrompt(s);
    expect(c).toContain('leaves the frame on the left');
    expect(c).toContain('From 4.2s onward, the character mapped to the red mannequin named "Anna" remains out of frame.');
    expect(c).not.toContain('remains stationary in the scene');
    const d = composeDescription(s, generateSceneDescription(s));
    expect(d).toContain('From 4.2s to 5.0s, Anna stays out of frame.');
    // chi si ferma in campo resta "fermo"
    setState({ objects: [{ ...going, keys: [k('a0', 0, 0, 0), k('a3', 2, -1, -90)] }] });
    expect(generateCompilerPrompt(store.getState())).toContain('remains stationary in the scene');
  });

  it('prima di entrare in campo è fuori campo, non "fermo"', () => {
    const k = (id: string, time: number, x: number) => ({ id, time, pos: [x, 0, 0.6] as [number, number, number], rot: [0, 90, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number], easing: 'linear' as const, pose: {} });
    const coming: SceneObject = { ...red, pos: [-4.5, 0, 0.6], rot: [0, 90, 0], pose: {}, keys: [k('a0', 0, -4.5), k('a1', 1.5, -4.5), k('a2', 4, 0)] };
    setState({ objects: [coming, { ...sofa, pos: [0, 0.22, -0.1] }], camera: { ...cam, pos: [2.3, 1.25, 3.9], target: [0, 0.85, 0] } });
    const s = store.getState();
    const d = composeDescription(s, generateSceneDescription(s));
    expect(d).toContain('From 0.0s to 1.5s, Anna stays out of frame.');
    expect(d).toContain('begins entering the frame from the left');
    expect(d).toContain('From 4.0s to 5.0s, Anna stays still.');
  });
});
