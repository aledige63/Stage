import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { BASE_SIZE, type BoxCell, CAMERA_SEL, DEFAULT_LIGHT, colorCss, flashNotice, isCameraSel, MANNEQUIN_HEIGHT, objectHeight, objectSize, store, setState, TARGET_SEL, type AppState, type CameraState, type ObjectPose, type ObjectKind, type StyleState, type Vec3 } from '../store';
import {
  applyToCamera, aspectValue, cameraQuaternion, crane, distance, dolly, dollyBlocked, moveCameraTo, orbit, pan, pedestal, roll, rollCameraTo, rotateCameraTo, step, tilt,
  truck, zoom,
} from './cameraOps';
import { buildEnvironment } from './environment';
import { lightVector } from './photoMatch';
import { buildMannequin } from './mannequin';
import { applyPose } from './pose';
import { held, KEYMAP } from './input';
import { samplePath } from './interpolation';
import { handheldShake, type Shake } from './handheld';
import { parseScene } from './blenderImport';
import { continuousEuler } from './rotation';
import { advance, bindTimelineShortcuts, canExtrude, extrudeObject, faceMoveInfo, moveFace, moveObject, moveObjects, pause, removeCell, setExtrudeDepth, setLock } from '../timeline';
import { bindGroupShortcuts, clickObject, enterObject, openSceneMenu, selectionIds } from '../groups';
import { cellAt, cellsOf, faceFromNormal, type BoxFace, type CellSide } from './extrude';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bodyPoseAt, cameraAt, currentPose, effectiveCamera, followMode, lockOffsetFor, objectAt, sampleCameraPath, sampleObjectPath, toBaseCamera } from './subjectMotion';
import { bindHistoryShortcuts } from '../history';

const DEG = Math.PI / 180;
/** Shift: il gizmo si muove a questa frazione della velocità */
const FINE_GIZMO = 0.2;

interface GizmoDrag {
  pos0: THREE.Vector3;
  scale0: THREE.Vector3;
  /** scala da un lato: lato afferrato lungo X, Y, Z dell'oggetto (+1, -1, 0 = asse non trascinato) */
  sides: Vec3;
  shift: boolean;
  rawP: THREE.Vector3; rawQ: THREE.Quaternion; rawS: THREE.Vector3;
  appP: THREE.Vector3; appQ: THREE.Quaternion; appS: THREE.Vector3;
  lastP: THREE.Vector3; lastQ: THREE.Quaternion; lastS: THREE.Vector3;
}

export interface EngineElements {
  shotArea: HTMLElement;
  shotFrame: HTMLElement;
  shotCanvas: HTMLCanvasElement;
  dirArea: HTMLElement;
  dirCanvas: HTMLCanvasElement;
}

/** Engine attivo, usato dall'export per disegnare i fotogrammi. */
export let currentEngine: Engine | null = null;

/** Lati da cui guardare la scena nella vista regia. */
export type DirSide = 'top' | 'bottom' | 'left' | 'right' | 'front' | 'back';
const SIDE_DIRS: Record<DirSide, [number, number, number]> = {
  top: [0, 1, 0], bottom: [0, -1, 0], left: [-1, 0, 0], right: [1, 0, 0], front: [0, 0, 1], back: [0, 0, -1],
};
/** limite della vista regia: di base non si scende sotto il pavimento */
const DIR_MAX_POLAR = Math.PI / 2 - 0.02;

export interface FrameRenderer {
  canvas: HTMLCanvasElement;
  /** time: istante della timeline per la posa degli oggetti */
  render(camera: CameraState, shake: Shake | undefined, time: number): void;
  dispose(): void;
}

function makeRenderer(canvas: HTMLCanvasElement) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true });
  r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.shadowMap.enabled = true;
  // PCFSoftShadowMap è deprecato da Three.js r186: PCFShadowMap dà lo stesso risultato
  r.shadowMap.type = THREE.PCFShadowMap;
  return r;
}

function makePrimitive(kind: Exclude<ObjectKind, 'manichino' | 'importato'>): THREE.Mesh {
  const geo = {
    cubo: () => new THREE.BoxGeometry(1, 1, 1),
    sfera: () => new THREE.SphereGeometry(0.5, 48, 24),
    cilindro: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 48),
    pannello: () => new THREE.BoxGeometry(2, 2, 0.05),
  }[kind]();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.8 }));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Forma di un blocco modellato: una scatola per cella, nel sistema dell'oggetto. */
function cellsGeometry(cells: BoxCell[]): THREE.BufferGeometry {
  const parts = cells.map(c => new THREE.BoxGeometry(c.max[0] - c.min[0], c.max[1] - c.min[1], c.max[2] - c.min[2])
    .translate((c.max[0] + c.min[0]) / 2, (c.max[1] + c.min[1]) / 2, (c.max[2] + c.min[2]) / 2));
  const geo = mergeGeometries(parts) ?? parts[0];
  for (const p of parts) if (p !== geo) p.dispose();
  return geo;
}

/** Spigoli di un blocco modellato: i 12 di ogni cella, così resta lo spigolo dove si è estruso. */
function cellsEdges(cells: BoxCell[]): THREE.BufferGeometry {
  const pts: number[] = [];
  for (const c of cells) {
    const v = (x: number, y: number, z: number) => [x ? c.max[0] : c.min[0], y ? c.max[1] : c.min[1], z ? c.max[2] : c.min[2]];
    for (const [a, b] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]) {
      pts.push(...v(a & 4, a & 2, a & 1), ...v(b & 4, b & 2, b & 1));
    }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
}

function disposeTree(root: THREE.Object3D) {
  root.traverse(o => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) mat.dispose();
  });
}

/** Materiali originali di Blender o grigio neutro, con il tono dell'oggetto. */
function applySceneLook(node: THREE.Object3D, color: string, look: StyleState['sceneLook']) {
  node.traverse(c => {
    const mesh = c as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.original ??= mesh.material;
    mesh.userData.gray ??= new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide });
    const gray = mesh.userData.gray as THREE.MeshStandardMaterial;
    gray.color.set(color);
    mesh.material = look === 'grigio' ? gray : mesh.userData.original;
  });
}

