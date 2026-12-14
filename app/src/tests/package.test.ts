import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CAMERA, DEFAULT_STYLE, MANNEQUIN_ID, setState, store, type SceneObject } from '../store';
import { POSE_PRESETS } from '../engine/pose';
import { crc32, makeZip, sha256 } from '../export/zip';
import { buildManifest, type PackageAsset } from '../export/manifest';
import { packageBlockers, sceneChanged } from '../export/package';
import { generateCompilerPrompt } from '../export/prompt';
import { t } from '../i18n';

/** Lettore ZIP minimo per controllare l'archivio prodotto. */
async function readZip(blob: Blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  const v = new DataView(b.buffer);
  const end = b.length - 22;
  expect(v.getUint32(end, true)).toBe(0x06054b50);
  const n = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const out: { path: string; data: Uint8Array; flags: number }[] = [];
  for (let i = 0; i < n; i++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50);
    const crc = v.getUint32(p + 16, true);
    const size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const off = v.getUint32(p + 42, true);
    const path = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    expect(v.getUint32(off, true)).toBe(0x04034b50);
    const start = off + 30 + v.getUint16(off + 26, true);
    const data = b.subarray(start, start + size);
    expect(crc32(data)).toBe(crc);
    out.push({ path, data, flags: v.getUint16(off + 6, true) });
    p += 46 + nameLen;
  }
  return out;
}

const red: SceneObject = { id: MANNEQUIN_ID, kind: 'manichino', name: 'Manichino', pos: [-0.6, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], tone: 0.6, color: 'rosso', label: 'Anna', pose: POSE_PRESETS.sitChair };
const blue: SceneObject = { ...red, id: 'manichino-b', color: 'blu', pos: [0.8, 0, 0.3], label: 'Marco', pose: undefined };
const sofa: SceneObject = { id: 'cubo-s', kind: 'cubo', name: 'Cubo 1', pos: [-0.6, 0.22, -0.1], rot: [0, 0, 0], scale: [1.8, 0.44, 0.8], tone: 0.6, color: 'bianco', label: 'sofa' };

beforeEach(() => {
  setState({
    objects: [red, blue, sofa], subjectId: MANNEQUIN_ID, style: DEFAULT_STYLE, keyframes: [], duration: 5, fps: 24, aspect: '16:9',
    camera: { ...DEFAULT_CAMERA, pos: [0, 1.4, 6], target: [0, 0.9, 0] }, handheld: { enabled: false, intensity: 0.5, frequency: 1, seed: 1 },
    lock: { enabled: false, targetId: null, offset: [0, 1.3, 0] }, projectName: 'Prova', projectId: '11111111-2222-4333-8444-555555555555',
  });
});

