import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CAMERA, DEFAULT_STYLE, MANNEQUIN_ID, setState, store, type SceneObject, type Vec3 } from '../store';
import { compilerChecks } from '../export/compilerChecks';
import { cameraMotion, exportFrames, figureState, firstEntry, posePresetOf } from '../export/compilerData';
import { generateCompilerPrompt, generatePicturePrompt, generatePrompt, guideLabelOf, supportOf } from '../export/prompt';
import { stillFrame } from '../export/video';
import { describePose } from '../engine/poseText';
import { POSE_PRESET_IDS, POSE_PRESETS } from '../engine/pose';
import { migrateObjects, newProject, validate } from '../project';

// Pacchetto Stage → Compiler, fase 10a: etichette, controlli, camera, stato delle figure.

const mannequin: SceneObject = { id: MANNEQUIN_ID, kind: 'manichino', name: 'Manichino', pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], tone: 0.6, color: 'rosso' };
const second = (extra: Partial<SceneObject> = {}): SceneObject => ({ ...mannequin, id: 'manichino-b2', pos: [1, 0, 0], ...extra });

beforeEach(() => {
  setState({
    keyframes: [], pendingPoses: {}, selectedObjKey: null, objects: [mannequin], subjectId: MANNEQUIN_ID, camera: DEFAULT_CAMERA, style: DEFAULT_STYLE,
    lock: { enabled: false, targetId: null, offset: [0, 1.3, 0] }, duration: 5, fps: 24, time: 0, playing: false, selectedKey: null, selectedId: null,
    handheld: { enabled: false, intensity: 0.35, frequency: 1, seed: 1 }, aspect: '16:9',
  });
});

const keys = (issues: ReturnType<typeof compilerChecks>) => issues.map(i => `${i.level}:${i.key}`);

describe('ID del progetto', () => {
  it('nuovo progetto = nuovo ID; un progetto vecchio senza ID lo riceve', () => {
    const before = store.getState().projectId;
    expect(before).toMatch(/^[0-9a-f-]{36}$/);
    newProject();
    expect(store.getState().projectId).not.toBe(before);
    const old = validate({ format: 'stage-project', version: 3, savedAt: '', data: { objects: [], keyframes: [] } });
    expect((old as { projectId?: string }).projectId).toBeUndefined();
  });
});

describe('controlli sulle etichette', () => {
  it('nessun problema con un manichino senza nome', () => {
    expect(compilerChecks(store.getState())).toEqual([]);
  });

  it('due figure uguali senza nome: etichette uguali = errore', () => {
    setState({ objects: [mannequin, second()] });
    expect(keys(compilerChecks(store.getState()))).toEqual(['error:check.labelDup']);
  });

  it('stesso colore con nomi diversi: solo l\'avviso di riconoscibilità', () => {
    setState({ objects: [{ ...mannequin, label: 'Anna' }, second({ label: 'Beatrice' })] });
    expect(keys(compilerChecks(store.getState()))).toEqual(['warning:check.sameLook']);
    setState({ objects: [{ ...mannequin, label: 'Anna' }, second({ label: 'Beatrice', color: 'blu' })] });
    expect(compilerChecks(store.getState())).toEqual([]);
  });

  it('le collisioni si cercano dopo le virgolette e senza maiuscole', () => {
    setState({ objects: [{ ...mannequin, label: 'A"B' }, second({ label: " a'b " })] });
    expect(guideLabelOf(store.getState(), store.getState().objects[0])).toBe('the red mannequin named "A\'B"');
    expect(keys(compilerChecks(store.getState()))).toContain('error:check.labelDup');
  });

  it('caratteri vietati, a capo, lunghezza; accenti e apostrofi vanno bene', () => {
    setState({ objects: [{ ...mannequin, label: '<Subject 1>' }] });
    expect(keys(compilerChecks(store.getState()))).toEqual(['error:check.labelChars']);
    setState({ objects: [{ ...mannequin, label: 'Anna\nBea' }] });
    expect(keys(compilerChecks(store.getState()))).toEqual(['error:check.labelLines']);
    setState({ objects: [{ ...mannequin, label: 'x'.repeat(190) }] });
    expect(keys(compilerChecks(store.getState()))).toEqual(['error:check.labelLong']);
    setState({ objects: [{ ...mannequin, label: "Nicolò d'Arco" }] });
    expect(compilerChecks(store.getState())).toEqual([]);
  });

  it('sotto i 4 s un avviso, non un errore', () => {
    setState({ duration: 3 });
    expect(keys(compilerChecks(store.getState()))).toEqual(['warning:check.short']);
  });
});

