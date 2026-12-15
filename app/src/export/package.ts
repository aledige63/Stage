import { store, type AppState } from '../store';
import { SAVED_KEYS, projectFileOf } from '../project';

/**
 * Il progetto allegato al pacchetto. La foto dell'ambiente e la scena importata da Blender restano
 * fuori, con i nomi dei loro file (accordo con il Compiler): restano ID, misure, allineamento e
 * posizione della scena. Gli oggetti della scena importata restano nel progetto.
 */
export function packageProjectFile(snap: Parameters<typeof projectFileOf>[0]) {
  const file = projectFileOf(snap);
  if (file.data.photo) file.data = { ...file.data, photo: { ...file.data.photo, data: '', fileName: '' } };
  if (file.data.blenderScene) file.data = { ...file.data, blenderScene: { ...file.data.blenderScene, glb: '', fileName: '' } };
  return file;
}
import { t } from '../i18n';
import { exportSize, exportStill, exportVideo, type Resolution } from './video';
import { generateCompilerPrompt, generatePicturePrompt } from './prompt';
import { compilerChecks } from './compilerChecks';
import { exportFrames } from './compilerData';
import { buildManifest, mediaDescriptions, type AssetId, type PackageAsset } from './manifest';
import { makeZip, sha256, type ZipEntry } from './zip';
import { composeDescription, descriptionOverLimits, descriptionRefs, describeScene, generateSceneDescription } from './sceneDescription';
import { buildSemanticMap } from './semanticMap';
import { compilerPromptLines } from './prompt';

/**
 * Pacchetto Stage → Compiler (ZIP v1). Un'unica istantanea della scena, presa all'avvio: testi e
 * manifest si generano da quella; video e immagini si disegnano dalla scena, e se durante l'export
 * cambia qualcosa che li riguarda il pacchetto non si chiude (nessun file a metà). Annullato o
 * fallito = nessun pacchetto.
 */

export interface PackageParts {
  video: boolean;
  opening: boolean;
  closing: boolean;
  project: boolean;
  /** descrizione autonoma della scena (JSON a parti + TXT di consultazione), facoltativa */
  description: boolean;
}

/** Ciò che cambia video, immagini o testi (le preferenze di vista no). */
const SCENE_KEYS = SAVED_KEYS.filter(k => !['exportRes', 'exportAudio', 'loop', 'thirds', 'center', 'safe', 'speed', 'projectName'].includes(k));

export const sceneChanged = (a: AppState, b: AppState) => SCENE_KEYS.some(k => a[k] !== b[k]);

/** Problemi che impediscono il pacchetto (prima di iniziare). */
export function packageBlockers(s: AppState, parts: PackageParts, videoText?: { text: string; generatedFrom: string }): string[] {
  const out: string[] = [];
  if (!parts.video && !parts.opening && !parts.closing) out.push(t('pkg.noGuide'));
  for (const i of compilerChecks(s)) if (i.level === 'error') out.push(t(i.key, i.params));
  if (parts.video && videoText) {
    if ([...videoText.text].length > 10000) out.push(t('pkg.textLong'));
    // testo modificato a mano e scena cambiata dopo: va rivisto o rigenerato
    if (videoText.text !== videoText.generatedFrom && videoText.generatedFrom !== generateCompilerPrompt(s)) out.push(t('pkg.textStale'));
  }
  // limiti concordati per la descrizione: niente troncamenti
  if (parts.description && descriptionOverLimits(s, generateSceneDescription(s)).length) out.push(t('pkg.descLong'));
  return out;
}

const enc = new TextEncoder();
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

