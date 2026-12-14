import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CAMERA, DEFAULT_STYLE, MANNEQUIN_ID, setState, store, type ObjectGroup, type SceneObject } from '../store';
import { POSE_PRESETS } from '../engine/pose';
import { buildManifest } from '../export/manifest';
import { compilerChecks } from '../export/compilerChecks';
import { generateCompilerPrompt, generatePrompt } from '../export/prompt';
import { descriptionRefs, generateSceneDescription, composeDescription } from '../export/sceneDescription';

// Un divano fatto di tre blocchi: base (dove siede Anna), schienale e bracciolo.
const anna: SceneObject = { id: MANNEQUIN_ID, kind: 'manichino', name: 'Manichino', pos: [-0.6, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], tone: 0.6, color: 'rosso', label: 'Anna', pose: POSE_PRESETS.sitChair };
const base: SceneObject = { id: 'cubo-base', kind: 'cubo', name: 'Cubo 1', pos: [-0.6, 0.22, -0.1], rot: [0, 0, 0], scale: [1.8, 0.44, 0.8], tone: 0.6, color: 'grigio', label: 'sofa', groupId: 'grp-sofa' };
const back: SceneObject = { ...base, id: 'cubo-back', name: 'Cubo 2', label: undefined, pos: [-0.6, 0.6, -0.45], scale: [1.8, 0.4, 0.1] };
const arm: SceneObject = { ...base, id: 'cubo-arm', name: 'Cubo 3', label: undefined, pos: [0.4, 0.3, -0.1], scale: [0.2, 0.6, 0.8] };
const sofa: ObjectGroup = { id: 'grp-sofa', name: 'sofa' };

const scene = (groups: ObjectGroup[], extra: Partial<SceneObject> = {}) => setState({
  objects: [anna, base, { ...back, ...extra }, arm], groups, subjectId: MANNEQUIN_ID, style: DEFAULT_STYLE, keyframes: [], duration: 5, fps: 24, aspect: '16:9',
  camera: { ...DEFAULT_CAMERA, pos: [0, 1.4, 6], target: [0, 0.9, 0] }, handheld: { enabled: false, intensity: 0.5, frequency: 1, seed: 1 },
  lock: { enabled: false, targetId: null, offset: [0, 1.3, 0] }, projectName: 'Prova', projectId: '11111111-2222-4333-8444-555555555555',
});
const meta = { exportId: 'e', createdAt: '2026-12-14T18:00:00Z', videoTextEdited: false };

beforeEach(() => scene([sofa]));

describe('gruppi nell\'esportazione', () => {
  it('un gruppo con nome è un solo oggetto, grande quanto tutti i suoi pezzi, con la frase plurale', () => {
    const p = generateCompilerPrompt(store.getState());
    expect(p).toContain('The gray blocks represent a sofa in the final scene (about 2.0 m long, 0.80 m wide and 0.80 m tall). Replace them with the intended sofa');
    expect(p).toContain('do not reproduce the gray blocks.');
    // Anna siede sulla base: il testo dice il divano
    expect(p).toContain('sitting on the sofa');
    expect(generatePrompt(store.getState())).toContain('represent a sofa');
  });

  it('manifest: un oggetto di tipo gruppo con i pezzi, le misure e le trasformazioni', () => {
    const m = buildManifest(store.getState(), [], meta) as { extensions: Record<string, unknown> };
    const objs = m.extensions['stage.scene_objects'] as Record<string, unknown>[];
    expect(objs).toHaveLength(1);
    const g = objs[0] as { id: string; object_type: string; guide_shape: string; guide_shape_number: string; count: number; size_m: { length: number; height: number }; parts: { id: string; position_m: number[]; rotation_xyzw: number[] }[] };
    expect(g.id).toBe('grp-sofa');
    expect(g.object_type).toBe('group');
    expect(g.guide_shape).toBe('the gray blocks');
    expect(g.guide_shape_number).toBe('plural');
    expect(g.count).toBe(1);
    expect(g.size_m.length).toBeCloseTo(2.0, 6);
    expect(g.size_m.height).toBeCloseTo(0.8, 6);
    expect(g.parts.map(x => x.id)).toEqual(['cubo-base', 'cubo-back', 'cubo-arm']);
    expect(g.parts[1].position_m).toEqual([-0.6, 0.6, -0.45]);
    expect(g.parts[0].rotation_xyzw).toEqual([0, 0, 0, 1]);
    expect(m.extensions['stage.object_structure']).toMatchObject({ version: 1, nested_groups: 'not_supported' });
    expect('parts_move_during_shot' in g).toBe(false);
  });

  it('descrizione autonoma: il divano con l\'ID del gruppo, senza i blocchi', () => {
    const d = generateSceneDescription(store.getState());
    expect(descriptionRefs(d).scene_object_ids).toEqual(['grp-sofa']);
    const text = composeDescription(store.getState(), d);
    expect(text).toContain('sitting on the sofa');
  });

  it('pezzi di colori diversi: "the simple 3D blocks"', () => {
    scene([sofa], { color: 'rosso' });
    expect(generateCompilerPrompt(store.getState())).toContain('The simple 3D blocks represent a sofa');
  });

  it('gruppo con nome automatico: non è un oggetto, resta la base con il suo nome come prima', () => {
    scene([{ id: 'grp-sofa', name: 'Gruppo 1', auto: true }]);
    const p = generateCompilerPrompt(store.getState());
    expect(p).not.toContain('Gruppo');
    expect(p).toContain('represents a sofa in the final scene (about 1.8 m long');
    const m = buildManifest(store.getState(), [], meta) as { extensions: Record<string, unknown> };
    expect((m.extensions['stage.scene_objects'] as { id: string }[]).map(o => o.id)).toEqual(['cubo-base']);
    expect(m.extensions['stage.object_structure']).toBeUndefined();
  });

  it('un pezzo che si muove: avviso', () => {
    scene([sofa], { keys: [{ id: 'k1', time: 0, easing: 'linear', pos: [-0.6, 0.6, -0.45], rot: [0, 0, 0], scale: [1.8, 0.4, 0.1] }, { id: 'k2', time: 2, easing: 'linear', pos: [-0.6, 0.6, 0.45], rot: [0, 0, 0], scale: [1.8, 0.4, 0.1] }] });
    expect(compilerChecks(store.getState()).map(i => i.key)).toContain('check.groupMoves');
    // l'avviso arriva anche nel pacchetto: limitazione nella descrizione e segno sul gruppo nel manifest
    const lim = generateSceneDescription(store.getState()).limitations.find(l => l.code === 'group_part_moves');
    expect(lim).toMatchObject({ object_id: 'grp-sofa', blocking: false });
    const m = buildManifest(store.getState(), [], meta) as { extensions: Record<string, unknown> };
    expect((m.extensions['stage.scene_objects'] as Record<string, unknown>[])[0].parts_move_during_shot).toBe(true);
  });
});
