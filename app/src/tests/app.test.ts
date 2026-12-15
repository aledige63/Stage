import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { CAMERA_SEL, DEFAULT_CAMERA, DEFAULT_STYLE, MANNEQUIN_ID, objectSize, setState, store, type Vec3 } from '../store';
import { analyzeScene, CAMERA_NODE, cameraFromNode, fromBase64, localSize, SUBJECT_NODE, toBase64 } from '../engine/blenderImport';
import { applyToCamera, cameraQuaternion, moveCameraTo, rollCameraTo, rotateCameraTo } from '../engine/cameraOps';
import { addObject } from '../store';
import { applyPreset, clearKeyframes, duplicateKeyframe, duplicateObjectKey, moveObject, refreshKeyframe, refreshObjectKey, seek, setKeyframe, setLock, setObjectKey } from '../timeline';
import { cameraAt, effectiveCamera, evaluatePose, lockOffsetFor, objectAt } from '../engine/subjectMotion';
import { COMPILER_LIMIT, generateCompilerPrompt, generatePrompt, generateRef2vaPrompt } from '../export/prompt';
import { newProject, validate } from '../project';
import { clearHistory, redo, undo } from '../history';
import { buildMannequin } from '../engine/mannequin';
import { applyPose, cleanPose, mirrorPose, POSE_PRESET_IDS, POSE_PRESETS } from '../engine/pose';

const mannequin = { id: MANNEQUIN_ID, kind: 'manichino' as const, name: 'Manichino', pos: [0, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3, tone: 0.6, color: 'grigio' as const };

beforeEach(() => {
  setState({
    keyframes: [], pendingPoses: {}, selectedObjKey: null, objects: [mannequin], subjectId: MANNEQUIN_ID, camera: DEFAULT_CAMERA, style: DEFAULT_STYLE,
    lock: { enabled: false, offset: [0, 1.3, 0] }, duration: 5, time: 0, playing: false, selectedKey: null, selectedId: null,
    handheld: { enabled: false, intensity: 0.35, frequency: 1, seed: 1 },
  });
  clearHistory();
});

describe('scena da Blender', () => {
  const placeholder = (name: string) => {
    const o = new THREE.Object3D();
    o.name = name;
    return o;
  };
  const mesh = (name: string) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.8, 0.3));
    m.name = name;
    return m;
  };

  it('dimensioni: forme semplici dalla scala, oggetti importati dal loro ingombro', () => {
    expect(objectSize({ ...mannequin, kind: 'cubo', scale: [2.37, 0.93, 3.88] })).toEqual([2.37, 0.93, 3.88]);
    expect(objectSize({ ...mannequin, kind: 'pannello', scale: [1, 1.5, 1] })).toEqual([2, 3, 0.05]);
    expect(objectSize(mannequin)).toBeNull();
    // un'auto di Blender ruotata e scalata: l'ingombro è nei suoi assi, senza la scala
    const car = new THREE.Group();
    const body = mesh('Carrozzeria');
    body.position.set(0, 0.9, 0);
    car.add(body);
    car.position.set(3, 0, -1);
    car.rotation.y = Math.PI / 3;
    car.scale.set(2, 1, 1);
    new THREE.Group().add(car);
    const base = localSize(car);
    [0.5, 1.8, 0.3].forEach((v, i) => expect(base[i]).toBeCloseTo(v));
  });

  it('codifica e decodifica il file senza perdite', () => {
    const bytes = Uint8Array.from({ length: 70000 }, (_, i) => i % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });

  it('tiene solo gli oggetti visibili e toglie i segnaposto', () => {
    const root = new THREE.Group();
    const cam = new THREE.PerspectiveCamera();
    cam.name = CAMERA_NODE;
    root.add(mesh('Tavolo'), mesh(SUBJECT_NODE), cam, placeholder('Vuoto'));
    const parsed = analyzeScene(root);
    expect(parsed.roots.map(o => o.name)).toEqual(['Tavolo']);
    expect(parsed.camera).toBe(cam);
  });

  it('Stage_Subject: una mesh va a terra, centrata, con la sua direzione', () => {
    const root = new THREE.Group();
    const subject = mesh(SUBJECT_NODE);
    subject.position.set(1, 0.9, -2);
    subject.rotation.y = Math.PI / 6;
    root.add(subject);
    const { pos, yaw } = analyzeScene(root).subject!;
    expect(pos[0]).toBeCloseTo(1);
    expect(pos[1]).toBeCloseTo(0);
    expect(pos[2]).toBeCloseTo(-2);
    expect(yaw).toBeCloseTo(30);
  });

  it('Stage_Camera: stessa posizione, direzione, roll e focale', () => {
    const state = { pos: [3, 1.6, 5] as Vec3, target: [0.5, 1.2, 0.5] as Vec3, roll: 12, focal: 50 };
    const node = new THREE.PerspectiveCamera();
    applyToCamera(node, state, 16 / 9);
    node.updateMatrixWorld();
    const c = cameraFromNode(node, state.target);
    expect(c.roll).toBeCloseTo(12);
    expect(c.focal).toBeCloseTo(50);
    expect(c.pos[0]).toBeCloseTo(3);
    const a = new THREE.Vector3(...c.target).sub(new THREE.Vector3(...c.pos)).normalize();
    const b = new THREE.Vector3(...state.target).sub(new THREE.Vector3(...state.pos)).normalize();
    expect(a.distanceTo(b)).toBeLessThan(1e-6);
  });

  it('il prompt cita la scena solo se è visibile', () => {
    const obj = { ...mannequin, id: 'b', kind: 'importato' as const, name: 'Tavolo', source: 0 };
    setState({ objects: [mannequin, obj] });
    expect(generatePrompt(store.getState())).toMatch(/simple 3D blocks/);
    setState({ objects: [mannequin, { ...obj, hidden: true }] });
    expect(generatePrompt(store.getState())).not.toMatch(/simple 3D blocks/);
  });

  it('il progetto rifiuta una scena importata non valida', () => {
    const data = { objects: [mannequin], keyframes: [], blenderScene: { id: 'x' } };
    expect(() => validate({ format: 'stage-project', version: 2, data })).toThrow();
  });

  it('annulla ripristina la scena importata', async () => {
    const scene = { id: 'x', fileName: 'a.glb', glb: '', bytes: 0, offset: [0, 0, 0] as Vec3, yaw: 0 };
    setState({ blenderScene: scene });
    undo();
    expect(store.getState().blenderScene).toBeNull();
    redo();
    expect(store.getState().blenderScene).toEqual(scene);
    setState({ blenderScene: null });
    clearHistory();
  });
});

