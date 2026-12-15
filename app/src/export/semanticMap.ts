/**
 * Mappa dei fatti (estensione "stage.semantic_map" del pacchetto per il Compiler).
 *
 * Il testo guida e la descrizione autonoma raccontano la stessa scena con parole diverse. La mappa dice,
 * frase per frase, quali fatti esprime ciascuna, ricavati dagli stessi dati che generano i testi: così il
 * Compiler può togliere una frase della guida solo se tutti i suoi fatti sono già in frasi della
 * descrizione, senza confrontare la prosa.
 *
 * Regole: un fatto è identico solo se tutto coincide (chi, quando, proprietà, valore, riferimento);
 * stessa chiave con un valore diverso = due fatti distinti. Ciò che una frase dice e la mappa non sa
 * ancora modellare diventa un fatto "unmodeled_content" proprio di quella fonte: la frase non risulta
 * mai coperta per intero da un'altra.
 */

export type FactTopic =
  | 'shot_format' | 'opening' | 'camera_move' | 'subject_path' | 'turn' | 'posture' | 'still' | 'final_framing' | 'props'
  | 'unmodeled';

export interface FactSpec {
  /** chi + evento + proprietà, senza il valore (es. "camera/seg-1/pan") */
  key: string;
  topic: FactTopic;
  figure_ids?: string[];
  object_ids?: string[];
  scope: 'instant' | 'interval' | 'throughout';
  t?: number;
  t0?: number;
  t1?: number;
  property: string;
  value: unknown;
  /** riferimento spaziale di direzioni e lati */
  reference?: Reference;
}

/** Riferimenti spaziali (dichiarati nelle convenzioni della mappa). */
export type Reference = 'own_body' | 'frame' | 'camera_at_interval_start' | 'opening_view' | 'subject_facing' | 'world_vertical';

const r1 = (t: number) => Math.round(t * 10) / 10;

export const at = (t: number) => ({ scope: 'instant' as const, t: r1(t) });
export const span = (t0: number, t1: number) => ({ scope: 'interval' as const, t0: r1(t0), t1: r1(t1) });
export const whole = { scope: 'throughout' as const };

/** Contenuto che la mappa non modella: resta proprio della fonte (la frase non si toglie mai per questo). */
export function unmodeled(source: 'guide' | 'description', label: string): FactSpec {
  return { key: `${source}/${label}`, topic: 'unmodeled', scope: 'throughout', property: 'unmodeled_content', value: label };
}

export interface TextSegment { text: string; facts: FactSpec[] }

export interface DescriptionSegment { part_start: number; part_end: number; facts: FactSpec[] }

export interface SourceRef { asset_id: string; path: string; sha256: string }

export interface SemanticMap {
  format: 'stage-semantic-map';
  schema_version: 1;
  sources: SourceRef[];
  conventions: Record<string, unknown>;
  facts: {
    id: string; topic: FactTopic; figure_ids: string[]; object_ids: string[];
    time_scope: FactSpec['scope']; time_s?: number; start_s?: number; end_s?: number;
    property: string; value: unknown; reference?: Reference;
  }[];
  segments: {
    id: string; asset_id: string; fact_ids: string[];
    selector: { type: 'utf8_byte_range'; start_byte: number; end_byte: number } | { type: 'part_range'; part_start: number; part_end: number };
  }[];
}

export const CONVENTIONS = {
  time: 'seconds of the exported timeline, from 0; rounded to 0.1 s as in the texts',
  identity: 'two expressions share a fact id only when subject, time, property, value and reference are all equal; a different value is a different fact',
  coverage: 'segments[].fact_ids lists every fact the segment expresses; content the map does not model is listed as an "unmodeled_content" fact of that source, so such a segment is never fully covered by the other source',
  utf8_byte_range: '[start_byte, end_byte) in the exact guide file declared in sources; a segment is one line and owns the line break that ends it',
  part_range: '[part_start, part_end) in the parts array of the scene description declared in sources; a segment is one sentence and owns the line break that ends it',
  references: {
    own_body: "left/right of the figure's own body",
    frame: 'position in the video frame (left, center, right)',
    camera_at_interval_start: 'toward/away from and left/right of the camera at the start of the interval',
    opening_view: 'foreground/background and left/right as seen in the opening frame',
    subject_facing: "where the camera stands relative to the way the subject faces",
    world_vertical: 'up/down along the world vertical axis',
  },
  units: 'distances in meters, angles in degrees, focal lengths in millimeters (full-frame equivalent), speeds in m/s',
};

const specKey = (f: FactSpec) => JSON.stringify([f.key, f.topic, f.figure_ids ?? [], f.object_ids ?? [], f.scope, f.t, f.t0, f.t1, f.property, f.value, f.reference]);

/**
 * La mappa dai segmenti della guida (una riga ciascuno) e da quelli della descrizione (una frase
 * ciascuno, con l'intervallo di parti). `guideText` deve essere esattamente il file del pacchetto.
 */