describe('camera', () => {
  const still = { id: 'a', time: 0, camera: DEFAULT_CAMERA, easing: 'inout' as const, path: 'arc' as const };
  it('keyframe uguali = camera ferma; un keyframe con aggancio a un oggetto che si muove = mobile', () => {
    setState({ keyframes: [still, { ...still, id: 'b', time: 4 }] });
    expect(cameraMotion(store.getState()).motion_intent).toBe('static');
    const walking = { ...mannequin, keys: [
      { id: 'o1', time: 0, pos: [0, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3, easing: 'linear' as const },
      { id: 'o2', time: 4, pos: [2, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3, easing: 'linear' as const },
    ] };
    setState({ keyframes: [still], objects: [walking], lock: { enabled: true, targetId: MANNEQUIN_ID, offset: [0, 1.3, 0] } });
    const m = cameraMotion(store.getState());
    expect(m.motion_intent).toBe('moving');
    expect(m.tracking_enabled).toBe(true);
  });

  it('il cambio di focale rende la camera mobile; la focale è equivalente full frame', () => {
    setState({ keyframes: [still, { ...still, id: 'b', time: 4, camera: { ...DEFAULT_CAMERA, focal: 50 } }] });
    const m = cameraMotion(store.getState());
    expect(m.motion_intent).toBe('moving');
    expect(m.lens).toEqual({ focal_mm: 35, focal_end_mm: 50, reference: 'full_frame_equivalent' });
  });

  it('base ferma con tremolio: dichiarato a parte, e il testo dice "base"', () => {
    setState({ handheld: { enabled: true, intensity: 0.4, frequency: 1, seed: 1 } });
    const m = cameraMotion(store.getState());
    expect(m.motion_intent).toBe('static');
    expect(m.handheld_enabled).toBe(true);
    const c = generateCompilerPrompt(store.getState());
    expect(c).toContain('The camera base stays in place for the whole shot.');
    expect(c).toContain('operator shake on top of the fixed camera base.');
    expect(c).not.toMatch(/remains stationary/);
    expect(generatePrompt(store.getState())).not.toMatch(/Static locked-off camera, no movement/);
  });
});

describe('stato delle figure', () => {
  it('fotogrammi: endpoint_inclusive come l\'export video', () => {
    const f = exportFrames(store.getState());
    expect(f.count).toBe(120);
    expect(f.sceneTime(119)).toBe(5);
    expect(f.videoTime(119)).toBeCloseTo(119 / 24, 12);
  });

  it('presenza sulla sagoma in posa: sdraiato a terra fuori dal bordo basso resta fuori', () => {
    // camera alta che guarda in avanti: il manichino in piedi entra con la testa, sdraiato no
    setState({ camera: { pos: [0, 1.6, 3], target: [0, 1.75, 0], roll: 0, focal: 50 } });
    expect(figureState(store.getState(), mannequin, 0).presence).toBe('partially_in_frame');
    setState({ objects: [{ ...mannequin, pose: POSE_PRESETS.lieBack }] });
    expect(figureState(store.getState(), store.getState().objects[0], 0).presence).toBe('out_of_frame');
  });

  it('ID della posa solo se è ancora la posa pronta', () => {
    expect(posePresetOf({ ...mannequin, pose: POSE_PRESETS.kneel })).toBe('kneel');
    expect(posePresetOf({ ...mannequin, pose: { ...POSE_PRESETS.kneel, headTurn: 20 } })).toBeUndefined();
    expect(figureState(store.getState(), { ...mannequin, pose: { ...POSE_PRESETS.kneel, headTurn: 20 } }, 0).pose).toEqual({ description_en: 'kneeling on both knees, head turned to its left' });
    expect(figureState(store.getState(), { ...mannequin, pose: POSE_PRESETS.kneel }, 0).pose).toEqual({ id: 'kneel', description_en: 'kneeling upright on both knees' });
  });

  it('primo ingresso: indice, timestamp video e tempo di scena distinti; omesso se non entra mai', () => {
    const k = (time: number, x: number) => ({ id: `o${time}`, time, pos: [x, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3, easing: 'linear' as const });
    const walker = { ...mannequin, keys: [k(0, 12), k(5, 0)] };
    setState({ objects: [walker] });
    const e = firstEntry(store.getState(), walker)!;
    expect(e.first_visible_frame_index).toBeGreaterThan(0);
    expect(e.first_visible_time_s).toBeCloseTo(e.first_visible_frame_index / 24, 6);
    expect(e.first_visible_scene_time_s).toBeCloseTo((e.first_visible_frame_index / 119) * 5, 6);
    const away = { ...mannequin, pos: [40, 0, 0] as Vec3 };
    expect(firstEntry(store.getState(), away)).toBeUndefined();
  });
});

describe('ruolo degli oggetti', () => {
  const cube = (extra: Partial<SceneObject> = {}): SceneObject => ({ id: 'cubo-1', kind: 'cubo', name: 'Cubo 1', pos: [-2, 0.75, -3], rot: [0, 0, 0], scale: [4.4, 1.5, 1.8], tone: 0.6, color: 'rosso', ...extra });
  const moving = (extra: Partial<SceneObject> = {}) => cube({ ...extra, keys: [
    { id: 'c1', time: 0, pos: [-6, 0.75, -3], rot: [0, 0, 0], scale: [4.4, 1.5, 1.8], easing: 'linear' },
    { id: 'c2', time: 4, pos: [6, 0.75, -3], rot: [0, 0, 0], scale: [4.4, 1.5, 1.8], easing: 'linear' },
  ] });

  it('un oggetto di scena con un nome dice cosa rappresenta, con le misure, in tutti i prompt', () => {
    setState({ objects: [mannequin, moving({ label: 'car' })] });
    const c = generateCompilerPrompt(store.getState());
    expect(c).toContain("The red box represents a car in the final scene (about 4.4 m long, 1.8 m wide and 1.5 m tall). Replace it with the intended car, consistent with the scene's visual style; do not reproduce the red box.");
    expect(c).toContain("Exclude the floor grid and do not transfer the reference video's audio.");
    // il Compiler trasferisce solo camera e figure associate: il movimento dell'auto non si descrive, e c'è un avviso
    expect(c).not.toMatch(/the car moves|real/);
    expect(keys(compilerChecks(store.getState()))).toEqual(['warning:check.propMoves']);
    const o = generatePrompt(store.getState());
    expect(o).toContain('The red cube represents a car in the final scene');
    expect(o).not.toMatch(/simple 3D blocks/);
    expect(o).toMatch(/the car moves/);
  });

  it('articoli e nomi propri', () => {
    setState({ objects: [mannequin, cube({ label: 'armchair' }), cube({ id: 'cubo-2', name: 'Cubo 2', color: 'blu', label: 'Evoque' })] });
    const c = generateCompilerPrompt(store.getState());
    expect(c).toContain('The red box represents an armchair in the final scene');
    expect(c).toContain('Replace it with the intended armchair');
    expect(c).toContain('The blue box represents Evoque in the final scene');
  });

  it('senza nome resta un blocco, con un avviso; "solo riferimento" non si descrive nemmeno quando si muove', () => {
    setState({ objects: [mannequin, moving()] });
    expect(keys(compilerChecks(store.getState()))).toEqual(['warning:check.unnamedProps']);
    expect(generateCompilerPrompt(store.getState())).toContain('Exclude the floor grid and the simple 3D blocks');
    setState({ objects: [mannequin, moving({ role: 'helper', label: 'marker' })] });
    expect(compilerChecks(store.getState())).toEqual([]);
    const c = generateCompilerPrompt(store.getState());
    expect(c).not.toMatch(/marker|represents a/);
    expect(c).toContain('the simple 3D blocks');
    expect(generatePrompt(store.getState())).not.toMatch(/marker/);
  });

  it('accanto a un oggetto di scena gli altri blocchi sono "the other simple 3D blocks"', () => {
    setState({ objects: [mannequin, cube({ label: 'sofa' }), cube({ id: 'cubo-2', name: 'Cubo 2', role: 'helper' })] });
    expect(generateCompilerPrompt(store.getState())).toContain('Exclude the floor grid and the other simple 3D blocks');
    expect(generatePrompt(store.getState())).toContain('The other simple 3D blocks in the reference video');
  });

  it('un soggetto resta una figura da associare; i vecchi progetti con "mapped" diventano soggetti', () => {
    setState({ objects: [mannequin, cube({ role: 'subject', label: 'Hero car', color: 'bianco' })] });
    const c = generateCompilerPrompt(store.getState());
    expect(c).toContain('white box named "Hero car" represent their assigned subjects');
    expect(c).not.toMatch(/represents a /);
    const d = validate({ format: 'stage-project', version: 3, savedAt: '', data: { objects: [{ ...cube(), mapped: true }, { ...cube({ id: 'b' }), mapped: false }], keyframes: [] } });
    const [a, b] = migrateObjects(d);
    expect(a.role).toBe('subject');
    expect(b.role).toBeUndefined();
    expect('mapped' in a || 'mapped' in b).toBe(false);
  });
});

describe('casi di prova chiesti dal Compiler', () => {
  const cube = (extra: Partial<SceneObject> = {}): SceneObject => ({ id: 'cubo-1', kind: 'cubo', name: 'Cubo 1', pos: [-2, 0.75, -3], rot: [0, 0, 0], scale: [4.4, 1.5, 1.8], tone: 0.6, color: 'rosso', ...extra });

  it('vecchio progetto con un oggetto nominato non mappato: nessuna promozione a oggetto della scena finale', () => {
    const file = (version: number) => ({ format: 'stage-project', version, savedAt: '', data: { objects: [mannequin, { ...cube({ label: 'car' }), mapped: false }, cube({ id: 'c2', label: 'table' })], keyframes: [] } });
    const [, a, b] = migrateObjects(validate(file(3)));
    expect(a.role).toBe('helper');
    expect(b.role).toBe('helper');
    setState({ objects: [mannequin, a, b] });
    const c = generateCompilerPrompt(store.getState());
    expect(c).not.toMatch(/represents a (car|table)/);
    expect(c).toContain('Exclude the floor grid and the simple 3D blocks');
    // un file nuovo (versione 4) tiene il ruolo predefinito
    expect(migrateObjects(validate(file(4)))[2].role).toBeUndefined();
  });

  it('braccio fuori campo con testa, bacino e piedi dentro: non è "in_frame"', () => {
    const tpose = { ...mannequin, pose: { lArmSide: 90, rArmSide: 90 } };
    setState({ objects: [tpose], aspect: '9:16', camera: { pos: [0, 0.9, 4], target: [0, 0.9, 0], roll: 0, focal: 50 } });
    expect(figureState(store.getState(), mannequin, 0).presence).toBe('in_frame');
    expect(figureState(store.getState(), tpose, 0).presence).toBe('partially_in_frame');
  });

  it('sagoma che attraversa il campo senza vertici dentro: in parte, non assente', () => {
    // un'asta lunga e sottile che attraversa tutto il campo: i vertici sono solo alle estremità, fuori
    const bar = cube({ pos: [0, 1, 0], scale: [30, 0.05, 0.05] });
    setState({ objects: [mannequin, bar] });
    expect(figureState(store.getState(), bar, 0).presence).toBe('partially_in_frame');
    // la stessa asta più in alto, sopra il bordo, resta fuori
    const high = cube({ pos: [0, 12, 0], scale: [30, 0.05, 0.05] });
    expect(figureState(store.getState(), high, 0).presence).toBe('out_of_frame');
  });

  it('oggetto importato: la geometria qui non c\'è, la presenza è "unknown" e l\'ingresso si omette', () => {
    const imp: SceneObject = { id: 'imp', kind: 'importato', name: 'Evoque', pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], tone: 0.6, role: 'subject' };
    expect(figureState(store.getState(), imp, 0).presence).toBe('unknown');
    expect(firstEntry(store.getState(), imp)).toBeUndefined();
  });

  it('guida solo camera: nessuna frase sugli oggetti di scena', () => {
    setState({ style: { ...DEFAULT_STYLE, subject: 'nessuno' }, objects: [mannequin, cube({ label: 'car' })] });
    const c = generateCompilerPrompt(store.getState());
    expect(c).toMatch(/^Use the reference video as a guide for camera movement only/);
    expect(c).not.toMatch(/represents a car/);
  });

  it('due oggetti di scena simili: nomi distinti con la sagoma e un avviso', () => {
    const k = (id: string, x0: number, x1: number) => [
      { id: id + 'a', time: 0, pos: [x0, 0.75, -3] as Vec3, rot: [0, 0, 0] as Vec3, scale: [4.4, 1.5, 1.8] as Vec3, easing: 'linear' as const },
      { id: id + 'b', time: 4, pos: [x1, 0.75, -3] as Vec3, rot: [0, 0, 0] as Vec3, scale: [4.4, 1.5, 1.8] as Vec3, easing: 'linear' as const },
    ];
    setState({ objects: [mannequin, cube({ label: 'car', keys: k('r', -6, 6) }), cube({ id: 'c2', name: 'Cubo 2', color: 'blu', label: 'car', keys: k('b', 6, -6) })] });
    const o = generatePrompt(store.getState());
    expect(o).toMatch(/the car \(the red cube\) moves/);
    expect(o).toMatch(/the car \(the blue cube\) moves/);
    expect(keys(compilerChecks(store.getState()))).toEqual(['warning:check.propMoves', 'warning:check.propTwins']);
  });

  it('oggetti piccoli: misure con due decimali, mai "0.0 m"', () => {
    setState({ objects: [mannequin, cube({ label: 'cup', scale: [0.08, 0.1, 0.08] })] });
    expect(generateCompilerPrompt(store.getState())).toContain('represents a cup in the final scene (about 0.08 m long, 0.08 m wide and 0.10 m tall)');
  });

  it('presenza su tutti i fotogrammi in tempi ragionevoli', () => {
    const t0 = performance.now();
    firstEntry(store.getState(), { ...mannequin, pos: [40, 0, 0] });
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe('presenza come nel rendering', () => {
  const box = (x: number, z = 0): SceneObject => ({ id: 'b', kind: 'cubo', name: 'B', pos: [x, 1, z], rot: [0, 0, 0], scale: [0.1, 0.1, 0.1], tone: 0.6, color: 'rosso' });
  const straight = { pos: [0, 1, 5] as Vec3, target: [0, 1, 0] as Vec3, roll: 0, focal: 35 };

  it('piano lontano a 300 m, come la camera dell\'export', () => {
    setState({ camera: straight });
    expect(figureState(store.getState(), { ...box(0, -290), scale: [2, 2, 2] }, 0).presence).toBe('in_frame');
    expect(figureState(store.getState(), { ...box(0, -400), scale: [2, 2, 2] }, 0).presence).toBe('out_of_frame');
  });

  it('il tremolio a mano entra nel calcolo, fotogramma per fotogramma', () => {
    // un cubetto a cavallo del bordo sinistro (metà larghezza del campo a 5 m: 5 × 18 / 35 m)
    const edge = box(-(5 * 18) / 35);
    setState({ camera: straight, objects: [mannequin, edge] });
    const f = exportFrames(store.getState());
    const seen = (on: boolean) => {
      setState({ handheld: { enabled: on, intensity: 1, frequency: 1, seed: 1 } });
      return new Set(Array.from({ length: f.count }, (_, i) => figureState(store.getState(), edge, f.sceneTime(i)).presence));
    };
    expect([...seen(false)]).toEqual(['partially_in_frame']);
    expect(seen(true).size).toBeGreaterThan(1);
  });
});

describe('posa in parole (10b)', () => {
  it('ogni posa pronta ha una frase, e la posa ferma "walk" non diventa una camminata', () => {
    for (const id of POSE_PRESET_IDS) expect(describePose(POSE_PRESETS[id]).length).toBeGreaterThan(10);
    expect(describePose(POSE_PRESETS.walk)).toContain('static mid-stride pose');
    expect(describePose(undefined)).toBe('standing upright with its arms relaxed at its sides');
  });

  it('pose fatte con i cursori: solo ciò che si vede, lati del manichino', () => {
    expect(describePose({ rArmForward: 90 })).toBe('standing, its right arm pointing straight ahead');
    expect(describePose({ lArmSide: 90, rArmSide: 90 })).toBe('standing, both arms raised out to the side');
    expect(describePose({ headTurn: 5, torsoBend: 30, lLegForward: 25 })).toBe('standing with its left leg stepping forward, torso bent forward');
    expect(describePose({ bodySide: -90 })).toBe('lying on its right side');
    expect(describePose({ ...POSE_PRESETS.armsCrossed, headNod: 25 })).toBe('standing, head bowed, arms crossed over its chest');
    expect(describePose({ lLegForward: 90, rLegForward: 90, lKnee: 80, rKnee: 80 })).toBe('in a seated position with its knees bent and its feet on the floor');
  });

  // un manichino seduto su un divano, uno in piedi
  const sofa = (extra: Partial<SceneObject> = {}): SceneObject => ({ id: 'cubo-s', kind: 'cubo', name: 'Cubo 1', pos: [0, 0.22, -0.1], rot: [0, 0, 0], scale: [1.8, 0.44, 0.8], tone: 0.6, color: 'bianco', label: 'sofa', ...extra });
  const seated = { ...mannequin, pose: POSE_PRESETS.sitChair, label: 'Anna' };
  const standing = { ...mannequin, id: 'manichino-b', color: 'blu' as const, pos: [1.5, 0, 0.5] as Vec3, label: 'Marco', pose: POSE_PRESETS.point };

  it('seduto su una sedia: il bacino a circa 45 cm, e il divano sotto di lui viene riconosciuto', () => {
    setState({ objects: [seated, standing, sofa()] });
    const st = store.getState();
    expect(supportOf(st, seated)?.id).toBe('cubo-s');
    expect(supportOf(st, standing)).toBeNull();
    const c = generateCompilerPrompt(st);
    expect(c).toContain('The white box represents a sofa in the final scene');
    expect(c).toContain('The character of the red mannequin named "Anna" keeps a static pose for the whole shot: seated upright with its knees bent at a right angle, both feet on the floor and its arms lowered at its sides, sitting on the sofa.');
    expect(c).toContain('The character of the blue mannequin named "Marco" keeps a static pose for the whole shot: standing and pointing straight ahead with its right arm');
    expect(compilerChecks(st)).toEqual([]);
    const o = generatePrompt(st);
    expect(o).toMatch(/Anna keeps a static pose for the whole shot: seated upright .*, sitting on the sofa\./);
  });

  it('seduto su un blocco senza nome: avviso, e nessun "sitting on" verso un blocco escluso', () => {
    setState({ objects: [seated, sofa({ label: undefined })] });
    const st = store.getState();
    expect(keys(compilerChecks(st))).toContain('warning:check.supportBlock');
    expect(generateCompilerPrompt(st)).not.toMatch(/sitting on/);
  });

  it('in piedi a riposo: nessuna frase sulla posa', () => {
    expect(generateCompilerPrompt(store.getState())).not.toMatch(/static pose/);
  });
});

describe('immagini guida (10c)', () => {
  it('iniziale, finale e questo frame cadono su fotogrammi del video guida', () => {
    const base = { duration: 5, fps: 24, time: 0 };
    expect(stillFrame(base, 'initial')).toMatchObject({ index: 0, count: 120, sceneTime: 0, videoTime: 0 });
    expect(stillFrame(base, 'final')).toMatchObject({ index: 119, sceneTime: 5 });
    expect(stillFrame(base, 'final').videoTime).toBeCloseTo(119 / 24, 9);
    const f = stillFrame({ ...base, time: 2.5 }, 'frame');
    expect(f.index).toBe(60);
    expect(f.sceneTime).toBeCloseTo(exportFrames({ ...store.getState(), duration: 5, fps: 24 }).sceneTime(60), 9);
    expect(stillFrame({ ...base, time: 99 }, 'frame').index).toBe(119);
  });

  it('testo Picture: guida di composizione, fase dichiarata, posa e oggetti di scena', () => {
    const sofa: SceneObject = { id: 'cubo-s', kind: 'cubo', name: 'Cubo 1', pos: [0, 0.22, -0.1], rot: [0, 0, 0], scale: [1.8, 0.44, 0.8], tone: 0.6, color: 'bianco', label: 'sofa' };
    setState({ objects: [{ ...mannequin, pose: POSE_PRESETS.sitChair, label: 'Anna' }, sofa] });
    const st = store.getState();
    const a = generatePicturePrompt(st, 'initial', 0);
    expect(a).toContain('Use this image as a composition guide for the opening frame of the shot.');
    expect(a).toContain('not a finished frame');
    expect(a).toContain('The white box represents a sofa in the final scene');
    expect(a).toMatch(/Horizontal 16:9 framing, an eye-level view with a 35mm lens: .*Anna/);
    expect(a).toContain('sitting on the sofa.');
    expect(a).not.toMatch(/reference video|audio/);
    expect(generatePicturePrompt(st, 'final', 5)).toContain('closing frame');
    const fr = generatePicturePrompt(st, 'frame', 2.5);
    expect(fr).toContain('the frame at 2.50 s of the shot');
    expect(fr).not.toMatch(/opening|closing/);
  });

  it('figura fuori campo nell\'immagine: lo dice, e non ne descrive la posa', () => {
    setState({ objects: [{ ...mannequin, pos: [0, 0, 40], pose: POSE_PRESETS.kneel }] });
    const p = generatePicturePrompt(store.getState(), 'initial', 0);
    expect(p).toMatch(/is not in this frame\./);
    expect(p).not.toMatch(/Pose of/);
  });
});
