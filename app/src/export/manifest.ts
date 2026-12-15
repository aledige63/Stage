import { groupInfo, quatXYZW, semanticState } from './semantic';
import { lightVector } from '../engine/photoMatch';
import { type AppState, type SceneObject } from '../store';
import { t, type TKey } from '../i18n';
import { objectAt, objectMoves } from '../engine/subjectMotion';
import { cameraMotion, exportFrames, figureState, firstEntry } from './compilerData';
import { compilerFigures, guideLabelOf, guideNameOf, isNamedProp, uprightSize } from './prompt';

/**
 * manifest.json del pacchetto Stage → Compiler, contratto v1. Funzione pura: tutto viene
 * dall'istantanea `s` e dai file già prodotti (byte e SHA-256 calcolati prima). I testi dell'interfaccia restano fuori: campi e valori in inglese.
 */

export type AssetId = 'video-main' | 'video-text' | 'opening-image' | 'opening-text' | 'closing-image' | 'closing-text' | 'project'
  | 'scene-description' | 'scene-description-text' | 'semantic-map';

export interface PackageAsset {
  id: AssetId;
  path: string;
  kind: 'video' | 'image' | 'text' | 'json';
  mime_type: string;
  bytes: number;
  sha256: string;
  width?: number;
  height?: number;
  aspect_ratio?: string;
  description_en?: string;
}

export interface ManifestMeta {
  exportId: string;
  createdAt: string;
  /** testo Video modificato a mano nella finestra Esporta */
  videoTextEdited: boolean;
  /** riferimenti della descrizione autonoma, se il pacchetto la contiene */
  sceneDescription?: { figure_ids: string[]; scene_object_ids: string[] };
}

const KIND_EN: Record<string, string> = {
  manichino: 'mannequin', cubo: 'box', sfera: 'sphere', cilindro: 'cylinder', pannello: 'panel', importato: 'imported_proxy',
};
const COLOR_EN: Record<string, string> = {
  grigio: 'gray', bianco: 'white', nero: 'black', rosso: 'red', blu: 'blue', giallo: 'yellow', verde: 'green', arancio: 'orange',
};

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Ruolo della guida Video: con figure da associare trasferisce camera e figure (come dice il testo). */
export const videoRole = (s: AppState) => (compilerFigures(s).length ? 'camera_and_subject_motion' : 'camera');

/** Descrizioni brevi su una riga dei media, per attivarli nel Compiler. */
export function mediaDescriptions(s: AppState) {
  s = semanticState(s);
  const figures = compilerFigures(s);
  const who = figures.map(o => guideLabelOf(s, o));
  const list = who.length ? who.join(', ') : '';
  const cam = cameraMotion(s);
  const camText = `${cam.motion_intent === 'static' ? 'static' : 'moving'} camera${cam.handheld_enabled ? ' with handheld shake' : ''}`;
  return {
    video: `Stage guide video, ${s.duration} s, ${s.aspect}, ${camText}${list ? `, showing ${list}` : ''}.`,
    opening: `Opening composition of the Stage guide${list ? ` with ${list}` : ''}.`,
    closing: `Closing composition of the Stage guide${list ? ` with ${list}` : ''}.`,
  };
}

function figureEntry(s: AppState, o: SceneObject) {
  const f = exportFrames(s);
  const start = figureState(s, o, 0);
  const entry = start.presence === 'out_of_frame' ? firstEntry(s, o) : undefined;
  // etichetta della posa pronta (nella lingua dell'interfaccia) se in quell'istante è intatta
  const withLabel = <T extends { pose?: { id?: string; description_en: string } }>(st: T): T =>
    st.pose?.id ? { ...st, pose: { ...st.pose, label: t(`pose.preset.${st.pose.id}` as TKey) } } : st;
  return {
    id: o.id,
    name: o.label?.trim() || o.name,
    guide_label: guideLabelOf(s, o),
    kind: KIND_EN[o.kind] ?? o.kind,
    ...(o.kind !== 'importato' && o.color ? { color: COLOR_EN[o.color] ?? o.color } : {}),
    mapping_required: true,
    initial_state: withLabel({ ...start, ...(entry ?? {}) }),
    final_state: withLabel(figureState(s, o, f.sceneTime(f.count - 1))),
  };
}