describe('soggetto in movimento', () => {
  const walk = (id = MANNEQUIN_ID) => {
    seek(0);
    setObjectKey(id);
    seek(4);
    moveObject(id, { pos: [0, 0, 3] });
    setObjectKey(id);
  };
  const obj = (id: string) => store.getState().objects.find(o => o.id === id)!;

  it('salva i keyframe e interpola la posa con la curva', () => {
    walk();
    const keys = obj(MANNEQUIN_ID).keys!;
    expect(keys.map(k => k.time)).toEqual([0, 4]);
    expect(evaluatePose(keys, 2).pos[2]).toBeCloseTo(1.5);
    expect(evaluatePose(keys, 1).pos[2]).toBeLessThan(0.75);
  });

  it('senza keyframe lo spostamento cambia la posizione fissa', () => {
    moveObject(MANNEQUIN_ID, { pos: [1, 0, 2], rot: [0, 45, 0] });
    expect(obj(MANNEQUIN_ID).pos).toEqual([1, 0, 2]);
    expect(obj(MANNEQUIN_ID).rot[1]).toBe(45);
    expect(store.getState().pendingPoses).toEqual({});
  });

  it('ogni oggetto ha la sua timeline e il suo colore nel prompt', () => {
    addObject('cubo');
    const cube = store.getState().selectedId!;
    store.setState({ objects: store.getState().objects.map(o => (o.id === cube ? { ...o, color: 'rosso', pos: [0, 0.5, 0] } : o)) });
    seek(0);
    setObjectKey(cube);
    seek(5);
    moveObject(cube, { pos: [2, 0.5, 0] });
    setObjectKey(cube);
    expect(objectAt(obj(cube), 5).pos[0]).toBeCloseTo(2);
    expect(obj(MANNEQUIN_ID).keys).toBeUndefined();
    expect(generatePrompt(store.getState())).toMatch(/the red cube moves 2\.0 m to the right of the frame/);
  });

  it('svuota lascia gli oggetti dove si trovano', () => {
    walk();
    seek(4);
    clearKeyframes();
    expect(obj(MANNEQUIN_ID).keys).toBeUndefined();
    expect(obj(MANNEQUIN_ID).pos[2]).toBeCloseTo(3);
  });

  it('il target si aggancia a qualsiasi oggetto e il nome scelto va nel prompt', () => {
    addObject('cubo');
    const cube = store.getState().selectedId!;
    store.setState({ objects: store.getState().objects.map(o => (o.id === cube ? { ...o, label: 'the car', pos: [0, 0.5, 0] } : o)) });
    seek(0);
    setObjectKey(cube);
    seek(4);
    moveObject(cube, { pos: [3, 0.5, 0] });
    setObjectKey(cube);
    setLock({ enabled: true, targetId: cube, offset: [0, 0, 0] });
    expect(cameraAt(store.getState(), 4).target).toEqual([3, 0.5, 0]);
    const p = generatePrompt(store.getState());
    expect(p).toMatch(/the car moves 3\.0 m to the right of the frame/);
    expect(p).toMatch(/stays aimed at the car, following its movement/);
    expect(p).toMatch(/The camera body stays in place/);
  });

  it('una scena senza manichino né soggetto funziona', () => {
    setState({ objects: [], subjectId: null });
    applyPreset('orbita90');
    const p = generatePrompt(store.getState());
    expect(p).toMatch(/the floor grid is only a motion guide/);
    expect(p).toMatch(/orbits 90 degrees around the center of the scene/);
    expect(p).not.toMatch(/mannequin/);
  });

  it('il target agganciato segue il soggetto, solo se attivo', () => {
    walk();
    const s = store.getState();
    expect(cameraAt(s, 4).target).toEqual(DEFAULT_CAMERA.target);
    setLock({ enabled: true });
    const t = cameraAt(store.getState(), 4).target;
    expect(t[1]).toBeCloseTo(1.3);
    expect(t[2]).toBeCloseTo(3);
  });

  it('il prompt descrive il soggetto e l\'aggancio', () => {
    walk();
    setLock({ enabled: true, offset: [0, 1.65, 0] });
    const p = generatePrompt(store.getState());
    expect(p).toMatch(/From 0\.0s to 4\.0s the subject moves 3\.0 m toward the camera/);
    expect(p).toMatch(/stays aimed at the subject's head, following its movement/);
    expect(p).toMatch(/The camera body stays in place/);
  });

  it('un carrello laterale che non mira nessuno resta un carrello, non un\'orbita', () => {
    // camera e punto mirato si spostano insieme di 2,6 m: il riferimento è il centro dell'inquadratura di ciascun keyframe
    setState({ objects: [], subjectId: null, duration: 4 });
    const cam = (x: number) => ({ pos: [x, 1.45, 2.7] as Vec3, target: [x, 1.3, 0.4] as Vec3, roll: 0, focal: 35 });
    setState({ keyframes: [
      { id: 'k0', time: 0, camera: cam(2.6), easing: 'inout', path: 'linear' },
      { id: 'k1', time: 4, camera: cam(0), easing: 'linear', path: 'linear' },
    ] });
    for (const p of [generatePrompt(store.getState()), generateCompilerPrompt(store.getState())]) {
      expect(p).toMatch(/trucks left by about 2\.6 m/);
      expect(p).not.toMatch(/orbits|dollies/);
    }
  });

  it('una rotazione del soggetto non diventa un\'orbita della camera', () => {
    seek(0);
    setObjectKey(MANNEQUIN_ID);
    seek(5);
    moveObject(MANNEQUIN_ID, { rot: [0, 90, 0] });
    setObjectKey(MANNEQUIN_ID);
    applyPreset('push');
    const p = generatePrompt(store.getState());
    expect(p).toMatch(/the subject turns 90 degrees to its left/);
    expect(p).not.toMatch(/orbits/);
  });
});

describe('prompt per Ref2VA', () => {
  it('usa i segnaposto e la durata nei tre pezzi', () => {
    setState({ duration: 8 });
    applyPreset('orbita180');
    const p = generateRef2vaPrompt(store.getState());
    expect(p).toMatch(/^subject_definitions:\n<Video 1> is the declared motion guide, used as the camera-movement guide \(8s\)\./);
    expect(p).toMatch(/retention_analysis:\n<Video 1> \(camera-movement guide\): fully_preserved/);
    expect(p).toMatch(/detailed_description:\nUse only the camera movement from <Video 1>; the mannequin/);
    expect(p).toMatch(/of <Subject 1>, profile view from <Subject 1>'s right/);
    expect(p).toMatch(/around <Subject 1>, moving to/);
    expect(p).not.toMatch(/the subject|reference video;/);
  });

  it('toglie le precisazioni superflue, che restano nel prompt originale', () => {
    setState({ keyframes: [], camera: { ...DEFAULT_CAMERA, pos: [0, 2.5, 6] } });
    applyPreset('push');
    const s = store.getState();
    expect(generateRef2vaPrompt(s)).not.toMatch(/physical push-in|staying aimed/);
    expect(generatePrompt(s)).toMatch(/physical push-in/);
  });

  it('accetta segnaposto personalizzati', () => {
    applyPreset('orbita90');
    const p = generateRef2vaPrompt(store.getState(), { subject: 'Anna', video: '<Video 2>' });
    expect(p).toMatch(/from <Video 2>;/);
    expect(p).toMatch(/around Anna/);
  });
});

describe('prompt', () => {
  it('descrive un\'orbita di 90 gradi', () => {
    applyPreset('orbita90');
    const p = generatePrompt(store.getState());
    expect(p).toMatch(/orbits 90 degrees around the subject/);
    expect(p).toMatch(/From 0\.0s to 5\.0s/);
  });

  it('riconosce uno zoom ottico a camera ferma', () => {
    applyPreset('zoom');
    expect(generatePrompt(store.getState())).toMatch(/zooms in optically from 24mm to 85mm.*does not move/);
  });

  it('adatta la riga sulla scena guida al soggetto', () => {
    setState({ style: { ...DEFAULT_STYLE, subject: 'nessuno' } });
    expect(generatePrompt(store.getState())).toMatch(/only a floor grid and reference columns/);
  });

  it('i preset seguono l\'altezza del soggetto', () => {
    applyPreset('push');
    const tall = store.getState().keyframes[1].camera.target[1];
    setState({ objects: [{ ...mannequin, height: 1.2 }] });
    applyPreset('push');
    const short = store.getState().keyframes[1].camera.target[1];
    expect(short).toBeCloseTo(tall * (1.2 / 1.8), 9);
  });
});

describe('validazione dei progetti', () => {
  const good = () => ({
    format: 'stage-project', version: 1, savedAt: '', data: {
      objects: [mannequin], keyframes: [{ id: 'k', time: 0, camera: DEFAULT_CAMERA, easing: 'linear', path: 'arc' }],
    },
  });

  it('converte i progetti precedenti: colore, altezza e keyframe del manichino', async () => {
    const { openProject } = await import('../project');
    const old = {
      format: 'stage-project', version: 2, savedAt: '', data: {
        objects: [{ ...mannequin, color: undefined }], keyframes: [], subjectHeight: 1.6, style: { ...DEFAULT_STYLE, mann: 'arancio' },
        subjectKeys: [{ id: 's1', time: 0, pos: [0, 0, 0], yaw: 0, easing: 'linear' }, { id: 's2', time: 2, pos: [1, 0, 0], yaw: 30, easing: 'linear' }],
      },
    };
    await openProject(new File([JSON.stringify(old)], 'old.stage.json'));
    const m = store.getState().objects[0];
    expect(m.color).toBe('arancio');
    expect(m.height).toBe(1.6);
    expect(m.keys?.[1].rot[1]).toBe(30);
    expect(store.getState().subjectId).toBe(MANNEQUIN_ID);
  });

  it('accetta un progetto valido', () => {
    expect(() => validate(good())).not.toThrow();
  });

  it('rifiuta file estranei, versioni future e dati rotti', () => {
    expect(() => validate({ ciao: 1 })).toThrow();
    expect(() => validate({ ...good(), version: 99 })).toThrow();
    const noObjects = good() as { data: { objects?: unknown } };
    delete noObjects.data.objects;
    expect(() => validate(noObjects)).toThrow();
    const badKey = good();
    (badKey.data.keyframes[0] as { camera: unknown }).camera = { pos: [0, 'x', 0] };
    expect(() => validate(badKey)).toThrow();
  });
});

describe('annulla / ripeti', () => {
  it('annulla e ripete l\'applicazione di un preset', () => {
    applyPreset('orbita180');
    expect(store.getState().keyframes).toHaveLength(2);
    undo();
    expect(store.getState().keyframes).toHaveLength(0);
    redo();
    expect(store.getState().keyframes).toHaveLength(2);
  });

  it('raggruppa le modifiche ravvicinate in un solo passo', () => {
    setState({ duration: 6 });
    setState({ duration: 7 });
    setState({ duration: 8 });
    undo();
    expect(store.getState().duration).toBe(5);
  });

  it('i movimenti di camera dal vivo non entrano nella cronologia', () => {
    setState({ camera: { ...DEFAULT_CAMERA, focal: 85 } });
    undo();
    expect(store.getState().camera.focal).toBe(85);
  });
});

describe('preset panoramica', () => {
  it('180 e 360 gradi girano verso destra e sono descritti nel prompt', () => {
    applyPreset('pan180');
    expect(generatePrompt(store.getState())).toMatch(/stays fixed in place and pans right 180 degrees/);
    applyPreset('pan360');
    expect(generatePrompt(store.getState())).toMatch(/pans right 360 degrees/);
    const [a, b] = store.getState().keyframes;
    expect(b.camera.pos).toEqual(a.camera.pos);
  });

  it('un roll completo diventa un barrel roll nel prompt', () => {
    setState({ keyframes: [
      { id: 'a', time: 0, camera: DEFAULT_CAMERA, easing: 'linear', path: 'linear' },
      { id: 'b', time: 5, camera: { ...DEFAULT_CAMERA, roll: 360 }, easing: 'linear', path: 'linear' },
    ] });
    expect(generatePrompt(store.getState())).toMatch(/360-degree barrel roll/);
  });
});

describe('menu dei keyframe', () => {
  const cam = (x: number) => ({ ...DEFAULT_CAMERA, pos: [x, 1.6, 5] as Vec3 });

  it('duplica un keyframe della camera alla testina e sostituisce quello che c\'è', () => {
    setState({ camera: cam(0) }); setKeyframe();
    seek(2); setState({ camera: cam(3) }); setKeyframe();
    const [a, b] = store.getState().keyframes;
    seek(2);
    expect(duplicateKeyframe(a.id)).not.toBeNull();
    const ks = store.getState().keyframes;
    expect(ks).toHaveLength(2);
    expect(ks[1].time).toBe(2);
    expect(ks[1].camera.pos[0]).toBe(0);
    expect(ks.some(k => k.id === b.id)).toBe(false);
    // sul keyframe stesso non fa niente
    seek(0);
    expect(duplicateKeyframe(a.id)).toBeNull();
  });

  it('duplica un keyframe di un oggetto', () => {
    setState({ selectedId: MANNEQUIN_ID }); setObjectKey();
    seek(1); moveObject(MANNEQUIN_ID, { pos: [2, 0, 0] }); setObjectKey();
    const first = store.getState().objects[0].keys![0];
    seek(3);
    duplicateObjectKey(MANNEQUIN_ID, first.id);
    const keys = store.getState().objects[0].keys!;
    expect(keys.map(k => k.time)).toEqual([0, 1, 3]);
    expect(keys[2].pos).toEqual([0, 0, 0]);
  });

  it('aggiorna un keyframe con la camera modificata dopo averlo selezionato', () => {
    setState({ camera: cam(0) }); setKeyframe();
    seek(2); setState({ camera: cam(3) }); setKeyframe();
    const id = store.getState().keyframes[1].id;
    setState({ camera: cam(5) });
    refreshKeyframe(id);
    const s = store.getState();
    expect(s.keyframes[1].camera.pos[0]).toBe(5);
    expect(s.dirty).toBe(false);
  });

  it('aggiorna un keyframe di oggetto con la posa spostata a mano', () => {
    setState({ selectedId: MANNEQUIN_ID }); setObjectKey();
    seek(1); moveObject(MANNEQUIN_ID, { pos: [2, 0, 0] }); setObjectKey();
    const id = store.getState().objects[0].keys![1].id;
    moveObject(MANNEQUIN_ID, { pos: [4, 0, 1] });
    refreshObjectKey(MANNEQUIN_ID, id);
    const s = store.getState();
    expect(s.objects[0].keys![1].pos).toEqual([4, 0, 1]);
    expect(s.pendingPoses[MANNEQUIN_ID]).toBeUndefined();
  });
});

describe('camera trascinata in vista regia', () => {
  const c0 = { ...DEFAULT_CAMERA, pos: [0, 1.6, 5] as Vec3, target: [0, 1.6, 0] as Vec3, roll: 0 };

  it('spostandola trasla anche il target e non scende sotto il pavimento', () => {
    const c = moveCameraTo(c0, [2, 1.6, 5]);
    expect(c.target).toEqual([2, 1.6, 0]);
    expect(moveCameraTo(c0, [0, -1, 5]).pos[1]).toBeGreaterThan(0);
  });

  it('l\'orientamento della camera è quello usato per il rendering', () => {
    const c = { ...c0, roll: 20 };
    const cam = new THREE.PerspectiveCamera();
    applyToCamera(cam, c, 1.5);
    expect(cameraQuaternion(c).angleTo(cam.quaternion)).toBeLessThan(1e-6);
  });

  it('ruotarla sul proprio asse fa panoramica e roll mantenendo la distanza', () => {
    const q = cameraQuaternion(c0);
    // panoramica di 90° a sinistra attorno all'asse verticale della camera
    const panned = rotateCameraTo(c0, q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)));
    expect(panned.target[0]).toBeCloseTo(-5);
    expect(panned.target[2]).toBeCloseTo(5);
    expect(panned.roll).toBeCloseTo(0);
    // roll di 30°
    const rolled = rotateCameraTo(c0, cameraQuaternion({ ...c0, roll: 30 }));
    expect(rolled.roll).toBeCloseTo(30);
    expect(rolled.target[2]).toBeCloseTo(0);
    // vicino al roll di partenza, senza salti di 360°
    expect(rollCameraTo({ ...c0, roll: 350 }, cameraQuaternion({ ...c0, roll: 355 })).roll).toBeCloseTo(355);
  });

  it('la selezione della camera sopravvive ad annulla', () => {
    setState({ selectedId: CAMERA_SEL });
    setState({ duration: 6 });
    undo();
    expect(store.getState().selectedId).toBe(CAMERA_SEL);
  });
});