export function buildSemanticMap(opts: {
  guide: { source: SourceRef; text: string; lines: TextSegment[] };
  description: { source: SourceRef; segments: DescriptionSegment[] };
}): SemanticMap {
  const { guide, description } = opts;
  if (guide.lines.map(l => l.text).join('\n') !== guide.text) throw new Error('semantic map: guide lines do not match the guide text');

  const ids = new Map<string, string>();
  const used = new Set<string>();
  const facts: SemanticMap['facts'] = [];
  const idOf = (f: FactSpec) => {
    const k = specKey(f);
    let id = ids.get(k);
    if (id) return id;
    // stessa chiave con un altro valore: un fatto diverso, con un ID diverso
    id = f.key;
    for (let n = 2; used.has(id); n++) id = `${f.key}~${n}`;
    used.add(id);
    ids.set(k, id);
    facts.push({
      id, topic: f.topic, figure_ids: f.figure_ids ?? [], object_ids: f.object_ids ?? [], time_scope: f.scope,
      ...(f.scope === 'instant' ? { time_s: f.t } : f.scope === 'interval' ? { start_s: f.t0, end_s: f.t1 } : {}),
      property: f.property, value: f.value, ...(f.reference ? { reference: f.reference } : {}),
    });
    return id;
  };
  // un segmento senza fatti non deve mai risultare "coperto": almeno il suo contenuto non modellato
  const uniq = (list: FactSpec[], source: 'guide' | 'description') =>
    [...new Set((list.length ? list : [unmodeled(source, 'no_modeled_facts')]).map(idOf))];

  const segments: SemanticMap['segments'] = [];
  const enc = new TextEncoder();
  let byte = 0;
  guide.lines.forEach((l, i) => {
    const text = l.text + (i < guide.lines.length - 1 ? '\n' : '');
    const len = enc.encode(text).length;
    // ogni riga è un segmento, anche vuota: i segmenti restano contigui e coprono tutto il file
    segments.push({ id: `guide-${i + 1}`, asset_id: guide.source.asset_id, selector: { type: 'utf8_byte_range', start_byte: byte, end_byte: byte + len }, fact_ids: uniq(l.facts, 'guide') });
    byte += len;
  });
  description.segments.forEach((d, i) => {
    segments.push({ id: `description-${i + 1}`, asset_id: description.source.asset_id, selector: { type: 'part_range', part_start: d.part_start, part_end: d.part_end }, fact_ids: uniq(d.facts, 'description') });
  });

  return {
    format: 'stage-semantic-map',
    schema_version: 1,
    sources: [guide.source, description.source],
    conventions: CONVENTIONS,
    facts,
    segments,
  };
}

// ---------------------------------------------------------------------------
// Fatti condivisi dai due testi (stesse costruzioni = stessi fatti)
// ---------------------------------------------------------------------------

export const figureKey = (id: string) => `figure:${id}`;
export const objectKey = (id: string) => `object:${id}`;

/** "A 5-second continuous shot in horizontal 16:9 framing, with no cuts." */
export function shotFacts(duration: number, aspect: string): FactSpec[] {
  return [
    { key: 'shot/duration', topic: 'shot_format', ...whole, property: 'duration_s', value: duration },
    { key: 'shot/aspect', topic: 'shot_format', ...whole, property: 'aspect_ratio', value: aspect },
    { key: 'shot/cuts', topic: 'shot_format', ...whole, property: 'cuts', value: 'none' },
  ];
}

/** La camera ferma (o la sua base, con il tremolio a mano) per tutta la ripresa o in un intervallo. */
export function cameraStillFact(shaky: boolean, t0?: number, t1?: number): FactSpec {
  const value = shaky ? 'base_stationary' : 'stationary';
  if (t0 === undefined) return { key: 'camera/still', topic: 'camera_move', ...whole, property: 'motion', value };
  const when = span(t0, t1!);
  return { key: `camera/still@${when.t0}`, topic: 'camera_move', ...when, property: 'motion', value };
}

/** Un tratto di camera (describeSegment): un fatto per pezzo di movimento. */
export function cameraSegmentFacts(t0: number, t1: number, parts: { property: string; value: unknown; reference?: Reference }[]): FactSpec[] {
  const when = span(t0, t1);
  return parts.map(p => ({ key: `camera/move@${when.t0}/${p.property}`, topic: 'camera_move' as const, ...when, property: p.property, value: p.value, ...(p.reference ? { reference: p.reference } : {}) }));
}

/** La camera all'apertura: ferma o già in movimento, angolazione, inclinazione, obiettivo. */
export function openingCameraFacts(startStill: boolean, angle: string, rollDeg: number | null, focal: number): FactSpec[] {
  const f = (property: string, value: unknown): FactSpec => ({ key: `camera/opening/${property}`, topic: 'opening', ...at(0), property, value });
  return [f('start_motion', startStill ? 'static' : 'moving'), f('angle', angle), f('dutch_roll_deg', rollDeg ?? 0), f('focal_mm', Math.round(focal))];
}

/** La camera nell'inquadratura finale. */
export function finalCameraFacts(t: number, angle: string, rollDeg: number | null, focal: number): FactSpec[] {
  const f = (property: string, value: unknown): FactSpec => ({ key: `camera/final/${property}`, topic: 'final_framing', ...at(t), property, value });
  return [f('angle', angle), f('dutch_roll_deg', rollDeg ?? 0), f('focal_mm', Math.round(focal))];
}

/** Un fatto di una figura (o di un oggetto di scena) in un momento o intervallo. */
export function figureFact(id: string, event: string, topic: FactTopic, when: ReturnType<typeof at> | ReturnType<typeof span> | typeof whole, property: string, value: unknown, reference?: Reference, objectIds?: string[]): FactSpec {
  return { key: `${figureKey(id)}/${event}/${property}`, topic, figure_ids: [id], ...(objectIds?.length ? { object_ids: objectIds } : {}), ...when, property, value, ...(reference ? { reference } : {}) };
}

/** Un fatto di un oggetto di scena. */
export function objectFact(id: string, event: string, topic: FactTopic, when: ReturnType<typeof at> | typeof whole, property: string, value: unknown, reference?: Reference): FactSpec {
  return { key: `${objectKey(id)}/${event}/${property}`, topic, object_ids: [id], ...when, property, value, ...(reference ? { reference } : {}) };
}