/** Oggetti di scena (ruolo "Oggetto di scena" con un nome): solo tracciabilità, nessuna istruzione. */
// misure arrotondate al micrometro: niente 0.7999999999999999 nel file
const sizeOf = (d: [number, number, number]) => ({
  length: r6(d[0]),
  width: r6(d[1]),
  height: r6(d[2]),
  reference: 'object_bounds_with_scale',
  measured_at_scene_time_s: 0,
});

/** Forme di Stage con il loro nome inglese nel manifest. */
const SHAPE_EN: Record<SceneObject['kind'], string> = {
  manichino: 'mannequin', cubo: 'box', sfera: 'sphere', cilindro: 'cylinder', pannello: 'panel', importato: 'imported_mesh',
};

function sceneObjects(s: AppState) {
  return s.objects.filter(o => !o.hidden && isNamedProp(o)).map(o => {
    // misure come appaiono nella scena: un pannello disteso è basso, non alto
    const d = uprightSize(o);
    const g = groupInfo(o);
    return {
      id: o.id,
      name: o.label?.trim() || o.name,
      role: 'scene_object',
      guide_shape: guideNameOf(s, o),
      // un gruppo con nome: un solo oggetto (count 1 = un divano), sagoma plurale, i pezzi in `parts`
      ...(g ? { object_type: 'group', guide_shape_number: 'plural', count: 1 } : {}),
      // un pezzo si muove: misure e trasformazioni valgono solo all'istante 0
      ...(g?.parts.some(objectMoves) ? { parts_move_during_shot: true } : {}),
      ...(d ? { size_m: sizeOf(d) } : {}),
      ...(g ? {
        parts: g.parts.map(x => {
          const pd = uprightSize(x);
          const p0 = objectAt(x, 0);
          return {
            id: x.id,
            name: x.label?.trim() || x.name,
            shape: SHAPE_EN[x.kind],
            ...(pd ? { size_m: sizeOf(pd) } : {}),
            position_m: p0.pos.map(r6),
            rotation_xyzw: quatXYZW(p0.rot).map(r6),
          };
        }),
      } : {}),
    };
  });
}

/**
 * Direzione della luce (estensione stage.light, versione 1): solo se l'utente l'ha impostata (a mano o
 * dall'ombra nella foto), mai il default della vista. Convenzione concordata con il Compiler, che è già
 * quella di Stage: azimut 0° verso +Z, 90° verso +X; elevazione dal piano XZ verso +Y; il vettore va
 * dalla scena verso la sorgente. Nessuna frase nei testi.
 */
function lightEntry(s: AppState) {
  const l = s.style.light;
  if (!l || !Number.isFinite(l.azimuth) || !Number.isFinite(l.elevation)) return null;
  const azimuth = ((l.azimuth % 360) + 360) % 360;
  const elevation = Math.max(-90, Math.min(90, l.elevation));
  const dir = lightVector({ azimuth, elevation });
  const source = l.source === 'photo_shadow' && l.shadow ? 'photo_shadow' : 'manual';
  return {
    version: 1,
    azimuth_deg: r6(azimuth),
    elevation_deg: r6(elevation),
    direction_to_light_world: dir.map(r6),
    source,
    convention: {
      reference: 'stage_world',
      handedness: 'right',
      up_axis: '+Y',
      azimuth: '0 deg toward +Z, 90 deg toward +X, 180 deg toward -Z, 270 deg toward -X; range [0, 360)',
      elevation: '0 deg on the XZ plane, positive toward +Y; range [-90, 90]',
      vector: 'from the scene toward the light source (not the direction the rays travel)',
      kind: 'directional (sun-like); no position, color or intensity',
    },
    ...(source === 'photo_shadow' ? {
      photo_shadow: {
        ...(l.photoId ? { photo_id: l.photoId } : {}),
        points_uv: { object_base: l.shadow![0], object_top: l.shadow![1], shadow_tip: l.shadow![2] },
        uv_origin: 'top_left',
        uv_range: '0..1 of the photo width and height',
      },
    } : {}),
  };
}

