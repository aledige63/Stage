import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CAMERA, DEFAULT_STYLE, MANNEQUIN_ID, setState, store, type ObjectKey, type SceneObject } from '../store';
import { POSE_PRESETS } from '../engine/pose';
import { bodyPoseAt, bodyWorld, currentPose, hasPoseAnimation, objectAt } from '../engine/subjectMotion';
import { postureChange } from '../engine/poseText';
import { generateCompilerPrompt, generatePrompt } from '../export/prompt';
import { composeDescription, generateSceneDescription } from '../export/sceneDescription';
import { figureState } from '../export/compilerData';
import { migrateObjects } from '../project';
import { seek, setObjectKey } from '../timeline';

const sit = POSE_PRESETS.sitChair;
const key = (id: string, time: number, x: number, ry: number, easing: ObjectKey['easing'], pose?: ObjectKey['pose']): ObjectKey =>
  ({ id, time, pos: [x, 0, 0], rot: [0, ry, 0], scale: [1, 1, 1], easing, ...(pose ? { pose } : {}) });

// Anna seduta sul divano si alza (3→4 s) e va verso Marco, che è già in scena
const anna: SceneObject = {
  id: MANNEQUIN_ID, kind: 'manichino', name: 'Manichino', pos: [-0.7, 0, 0], rot: [0, 25, 0], scale: [1, 1, 1], tone: 0.6, color: 'rosso', label: 'Anna', pose: sit,
  keys: [key('a0', 0, -0.7, 25, 'linear', sit), key('a1', 3, -0.7, 25, 'inout', sit), key('a2', 4, -0.5, 40, 'inout', {}), key('a3', 6, 0.3, 90, 'linear', {})],
};
const marco: SceneObject = { id: 'manichino-m', kind: 'manichino', name: 'Manichino 2', pos: [1.1, 0, 0], rot: [0, -90, 0], scale: [1, 1, 1], tone: 0.6, color: 'blu', label: 'Marco' };
const sofa: SceneObject = { id: 'cubo-s', kind: 'cubo', name: 'Cubo 1', pos: [-0.7, 0.22, -0.1], rot: [0, 0, 0], scale: [1.8, 0.44, 0.8], tone: 0.6, color: 'bianco', label: 'sofa' };
const cam = { ...DEFAULT_CAMERA, pos: [0.2, 1.5, 6] as [number, number, number], target: [0.2, 0.9, 0] as [number, number, number], focal: 35 };

beforeEach(() => {
  setState({
    objects: [anna, marco, sofa], subjectId: MANNEQUIN_ID, style: DEFAULT_STYLE, keyframes: [], duration: 8, fps: 24, aspect: '16:9', time: 0,
    camera: cam, pendingPoses: {}, handheld: { enabled: false, intensity: 0.5, frequency: 1, seed: 1 },
    lock: { enabled: false, targetId: null, offset: [0, 1.3, 0] }, projectName: 'Prova', projectId: '11111111-2222-4333-8444-555555555555',
  });
});