export async function exportPackage(opts: {
  res: Resolution;
  silentAudio: boolean;
  parts: PackageParts;
  /** testo Video come appare nella finestra Esporta (forse modificato a mano) */
  videoText?: { text: string; generatedFrom: string };
  onProgress: (p: number) => void;
  signal: AbortSignal;
}): Promise<{ blob: Blob; manifest: ReturnType<typeof buildManifest> }> {
  const snap = store.getState();
  const blockers = packageBlockers(snap, opts.parts, opts.videoText);
  if (blockers.length) throw new Error(blockers.join(' '));

  let changed = false;
  const unsubscribe = store.subscribe(next => {
    if (sceneChanged(snap, next)) changed = true;
  });
  const check = () => {
    if (opts.signal.aborted) throw new DOMException('Export annullato', 'AbortError');
    if (changed) throw new Error(t('pkg.sceneChanged'));
  };

  try {
    const [width, height] = exportSize(snap.aspect, opts.res);
    const media = { width, height, aspect_ratio: snap.aspect };
    const desc = mediaDescriptions(snap);
    const files: { id: AssetId; path: string; kind: PackageAsset['kind']; mime: string; data: Uint8Array<ArrayBuffer>; extra?: Partial<PackageAsset> }[] = [];
    const text = (id: AssetId, path: string, s: string) => files.push({ id, path, kind: 'text', mime: 'text/plain; charset=utf-8', data: enc.encode(s) });

    if (opts.parts.video) {
      const blob = await exportVideo({ res: opts.res, silentAudio: opts.silentAudio, signal: opts.signal, onProgress: p => opts.onProgress(p * 0.85) });
      check();
      files.push({ id: 'video-main', path: 'media/guide.mp4', kind: 'video', mime: 'video/mp4', data: await bytesOf(blob), extra: { ...media, description_en: desc.video } });
      text('video-text', 'prompts/guide_compiler.txt', opts.videoText?.text ?? generateCompilerPrompt(snap));
    }
    const f = exportFrames(snap);
    if (opts.parts.opening) {
      const out = await exportStill(opts.res, 'initial');
      check();
      files.push({ id: 'opening-image', path: 'media/opening.png', kind: 'image', mime: 'image/png', data: await bytesOf(out.blob), extra: { ...media, description_en: desc.opening } });
      text('opening-text', 'prompts/opening_guide.txt', generatePicturePrompt(snap, 'initial', 0));
    }
    if (opts.parts.closing) {
      const out = await exportStill(opts.res, 'final');
      check();
      files.push({ id: 'closing-image', path: 'media/closing.png', kind: 'image', mime: 'image/png', data: await bytesOf(out.blob), extra: { ...media, description_en: desc.closing } });
      text('closing-text', 'prompts/closing_guide.txt', generatePicturePrompt(snap, 'final', f.sceneTime(f.count - 1)));
    }
    // descrizione autonoma: stessa istantanea dei testi; il TXT è solo per consultazione
    const described = opts.parts.description ? describeScene(snap) : null;
    const description = described?.description ?? null;
    if (description) {
      files.push({ id: 'scene-description', path: 'prompts/scene_action_en.json', kind: 'json', mime: 'application/json', data: enc.encode(JSON.stringify(description, null, 2)) });
      files.push({
        id: 'scene-description-text', path: 'prompts/scene_action_en.txt', kind: 'text', mime: 'text/plain; charset=utf-8',
        data: enc.encode(composeDescription(snap, description)),
        extra: { description_en: 'Readable copy of prompts/scene_action_en.json with Stage names, for consultation only; the JSON is authoritative.' },
      });
    }
    // mappa dei fatti: solo con guida e descrizione generate da Stage (guida non modificata a mano)
    const guideFile = files.find(x => x.id === 'video-text');
    const descFile = files.find(x => x.id === 'scene-description');
    if (described && guideFile && descFile) {
      const lines = compilerPromptLines(snap);
      const guideText = new TextDecoder().decode(guideFile.data);
      if (lines.map(l => l.text).join('\n') === guideText) {
        const map = buildSemanticMap({
          guide: { source: { asset_id: 'video-text', path: guideFile.path, sha256: await sha256(guideFile.data) }, text: guideText, lines },
          description: { source: { asset_id: 'scene-description', path: descFile.path, sha256: await sha256(descFile.data) }, segments: described.segments },
        });
        files.push({
          id: 'semantic-map', path: 'prompts/semantic_map.json', kind: 'json', mime: 'application/json', data: enc.encode(JSON.stringify(map, null, 2)),
          extra: { description_en: 'Optional map of the facts each guide line and each description sentence expresses (stage-semantic-map, schema 1). Both texts stay complete.' },
        });
      }
    }
    if (opts.parts.project) {
      files.push({ id: 'project', path: 'auxiliary/project.stage.json', kind: 'json', mime: 'application/json', data: enc.encode(JSON.stringify(packageProjectFile(snap), null, 2)) });
    }
    opts.onProgress(0.9);

    // byte e SHA-256 sui file effettivamente inclusi
    const assets: PackageAsset[] = [];
    for (const x of files) {
      assets.push({ id: x.id, path: x.path, kind: x.kind, mime_type: x.mime, bytes: x.data.length, sha256: await sha256(x.data), ...x.extra });
    }
    const videoTextEdited = !!opts.videoText && opts.videoText.text !== opts.videoText.generatedFrom;
    const manifest = buildManifest(snap, assets, {
      exportId: crypto.randomUUID(), createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), videoTextEdited,
      ...(description ? { sceneDescription: descriptionRefs(description) } : {}),
    });
    check();
    const entries: ZipEntry[] = [{ path: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 2)) }, ...files.map(x => ({ path: x.path, data: x.data }))];
    const blob = makeZip(entries);
    opts.onProgress(1);
    return { blob, manifest };
  } finally {
    unsubscribe();
  }
}
