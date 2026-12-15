import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CAMERA, DEFAULT_STYLE, MANNEQUIN_ID, setState, store, type Keyframe, type ObjectKey, type SceneObject } from '../store';
import { POSE_PRESETS } from '../engine/pose';
import { compilerPromptLines, generateCompilerPrompt } from '../export/prompt';
import { composeDescription, describeScene, generateSceneDescription } from '../export/sceneDescription';
import { buildSemanticMap, type SemanticMap } from '../export/semanticMap';

// Anna seduta sul divano (un gruppo) e, a seconda del test, camera ferma o in movimento, svolte, spostamenti.
const anna: SceneObject = { id: MANNEQUIN_ID, kind: 'manichino', name: 'Manichino', pos: [-0.6, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], tone: 0.6, color: 'rosso', label: 'Anna', pose: POSE_PRESETS.sitChair };
const seat: SceneObject = { id: 'cubo-base', kind: 'cubo', name: 'Cubo 1', pos: [-0.6, 0.22, -0.1], rot: [0, 0, 0], scale: [1.8, 0.44, 0.8], tone: 0.6, color: 'grigio', label: 'sofa', groupId: 'grp-sofa' };
const back: SceneObject = { ...seat, id: 'cubo-back', name: 'Cubo 2', label: undefined, pos: [-0.6, 0.6, -0.45], scale: [1.8, 0.4, 0.1] };

const scene = (objects: SceneObject[], keyframes: Keyframe[] = []) => setState({
  objects, groups: [{ id: 'grp-sofa', name: 'sofa' }], subjectId: MANNEQUIN_ID, style: DEFAULT_STYLE, keyframes, duration: 5, fps: 24, aspect: '16:9',
  camera: { ...DEFAULT_CAMERA, pos: [0, 1.4, 6], target: [0, 0.9, 0] }, handheld: { enabled: false, intensity: 0.5, frequency: 1, seed: 1 },
  lock: { enabled: false, targetId: null, offset: [0, 1.3, 0] }, projectName: 'Prova', projectId: '11111111-2222-4333-8444-555555555555',
});

const key = (id: string, time: number, pos: [number, number, number], yaw: number, easing: ObjectKey['easing'] = 'inout'): ObjectKey =>
  ({ id, time, easing, pos, rot: [0, yaw, 0], scale: [1, 1, 1] });

function mapOf(): { map: SemanticMap; guide: string; lines: string[] } {
  const s = store.getState();
  const lines = compilerPromptLines(s);
  const guide = generateCompilerPrompt(s);
  const d = describeScene(s);
  const map = buildSemanticMap({
    guide: { source: { asset_id: 'video-text', path: 'prompts/guide_compiler.txt', sha256: 'x' }, text: guide, lines },
    description: { source: { asset_id: 'scene-description', path: 'prompts/scene_action_en.json', sha256: 'y' }, segments: d.segments },
  });
  return { map, guide, lines: lines.map(l => l.text) };
}

/** Le righe guida i cui fatti sono tutti in frasi della descrizione. */
function redundant(map: SemanticMap, lines: string[]) {
  const covered = new Set(map.segments.filter(x => x.asset_id === 'scene-description').flatMap(x => x.fact_ids));
  return map.segments.filter(x => x.asset_id === 'video-text' && x.fact_ids.every(id => covered.has(id)))
    .map(x => lines[Number(x.id.replace('guide-', '')) - 1]);
}

const factsOfLine = (map: SemanticMap, lines: string[], match: RegExp) => {
  const i = lines.findIndex(l => match.test(l));
  const seg = map.segments.find(x => x.id === `guide-${i + 1}`)!;
  return seg.fact_ids.map(id => map.facts.find(f => f.id === id)!);
};

beforeEach(() => scene([anna, seat, back]));