describe('soggetto che entra in campo (test H3 dell\'utente)', () => {
  // camera ferma fino a 2,2 s che guarda dritto davanti a sé; il soggetto arriva da destra
  const cam = (x: number, z: number) => ({ pos: [x, 1.7, z] as Vec3, target: [x, 1.65, 0] as Vec3, roll: 0, focal: 50 });
  const setup = () => setState({
    duration: 8,
    keyframes: [
      { id: 'a', time: 2.1666, camera: cam(1.55, 0.67), easing: 'inout', path: 'arc' },
      { id: 'b', time: 6, camera: { ...cam(-0.36, 3), pos: [-0.36, 1.9, 3] as Vec3, target: [-0.36, 1.645, 0] as Vec3 }, easing: 'inout', path: 'arc' },
    ],
    camera: cam(1.55, 0.67),
    objects: [{
      ...mannequin, color: 'rosso', height: 1.65, pos: [4.5, 0, -6.05], rot: [0, -54, 0],
      keys: [
        { id: 'o1', time: 0, pos: [4.5, 0, -6.05], rot: [0, -54, 0], scale: [1, 1, 1], easing: 'linear' },
        { id: 'o2', time: 3, pos: [1.94, 0, -3.61], rot: [0, -47, 0], scale: [1, 1, 1], easing: 'linear' },
        { id: 'o3', time: 6, pos: [-0.14, 0, -2.54], rot: [0, -94, 0], scale: [1, 1, 1], easing: 'inout' },
      ],
    }],
  });

  it('l\'apertura inquadra la scena e dice che il soggetto non c\'è ancora', () => {
    setup();
    const p = generatePrompt(store.getState());
    expect(p).toContain('Opening frame: static view of the scene, eye level, 50mm lens; the subject is not in frame yet.');
    expect(p).not.toMatch(/Opening frame: close-up/);
    expect(p).toContain('From 0.0s to 2.2s the camera holds still.');
    expect(p).toMatch(/At \d\.\ds the subject enters the frame from the right\./);
  });

  it('le frasi sono in ordine di tempo', () => {
    setup();
    const times = generateRef2vaPrompt(store.getState()).split('\n')
      .map(l => /^(?:From|At) (\d+\.\d)s/.exec(l)?.[1]).filter(Boolean).map(Number);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('la grandezza dell\'inquadratura dipende dalla distanza del soggetto, non del punto mirato', () => {
    setup();
    // a fine movimento il soggetto è a circa 5,5 m: quasi intera (piedi fuori dal bordo), non primo piano
    expect(generatePrompt(store.getState())).toMatch(/Final frame: medium full shot with the lower legs and feet extending beyond the bottom edge/);
  });

  it('versione per il Compiler: corpo narrativo senza sezioni né segnaposto', () => {
    setup();
    // un blocco di scena fermo, come l'"Auto" del test
    const st = store.getState();
    // un blocco senza nome resta un blocco da non riprodurre
    setState({ objects: [...st.objects, { ...st.objects[0], id: 'auto', kind: 'cubo', keys: undefined, label: undefined, pos: [-2, 0.6, -2.8] }] });
    const p = generateCompilerPrompt(store.getState());
    expect(p).toMatch(/^Use the reference video as a combined guide for camera movement and the movement of the mapped character\./);
    expect(p).toContain("The red mannequin represents its assigned character's movement, position and orientation.");
    expect(p).toContain('Render the assigned character, not the red mannequin shape.');
    expect(p).toContain('An 8-second continuous shot in horizontal 16:9 framing, with no cuts.');
    expect(p).toContain('Opening: a static eye-level view with a 50mm lens. The mapped character is initially outside the frame.');
    expect(p).toMatch(/At approximately 0\.\ds, the character begins entering the frame from the right\./);
    expect(p).toContain('From 3.0s to 6.0s, the character continues along the reference trajectory, approaching the camera, and gradually turns approximately 47 degrees to its own right. Preserve its changing screen position and distance from the camera as shown in the reference.');
    // a camera ferma la direzione resta
    expect(p).toContain('approaching the camera while crossing the scene from right toward left');
    expect(p).toContain("Exclude the floor grid and the simple 3D blocks and do not transfer the reference video's audio.");
    expect(p).toContain('From 6.0s to 8.0s, both the camera and the character remain stationary.');
    expect(p).toMatch(/Final composition: .*facing the left of the frame/);
    expect(p).not.toMatch(/<Subject|<Video|subject_definitions|detailed_description|Anna/);
  });

  it('versione per il Compiler: pause di camera e personaggio con inizi scritti diversi restano separate', () => {
    setup();
    const st = store.getState();
    setState({ keyframes: st.keyframes.map(k => k.id === 'b' ? { ...k, time: 5.94 } : k),
      objects: st.objects.map(o => ({ ...o, keys: o.keys!.map(k => k.id === 'o3' ? { ...k, time: 5.96 } : k) })) });
    const p = generateCompilerPrompt(store.getState());
    expect(p).not.toMatch(/both the camera and the character remain stationary/);
    expect(p).toContain('From 5.9s to 8.0s, the camera remains stationary.');
    expect(p).toContain('From 6.0s onward, the mapped character remains stationary in the scene.');
  });

  it('versione per il Compiler: un blocco segnato come soggetto (l’auto che arriva e si ferma)', () => {
    setup();
    const st = store.getState();
    const box = { pos: [-2, 0.6, -7.86] as Vec3, rot: [0, 0, 0] as Vec3, scale: [2.37, 0.93, 3.88] as Vec3 };
    setState({ objects: [...st.objects, { ...st.objects[0], ...box, id: 'auto', kind: 'cubo', color: 'bianco', role: 'subject' as const, height: undefined,
      keys: [
        { id: 'c1', time: 0, ...box, easing: 'inout' },
        { id: 'c2', time: 4.4167, ...box, pos: [-2, 0.6, -3.09] as Vec3, easing: 'inout' },
      ] }] });
    const p = generateCompilerPrompt(store.getState());
    expect(p).toContain('combined guide for camera movement and the movement of the mapped subjects');
    expect(p).toContain("The red mannequin and white box represent their assigned subjects' movement, position and orientation.");
    expect(p).toContain('Render the assigned subjects, not the red mannequin or white box shapes.');
    // misure dell'auto: 3,88 m di lunghezza (z), 2,37 di larghezza (x), 0,93 di altezza
    expect(p).toContain('come from separate references. The white box is about 3.9 m long, 2.4 m wide and 0.93 m tall.');
    expect(p).toContain('Exclude the floor grid and do not transfer');
    expect(p).not.toMatch(/simple 3D blocks|Auto/);
    expect(p).toMatch(/From 0\.0s to 4\.4s, the subject mapped to the white box follows the reference trajectory, approaching the camera/);
    // ferma nella scena mentre la camera si muove ancora
    expect(p).toContain('From 4.4s onward, the subject mapped to the white box remains stationary in the scene while the camera continues moving until 6.0s.');
    expect(p).toContain('From 6.0s to 8.0s, the camera and the character remain stationary.');
    expect(p).toContain('profile view from its left');
    // a sinistra, non al centro (come nella clip)
    expect(p).toContain('The subject mapped to the white box remains partly visible on the left, to the left of the character, matching the reference.');
    expect(p.length).toBeLessThanOrEqual(COMPILER_LIMIT);
  });

  it('i nomi dati in Stage compaiono così come sono scritti in tutti i prompt', () => {
    setup();
    const st = store.getState();
    const box = { pos: [-2, 0.6, -7.86] as Vec3, rot: [0, 0, 0] as Vec3, scale: [2.37, 0.93, 3.88] as Vec3 };
    setState({ objects: [{ ...st.objects[0], label: 'Subject 1' }, { ...st.objects[0], ...box, id: 'auto', kind: 'cubo', color: 'bianco', label: 'Subject 2', role: 'subject' as const, height: undefined,
      keys: [{ id: 'c1', time: 0, ...box, easing: 'inout' }, { id: 'c2', time: 4.4167, ...box, pos: [-2, 0.6, -3.09] as Vec3, easing: 'inout' }] }] });
    const p = generatePrompt(store.getState());
    expect(p).toContain('Subject 1 is not in frame yet.');
    expect(p).toMatch(/profile view from Subject 1's left/);
    expect(p).not.toMatch(/the subject/);
    // il nome vince sul segnaposto di Ref2VA
    expect(generateRef2vaPrompt(store.getState())).toMatch(/At \d\.\ds Subject 1 enters the frame/);
    // nel Compiler il nome è un alias della sagoma: `the red mannequin named "Subject 1"` (guide_label)
    const c = generateCompilerPrompt(store.getState());
    expect(c).toMatch(/^Use the reference video as a combined guide for camera movement and the movement of the mapped subjects\./);
    expect(c).toContain('The red mannequin named "Subject 1" and white box named "Subject 2" represent their assigned subjects\' movement, position and orientation.');
    expect(c).toContain('Render the assigned subjects, not the red mannequin or white box shapes.');
    expect(c).toMatch(/From 0\.0s to 4\.4s, the subject mapped to the white box named "Subject 2" follows the reference trajectory/);
    expect(c).not.toMatch(/<Subject/);
    // un solo personaggio con nome: ogni menzione cita la sagoma con il nome
    setState({ objects: [store.getState().objects[0]] });
    const one = generateCompilerPrompt(store.getState());
    expect(one).toContain('The red mannequin named "Subject 1" represents its assigned character\'s movement, position and orientation.');
    expect(one).toContain('Render the assigned character, not the red mannequin shape.');
    expect(one).toMatch(/the character mapped to the red mannequin named "Subject 1"/);
    expect(one).not.toMatch(/[^"]Subject 1[^"]/);
  });

  it('versione per il Compiler senza figure in movimento: solo camera', () => {
    setup();
    setState({ objects: store.getState().objects.map(o => ({ ...o, keys: undefined })) });
    const p = generateCompilerPrompt(store.getState());
    expect(p).toMatch(/combined guide for camera movement and the mapped character\. Follow its timing and evolving framing, and the character’s position and orientation\./);
    expect(p).not.toMatch(/Transfer the character/);
  });
});

describe('inseguimento (fase 8b)', () => {
  // il manichino cammina da 0 a 3 m verso la camera in 4 s; con turn si gira anche di 90°
  const walk = (turn = 0) => {
    seek(0);
    setObjectKey(MANNEQUIN_ID);
    seek(4);
    moveObject(MANNEQUIN_ID, { pos: [0, 0, 3], rot: [0, turn, 0] });
    setObjectKey(MANNEQUIN_ID);
  };
  const near = (a: Vec3, b: Vec3) => a.forEach((n, i) => expect(n).toBeCloseTo(b[i], 4));

  it('in parallelo la camera trasla con l’oggetto, i keyframe restano nello spazio di base', () => {
    walk();
    seek(0);
    setLock({ follow: 'parallel' });
    const c = cameraAt(store.getState(), 4);
    near(c.pos, [DEFAULT_CAMERA.pos[0], DEFAULT_CAMERA.pos[1], DEFAULT_CAMERA.pos[2] + 3]);
    near(c.target, [DEFAULT_CAMERA.target[0], DEFAULT_CAMERA.target[1], DEFAULT_CAMERA.target[2] + 3]);
    seek(4);
    near(store.getState().camera.pos, DEFAULT_CAMERA.pos);
    near(effectiveCamera(store.getState()).pos, c.pos);
    setKeyframe();
    near(store.getState().keyframes[0].camera.pos, DEFAULT_CAMERA.pos);
  });

  it('alle spalle la camera gira anche con l’oggetto', () => {
    walk(90);
    seek(0);
    setLock({ follow: 'behind' });
    const c = cameraAt(store.getState(), 4);
    const d = new THREE.Vector3(...DEFAULT_CAMERA.pos).applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    near(c.pos, [d.x, d.y, d.z + 3]);
    // la distanza dall'oggetto resta quella di partenza
    expect(new THREE.Vector3(...c.pos).distanceTo(new THREE.Vector3(0, 0, 3))).toBeCloseTo(new THREE.Vector3(...DEFAULT_CAMERA.pos).length(), 4);
  });

  it('attivarlo senza keyframe non fa saltare l’inquadratura', () => {
    walk();
    seek(2);
    const before = effectiveCamera(store.getState());
    setLock({ follow: 'parallel' });
    near(effectiveCamera(store.getState()).pos, before.pos);
  });

  it('il punto di aggancio spostato in vista regia segue la rotazione dell’oggetto', () => {
    walk(90);
    seek(4);
    setLock({ enabled: true });
    // un metro alla destra dello schermo dopo la rotazione = davanti al manichino girato di 90°
    const off = lockOffsetFor(store.getState(), [1, 1.5, 3])!;
    near(off, [0, 1.5, 1]);
  });

  it('i prompt descrivono l’inseguimento invece di una camera ferma', () => {
    walk();
    seek(0);
    setLock({ follow: 'parallel' });
    const p = generatePrompt(store.getState());
    expect(p).toMatch(/the camera travels with the subject, moving backward ahead of it, keeping the same distance\./);
    expect(p).not.toMatch(/locked-off|holds still/);
    const c = generateCompilerPrompt(store.getState());
    expect(c).toMatch(/the camera travels with the character, moving backward ahead of it, keeping the same distance\./);
    expect(c).toMatch(/the mapped character follows the reference trajectory/);
    expect(c).not.toMatch(/Preserve its changing screen position|remains stationary for the whole shot/);
  });

  it('un avvicinamento durante l’inseguimento si descrive rispetto all’oggetto', () => {
    walk();
    seek(0);
    setLock({ follow: 'behind' });
    setKeyframe();
    seek(4);
    setState({ camera: { ...store.getState().camera, pos: [DEFAULT_CAMERA.pos[0] * 0.5, DEFAULT_CAMERA.pos[1], DEFAULT_CAMERA.pos[2] * 0.5] } });
    setKeyframe();
    expect(generatePrompt(store.getState())).toMatch(/From 0\.0s to 4\.0s, while travelling with the subject, the camera dollies in toward the subject/);
  });

  it('camera che indietreggia mentre il soggetto le va incontro: dolly backward, non push-in', () => {
    walk();
    seek(0);
    setKeyframe();
    seek(4);
    setState({ camera: { ...store.getState().camera, pos: [0, DEFAULT_CAMERA.pos[1], DEFAULT_CAMERA.pos[2] + 1.5], target: [0, DEFAULT_CAMERA.target[1], DEFAULT_CAMERA.target[2] + 1.5] } });
    setKeyframe();
    const p = generatePrompt(store.getState());
    expect(p).toMatch(/the camera physically dollies backward, the subject getting closer and larger in frame/);
    expect(p).not.toMatch(/dollies in|push-in/);
    const c = generateCompilerPrompt(store.getState());
    expect(c).toMatch(/the camera physically dollies backward, the character getting closer and larger in frame/);
    expect(c).not.toMatch(/dollies in/);
  });
});

describe('rotazione dal gizmo', () => {
  const quat = (axis: THREE.Vector3, deg: number) => new THREE.Quaternion().setFromAxisAngle(axis, deg * Math.PI / 180);
  const Y = new THREE.Vector3(0, 1, 0);

  it('oltre 90° attorno alla verticale resta su Y, senza ribaltare X e Z', async () => {
    const { continuousEuler } = await import('../engine/rotation');
    let rot: Vec3 = [0, 0, 0];
    for (let deg = 10; deg <= 400; deg += 10) {
      rot = continuousEuler(quat(Y, deg), rot);
      expect(rot[0]).toBeCloseTo(0, 6);
      expect(rot[1]).toBeCloseTo(deg, 6);
      expect(rot[2]).toBeCloseTo(0, 6);
    }
  });

  it('dà sempre lo stesso orientamento', async () => {
    const { continuousEuler } = await import('../engine/rotation');
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.7, 2.4, -1.1));
    const rot = continuousEuler(q, [30, 150, -60]);
    const back = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot.map(v => v * Math.PI / 180) as Vec3));
    expect(Math.abs(back.dot(q))).toBeCloseTo(1, 6);
  });
});