/** Convenzioni degli oggetti composti (estensione stage.object_structure, versione 1). */
const OBJECT_STRUCTURE = {
  version: 1,
  object_types: ['group'],
  size_rule: 'height is the object side closest to the world vertical after rotation; length and width are the other two sides, larger first. For a group: the union of its parts in the frame of its largest part, then the same rule. Not the world axis-aligned bounds.',
  transform: { space: 'stage_world', units: 'm', up_axis: '+Y', handedness: 'right', position: 'center of the part bounds', rotation: 'quaternion x,y,z,w' },
  scene_time_s: 0,
  moving_parts: 'flagged with parts_move_during_shot: true; size_m and part transforms then describe scene_time_s 0 only (a group_part_moves limitation is also in the scene description)',
  nested_groups: 'not_supported',
  unnamed_groups: 'not_exported',
};

export function buildManifest(s: AppState, assets: PackageAsset[], meta: ManifestMeta) {
  s = semanticState(s);
  const f = exportFrames(s);
  const has = (id: AssetId) => assets.some(a => a.id === id);
  const figures = compilerFigures(s);
  const figureIds = figures.map(o => o.id);
  const video = has('video-main');
  const guides: Record<string, unknown>[] = [];
  if (video) {
    const role = videoRole(s);
    guides.push({ asset_id: 'video-main', role, prompt_asset_id: 'video-text', figure_ids: role === 'camera' ? [] : figureIds, clip_scope: 'full_action' });
  }
  if (has('opening-image')) {
    guides.push({
      asset_id: 'opening-image', role: 'initial_composition', ...(has('opening-text') ? { prompt_asset_id: 'opening-text' } : {}),
      figure_ids: figureIds, reference_phase: 'opening', scene_time_s: 0,
      ...(video ? { source_time_s: 0, source_frame_index: 0 } : {}),
    });
  }
  if (has('closing-image')) {
    const last = f.count - 1;
    guides.push({
      asset_id: 'closing-image', role: 'composition_previz', ...(has('closing-text') ? { prompt_asset_id: 'closing-text' } : {}),
      figure_ids: figureIds, reference_phase: 'closing', scene_time_s: r6(f.sceneTime(last)),
      ...(video ? { source_time_s: r6(f.videoTime(last)), source_frame_index: last } : {}),
    });
  }
  const props = sceneObjects(s);
  const light = lightEntry(s);
  const texts = Object.fromEntries(assets.filter(a => a.kind === 'text').map(a => [a.id, a.id === 'video-text' && meta.videoTextEdited ? 'edited_by_user' : 'generated']));
  return {
    format: 'stage-compiler-package',
    schema_version: 1,
    export_id: meta.exportId,
    created_at: meta.createdAt,
    producer: { name: 'Stage', version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev' },
    origin: { project_id: s.projectId, project_name: s.projectName, shot_id: 'main', shot_name: s.projectName },
    timeline: {
      duration_s: r6(f.count / s.fps),
      fps: { numerator: s.fps, denominator: 1 },
      frame_count: f.count,
      scene_duration_s: s.duration,
      sampling: 'endpoint_inclusive',
    },
    camera: cameraMotion(s),
    assets,
    guides,
    figures: figures.map(o => figureEntry(s, o)),
    extensions: {
      ...(props.length ? { 'stage.scene_objects': props } : {}),
      ...(props.some(p => 'parts' in p) ? { 'stage.object_structure': OBJECT_STRUCTURE } : {}),
      ...(light ? { 'stage.light': light } : {}),
      ...(meta.sceneDescription && has('scene-description') ? {
        'stage.scene_description': {
          version: 1,
          asset_id: 'scene-description',
          ...(has('scene-description-text') ? { text_asset_id: 'scene-description-text' } : {}),
          ...meta.sceneDescription,
        },
      } : {}),
      ...(has('semantic-map') ? { 'stage.semantic_map': { version: 1, asset_id: 'semantic-map' } } : {}),
      'stage.texts': texts,
      'stage.presence_method': {
        method: 'mesh_frustum',
        description_en: 'Presence is computed per exported frame from the displayed guide mesh (posed mannequin, cylinder or block, as in the video) against all six planes of the export camera (near 0.05 m, far 300 m), including handheld shake. Fully inside = in_frame; partly inside or clipped triangles = partially_in_frame; otherwise out_of_frame; no geometry (imported proxies) = unknown.',
        limits_en: 'Geometry only: no occlusion, no motion between frames, no judgment of the generated H3 video.',
      },
    },
  };
}