describe('mappa dei fatti', () => {
  it('i testi non cambiano e i selettori ritrovano esattamente righe e frasi', () => {
    const { map, guide, lines } = mapOf();
    expect(lines.join('\n')).toBe(guide);
    const bytes = new TextEncoder().encode(guide);
    const dec = new TextDecoder();
    const guideSegs = map.segments.filter(x => x.selector.type === 'utf8_byte_range');
    expect(guideSegs.length).toBe(lines.length);
    // le righe in fila ricompongono il file, ciascuna con il suo a capo
    expect(guideSegs.map(x => x.selector.type === 'utf8_byte_range' ? dec.decode(bytes.slice(x.selector.start_byte, x.selector.end_byte)) : '').join('')).toBe(guide);
    guideSegs.forEach((x, i) => {
      if (x.selector.type !== 'utf8_byte_range') return;
      expect(dec.decode(bytes.slice(x.selector.start_byte, x.selector.end_byte))).toBe(lines[i] + (i < lines.length - 1 ? '\n' : ''));
    });
    // descrizione: le frasi coprono tutte le parti, in ordine, senza buchi né sovrapposizioni
    const d = generateSceneDescription(store.getState());
    const ranges = map.segments.flatMap(x => (x.selector.type === 'part_range' ? [x.selector] : []));
    expect(ranges[0].part_start).toBe(0);
    ranges.forEach((r, i) => i && expect(r.part_start).toBe(ranges[i - 1].part_end));
    expect(ranges[ranges.length - 1].part_end).toBe(d.parts.length);
    // ogni ID usato esiste, e ogni fatto è usato
    const used = new Set(map.segments.flatMap(x => x.fact_ids));
    expect(map.facts.every(f => used.has(f.id))).toBe(true);
    expect([...used].every(id => map.facts.some(f => f.id === id))).toBe(true);
  });

  it('dividere le parti per frase non cambia il testo composto', () => {
    const s = store.getState();
    const d = generateSceneDescription(s);
    expect(composeDescription(s, d)).toContain('keeps a static pose for the whole shot');
    // ogni frase comincia una parte nuova: nessuna parte di testo contiene un a capo prima della fine
    for (const p of d.parts) if (p.kind === 'text') expect(p.text.slice(0, -1)).not.toContain('\n');
  });

  it('scena ferma: formato e camera ferma sono ridondanti; associazioni e istruzioni della guida restano', () => {
    const { map, lines } = mapOf();
    const red = redundant(map, lines);
    expect(red).toContain('A 5-second continuous shot in horizontal 16:9 framing, with no cuts.');
    expect(red).toContain('The camera remains stationary for the whole shot.');
    expect(red.some(l => l.includes('keeps a static pose for the whole shot'))).toBe(true);
    // ciò che riguarda il video guida e le sagome non si toglie mai
    expect(red.some(l => l.startsWith('Use the reference video'))).toBe(false);
    expect(red.some(l => l.includes('represent a sofa'))).toBe(false);
    expect(red.some(l => l.startsWith('Exclude'))).toBe(false);
    // l'apertura della guida dice da che lato si vede Anna ("from the front"): la descrizione no
    expect(red.some(l => l.startsWith('Opening:'))).toBe(false);
    expect(factsOfLine(map, lines, /^Opening:/).some(f => f.property === 'view_side')).toBe(true);
  });

  it('due svolte: stesso tema, fatti distinti; la svolta della guida è coperta dalla svolta giusta', () => {
    scene([{ ...anna, pose: undefined, keys: [key('k0', 0, [-0.6, 0, 0], 0), key('k1', 1, [-0.6, 0, 0], 0), key('k2', 2, [-0.6, 0, 0], 90), key('k3', 3, [-0.6, 0, 0], 90), key('k4', 4, [-0.6, 0, 0], 0)] }, seat, back]);
    const { map, lines } = mapOf();
    const turns = map.facts.filter(f => f.property === 'turn');
    expect(turns.length).toBe(2);
    expect(new Set(turns.map(f => f.id)).size).toBe(2);
    expect(turns.map(f => (f.value as { direction: string }).direction).sort()).toEqual(['left', 'right']);
    expect(turns.every(f => f.topic === 'turn' && f.reference === 'own_body')).toBe(true);
    const turnLines = lines.filter(l => l.includes('turns approximately 90 degrees'));
    expect(turnLines.length).toBe(2);
    expect(redundant(map, lines).filter(l => turnLines.includes(l)).length).toBe(2);
  });

  it('spostamento: distanza e velocità sono solo nella descrizione; la riga guida della traiettoria resta', () => {
    scene([{ ...anna, pose: undefined, keys: [key('k0', 0, [-0.6, 0, 0], 0, 'linear'), key('k1', 3, [1.4, 0, 1.5], 0, 'linear')] }, seat, back]);
    const { map, lines } = mapOf();
    const path = factsOfLine(map, lines, /follows the reference trajectory/);
    expect(path.some(f => f.property === 'unmodeled_content' && f.value === 'reference_trajectory')).toBe(true);
    expect(redundant(map, lines).some(l => l.includes('reference trajectory'))).toBe(false);
    // la guida non dichiara né distanza né velocità
    const guideIds = new Set(map.segments.filter(x => x.asset_id === 'video-text').flatMap(x => x.fact_ids));
    const extra = map.facts.filter(f => ['distance_depth', 'distance_lateral', 'speed_mps'].includes(f.property));
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.every(f => !guideIds.has(f.id))).toBe(true);
    // direzioni con riferimenti diversi non sono lo stesso fatto
    expect(path.find(f => f.property === 'lateral_direction')?.reference).toBe('camera_at_interval_start');
    expect(extra.find(f => f.property === 'distance_lateral')?.reference).toBe('opening_view');
  });

  it('camera in movimento: il tratto della guida è coperto se la descrizione dice lo stesso movimento', () => {
    const cam = (time: number, x: number) => ({ id: `c${time}`, time, easing: 'inout' as const, path: 'smooth' as const, extraTurns: 0, camera: { ...DEFAULT_CAMERA, pos: [x, 1.4, 6] as [number, number, number], target: [x, 0.9, 0] as [number, number, number] } });
    scene([anna, seat, back], [cam(0, 0), cam(4, 2)] as unknown as Keyframe[]);
    const { map, lines } = mapOf();
    const seg = lines.find(l => l.startsWith('From 0.0s to 4.0s, the camera'))!;
    expect(seg).toBeTruthy();
    expect(factsOfLine(map, lines, /^From 0\.0s to 4\.0s, the camera/).some(f => f.property === 'truck')).toBe(true);
    expect(redundant(map, lines)).toContain(seg);
  });

  it('stessa chiave con un valore diverso: due fatti, non uno', () => {
    const f = (value: string) => ({ key: 'camera/still', topic: 'camera_move' as const, scope: 'throughout' as const, property: 'motion', value });
    const map = buildSemanticMap({
      guide: { source: { asset_id: 'video-text', path: 'g', sha256: 'x' }, text: 'a', lines: [{ text: 'a', facts: [f('stationary')] }] },
      description: { source: { asset_id: 'scene-description', path: 'd', sha256: 'y' }, segments: [{ part_start: 0, part_end: 1, facts: [f('base_stationary')] }] },
    });
    expect(map.facts.map(x => x.id)).toEqual(['camera/still', 'camera/still~2']);
  });

  it('nessun segmento senza fatti; una riga vuota resta un segmento, contiguo, mai coperto', () => {
    const { map } = mapOf();
    expect(map.segments.every(x => x.fact_ids.length > 0)).toBe(true);
    const m = buildSemanticMap({
      guide: { source: { asset_id: 'video-text', path: 'g', sha256: 'x' }, text: 'a\n\nb', lines: [{ text: 'a', facts: [] }, { text: '', facts: [] }, { text: 'b', facts: [] }] },
      description: { source: { asset_id: 'scene-description', path: 'd', sha256: 'y' }, segments: [] },
    });
    expect(m.segments.map(x => x.selector)).toEqual([
      { type: 'utf8_byte_range', start_byte: 0, end_byte: 2 }, { type: 'utf8_byte_range', start_byte: 2, end_byte: 3 }, { type: 'utf8_byte_range', start_byte: 3, end_byte: 4 }]);
    expect(m.segments.every(x => x.fact_ids.length === 1 && m.facts.find(f => f.id === x.fact_ids[0])?.property === 'unmodeled_content')).toBe(true);
  });
});