describe('campi numerici', () => {
  it('accetta numeri con punto o virgola, non testo a metà', async () => {
    const { parseNum } = await import('../ui/NumInput');
    expect(parseNum('-90')).toBe(-90);
    expect(parseNum('1,5')).toBe(1.5);
    expect(parseNum('.25')).toBe(0.25);
    expect(parseNum('3.')).toBe(3);
    for (const s of ['', '-', '+', '.', '1e', 'abc', '1,2,3']) expect(parseNum(s)).toBeNull();
  });
});

describe('oggetto importato nel prompt per il Compiler', () => {
  const car = {
    ...mannequin, id: 'car', kind: 'importato' as const, name: 'Object_2', label: 'Range Rover', color: 'bianco' as const, role: 'subject' as const, source: 0, pos: [2, 0, 0] as Vec3,
    keys: [
      { id: 'k1', time: 0, pos: [2, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3, easing: 'inout' as const },
      { id: 'k2', time: 4, pos: [2, 0, -6] as Vec3, rot: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3, easing: 'inout' as const },
    ],
  };

  it('usa il nome scelto in Stage, con il colore e come blockout', () => {
    setState({ objects: [mannequin, car] });
    const s = store.getState();
    const compiler = generateCompilerPrompt(s);
    expect(generatePrompt(s)).toContain('Range Rover');
    expect(compiler).toContain('The gray mannequin and white Range Rover blockout represent');
    expect(compiler).toContain('not the gray mannequin or white Range Rover blockout shapes');
    expect(compiler).toContain('the subject mapped to the white Range Rover blockout');
    expect(compiler).not.toContain('Object_2');
  });

  it('senza colore se la scena mostra i materiali di Blender', () => {
    setState({ objects: [mannequin, { ...car, label: 'the Evoque blockout' }], style: { ...DEFAULT_STYLE, sceneLook: 'colori' } });
    const compiler = generateCompilerPrompt(store.getState());
    expect(compiler).toContain('not the gray mannequin or Evoque blockout shapes');
    expect(compiler).not.toContain('white Evoque');
    expect(compiler).not.toContain('blockout blockout');
  });
});

describe('nuovo progetto', () => {
  it('svuota la scena e riporta tutto allo stato iniziale', () => {
    addObject('cubo');
    setKeyframe();
    setState({ duration: 12, fps: 30, aspect: '9:16', handheld: { enabled: true, intensity: 0.8, frequency: 2, seed: 3 },
      style: { ...DEFAULT_STYLE, grid: 'scacchiera' }, lock: { enabled: true, targetId: null, offset: [0, 1, 0], follow: 'behind' },
      camera: { ...DEFAULT_CAMERA, focal: 85 }, thirds: true });
    newProject();
    const s = store.getState();
    expect(s.keyframes).toEqual([]);
    expect(s.objects.map(o => o.kind)).toEqual(['manichino']);
    expect(s.subjectId).toBe(MANNEQUIN_ID);
    expect([s.duration, s.fps, s.aspect, s.thirds]).toEqual([5, 24, '16:9', false]);
    expect(s.handheld.enabled).toBe(false);
    expect(s.style).toEqual(DEFAULT_STYLE);
    expect(s.lock.enabled).toBe(false);
    expect(s.lock.follow).toBeUndefined();
    expect(s.camera).toEqual(DEFAULT_CAMERA);
    expect(s.blenderScene).toBeNull();
    expect(s.dirty).toBe(false);
  });
});

describe('posa del manichino', () => {
  const rigOf = () => {
    const g = buildMannequin(new THREE.MeshBasicMaterial());
    return { g, rig: g.children.find(c => c.userData.part === 'manichino')! };
  };
  const lowest = (root: THREE.Object3D) => {
    root.updateMatrixWorld(true);
    return new THREE.Box3().setFromObject(root.children.find(c => c.userData.part === 'manichino')!, true).min.y;
  };

  it('in posa neutra il manichino è quello di sempre: piedi a terra, testa a 1,78 m', () => {
    const { g, rig } = rigOf();
    applyPose(rig, undefined);
    expect(rig.position.y).toBeCloseTo(0, 3);
    expect(lowest(g)).toBeCloseTo(0, 3);
    g.updateMatrixWorld(true);
    expect(new THREE.Box3().setFromObject(rig, true).max.y).toBeCloseTo(1.78, 2);
  });

  it('blocco e cilindro prendono l\'altezza della posa: 1,8 m in piedi, più bassi da seduti', () => {
    const { g, rig } = rigOf();
    const proxyTop = () => {
      const b = g.children.find(c => c.userData.part === 'blocco')!;
      g.updateMatrixWorld(true);
      return new THREE.Box3().setFromObject(b, true).max.y;
    };
    applyPose(rig, undefined);
    expect(proxyTop()).toBeCloseTo(1.8, 3);
    applyPose(rig, { lArmSide: 170, rArmSide: 170 });
    expect(proxyTop()).toBeCloseTo(1.8, 3);
    applyPose(rig, { lLegForward: 90, lKnee: 90, rLegForward: 90, rKnee: 90 });
    const seated = proxyTop();
    expect(seated).toBeLessThan(1.5);
    expect(seated).toBeGreaterThan(1.2);
    const b = g.children.find(c => c.userData.part === 'blocco')!;
    expect(new THREE.Box3().setFromObject(b, true).min.y).toBeCloseTo(0, 3);
  });

  it('piegando le gambe si abbassa e i piedi restano a terra', () => {
    const { g, rig } = rigOf();
    applyPose(rig, { lLegForward: 90, lKnee: 90, rLegForward: 90, rKnee: 90 });
    expect(rig.position.y).toBeLessThan(-0.3);
    expect(lowest(g)).toBeCloseTo(0, 3);
  });

  it('il braccio sinistro alzato in avanti va verso +Z, aperto va verso +X', () => {
    const { g, rig } = rigOf();
    const hand = () => {
      g.updateMatrixWorld(true);
      let p = new THREE.Vector3();
      rig.traverse(o => { if (o.userData.joint === 'lElbow') p = o.getWorldPosition(new THREE.Vector3()); });
      return p;
    };
    applyPose(rig, { lArmForward: 90 });
    expect(hand().z).toBeGreaterThan(0.2);
    applyPose(rig, { lArmSide: 90 });
    expect(hand().x).toBeGreaterThan(0.45);
    applyPose(rig, { headTurn: 45 });
    let visor = new THREE.Vector3();
    g.updateMatrixWorld(true);
    rig.traverse(o => { if (o.userData.joint === 'neck') visor = new THREE.Vector3(0, 0, 1).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion())); });
    expect(visor.x).toBeGreaterThan(0.5);
  });

  it('accovacciato: l’aggancio segue la testa e l’inquadratura misura il corpo vero', () => {
    const crouch = { lLegForward: 100, lKnee: 120, rLegForward: 100, rKnee: 120, torsoBend: 30 };
    const shot = (pose?: typeof crouch) => {
      setState({ objects: [{ ...mannequin, pose }], camera: { pos: [0, 1.35, 2.4], target: [0, 1.35, 0], roll: 0, focal: 35 }, lock: { enabled: true, offset: [0, 1.65, 0] } });
      return { target: cameraAt(store.getState(), 0).target, prompt: generatePrompt(store.getState()), compiler: generateCompilerPrompt(store.getState()) };
    };
    const standing = shot();
    expect(standing.target[1]).toBeCloseTo(1.65, 3);
    expect(standing.prompt).toMatch(/Opening frame: medium shot of the subject/);
    const low = shot(crouch);
    expect(low.target[1]).toBeLessThan(1.25);
    expect(low.target[2]).toBeGreaterThan(0.1);
    expect(low.prompt).toMatch(/Opening frame: medium full shot of the subject framed from the knees up/);
    expect(low.compiler).toMatch(/medium full shot of the mapped character, from the front, facing the camera, framed from the knees up/);
  });

  it('il punto agganciato spostato a mano su un manichino in posa resta dove lo si mette', () => {
    setState({ objects: [{ ...mannequin, pose: { torsoBend: 40, headNod: 20 } }], lock: { enabled: true, offset: [0, 1.65, 0] } });
    const p = cameraAt(store.getState(), 0).target;
    const moved: Vec3 = [p[0] + 0.05, p[1] - 0.04, p[2]];
    const off = lockOffsetFor(store.getState(), moved)!;
    setState({ lock: { ...store.getState().lock, offset: off } });
    const q = cameraAt(store.getState(), 0).target;
    q.forEach((n, i) => expect(n).toBeCloseTo(moved[i], 4));
  });

  it('le pose pronte restano sul pavimento: sdraiato è lungo e basso', () => {
    for (const id of POSE_PRESET_IDS) {
      const { g, rig } = rigOf();
      applyPose(rig, POSE_PRESETS[id]);
      expect(lowest(g), id).toBeCloseTo(0, 3);
      expect(cleanPose(POSE_PRESETS[id]), id).toEqual(id === 'standing' ? undefined : POSE_PRESETS[id]);
    }
    const { g, rig } = rigOf();
    applyPose(rig, POSE_PRESETS.lieBack);
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rig, true);
    expect(box.max.y).toBeLessThan(0.45);
    expect(box.max.z - box.min.z).toBeGreaterThan(1.5);
  });

  it('il manichino non scende sotto il pavimento', () => {
    moveObject(MANNEQUIN_ID, { pos: [1, -0.5, 2] });
    expect(store.getState().objects[0].pos).toEqual([1, 0, 2]);
    moveObject(MANNEQUIN_ID, { pos: [1, 0.6, 2] });
    expect(store.getState().objects[0].pos).toEqual([1, 0.6, 2]);
  });

  it('posa pulita, specchiata e caricata da un progetto', async () => {
    expect(cleanPose({ lElbow: 400, foo: 3, headTurn: 0, rKnee: 'x' })).toEqual({ lElbow: 145 });
    expect(cleanPose({})).toBeUndefined();
    expect(mirrorPose({ lArmForward: 40, lElbow: 30, rKnee: 20 }, 'l')).toEqual({ lArmForward: 40, lElbow: 30, rArmForward: 40, rElbow: 30 });
    const { openProject } = await import('../project');
    const file = { format: 'stage-project', version: 3, savedAt: '', data: { objects: [{ ...mannequin, pose: { headNod: 30, bad: 9 } }], keyframes: [] } };
    await openProject(new File([JSON.stringify(file)], 'p.stage.json'));
    expect(store.getState().objects[0].pose).toEqual({ headNod: 30 });
  });
});