describe('pose animate', () => {
  it('la posa segue i keyframe: ferma, interpolata con la curva, poi quella di arrivo', () => {
    expect(hasPoseAnimation(anna)).toBe(true);
    expect(hasPoseAnimation(marco)).toBe(false);
    expect(bodyPoseAt(anna, 1)).toEqual(sit);
    const mid = bodyPoseAt(anna, 3.5)!;
    // le braccia passano gradualmente dalla posa di partenza a quella di arrivo
    expect(mid.lElbow).toBeGreaterThan(0);
    expect(mid.lElbow).toBeLessThan(sit.lElbow!);
    expect(bodyPoseAt(anna, 5) ?? {}).toEqual({});
    // senza pose nei keyframe resta la posa fissa (progetti di prima)
    const old: SceneObject = { ...anna, keys: anna.keys!.map(({ pose: _p, ...k }) => k) };
    expect(hasPoseAnimation(old)).toBe(false);
    expect(bodyPoseAt(old, 5)).toEqual(sit);
  });

  it('il keyframe salva la posa mostrata; la posa neutra resta {} anche nel file', () => {
    const one: SceneObject = { ...marco, keys: [key('m0', 0, 1.1, -90, 'inout')] };
    setState({ objects: [anna, one, sofa], selectedId: one.id });
    seek(2);
    setState({ pendingPoses: { [one.id]: { ...currentPose(store.getState(), one), pose: sit } } });
    setObjectKey(one.id);
    const keys = store.getState().objects.find(o => o.id === one.id)!.keys!;
    expect(keys.map(k => k.pose)).toEqual([undefined, sit]);
    seek(0);
    setObjectKey(one.id);
    const saved = store.getState().objects.find(o => o.id === one.id)!.keys!;
    expect(saved[0].pose).toEqual({});
    // caricando il progetto le pose dei keyframe passano dalla stessa pulizia
    const loaded = migrateObjects(JSON.parse(JSON.stringify({ objects: store.getState().objects, style: DEFAULT_STYLE, fileVersion: 5 })));
    expect(loaded.find(o => o.id === one.id)!.keys!.map(k => k.pose)).toEqual([{}, sit]);
  });

  it('manifest: la posa di ogni istante, con l\'id della posa pronta solo dove è intatta', () => {
    const s = store.getState();
    expect(figureState(s, anna, 0).pose?.id).toBe('sitChair');
    expect(figureState(s, anna, 3.5).pose?.id).toBeUndefined();
    expect(figureState(s, anna, 6).pose?.description_en).toMatch(/^standing upright/);
  });

  it('verbi del cambio di atteggiamento', () => {
    expect(postureChange('seated', 'standing')).toBe('stands up');
    expect(postureChange('standing', 'seated')).toBe('sits down');
    expect(postureChange('lying', 'standing')).toBe('gets up');
    expect(postureChange('standing', 'standing')).toBeNull();
  });

  it('testi: posa di partenza, "si alza dal divano" con i tempi, "verso Marco"', () => {
    const s = store.getState();
    const text = composeDescription(s, generateSceneDescription(s));
    expect(text).toContain('Anna starts in this pose: seated upright');
    expect(text).not.toContain('Anna keeps a static pose');
    expect(text).toContain('From 3.0s to 4.0s, Anna stands up from the sofa, ending standing upright with their arms relaxed at their sides.');
    expect(text).toMatch(/From 4\.0s to 6\.0s, Anna moves toward Marco, about/);
    // il tratto in cui si alza non è "fermo"
    expect(text).toContain('From 0.0s to 3.0s, Anna stays still.');
    expect(text).not.toMatch(/From 3\.0s to 4\.0s, Anna (stays still|pauses)/);
    const compiler = generateCompilerPrompt(s);
    expect(compiler).toContain('starts in this pose: seated upright');
    expect(compiler).toMatch(/From 3\.0s to 4\.0s, the character of the red mannequin named "Anna" stands up from the sofa, ending standing upright with its arms/);
    expect(compiler).toMatch(/toward the character of the blue mannequin named "Marco"/);
    const original = generatePrompt(s);
    expect(original).toContain('Anna starts in this pose:');
    expect(original).toContain('From 3.0s to 4.0s, Anna stands up from the sofa');
  });
  it('alzarsi sul posto: il bacino che avanza sopra i piedi fa parte del cambio di posa', () => {
    const at = (z: number): SceneObject => ({ ...anna, keys: [key('a0', 0, -0.7, 25, 'linear', sit), key('a1', 2, -0.7, 25, 'inout', sit), { ...key('a2', 3, -0.7, 25, 'linear', {}), pos: [-0.7, 0, z] }] });
    setState({ objects: [at(0.4), sofa], duration: 5 });
    const text = () => composeDescription(store.getState(), generateSceneDescription(store.getState()));
    const c = generateCompilerPrompt(store.getState());
    expect(c).toContain('stands up from the sofa');
    expect(c).not.toContain('reference trajectory');
    expect(text()).not.toContain('moves');
    expect(text()).toContain('stays still');
    // uno spostamento vero resta descritto
    setState({ objects: [at(1.2), sofa] });
    expect(text()).toContain('moves');
    expect(generateCompilerPrompt(store.getState())).toContain('reference trajectory');
  });
  it('alzata naturale: busto in avanti a metà, gambe dopo, piedi piantati; la seduta al contrario', () => {
    const up: SceneObject = { ...anna, keys: [key('a0', 0, 0, 0, 'linear', sit), key('a1', 2, 0, 0, 'inout', sit), { ...key('a2', 3, 0, 0, 'linear', {}), pos: [0, 0, 0.4] }] };
    // nel primo terzo il busto si piega e le gambe sono ancora sedute
    const early = bodyPoseAt(up, 2.45)!;
    expect(early.torsoBend!).toBeGreaterThan(20);
    expect(early.lKnee!).toBeGreaterThan(80);
    expect(bodyPoseAt(up, 3)).toEqual({});
    // i piedi restano dove sono per tutta l'alzata
    const feet = [2, 2.2, 2.4, 2.5, 2.6, 2.8, 3].map(t => bodyWorld(up, t, [[0.1, 0.05, 0]])[0].z);
    expect(Math.max(...feet) - Math.min(...feet)).toBeLessThan(0.05);
    expect(objectAt(up, 2.2).pos[2]).toBeLessThan(0.2);
    // la distensione è distribuita: le ginocchia passano dal 90% al 10% in almeno un terzo del segmento
    // (l'easing del keyframe non si somma alla curva naturale)
    const k0 = bodyPoseAt(up, 2)!.lKnee!;
    const ts = Array.from({ length: 101 }, (_, i) => 2 + i / 100);
    const t90 = ts.find(t => (bodyPoseAt(up, t)!.lKnee ?? 0) < 0.9 * k0)!;
    const t10 = ts.find(t => (bodyPoseAt(up, t)!.lKnee ?? 0) < 0.1 * k0)!;
    expect(t10 - t90).toBeGreaterThan(0.33);
    // seduta: stessa curva al contrario
    const down: SceneObject = { ...anna, keys: [{ ...key('d0', 0, 0, 0, 'inout', {}), pos: [0, 0, 0.4] }, key('d1', 1, 0, 0, 'linear', sit)] };
    expect(bodyPoseAt(down, 0.55)!.torsoBend!).toBeCloseTo(bodyPoseAt(up, 2.45)!.torsoBend!, 5);
  });
});