describe('ZIP', () => {
  it('archivio leggibile: nomi UTF-8, CRC e contenuti esatti', async () => {
    const enc = new TextEncoder();
    const zip = makeZip([{ path: 'manifest.json', data: enc.encode('{}') }, { path: 'prompts/città.txt', data: enc.encode('ciao') }]);
    const files = await readZip(zip);
    expect(files.map(f => f.path)).toEqual(['manifest.json', 'prompts/città.txt']);
    expect(new TextDecoder().decode(files[1].data)).toBe('ciao');
    expect(files.every(f => f.flags & 0x0800)).toBe(true);
  });

  it('percorsi pericolosi o duplicati rifiutati', () => {
    const d = new Uint8Array(1);
    expect(() => makeZip([{ path: '../x', data: d }])).toThrow();
    expect(() => makeZip([{ path: '/x', data: d }])).toThrow();
    expect(() => makeZip([{ path: 'a\\b', data: d }])).toThrow();
    expect(() => makeZip([{ path: 'A.txt', data: d }, { path: 'a.txt', data: d }])).toThrow();
  });

  it('SHA-256 esadecimale minuscolo', async () => {
    expect(await sha256(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

const asset = (id: PackageAsset['id'], kind: PackageAsset['kind'], path: string): PackageAsset => ({ id, kind, path, mime_type: 'x', bytes: 1, sha256: '0'.repeat(64) });
const full = [asset('video-main', 'video', 'media/guide.mp4'), asset('video-text', 'text', 'prompts/guide_compiler.txt'), asset('opening-image', 'image', 'media/opening.png'),
  asset('opening-text', 'text', 'prompts/opening_guide.txt'), asset('closing-image', 'image', 'media/closing.png'), asset('closing-text', 'text', 'prompts/closing_guide.txt')];
const meta = { exportId: 'e', createdAt: '2026-12-10T18:00:00Z', videoTextEdited: false };

describe('manifest v1 (due figure, una seduta, camera ferma)', () => {
  it('intestazione, timeline endpoint_inclusive, camera ferma', () => {
    const m = buildManifest(store.getState(), full, meta);
    expect(m).toMatchObject({ format: 'stage-compiler-package', schema_version: 1, origin: { project_id: '11111111-2222-4333-8444-555555555555', shot_id: 'main' } });
    expect(m.producer.name).toBe('Stage');
    expect(m.producer.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(m.timeline).toEqual({ duration_s: 5, fps: { numerator: 24, denominator: 1 }, frame_count: 120, scene_duration_s: 5, sampling: 'endpoint_inclusive' });
    expect(m.camera).toMatchObject({ motion_intent: 'static', handheld_enabled: false, tracking_enabled: false, lens: { reference: 'full_frame_equivalent' } });
  });

  it('guide: video camera+figure, apertura initial_composition, chiusura composition_previz con tempi distinti', () => {
    const m = buildManifest(store.getState(), full, meta);
    expect(m.guides).toEqual([
      { asset_id: 'video-main', role: 'camera_and_subject_motion', prompt_asset_id: 'video-text', figure_ids: [MANNEQUIN_ID, 'manichino-b'], clip_scope: 'full_action' },
      { asset_id: 'opening-image', role: 'initial_composition', prompt_asset_id: 'opening-text', figure_ids: [MANNEQUIN_ID, 'manichino-b'], reference_phase: 'opening', scene_time_s: 0, source_time_s: 0, source_frame_index: 0 },
      { asset_id: 'closing-image', role: 'composition_previz', prompt_asset_id: 'closing-text', figure_ids: [MANNEQUIN_ID, 'manichino-b'], reference_phase: 'closing', scene_time_s: 5, source_time_s: 4.958333, source_frame_index: 119 },
    ]);
  });

  it('figure con etichetta, colore, posa iniziale e finale; seduta tra gli oggetti di scena', () => {
    const m = buildManifest(store.getState(), full, meta);
    const [a, b] = m.figures;
    expect(a).toMatchObject({ id: MANNEQUIN_ID, name: 'Anna', guide_label: 'the red mannequin named "Anna"', kind: 'mannequin', color: 'red', mapping_required: true });
    expect(a.initial_state).toMatchObject({ time_s: 0, presence: 'in_frame', pose: { id: 'sitChair', label: t('pose.preset.sitChair') } });
    expect(a.final_state.time_s).toBe(5);
    expect(b.initial_state.pose?.description_en).toBe('standing upright with its arms relaxed at its sides');
    expect(m.extensions['stage.scene_objects']).toEqual([{ id: 'cubo-s', name: 'sofa', role: 'scene_object', guide_shape: 'the white box',
      size_m: { length: 1.8, width: 0.8, height: 0.44, reference: 'object_bounds_with_scale', measured_at_scene_time_s: 0 } }]);
    expect(m.extensions['stage.texts']).toEqual({ 'video-text': 'generated', 'opening-text': 'generated', 'closing-text': 'generated' });
    // JSON standard, senza NaN o Infinity
    expect(JSON.parse(JSON.stringify(m))).toEqual(m);
  });

  it('solo immagine finale: nessun riferimento al video assente', () => {
    const m = buildManifest(store.getState(), [asset('closing-image', 'image', 'media/closing.png')], meta);
    expect(m.guides).toEqual([{ asset_id: 'closing-image', role: 'composition_previz', figure_ids: [MANNEQUIN_ID, 'manichino-b'], reference_phase: 'closing', scene_time_s: 5 }]);
  });

  it('figura che entra dopo: primo ingresso nei tre campi', () => {
    setState({ objects: [{ ...blue, keys: [{ id: 'k1', time: 0, pos: [8, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], easing: 'linear' }, { id: 'k2', time: 4, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], easing: 'linear' }] }] });
    const m = buildManifest(store.getState(), full, meta);
    const s0 = m.figures[0].initial_state as Record<string, unknown>;
    expect(s0.presence).toBe('out_of_frame');
    expect(s0.first_visible_frame_index).toBeGreaterThan(0);
    expect(s0.first_visible_time_s).toBeCloseTo((s0.first_visible_frame_index as number) / 24, 6);
  });

  it('testo modificato a mano: dichiarato', () => {
    expect(buildManifest(store.getState(), full, { ...meta, videoTextEdited: true }).extensions['stage.texts']['video-text']).toBe('edited_by_user');
    // descrizione autonoma: estensione solo se l'asset c'è
    const refs = { figure_ids: [MANNEQUIN_ID], scene_object_ids: ['cubo-s'] };
    expect(buildManifest(store.getState(), full, { ...meta, sceneDescription: refs }).extensions['stage.scene_description']).toBeUndefined();
    const withDesc = [...full, asset('scene-description', 'json', 'prompts/scene_action_en.json'), asset('scene-description-text', 'text', 'prompts/scene_action_en.txt')];
    const m = buildManifest(store.getState(), withDesc, { ...meta, sceneDescription: refs });
    expect(m.extensions['stage.scene_description']).toEqual({ version: 1, asset_id: 'scene-description', text_asset_id: 'scene-description-text', ...refs });
    expect(m.extensions['stage.texts']['scene-description-text']).toBe('generated');
    expect(m.guides.map(g => g.asset_id)).not.toContain('scene-description');
  });
});

describe('controlli prima del pacchetto', () => {
  const parts = { video: true, opening: true, closing: true, project: false, description: false };
  it('nessuna guida, etichette in conflitto, testo modificato su una scena cambiata', () => {
    const st = store.getState();
    expect(packageBlockers(st, parts)).toEqual([]);
    expect(packageBlockers(st, { video: false, opening: false, closing: false, project: true, description: true })).toHaveLength(1);
    const gen = generateCompilerPrompt(st);
    expect(packageBlockers(st, parts, { text: gen + ' Extra.', generatedFrom: gen })).toEqual([]);
    setState({ duration: 6 });
    expect(packageBlockers(store.getState(), parts, { text: gen + ' Extra.', generatedFrom: gen })).toHaveLength(1);
    setState({ objects: [red, { ...blue, color: 'rosso', label: 'anna ' }] });
    expect(packageBlockers(store.getState(), parts).length).toBeGreaterThan(0);
  });

  it('cambia la scena solo ciò che entra nel pacchetto', () => {
    const a = store.getState();
    setState({ thirds: !a.thirds });
    expect(sceneChanged(a, store.getState())).toBe(false);
    setState({ objects: [red] });
    expect(sceneChanged(a, store.getState())).toBe(true);
  });
});

describe('camera ferma: nessuna frase sul movimento fluido', () => {
  it('Compiler e Originale', async () => {
    const { generatePrompt } = await import('../export/prompt');
    const c = generateCompilerPrompt(store.getState());
    expect(c).toContain('The camera remains stationary for the whole shot.');
    expect(c).not.toMatch(/smooth|camera movement\./i);
    expect(generatePrompt(store.getState())).not.toMatch(/Smooth, stable/);
    setState({ keyframes: [
      { id: 'a', time: 0, camera: { pos: [0, 1.4, 6], target: [0, 0.9, 0], roll: 0, focal: 35 }, easing: 'linear', path: 'arc' },
      { id: 'b', time: 5, camera: { pos: [2, 1.4, 5], target: [0, 0.9, 0], roll: 0, focal: 35 }, easing: 'linear', path: 'arc' },
    ] });
    expect(generateCompilerPrompt(store.getState())).toContain('Maintain smooth, stable camera movement.');
    expect(generatePrompt(store.getState())).toContain('Smooth, stable, cinematic camera motion.');
  });
});

describe('misure degli oggetti ruotati', () => {
  type V = [number, number, number];
  it('un pannello disteso è basso; un blocco coricato scambia altezza e lunghezza', async () => {
    const { uprightSize, sizeText } = await import('../export/prompt');
    const base = { id: 'p', name: 'Pannello 1', tone: 0.55, pos: [0, 0, 0] as V };
    // pannello 2×2×0,05 scalato 7,55 × 5,6: disteso (−90° attorno a X) è un piano di 15,1 × 11,2 m
    const floor = { ...base, kind: 'pannello' as const, scale: [7.55, 5.6, 1] as V, rot: [-90, 0, 0] as V, label: 'Floor' };
    const u = uprightSize(floor)!;
    expect(u[0]).toBeCloseTo(15.1, 6);
    expect(u[1]).toBeCloseTo(11.2, 6);
    expect(u[2]).toBeCloseTo(0.05, 6);
    expect(sizeText(floor)).toBe('about 15.1 m long, 11.2 m wide and 0.05 m tall');
    // pannello in piedi, ruotato solo attorno alla verticale: come prima (alto 11,2 m)
    const wall = { ...floor, rot: [0, 35, 0] as V };
    expect(uprightSize(wall)!.map(x => +x.toFixed(4))).toEqual([15.1, 0.05, 11.2]);
    // blocco 0,5 × 2 × 0,8 coricato su un fianco (90° attorno a Z): alto 0,5, lungo 2
    const block = { ...base, kind: 'cubo' as const, scale: [0.5, 2, 0.8] as V, rot: [0, 20, 90] as V };
    expect(uprightSize(block)!.map(x => +x.toFixed(4))).toEqual([2, 0.8, 0.5]);
  });
});