/** Un raggio colpisce anche ciò che è nascosto: conta solo quel che si vede. */
function isShown(o: THREE.Object3D | null) {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/**
 * Scena 3D con due viste:
 * - vista camera: l'inquadratura finale (quella che verrà esportata)
 * - vista regia: navigazione libera, mostra la camera e permette di spostare gli oggetti
 */
export class Engine {
  private scene = new THREE.Scene();
  private shotCam = new THREE.PerspectiveCamera(40, 16 / 9, 0.05, 300);
  private dirCam = new THREE.PerspectiveCamera(45, 1, 0.05, 500);
  private shotR: THREE.WebGLRenderer;
  private dirR: THREE.WebGLRenderer;
  private orbitControls: OrbitControls;
  private gizmo: TransformControls;
  private gizmoHelper: THREE.Object3D;
  private camHandle = new THREE.Object3D();
  private targetHandle = new THREE.Object3D();

  // elementi visibili solo in vista regia
  private helpers = new THREE.Group();
  private sun = new THREE.DirectionalLight(0xffffff, 2.2);
  /** in vista regia: da dove arriva la luce scelta dall'utente */
  private sunMark = new THREE.Group();
  private proxyCam = new THREE.PerspectiveCamera();
  private camHelper: THREE.CameraHelper;
  private camBody: THREE.Mesh;
  private aimLine: THREE.Line;
  private targetMark: THREE.Mesh;
  private pathLine: THREE.Line;
  // altezza della camera da terra, in vista regia
  private heightLine: THREE.Line;
  private heightLabel: THREE.Sprite;
  private heightCanvas = document.createElement('canvas');
  private heightText = '';
  private keyMarks = new THREE.Group();
  // percorsi degli oggetti animati e loro keyframe
  private objectPaths = new THREE.Group();

  private env: THREE.Group | null = null;
  private nodes = new Map<string, THREE.Object3D>();
  // scena importata: si sposta e ruota tutta insieme
  private blenderRoot = new THREE.Group();
  private blenderRoots: THREE.Object3D[] | null = null;
  private blenderId: string | null = null;

  private els: EngineElements;
  private abort = new AbortController();
  private resizeObserver: ResizeObserver;
  private unsubscribe: () => void;
  private raf = 0;
  private last = performance.now();
  private fast = false;
  /** perno del gizmo quando si muovono più oggetti insieme (gruppo o selezione con Shift) */
  private pivot = new THREE.Object3D();
  /** trascinamento di più oggetti: matrice del perno e di ogni oggetto all'inizio */
  private groupDrag: { pivot0Inv: THREE.Matrix4; members: Map<string, THREE.Matrix4> } | null = null;
  /** contorni degli oggetti selezionati (solo vista regia) */
  private outlines = new THREE.Group();
  private outlinePairs: { line: THREE.LineSegments; mesh: THREE.Object3D }[] = [];
  private outlineKey = '';
  /** faccia di un blocco selezionato sotto il puntatore: si illumina (quella che E estruderebbe) */
  private hoverFace: { id: string; face: BoxFace; cell: number } | null = null;
  /**
   * Estrusione in corso (E): la cella nuova segue il mouse lungo la normale della faccia finché un clic o
   * Invio la conferma (Esc o il destro la annullano). Punto e direzione nel mondo, profondità in metri.
   */
  private extruding: {
    kind: 'extrude' | 'move'; id: string; cell: number; face: BoxFace; origin: THREE.Vector3; dir: THREE.Vector3; t0: number;
    /** misura di partenza in metri: profondità della parte nuova (E) o 0 (G) */
    value0: number;
    /** scala dell'oggetto lungo l'asse della faccia (metri per unità del blocco di base) */
    scale: number;
    /** G: facce che si muovono insieme, spostamento ammesso e ultimo applicato (unità del blocco) */
    sides?: CellSide[]; range?: { lo: number; hi: number }; applied: number;
    /** cifre scritte con la tastiera (cm), al posto del mouse */
    typed: string | null;
  } | null = null;
  private faceMark = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  /** Shift premuto: il gizmo si muove piano */
  private shiftHeld = false;
  /** trascinamento del gizmo in corso: posa di partenza, lati fermi per la scala, ancore del movimento fine */
  private gizmoDrag: GizmoDrag | null = null;
  /** durante l'export l'anteprima si ferma per lasciare la GPU all'encoder */
  suspended = false;

  constructor(els: EngineElements) {
    this.els = els;
    const s = store.getState();

    // luci
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x5a5a5a, 1.4));
    const sun = this.sun;
    sun.position.set(4, 8, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 30 });
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    this.env = buildEnvironment(this.scene, s.style, null);
    // renderer
    this.shotR = makeRenderer(els.shotCanvas);
    this.dirR = makeRenderer(els.dirCanvas);

    // vista regia
    this.dirCam.position.set(7, 6, 9);
    this.orbitControls = new OrbitControls(this.dirCam, els.dirCanvas);
    this.orbitControls.target.set(0, 0.8, 0);
    this.orbitControls.enableDamping = true;
    this.orbitControls.maxPolarAngle = DIR_MAX_POLAR;

    this.gizmo = new TransformControls(this.dirCam, els.dirCanvas);
    this.gizmo.setSize(0.8);
    this.gizmoHelper = this.gizmo.getHelper();
    this.scene.add(this.gizmoHelper);
    this.gizmo.addEventListener('dragging-changed', e => {
      const dragging = (e as unknown as { value: boolean }).value;
      this.orbitControls.enabled = !dragging;
      if (dragging) {
        pause();
        return;
      }
      this.gizmoDrag = null;
      this.groupDrag = null;
      // a fine trascinamento le maniglie tornano esattamente su camera e target
      if (isCameraSel(store.getState().selectedId)) this.syncCameraHandles(store.getState(), true);
    });
    this.gizmo.addEventListener('mouseDown', () => this.startGizmoDrag());
    this.gizmo.addEventListener('objectChange', () => {
      this.refineGizmoDrag();
      if (this.gizmo.object === this.camHandle) this.writeBackCamera();
      else if (this.gizmo.object === this.targetHandle) this.writeBackTarget();
      else if (this.gizmo.object === this.pivot) this.writeBackGroup();
      else this.writeBackSelected();
    });
    // maniglie invisibili a cui si aggancia il gizmo quando si seleziona camera o target
    this.scene.add(this.camHandle, this.targetHandle, this.pivot);
    this.helpers.add(this.outlines);
    this.faceMark.matrixAutoUpdate = false;
    this.faceMark.visible = false;
    this.helpers.add(this.faceMark);

    // camera disegnata in vista regia
    this.proxyCam.far = 1.2;
    this.camHelper = new THREE.CameraHelper(this.proxyCam);
    this.camHelper.setColors(
      new THREE.Color(0xf0a050), new THREE.Color(0xf0a050), new THREE.Color(0xffffff),
      new THREE.Color(0xf0a050), new THREE.Color(0x888888),
    );
    this.camBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.2, 0.32),
      new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: 0.5 }),
    );
    this.aimLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineDashedMaterial({ color: 0xf0a050, dashSize: 0.15, gapSize: 0.1 }),
    );
    this.targetMark = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.07),
      new THREE.MeshBasicMaterial({ color: 0xf0a050, wireframe: true }),
    );
    this.pathLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0xf0a050 }),
    );
    this.heightLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.08, gapSize: 0.06 }),
    );
    this.heightCanvas.width = 256;
    this.heightCanvas.height = 96;
    const labelTex = new THREE.CanvasTexture(this.heightCanvas);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    this.heightLabel = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex, depthTest: false, transparent: true }));
    this.heightLabel.scale.set(0.6, 0.225, 1);
    this.heightLabel.renderOrder = 10;
    this.helpers.add(this.camHelper, this.camBody, this.aimLine, this.targetMark, this.pathLine, this.keyMarks,
      this.heightLine, this.heightLabel, this.objectPaths);
    this.scene.add(this.helpers);

    // sole in vista regia: sfera gialla e linea tratteggiata verso l'origine
    this.sunMark.add(
      new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffd23f })),
      new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        new THREE.LineDashedMaterial({ color: 0xffd23f, dashSize: 0.2, gapSize: 0.12 })),
    );
    this.helpers.add(this.sunMark);
    this.syncLight(s);

    this.scene.add(this.blenderRoot);
    this.syncBlender(s);
    this.syncObjects(s);
    this.rebuildPath(s);
    this.rebuildObjectPaths(s);
    this.bindShotInput();
    this.bindDirectorInput();
    bindTimelineShortcuts(this.abort.signal);
    bindHistoryShortcuts(this.abort.signal);
    bindGroupShortcuts(this.abort.signal);

    this.unsubscribe = store.subscribe((next, prev) => this.onStateChange(next, prev));
    this.resizeObserver = new ResizeObserver(() => this.layout());
    this.resizeObserver.observe(els.shotArea);
    this.resizeObserver.observe(els.dirArea);
    this.layout();
    this.raf = requestAnimationFrame(this.tick);
    currentEngine = this;
    // solo in sviluppo, per i controlli dalla console
    if (import.meta.env.DEV) Object.assign((window as unknown as { stage?: object }).stage ?? {}, { engine: this });
  }

  /**
   * Vista regia da un lato della scena (sopra, sotto, sinistra, destra, davanti, dietro): stesso punto
   * guardato e stessa distanza. Da sotto si può guardare oltre il pavimento finché non si sceglie un
   * altro lato.
   */
  viewFrom(side: DirSide) {
    const c = this.orbitControls;
    const dist = Math.max(0.5, this.dirCam.position.distanceTo(c.target));
    const d = new THREE.Vector3(...SIDE_DIRS[side]);
    // dall'alto e dal basso un filo inclinati verso il davanti: la vista resta orientata (niente capovolte)
    if (side === 'top' || side === 'bottom') d.z = 1e-3;
    c.maxPolarAngle = side === 'bottom' ? Math.PI : DIR_MAX_POLAR;
    this.dirCam.position.copy(c.target).addScaledVector(d.normalize(), dist);
    this.dirCam.lookAt(c.target);
    c.update();
  }

  dispose() {
    if (currentEngine === this) currentEngine = null;
    this.blenderId = null;
    cancelAnimationFrame(this.raf);
    this.abort.abort();
    this.unsubscribe();
    this.resizeObserver.disconnect();
    this.gizmo.dispose();
    this.orbitControls.dispose();
    this.shotR.dispose();
    this.dirR.dispose();
    held.clear();
  }

  // -------------------------------------------------------------------------
  // Stato → scena
  // -------------------------------------------------------------------------

  private onStateChange(s: AppState, prev: AppState) {
    if (s.style !== prev.style) {
      this.env = buildEnvironment(this.scene, s.style, this.env);
      if (s.style.light !== prev.style.light) this.syncLight(s);
    }
    if (s.blenderScene !== prev.blenderScene) this.syncBlender(s);
    if (s.objects !== prev.objects || s.selectedId !== prev.selectedId || s.selectedIds !== prev.selectedIds || s.gizmo !== prev.gizmo || s.style !== prev.style || s.lock !== prev.lock) {
      this.syncObjects(s);
    }
    if (s.aspect !== prev.aspect) this.layout();
    // con l'inseguimento il percorso dipende anche dall'oggetto seguito
    const following = followMode(s) !== 'off' || followMode(prev) !== 'off';
    if (s.keyframes !== prev.keyframes || s.selectedKey !== prev.selectedKey
      || (following && (s.objects !== prev.objects || s.lock !== prev.lock || s.duration !== prev.duration))) this.rebuildPath(s);
    if (s.objects !== prev.objects || s.selectedObjKey !== prev.selectedObjKey) this.rebuildObjectPaths(s);
  }

  private rebuildObjectPaths(s: AppState) {
    for (const child of [...this.objectPaths.children]) {
      disposeTree(child);
      this.objectPaths.remove(child);
    }
    for (const o of s.objects) {
      if (!o.keys?.length) continue;
      const color = new THREE.Color(colorCss(o));
      const pts = sampleObjectPath(o.keys, 200).map(p => new THREE.Vector3(...p));
      if (pts.length) this.objectPaths.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color })));
      for (const k of o.keys) {
        const selected = k.id === s.selectedObjKey;
        const m = new THREE.Mesh(
          new THREE.SphereGeometry(selected ? 0.09 : 0.06, 12, 8),
          new THREE.MeshBasicMaterial({ color: selected ? 0xffffff : color }),
        );
        m.position.set(k.pos[0], k.pos[1] + 0.02, k.pos[2]);
        this.objectPaths.add(m);
      }
    }
  }

  /** Ogni oggetto segue la sua timeline (t assente = posa mostrata ora, anche se spostata a mano). */
  private placeObjects(t?: number) {
    const s = store.getState();
    for (const o of s.objects) {
      const node = this.nodes.get(o.id);
      if (!node) continue;
      const p = t === undefined ? currentPose(s, o) : objectAt(o, t);
      node.position.set(...p.pos);
      if (o.kind === 'manichino') {
        // il manichino ruota solo attorno all'asse verticale e si scala con la sua altezza
        node.rotation.set(0, p.rot[1] * DEG, 0);
        node.scale.setScalar(objectHeight(o) / MANNEQUIN_HEIGHT);
        // posa del corpo nel tempo (pose animate), o quella in sospeso se l'utente la sta cambiando
        applyPose(node.userData.rig as THREE.Object3D, t === undefined ? currentPose(s, o).pose : bodyPoseAt(o, t));
      } else {
        node.rotation.set(p.rot[0] * DEG, p.rot[1] * DEG, p.rot[2] * DEG);
        node.scale.set(...p.scale);
      }
    }
  }

  /** Percorso della camera e posizioni dei keyframe, visibili in vista regia. */
  private rebuildPath(s: AppState) {
    const follows = followMode(s) !== 'off';
    const pts = (follows ? (s.keyframes.length ? sampleCameraPath(s, 200) : []) : samplePath(s.keyframes, 200)).map(p => new THREE.Vector3(...p));
    this.pathLine.geometry.dispose();
    this.pathLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);

    for (const m of [...this.keyMarks.children] as THREE.Mesh[]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      this.keyMarks.remove(m);
    }
    for (const k of s.keyframes) {
      const selected = k.id === s.selectedKey;
      const m = new THREE.Mesh(
        new THREE.OctahedronGeometry(selected ? 0.09 : 0.06),
        new THREE.MeshBasicMaterial({ color: selected ? 0xffffff : 0xf0a050 }),
      );
      m.position.set(...(follows ? cameraAt(s, k.time).pos : k.camera.pos));
      this.keyMarks.add(m);
    }
  }

  /** Direzione del sole: quella scelta dall'utente o quella di sempre. */
  private syncLight(s: AppState) {
    const v = lightVector(s.style.light ?? DEFAULT_LIGHT);
    // la distanza non cambia la luce (è parallela): conta per la camera delle ombre
    this.sun.position.set(v[0] * 15, v[1] * 15, v[2] * 15);
    this.sunMark.visible = !!s.style.light;
    this.sunMark.position.copy(this.sun.position).multiplyScalar(0.4);
    const line = this.sunMark.children[1] as THREE.Line;
    const pos = line.geometry.attributes.position as THREE.BufferAttribute;
    pos.setXYZ(1, -this.sunMark.position.x, -this.sunMark.position.y, -this.sunMark.position.z);
    pos.needsUpdate = true;
    line.computeLineDistances();
  }

  private syncBlender(s: AppState) {
    const b = s.blenderScene;
    this.blenderRoot.position.set(...(b?.offset ?? [0, 0, 0]));
    this.blenderRoot.rotation.y = (b?.yaw ?? 0) * DEG;
    const id = b?.glb ? b.id : null;
    if (id === this.blenderId) return;
    this.blenderId = id;
    this.blenderRoots = null;
    if (!id) return;
    parseScene(id, b!.glb).then(parsed => {
      if (this.blenderId !== id) return;
      this.blenderRoots = parsed.roots;
      this.syncObjects(store.getState());
    }).catch(err => console.error(err));
  }

  private syncObjects(s: AppState) {
    const ids = new Set(s.objects.map(o => o.id));
    for (const [id, node] of this.nodes) {
      if (ids.has(id)) continue;
      if (this.gizmo.object === node) this.gizmo.detach();
      node.removeFromParent();
      this.nodes.delete(id);
      // gli oggetti importati restano disponibili per annulla/ripeti
      if (!node.userData.imported) disposeTree(node);
    }

    for (const o of s.objects) {
      let node = this.nodes.get(o.id);
      if (!node) {
        if (o.kind === 'importato') {
          // il file è ancora in lettura: l'oggetto arriverà alla fine di syncBlender
          node = this.blenderRoots?.[o.source ?? -1];
          if (!node) continue;
          node.userData.imported = true;
          this.blenderRoot.add(node);
        } else if (o.kind === 'manichino') {
          // materiale proprio: ogni manichino ha il suo colore
          const mat = new THREE.MeshStandardMaterial({ roughness: 0.6 });
          node = buildMannequin(mat);
          node.userData.mat = mat;
          node.userData.rig = node.children.find(c => c.userData.part === 'manichino');
          this.scene.add(node);
        } else {
          node = makePrimitive(o.kind);
          this.scene.add(node);
        }
        node.userData.id = o.id;
        node.userData.kind = o.kind;
        this.nodes.set(o.id, node);
      }
      if (o.kind === 'cubo' || o.kind === 'pannello') {
        // forma modellata: si ricostruisce solo quando cambiano le celle
        const key = o.cells?.length ? JSON.stringify(o.cells) : '';
        if (node.userData.cellsKey !== (key || undefined) && (key || node.userData.cellsKey)) {
          const mesh = node as THREE.Mesh;
          mesh.geometry.dispose();
          (node.userData.edges as THREE.BufferGeometry | undefined)?.dispose();
          mesh.geometry = key ? cellsGeometry(o.cells!) : makePrimitive(o.kind).geometry;
          node.userData.edges = key ? cellsEdges(o.cells!) : undefined;
          node.userData.cellsKey = key || undefined;
        }
      }
      node.visible = !o.hidden;
      const color = colorCss(o);
      if (o.kind === 'manichino') (node.userData.mat as THREE.MeshStandardMaterial).color.set(color);
      else if (o.kind === 'importato') applySceneLook(node, color, s.style.sceneLook);
      else ((node as THREE.Mesh).material as THREE.MeshStandardMaterial).color.set(color);
      // ombre: si possono togliere a tutta la scena (stile) o a un oggetto
      const cast = s.style.shadows !== false && !o.noShadow;
      node.traverse(c => { if ((c as THREE.Mesh).isMesh) c.castShadow = cast; });
    }
    this.placeObjects();
    const sel = selectionIds(s);
    this.syncOutlines(s, sel);

    if (isCameraSel(s.selectedId)) {
      this.attachCameraGizmo(s);
      return;
    }
    this.gizmo.space = 'world';
    if (sel.length > 1) {
      this.attachGroupGizmo(s, sel);
      return;
    }
    const selected = s.selectedId ? this.nodes.get(s.selectedId) : undefined;
    if (selected) {
      if (this.gizmo.object !== selected) this.gizmo.attach(selected);
      const isMannequin = selected.userData.kind === 'manichino';
      const mode = isMannequin && s.gizmo === 'scale' ? 'translate' : s.gizmo;
      this.gizmo.setMode(mode);
      // il manichino ruota solo attorno all'asse verticale
      const onlyY = isMannequin && mode === 'rotate';
      this.gizmo.showX = !onlyY;
      this.gizmo.showZ = !onlyY;
      this.gizmo.showY = true;
    } else if (this.gizmo.object) {
      this.gizmo.detach();
    }
  }

  /**
   * Più oggetti insieme: il gizmo si aggancia a un perno al centro del loro ingombro. Si spostano e
   * ruotano come un blocco unico (niente scala); con un manichino nel gruppo si ruota solo attorno
   * alla verticale.
   */
  private attachGroupGizmo(s: AppState, ids: string[]) {
    if (!this.gizmo.dragging) {
      const box = new THREE.Box3();
      for (const id of ids) {
        const n = this.nodes.get(id);
        if (n) box.expandByObject(n);
      }
      if (!box.isEmpty()) box.getCenter(this.pivot.position);
      this.pivot.quaternion.identity();
      this.pivot.scale.set(1, 1, 1);
      this.pivot.updateMatrixWorld();
    }
    if (this.gizmo.object !== this.pivot) this.gizmo.attach(this.pivot);
    const mode = s.gizmo === 'rotate' ? 'rotate' : 'translate';
    this.gizmo.setMode(mode);
    const onlyY = mode === 'rotate' && ids.some(id => s.objects.find(o => o.id === id)?.kind === 'manichino');
    this.gizmo.showX = !onlyY;
    this.gizmo.showZ = !onlyY;
    this.gizmo.showY = true;
  }

  /** Il perno si è mosso: ogni oggetto segue con la stessa trasformazione, dall'inizio del trascinamento. */
  private writeBackGroup() {
    const g = this.groupDrag;
    if (!g) return;
    this.pivot.updateMatrix();
    const delta = this.pivot.matrix.clone().multiply(g.pivot0Inv);
    const s = store.getState();
    const patches: Record<string, Partial<ObjectPose>> = {};
    for (const [id, m0] of g.members) {
      const o = s.objects.find(x => x.id === id);
      if (!o) continue;
      const p = new THREE.Vector3();
      const q = new THREE.Quaternion();
      const sc = new THREE.Vector3();
      delta.clone().multiply(m0).decompose(p, q, sc);
      if (o.kind === 'manichino') {
        const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
        patches[id] = { pos: p.toArray() as Vec3, rot: [0, Math.atan2(f.x, f.z) / DEG, 0] };
      } else {
        patches[id] = { pos: p.toArray() as Vec3, rot: continuousEuler(q, currentPose(s, o).rot) };
      }
    }
    moveObjects(patches);
  }

  /**
   * Contorni degli oggetti selezionati in vista regia: arancio l'oggetto su cui si lavora (o tutti, se
   * selezionati insieme), azzurro gli altri membri del suo gruppo.
   */
  private syncOutlines(s: AppState, sel: string[]) {
    const cur = s.objects.find(o => o.id === s.selectedId);
    const soft = new Set<string>();
    if (cur?.groupId) for (const o of s.objects) if (o.groupId === cur.groupId && !sel.includes(o.id)) soft.add(o.id);
    // si ricostruiscono solo se cambia cosa evidenziare (non a ogni movimento del gizmo)
    const key = [...sel, '|', ...soft, '|', ...[...sel, ...soft].map(id => (this.nodes.get(id)?.visible ? 1 : 0) + (this.nodes.get(id)?.userData.cellsKey ?? ''))].join(',');
    if (key === this.outlineKey) return;
    this.outlineKey = key;
    for (const { line } of this.outlinePairs) {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    this.outlines.clear();
    this.outlinePairs = [];
    const strong = new Set(sel);
    const add = (id: string, color: number, opacity: number) => {
      const node = this.nodes.get(id);
      if (!node || !node.visible) return;
      node.traverse(m => {
        const mesh = m as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        const edges = mesh.userData.edges as THREE.BufferGeometry | undefined;
        const line = new THREE.LineSegments(
          edges ? edges.clone() : new THREE.EdgesGeometry(mesh.geometry, 30),
          new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }),
        );
        line.matrixAutoUpdate = false;
        this.outlines.add(line);
        this.outlinePairs.push({ line, mesh });
      });
    };
    for (const id of strong) add(id, 0xffa040, 1);
    for (const id of soft) add(id, 0x6cc4ff, 0.7);
    this.updateOutlines();
  }

  /** Faccia illuminata: un rettangolo sulla faccia del blocco, che segue il blocco. */
  private updateFaceMark() {
    const f = this.hoverFace;
    const node = f ? this.nodes.get(f.id) : undefined;
    const kind = node?.userData.kind as 'cubo' | 'pannello' | undefined;
    if (!f || !node || !kind || !BASE_SIZE[kind]) {
      this.faceMark.visible = false;
      return;
    }
    const o = store.getState().objects.find(x => x.id === f.id);
    const c = o ? cellsOf(o, BASE_SIZE[kind])[f.cell] : undefined;
    if (!c) {
      this.faceMark.visible = false;
      return;
    }
    const base = c.max.map((v, j) => v - c.min[j]) as Vec3;
    const i = f.face.axis;
    const pos = new THREE.Vector3((c.max[0] + c.min[0]) / 2, (c.max[1] + c.min[1]) / 2, (c.max[2] + c.min[2]) / 2);
    pos.setComponent(i, f.face.sign > 0 ? c.max[i] : c.min[i]);
    // il piano (normale +Z) girato sull'asse della faccia, grande quanto la faccia
    const q = new THREE.Quaternion();
    let size: [number, number] = [base[0], base[1]];
    if (i === 0) { q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2); size = [base[2], base[1]]; }
    if (i === 1) { q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2); size = [base[0], base[2]]; }
    node.updateWorldMatrix(true, false);
    this.faceMark.matrix.copy(node.matrixWorld).multiply(new THREE.Matrix4().compose(pos, q, new THREE.Vector3(size[0], size[1], 1)));
    this.faceMark.visible = true;
  }

  /** I contorni seguono gli oggetti (animazioni, trascinamenti). */
  private updateOutlines() {
    this.updateFaceMark();
    for (const { line, mesh } of this.outlinePairs) {
      mesh.updateWorldMatrix(true, false);
      line.matrix.copy(mesh.matrixWorld);
    }
  }

  /** Gizmo sulla camera (sposta o ruota sul proprio asse) o sul suo target (solo sposta). */
  private attachCameraGizmo(s: AppState) {
    const onTarget = s.selectedId === TARGET_SEL;
    // con il target agganciato il gizmo sposta il punto di aggancio sull'oggetto
    this.syncCameraHandles(s);
    const handle = onTarget ? this.targetHandle : this.camHandle;
    if (this.gizmo.object !== handle) this.gizmo.attach(handle);
    const rotate = !onTarget && s.gizmo === 'rotate';
    this.gizmo.setMode(rotate ? 'rotate' : 'translate');
    // rotazione negli assi della camera: Y = panoramica, X = tilt, Z = roll
    this.gizmo.space = rotate ? 'local' : 'world';
    const onlyRoll = rotate && s.lock.enabled;
    this.gizmo.showX = !onlyRoll;
    this.gizmo.showY = !onlyRoll;
    this.gizmo.showZ = true;
  }

  /** Porta le maniglie su camera e target attuali (non durante il trascinamento). */
  private syncCameraHandles(s: AppState, force = false) {
    if (this.gizmo.dragging && !force) return;
    const c = effectiveCamera(s);
    this.camHandle.position.set(...c.pos);
    cameraQuaternion(c, this.camHandle.quaternion);
    this.targetHandle.position.set(...c.target);
  }

  private writeBackCamera() {
    const s = store.getState();
    const h = this.camHandle;
    if (this.gizmo.mode === 'rotate') {
      // anello blu (asse dell'obiettivo) = roll; gli altri cambiano solo la direzione, con
      // l'orizzonte che resta dov'era (come una testa panoramica)
      const rollOnly = s.lock.enabled || this.gizmo.axis === 'Z';
      // il gizmo lavora sulla camera vista; si salva quella di base (inseguimento)
      const seen = effectiveCamera(s);
      if (rollOnly) {
        setState({ camera: { ...s.camera, roll: rollCameraTo(seen, h.quaternion).roll } });
      } else {
        const turned = rotateCameraTo(seen, h.quaternion);
        setState({ camera: toBaseCamera(s, { ...turned, roll: seen.roll }) });
      }
    } else {
      setState({ camera: toBaseCamera(s, moveCameraTo(effectiveCamera(s), [h.position.x, h.position.y, h.position.z])) });
      h.position.set(...effectiveCamera(store.getState()).pos);
    }
  }

  private writeBackTarget() {
    const s = store.getState();
    const p = this.targetHandle.position;
    const point: [number, number, number] = [p.x, p.y, p.z];
    if (s.lock.enabled) {
      const offset = lockOffsetFor(s, point);
      if (offset) setLock({ offset });
      return;
    }
    setState({ camera: toBaseCamera(s, { ...effectiveCamera(s), target: point }) });
  }

  /** Inizio di un trascinamento del gizmo: si ricordano la posa e, nella scala, il lato afferrato. */
  private startGizmoDrag() {
    const node = this.gizmo.object;
    if (!node) return;
    if (node === this.pivot) {
      this.pivot.updateMatrix();
      const members = new Map<string, THREE.Matrix4>();
      for (const id of selectionIds(store.getState())) {
        const n = this.nodes.get(id);
        if (!n) continue;
        n.updateMatrix();
        members.set(id, n.matrix.clone());
      }
      this.groupDrag = { pivot0Inv: this.pivot.matrix.clone().invert(), members };
    }
    const sides: Vec3 = [0, 0, 0];
    const axis = this.gizmo.axis ?? '';
    if (this.gizmo.mode === 'scale' && axis !== 'XYZ') {
      // lato afferrato: verso del punto preso rispetto al centro, lungo ogni asse dell'oggetto
      ['X', 'Y', 'Z'].forEach((name, i) => {
        if (!axis.includes(name)) return;
        const dir = new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0).applyQuaternion(node.quaternion);
        // pointStart: punto preso, relativo al centro (proprietà del gizmo non dichiarata nei tipi)
        const d = (this.gizmo as unknown as { pointStart: THREE.Vector3 }).pointStart.dot(dir);
        sides[i] = Math.abs(d) < 1e-6 ? 0 : Math.sign(d);
      });
    }
    const p = node.position.clone();
    const q = node.quaternion.clone();
    const sc = node.scale.clone();
    this.gizmoDrag = {
      pos0: p.clone(), scale0: sc.clone(), sides, shift: this.shiftHeld,
      rawP: p.clone(), rawQ: q.clone(), rawS: sc.clone(),
      appP: p.clone(), appQ: q.clone(), appS: sc.clone(),
      lastP: p.clone(), lastQ: q.clone(), lastS: sc.clone(),
    };
  }

  /**
   * Il gizmo calcola la posa dall'inizio del trascinamento: qui la si rallenta con Shift (ripartendo
   * da dove si è arrivati quando Shift cambia, senza salti) e, nella scala da un lato, si sposta
   * l'oggetto perché il lato opposto resti fermo.
   */
  private refineGizmoDrag() {
    const d = this.gizmoDrag;
    const node = this.gizmo.object;
    if (!d || !node) return;
    if (this.shiftHeld !== d.shift) {
      d.shift = this.shiftHeld;
      d.rawP.copy(node.position); d.rawQ.copy(node.quaternion); d.rawS.copy(node.scale);
      d.appP.copy(d.lastP); d.appQ.copy(d.lastQ); d.appS.copy(d.lastS);
    }
    const k = d.shift ? FINE_GIZMO : 1;
    const p = d.appP.clone().add(node.position.clone().sub(d.rawP).multiplyScalar(k));
    const delta = node.quaternion.clone().multiply(d.rawQ.clone().invert());
    const q = new THREE.Quaternion().slerp(delta, k).multiply(d.appQ);
    const sc = d.appS.clone().add(node.scale.clone().sub(d.rawS).multiplyScalar(k));

    const s = store.getState();
    const o = s.objects.find(x => x.id === node.userData.id);
    const base = o ? objectSize(o, [1, 1, 1]) : null;
    if (this.gizmo.mode === 'scale' && s.scaleFromSide && base && d.sides.some(v => v !== 0)) {
      p.copy(d.pos0);
      for (let i = 0; i < 3; i++) {
        if (!d.sides[i]) continue;
        const dir = new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0).applyQuaternion(q);
        p.addScaledVector(dir, (d.sides[i] * base[i] * (sc.getComponent(i) - d.scale0.getComponent(i))) / 2);
      }
    }
    node.position.copy(p);
    node.quaternion.copy(q);
    node.scale.copy(sc);
    d.lastP.copy(p); d.lastQ.copy(q); d.lastS.copy(sc);
  }

  private writeBackSelected() {
    const node = this.gizmo.object;
    if (!node) return;
    const id = node.userData.id as string;
    const pos: [number, number, number] = [node.position.x, node.position.y, node.position.z];
    if (node.userData.kind === 'manichino') {
      // direzione dal vettore "avanti": gli angoli di Eulero oltre 90° si scompongono male
      const f = new THREE.Vector3(0, 0, 1).applyQuaternion(node.quaternion);
      moveObject(id, { pos, rot: [0, Math.atan2(f.x, f.z) / DEG, 0] });
      return;
    }
    const s = store.getState();
    const o = s.objects.find(x => x.id === id);
    const prev = o ? currentPose(s, o).rot : [0, 0, 0] as Vec3;
    moveObject(id, {
      pos,
      rot: continuousEuler(node.quaternion, prev),
      scale: [node.scale.x, node.scale.y, node.scale.z],
    });
  }

  // -------------------------------------------------------------------------
  // Input vista camera: mouse, rotella, tastiera
  // -------------------------------------------------------------------------

  private bindShotInput() {
    const area = this.els.shotArea;
    const signal = this.abort.signal;
    let drag: { button: number; x: number; y: number } | null = null;

    // si lavora sulla camera vista (con il target agganciato e l'inseguimento) e si salva quella di
    // base: così dolly e orbite vanno verso il punto agganciato, non verso il vecchio target salvato
    const cam = () => effectiveCamera(store.getState());
    const setCam = (camera: AppState['camera']) => setState({ camera: toBaseCamera(store.getState(), camera) });

    area.addEventListener('contextmenu', e => e.preventDefault(), { signal });
    area.addEventListener('pointerdown', e => {
      // con lo strumento della foto aperto la camera la decidono le linee: niente orbite col mouse
      if (store.getState().photoEditing) return;
      area.focus();
      pause();
      area.setPointerCapture(e.pointerId);
      drag = { button: e.button, x: e.clientX, y: e.clientY };
      e.preventDefault();
    }, { signal });
    area.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      const c = cam();
      const fine = e.shiftKey ? 0.25 : 1;
      if (drag.button === 0) {
        setCam(orbit(c, -dx * 0.3 * DEG * fine, dy * 0.3 * DEG * fine));
      } else if (drag.button === 2) {
        // pan/tilt più fini a focali lunghe
        const k = (35 / c.focal) * 0.12 * DEG * fine;
        setCam(tilt(pan(c, dx * k), dy * k));
      } else if (drag.button === 1) {
        const k = distance(c) * 0.002 * fine;
        setCam(pedestal(truck(c, -dx * k), dy * k));
      }
    }, { signal });
    const endDrag = () => { drag = null; };
    area.addEventListener('pointerup', endDrag, { signal });
    area.addEventListener('pointercancel', endDrag, { signal });

    area.addEventListener('wheel', e => {
      e.preventDefault();
      if (store.getState().photoEditing) return;
      pause();
      const c = cam();
      const delta = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 100);
      if (e.altKey) setCam(roll(c, delta * 0.03));
      else if (e.shiftKey) setCam(zoom(c, -delta * 0.002));
      else if (e.ctrlKey) setCam(crane(c, -delta * 0.004));
      else {
        const d = -delta * 0.0015 * Math.max(1, distance(c));
        if (dollyBlocked(c, d)) flashNotice('notice.dollyLimit');
        setCam(dolly(c, d));
      }
    }, { signal, passive: false });

    area.addEventListener('keydown', e => {
      if (e.key === 'Shift') this.fast = true;
      // Ctrl/Cmd + tasto è una scorciatoia (es. Ctrl+Z annulla), non un movimento di camera
      if (e.ctrlKey || e.metaKey) return;
      const m = KEYMAP[e.code];
      if (!m) return;
      e.preventDefault();
      held.set('key:' + e.code, m);
    }, { signal });
    area.addEventListener('keyup', e => {
      if (e.key === 'Shift') this.fast = false;
      held.delete('key:' + e.code);
    }, { signal });
    area.addEventListener('blur', () => {
      this.fast = false;
      for (const k of [...held.keys()]) if (k.startsWith('key:')) held.delete(k);
    }, { signal });
  }

  // -------------------------------------------------------------------------
  // Input vista regia: selezione oggetti con click
  // -------------------------------------------------------------------------

  private bindDirectorInput() {
    // Shift dal puntatore (prima del gizmo, che ascolta lo stesso elemento) e dalla tastiera
    const shift = (e: PointerEvent | KeyboardEvent) => { this.shiftHeld = e.shiftKey; };
    this.els.dirCanvas.addEventListener('pointermove', shift, { capture: true, signal: this.abort.signal });
    this.els.dirCanvas.addEventListener('pointerdown', shift, { capture: true, signal: this.abort.signal });
    window.addEventListener('keydown', shift, { signal: this.abort.signal });
    window.addEventListener('keyup', shift, { signal: this.abort.signal });

    const canvas = this.els.dirCanvas;
    const signal = this.abort.signal;
    const raycaster = new THREE.Raycaster();
    let down: { x: number; y: number; onGizmo: boolean } | null = null;
    /** ultima posizione del puntatore sulla vista regia (per il tasto E) */
    let hover: { x: number; y: number } | null = null;
    /** il rilascio del clic che ha confermato un'estrusione non seleziona niente */
    let swallowUp = false;
    /** faccia di un blocco sotto il puntatore, o null */
    const faceAt = (x: number, y: number) => {
      const rect = canvas.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1), this.dirCam);
      const hit = raycaster.intersectObjects([...this.nodes.values()], true).find(h => isShown(h.object));
      let node: THREE.Object3D | null = hit?.object ?? null;
      while (node && node.userData.id === undefined) node = node.parent;
      const id = node?.userData.id as string | undefined;
      const o = id ? store.getState().objects.find(x => x.id === id) : undefined;
      if (!hit?.face || !node || !canExtrude(o)) return null;
      // normale della faccia colpita, riportata nel sistema dell'oggetto
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
        .applyQuaternion(node.getWorldQuaternion(new THREE.Quaternion()).invert());
      const face = faceFromNormal(n);
      // cella colpita: punto nel sistema dell'oggetto (unità del blocco di base)
      const local = node.worldToLocal(hit.point.clone()).toArray() as Vec3;
      const cell = Math.max(0, cellAt(cellsOf(o, BASE_SIZE[o.kind]), local, face));
      return { id: o.id, face, cell, point: hit.point.clone() };
    };
    /** parametro lungo la retta dell'estrusione del punto più vicino al raggio del mouse */
    const alongExtrusion = (x: number, y: number) => {
      const x0 = this.extruding;
      if (!x0) return 0;
      const rect = canvas.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1), this.dirCam);
      const r = raycaster.ray;
      const w = x0.origin.clone().sub(r.origin);
      const b = x0.dir.dot(r.direction);
      const den = 1 - b * b;
      if (den < 1e-6) return x0.t0;
      return (b * w.dot(r.direction) - w.dot(x0.dir)) / den;
    };
    /** misura dell'operazione in corso (metri): estrusione = profondità, G = spostamento */
    const applyEdit = (value: number) => {
      const x0 = this.extruding;
      if (!x0) return;
      if (x0.kind === 'extrude') {
        const d = Math.max(0.001, value);
        setExtrudeDepth(x0.id, x0.cell, x0.face, d / x0.scale);
        setState({ faceEdit: { kind: 'extrude', cm: d * 100, typed: x0.typed } });
      } else {
        x0.applied = moveFace(x0.id, x0.sides!, x0.face, x0.range!, value / x0.scale, x0.applied);
        setState({ faceEdit: { kind: 'move', cm: x0.applied * x0.scale * 100, typed: x0.typed } });
      }
    };
    const endExtrusion = (cancel: boolean) => {
      const x0 = this.extruding;
      if (!x0) return;
      if (cancel && x0.kind === 'move') applyEdit(0);
      this.extruding = null;
      setState({ faceEdit: null });
      if (cancel && x0.kind === 'extrude') removeCell(x0.id, x0.cell);
    };
    /** inizio di un'operazione su una faccia: la misura segue il mouse lungo la normale */
    const startEdit = (kind: 'extrude' | 'move', f: NonNullable<ReturnType<typeof faceAt>>, cell: number, value0: number, extra: Partial<NonNullable<Engine['extruding']>> = {}) => {
      const node = this.nodes.get(f.id);
      if (!node || !hover) return;
      const dir = new THREE.Vector3(f.face.axis === 0 ? 1 : 0, f.face.axis === 1 ? 1 : 0, f.face.axis === 2 ? 1 : 0)
        .multiplyScalar(f.face.sign).applyQuaternion(node.getWorldQuaternion(new THREE.Quaternion())).normalize();
      const scale = Math.abs(node.getWorldScale(new THREE.Vector3()).getComponent(f.face.axis)) || 1;
      this.extruding = { kind, id: f.id, cell, face: f.face, origin: f.point, dir, t0: 0, value0: value0 * scale, scale, applied: 0, typed: null, ...extra };
      this.extruding.t0 = alongExtrusion(hover.x, hover.y);
      this.hoverFace = null;
      applyEdit(this.extruding.value0);
    };
    canvas.addEventListener('pointermove', e => {
      hover = { x: e.clientX, y: e.clientY };
      const x0 = this.extruding;
      if (x0) {
        // la misura segue il mouse lungo la normale (Shift: piano); con le cifre scritte il mouse non conta
        if (x0.typed === null) {
          const k = e.shiftKey ? FINE_GIZMO : 1;
          applyEdit(x0.value0 + (alongExtrusion(e.clientX, e.clientY) - x0.t0) * k);
        }
        this.hoverFace = null;
        return;
      }
      // faccia illuminata: solo sui blocchi selezionati (o nel gruppo selezionato), e non mentre si trascina
      const f = e.buttons ? null : faceAt(e.clientX, e.clientY);
      this.hoverFace = f && selectionIds(store.getState()).includes(f.id) ? f : null;
    }, { signal });
    canvas.addEventListener('pointerleave', () => { hover = null; this.hoverFace = null; }, { signal });

    // durante l'operazione: clic sinistro o Invio confermano, destro o Esc annullano (il clic non seleziona);
    // le cifre (virgola, meno, Backspace) scrivono la misura in cm
    canvas.addEventListener('pointerdown', e => {
      if (!this.extruding) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      endExtrusion(e.button === 2);
      down = null;
      swallowUp = true;
    }, { capture: true, signal });
    window.addEventListener('keydown', e => {
      const x0 = this.extruding;
      if (!x0) return;
      const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (e.key === 'Enter' || e.key === 'NumpadEnter' || e.key === 'Escape') {
        stop();
        endExtrusion(e.key === 'Escape');
        return;
      }
      let typed = x0.typed ?? '';
      if (/^[0-9]$/.test(e.key)) typed += e.key;
      else if ((e.key === ',' || e.key === '.') && !/[.,]/.test(typed)) typed += ',';
      else if (e.key === '-' && x0.kind === 'move') typed = typed.startsWith('-') ? typed.slice(1) : '-' + typed;
      else if (e.key === 'Backspace') typed = typed.slice(0, -1);
      else return;
      stop();
      x0.typed = typed;
      const cm = Number(typed.replace(',', '.'));
      if (typed === '' || typed === '-' || !Number.isFinite(cm)) {
        // niente cifre: si torna al mouse
        x0.typed = typed === '' ? null : typed;
        if (typed === '') applyEdit(x0.value0);
        else setState({ faceEdit: { kind: x0.kind, cm: 0, typed } });
        return;
      }
      applyEdit(cm / 100);
    }, { capture: true, signal });

    // E: estrude la faccia sotto il puntatore dentro lo stesso blocco e la si tira col mouse;
    // Ctrl+E (o Shift+E): un blocco nuovo, a sé, attaccato alla faccia.
    // G: sposta la faccia sotto il puntatore (con quelle attaccate) per allungare o accorciare la parte
    window.addEventListener('keydown', e => {
      if ((e.code !== 'KeyE' && e.code !== 'KeyG') || e.repeat || e.altKey || !hover || this.extruding) return;
      if (e.code === 'KeyG' && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
      const el = e.target as Element | null;
      if (el?.closest?.('input, textarea, select, .shot-area')) return;
      const f = faceAt(hover.x, hover.y);
      if (!f) {
        flashNotice(e.code === 'KeyG' ? 'notice.faceMoveHover' : 'notice.extrudeHover');
        return;
      }
      e.preventDefault();
      if (e.code === 'KeyG') {
        const info = faceMoveInfo(f.id, f.cell, f.face);
        if (info) startEdit('move', f, f.cell, 0, { sides: info.sides, range: { lo: info.lo, hi: info.hi } });
        return;
      }
      const detached = e.ctrlKey || e.metaKey || e.shiftKey;
      const added = extrudeObject(f.id, f.face, detached, f.cell);
      this.hoverFace = null;
      if (added) startEdit('extrude', f, added.cell, added.depth);
    }, { signal });

    canvas.addEventListener('pointerdown', e => {
      down = { x: e.clientX, y: e.clientY, onGizmo: this.gizmo.axis !== null || this.gizmo.dragging };
    }, { signal });

    canvas.addEventListener('pointerup', e => {
      // destro fermo: menu della scena (destro trascinato sposta la vista, come prima)
      if (down && e.button === 2 && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 4) {
        down = null;
        const rect = canvas.getBoundingClientRect();
        raycaster.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), this.dirCam);
        const hit = raycaster.intersectObjects([...this.nodes.values()], true).find(h => isShown(h.object));
        let obj: THREE.Object3D | null = hit?.object ?? null;
        while (obj && obj.userData.id === undefined) obj = obj.parent;
        const floorHit = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
        const floor = floorHit ? (floorHit.toArray() as Vec3) : undefined;
        const f = obj ? faceAt(e.clientX, e.clientY) : null;
        openSceneMenu(e.clientX, e.clientY, obj?.userData.id as string | undefined, { face: f?.face, cell: f?.cell, floor });
        return;
      }
      if (swallowUp) { swallowUp = false; down = null; return; }
      if (!down || e.button !== 0) { down = null; return; }
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      // un clic fermo sopra una maniglia del gizmo vale come clic sulla scena (gli oggetti vicini
      // stanno spesso sotto le frecce); trascinare la maniglia invece muove l'oggetto
      const onGizmo = down.onGizmo;
      down = null;
      if (moved > 4) return;
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, this.dirCam);
      const hit = raycaster.intersectObjects([...this.nodes.values()], true).find(h => isShown(h.object));
      // camera e target si scelgono per vicinanza sullo schermo (sono piccoli); sopra un oggetto
      // il target vince solo se il clic è proprio sul rombo
      const near = this.pickCamera(e.clientX - rect.left, e.clientY - rect.top, rect, !!hit);
      if (near) { setState({ selectedId: near, selectedIds: [] }); return; }
      let obj: THREE.Object3D | null = hit?.object ?? null;
      while (obj && obj.userData.id === undefined) obj = obj.parent;
      // sopra il gizmo, un clic nel vuoto non toglie la selezione
      if (onGizmo && !obj) return;
      clickObject((obj?.userData.id as string | undefined) ?? null, e.shiftKey);
    }, { signal });

    // doppio clic: l'oggetto stesso, anche dentro un gruppo
    canvas.addEventListener('dblclick', e => {
      const rect = canvas.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      ), this.dirCam);
      const hit = raycaster.intersectObjects([...this.nodes.values()], true).find(h => isShown(h.object));
      let obj: THREE.Object3D | null = hit?.object ?? null;
      while (obj && obj.userData.id === undefined) obj = obj.parent;
      if (obj) enterObject(obj.userData.id as string);
    }, { signal });
  }

  /** Camera o target entro qualche pixel dal clic, oppure null. */
  private pickCamera(x: number, y: number, rect: DOMRect, overObject: boolean): string | null {
    const s = store.getState();
    const c = effectiveCamera(s);
    const candidates: [string, THREE.Vector3, number][] = [
      [CAMERA_SEL, this.camBody.position.clone(), 16],
      [CAMERA_SEL, new THREE.Vector3(...c.pos), 16],
    ];
    candidates.push([TARGET_SEL, new THREE.Vector3(...c.target), overObject ? 6 : 14]);
    let best: string | null = null;
    let bestD = Infinity;
    for (const [id, p, radius] of candidates) {
      const q = p.project(this.dirCam);
      if (q.z > 1) continue;
      const d = Math.hypot(((q.x + 1) / 2) * rect.width - x, ((1 - q.y) / 2) * rect.height - y);
      if (d < radius && d < bestD) { bestD = d; best = id; }
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // Ciclo di rendering
  // -------------------------------------------------------------------------

  private layout() {
    const s = store.getState();
    const a = aspectValue(s.aspect);
    const { shotArea, shotFrame, dirArea } = this.els;
    const pad = 24;
    const aw = Math.max(50, shotArea.clientWidth - pad);
    const ah = Math.max(50, shotArea.clientHeight - pad);
    let w = aw;
    let h = aw / a;
    if (h > ah) { h = ah; w = ah * a; }
    w = Math.floor(w);
    h = Math.floor(h);
    shotFrame.style.width = w + 'px';
    shotFrame.style.height = h + 'px';
    this.shotR.setSize(w, h, false);

    const dw = Math.max(50, dirArea.clientWidth);
    const dh = Math.max(50, dirArea.clientHeight);
    this.dirR.setSize(dw, dh, false);
    this.dirCam.aspect = dw / dh;
    this.dirCam.updateProjectionMatrix();
  }

  /** Renderer fuori schermo alla risoluzione di export, senza aiuti visivi. */
  createFrameRenderer(width: number, height: number): FrameRenderer {
    const canvas = document.createElement('canvas');
    const r = makeRenderer(canvas);
    r.setPixelRatio(1);
    r.setSize(width, height, false);
    const cam = new THREE.PerspectiveCamera(40, width / height, 0.05, 300);
    return {
      canvas,
      render: (camera, shake, time) => {
        this.placeObjects(time);
        applyToCamera(cam, camera, width / height, shake);
        this.renderClean(r, cam);
      },
      dispose: () => r.dispose(),
    };
  }

  /**
   * Soggetto come appare nel video guida (forDirector=false) o in vista regia.
   * In vista regia, se il soggetto è nascosto, il manichino resta visibile in trasparenza
   * per sapere dove si trova.
   */
  private showSubject(forDirector: boolean) {
    const mode = store.getState().style.subject;
    const ghost = forDirector && mode === 'nessuno';
    for (const node of this.nodes.values()) {
      if (node.userData.kind !== 'manichino') continue;
      for (const child of node.children) {
        const part = child.userData.part as string;
        child.visible = part === mode || (ghost && part === 'manichino');
      }
      const mat = node.userData.mat as THREE.MeshStandardMaterial;
      mat.transparent = ghost;
      mat.opacity = ghost ? 0.25 : 1;
      mat.depthWrite = !ghost;
    }
  }

  /** Disegna la scena senza camera, percorso, gizmo. */
  private renderClean(r: THREE.WebGLRenderer, cam: THREE.Camera) {
    this.showSubject(false);
    this.helpers.visible = false;
    this.scene.remove(this.gizmoHelper);
    r.render(this.scene, cam);
    this.helpers.visible = true;
    this.scene.add(this.gizmoHelper);
  }

  private tick = (now: number) => {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.raf = requestAnimationFrame(this.tick);
    if (this.suspended) return;

    const playing = store.getState().playing;
    if (playing && held.size) pause();
    if (playing && !held.size) advance(dt);
    else if (held.size) {
      const s = store.getState();
      const k = dt * s.speed * (this.fast ? 3 : 1);
      let c = effectiveCamera(s);
      for (const [action, sign] of held.values()) {
        if (action === 'dolly' && dollyBlocked(c, sign * k * Math.max(0.3, distance(c) * 0.6))) flashNotice('notice.dollyLimit');
        c = step(c, action, sign * k);
      }
      setState({ camera: toBaseCamera(s, c) });
    }

    this.render();
  };

  private updateHelpers(c: CameraState) {
    this.proxyCam.position.copy(this.shotCam.position);
    this.proxyCam.quaternion.copy(this.shotCam.quaternion);
    this.proxyCam.fov = this.shotCam.fov;
    this.proxyCam.aspect = this.shotCam.aspect;
    this.proxyCam.updateProjectionMatrix();
    this.proxyCam.updateMatrixWorld();
    this.camHelper.update();

    this.camBody.position.copy(this.shotCam.position);
    this.camBody.quaternion.copy(this.shotCam.quaternion);
    this.camBody.translateZ(0.18);

    this.targetMark.position.set(...c.target);
    const line = this.aimLine.geometry.attributes.position as THREE.BufferAttribute;
    line.setXYZ(0, c.pos[0], c.pos[1], c.pos[2]);
    line.setXYZ(1, c.target[0], c.target[1], c.target[2]);
    line.needsUpdate = true;
    this.aimLine.computeLineDistances();

    // linea verticale dalla camera al pavimento con la misura
    const p = this.shotCam.position;
    const hl = this.heightLine.geometry.attributes.position as THREE.BufferAttribute;
    hl.setXYZ(0, p.x, p.y, p.z);
    hl.setXYZ(1, p.x, 0.005, p.z);
    hl.needsUpdate = true;
    this.heightLine.computeLineDistances();
    this.heightLabel.position.set(p.x, Math.max(0.15, p.y / 2), p.z);
    const text = p.y.toFixed(2) + ' m';
    if (text !== this.heightText) {
      this.heightText = text;
      const ctx = this.heightCanvas.getContext('2d')!;
      ctx.clearRect(0, 0, 256, 96);
      ctx.fillStyle = 'rgba(22, 24, 28, 0.85)';
      ctx.beginPath();
      ctx.roundRect(8, 14, 240, 68, 14);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 44px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 128, 50);
      (this.heightLabel.material.map as THREE.Texture).needsUpdate = true;
    }
  }

  private render() {
    const s = store.getState();
    const camera = effectiveCamera(s);
    this.placeObjects();
    this.updateOutlines();
    applyToCamera(this.shotCam, camera, aspectValue(s.aspect), handheldShake(s.handheld, s.time));
    this.updateHelpers(camera);
    if (isCameraSel(s.selectedId)) this.syncCameraHandles(s);

    // vista camera: niente aiuti visivi
    this.renderClean(this.shotR, this.shotCam);

    this.orbitControls.update();
    this.showSubject(true);
    this.dirR.render(this.scene, this.dirCam);
  }
}
