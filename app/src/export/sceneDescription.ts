import { groupInfo, semanticState } from './semantic';
import * as THREE from 'three';
import { isMannequin, subjectObject, type AppState, type SceneObject } from '../store';
import { describePose, postureOf, type Posture } from '../engine/poseText';
import { framePresence } from './presence';
import { bodyPoseAt, cameraAt, hasPoseAnimation, lockTarget, objectMoves } from '../engine/subjectMotion';
import {
  EASING_TEXT, aimed, aimsAt, poseChangeText, poseChanges, postureStep, towardOf, angleAdj, boxInFrame, cameraMovingShare, compilerFigures, describeSegment, dutchText, followEvents,
  followed, frameChanges, frameCrop, framePosition, outOfFrameDuring, givenNameOf, guideLabelOf, isNamedProp, propRef, sideCutOf, sizeText,
  subjectInfo, supportOf, type Wording,
} from './prompt';

/**
 * Descrizione autonoma della scena (estensione "stage.scene_description" del pacchetto per il Compiler).
 * Un testo inglese che funziona senza video né immagini: composizione d'apertura, pose, azioni e camera,
 * a parti con riferimenti per ID (figure del manifest e oggetti di scena), così il Compiler li risolve
 * nei Subject scelti dall'utente senza cercare nomi dentro il testo.
 *
 * Regole concordate: ogni frase appartiene per intero a una sezione (composition / action / camera) e
 * le frasi delle azioni non dipendono da quelle della camera; niente proxy, colori delle sagome,
 * griglia o rimandi a un riferimento visivo; tempi di scena da zero. Ciò che non si sa descrivere
 * finisce nelle limitazioni, non in un percorso inventato.
 */

export type Section = 'composition' | 'action' | 'camera';

export type DescriptionPart =
  | { kind: 'text'; section: Section; text: string }
  | { kind: 'figure'; section: Section; figure_id: string }
  | { kind: 'scene_object'; section: Section; object_id: string; text_en: string };

export interface Limitation {
  code: string;
  section: Section;
  blocking: boolean;
  text_en: string;
  figure_id?: string;
  object_id?: string;
}

export interface SceneDescription {
  format: 'stage-scene-description';
  schema_version: 1;
  language: 'English';
  duration_s: number;
  includes_camera: boolean;
  completeness: 'complete' | 'approximate' | 'incomplete';
  limitations: Limitation[];
  parts: DescriptionPart[];
}

/** Limiti concordati con il Compiler. */
export const DESCRIPTION_LIMITS = { chars: 10000, bytes: 256 * 1024, parts: 512 };

const v = (a: [number, number, number]) => new THREE.Vector3(...a);
const fmt = (t: number) => t.toFixed(1);
const CAP = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

// riferimenti dentro le frasi: segnaposto che poi diventano parti "figure" / "scene_object"
const REF = /\u0001(f|o):([^\u0002]*)\u0002/g;
const fig = (o: SceneObject) => `\u0001f:${o.id}\u0002`;
const obj = (o: SceneObject) => `\u0001o:${o.id}\u0002`;

/** "its" → "their" per i personaggi: il manichino diventerà una persona. */
const person = (o: SceneObject, text: string) => (isMannequin(o) ? text.replace(/\bits\b/g, 'their') : text);

const SUPPORT_VERB: Record<Exclude<Posture, 'standing'>, string> = {
  seated: 'sitting on', sittingFloor: 'sitting on', kneeling: 'kneeling on', crouching: 'crouching on', lying: 'lying on',
};

const SIDE = (x: number) => (x < -0.33 ? 'on the left side of the frame' : x > 0.33 ? 'on the right side of the frame' : 'in the center of the frame');

const EDGE = (x: number) => (x > 0 ? 'right' : 'left');

/** Finestra (s) attorno a un'entrata o uscita per capire chi si stava muovendo. */
const CAUSE_WINDOW_S = 0.15;

/** L'oggetto si sta spostando o girando al tempo t (tratto non fermo che lo contiene, con margine). */
function movingAt(o: SceneObject, t: number) {
  const k = o.keys;
  if (!k || k.length < 2) return false;
  return k.some((a, i) => {
    if (i === k.length - 1 || a.easing === 'hold') return false;
    const b = k[i + 1];
    const differs = a.pos.some((n, j) => Math.abs(n - b.pos[j]) > 0.05) || Math.abs(a.rot[1] - b.rot[1]) > 1;
    return differs && a.time - CAUSE_WINDOW_S <= t && t <= b.time + CAUSE_WINDOW_S;
  });
}

interface Sentence { section: Section; t: number; order: number; text: string }

export function generateSceneDescription(s: AppState): SceneDescription {
  s = semanticState(s);
  const aspect = s.aspect === '16:9' ? 16 / 9 : 9 / 16;
  const figures = compilerFigures(s);
  const props = s.objects.filter(o => !o.hidden && isNamedProp(o));
  const limitations: Limitation[] = [];
  const refOf = (o: SceneObject): string | null => (figures.includes(o) ? fig(o) : props.includes(o) ? obj(o) : null);
  const end = s.duration;

  // manichini che il pacchetto non esporta come figure (guida senza sagome): non si possono descrivere
  if (s.objects.some(x => !x.hidden && isMannequin(x) && !figures.includes(x))) {
    limitations.push({ code: 'figure_not_exported', section: 'composition', blocking: true, text_en: 'A character in the Stage scene is not exported as a figure (the guide hides the stand-in shapes), so its position, pose and actions are missing.' });
  }
  // due oggetti di scena con lo stesso nome: il testo non li distingue
  const names = props.map(o => o.label!.trim().toLowerCase());
  for (const o of props.filter((_, i) => names.indexOf(names[i]) !== i)) {
    limitations.push({ code: 'duplicate_object_name', section: 'composition', blocking: false, object_id: o.id, text_en: `Two scene objects share the name "${o.label!.trim()}": the text refers to both in the same way.` });
  }

  // gruppo con un pezzo che si muove: il gruppo si descrive com'è all'apertura (avviso anche per il Compiler)
  for (const o of props.filter(x => groupInfo(x)?.parts.some(objectMoves))) {
    limitations.push({ code: 'group_part_moves', section: 'composition', blocking: false, object_id: o.id, text_en: `A piece of "${o.label!.trim()}" moves during the shot: its size and description refer to the opening (time 0) only, not to its later positions.` });
  }

  const comp: Sentence[] = [];
  const timed: Sentence[] = [];
  const add = (list: Sentence[], section: Section, text: string, t = 0, order = 0) => list.push({ section, t, order, text });

  // ---- composizione d'apertura ----
  add(comp, 'composition', `${/^(8|11|18)(\D|$)/.test(String(s.duration)) ? 'An' : 'A'} ${s.duration}-second continuous shot in ${s.aspect === '16:9' ? 'horizontal 16:9' : 'vertical 9:16'} framing, with no cuts.`);
  const c0 = cameraAt(s, 0);
  const camMovesAtAll = cameraMovingShare(s, 0, end) > 0 || !!followed(s);
  for (const o of figures) {
    // fuori campo secondo la sagoma vera (come la presenza del manifest); senza geometria, i punti campione
    const pres = framePresence(s, o, 0);
    const where = pres === 'out_of_frame' ? null : framePosition(s, o, 0, aspect) ?? (pres === 'partially_in_frame' ? { x: sideCutOf(s, o, 0, aspect) === 'left' ? -1 : 1 } : null);
    if (!where) {
      add(comp, 'composition', `At the opening, ${fig(o)} is outside the frame.`);
      continue;
    }
    if (isMannequin(o)) {
      const crop = frameCrop(o, c0, 0, aspect);
      const edge = sideCutOf(s, o, 0, aspect);
      const facing = crop ? `, ${person(o, crop.facing)}` : '';
      // tagliata da un bordo laterale (sagoma vera, come la presenza del manifest): si dice, con il lato
      add(comp, 'composition', edge || !crop
        ? `At the opening, ${fig(o)} is partially visible at the ${edge ?? EDGE(where.x)} edge of the frame${facing}.`
        : `At the opening, ${fig(o)} is ${SIDE(where.x)}${facing}.`);
    } else {
      const box = boxInFrame(o, c0, 0, aspect);
      add(comp, 'composition', `At the opening, ${fig(o)} is ${box.whole ? '' : 'partly '}visible ${SIDE(box.x)}.`);
    }
  }
  // pose (ferme per tutta la ripresa) e ciò su cui poggiano
  for (const o of figures.filter(isMannequin)) {
    const sup = supportOf(s, o);
    const supRef = sup ? refOf(sup) : null;
    if (sup && !supRef) {
      limitations.push({ code: 'support_not_described', section: 'composition', blocking: false, figure_id: o.id, text_en: 'The character rests on an unnamed block or a reference-only shape: the text gives the pose but not what it rests on.' });
    }
    const p0 = bodyPoseAt(o, 0);
    const verb = SUPPORT_VERB[postureOf(p0) as Exclude<Posture, 'standing'>];
    const pose = `${person(o, describePose(p0))}${supRef && verb ? `, ${verb} ${supRef}` : ''}`;
    // pose animate: la posa di partenza (i cambi sono azioni); chi si sposta non è "fermo"
    add(comp, 'composition', hasPoseAnimation(o) ? `${fig(o)} starts in this pose: ${pose}.`
      : objectMoves(o) ? `${fig(o)} is ${pose}.` : `${fig(o)} keeps a static pose for the whole shot: ${pose}.`);
  }
  // oggetti di scena: cosa sono, quanto sono grandi, dove si vedono
  for (const o of props) {
    const size = sizeText(o);
    const at = framePosition(s, o, 0, aspect);
    const place = at ? `is ${SIDE(boxInFrame(o, c0, 0, aspect).x)} at the opening` : 'is in the scene, outside the frame at the opening';
    add(comp, 'composition', `${obj(o)}${size ? ` (${size})` : ''} ${place}.`);
  }

  // ---- azioni: spostamenti nella scena, rispetto alla vista d'apertura ----
  const view = camMovesAtAll ? 'as seen in the opening frame' : '';
  const fwd0 = v(c0.target).sub(v(c0.pos)).setY(0).normalize();
  const right0 = new THREE.Vector3(-fwd0.z, 0, fwd0.x);
  const movers = [...figures, ...props].filter(objectMoves);
  movers.forEach((o, rank) => {
    const ref = refOf(o)!;
    const k = o.keys!;
    const changes = poseChanges(o);
    let first = true;
    let stillFrom = 0;
    // fermo fuori campo per tutto l'intervallo (prima di entrare o dopo l'uscita): "stays out of frame"
    const stillWord = (t0: number, t1: number, last = false) =>
      outOfFrameDuring(s, o, t0, t1, aspect) ? 'stays out of frame' : first || last ? 'stays still' : 'pauses';
    for (let i = 0; i < k.length - 1; i++) {
      const a = k[i];
      const b = k[i + 1];
      if (a.easing === 'hold') continue;
      // alzarsi o sedersi sposta un poco il bacino: fa parte del cambio di posa
      const d = postureStep(o, a, b) ? new THREE.Vector3() : v(b.pos).sub(v(a.pos));
      const along = d.dot(fwd0);
      const side = d.dot(right0);
      const moves: string[] = [];
      if (Math.abs(along) > 0.2) moves.push(`${Math.abs(along).toFixed(1)} m toward the ${along < 0 ? 'foreground' : 'background'}`);
      if (Math.abs(side) > 0.2) moves.push(`${Math.abs(side).toFixed(1)} m to the ${side > 0 ? 'right' : 'left'}`);
      if (Math.abs(d.y) > 0.2) moves.push(`${Math.abs(d.y).toFixed(1)} m ${d.y > 0 ? 'up' : 'down'}`);
      const turn = b.rot[1] - a.rot[1];
      const turning = Math.abs(turn) > 10 ? `about ${Math.round(Math.abs(turn))} degrees to ${isMannequin(o) ? 'their' : 'its'} own ${turn > 0 ? 'left' : 'right'}` : '';
      const posing = changes.some(c => Math.abs(c.t0 - a.time) < 1e-6);
      if (!moves.length && !turning) {
        // cambio di posa sul posto: non è "fermo" (la frase del cambio la scrive il ciclo delle pose)
        if (posing) {
          if (a.time - stillFrom > 0.05) add(timed, 'action', `From ${fmt(stillFrom)}s to ${fmt(a.time)}s, ${ref} ${stillWord(stillFrom, a.time)}.`, stillFrom, 2 + rank);
          first = false;
          stillFrom = b.time;
        }
        continue;
      }
      // fermo prima di partire, o pausa fra due tratti
      if (a.time - stillFrom > 0.05) add(timed, 'action', `From ${fmt(stillFrom)}s to ${fmt(a.time)}s, ${ref} ${stillWord(stillFrom, a.time)}.`, stillFrom, 2 + rank);
      const dist = Math.hypot(d.x, d.y, d.z);
      const speed = dist > 0.2 && b.time > a.time ? `about ${(dist / (b.time - a.time)).toFixed(1)} m/s` : '';
      const note = [view, speed].filter(Boolean).join(', ');
      const near = towardOf(o, a, b, figures);
      const text = moves.length
        ? `moves ${near ? `toward ${fig(near)}, ` : ''}about ${moves.join(' and ')}${note ? ` (${note})` : ''}, ${EASING_TEXT[a.easing]}${turning ? `, turning ${turning}` : ''}`
        : `turns ${turning}, ${EASING_TEXT[a.easing]}`;
      add(timed, 'action', `From ${fmt(a.time)}s to ${fmt(b.time)}s, ${ref} ${text}.`, a.time, 2 + rank);
      first = false;
      stillFrom = b.time;
    }
    if (!first && stillFrom < end - 0.05) {
      add(timed, 'action', `From ${fmt(stillFrom)}s to ${fmt(end)}s, ${ref} ${stillWord(stillFrom, end, true)}.`, stillFrom, 2 + rank);
    }
  });

  // cambi di posa (pose animate), anche per chi non si sposta
  figures.filter(isMannequin).forEach((o, rank) => {
    const name = (x: SceneObject) => refOf(x) ?? 'the support';
    for (const c of poseChanges(o)) add(timed, 'action', `From ${fmt(c.t0)}s to ${fmt(c.t1)}s, ${fig(o)} ${person(o, poseChangeText(s, o, c, name))}.`, c.t0, 2 + movers.length + rank);
  });

  // ---- camera ----
  const fol = followed(s);
  const keys = s.keyframes.map(k => ({ ...k, camera: cameraAt(s, k.time) }));
  const keyMoves = keys.length >= 2 && keys.slice(0, -1).some(k => k.easing !== 'hold');
  const camMoves = !!fol || keyMoves;
  const shaky = s.handheld.enabled && s.handheld.intensity > 0;
  const still = shaky ? 'the camera base stays in place' : 'the camera remains stationary';
  // side = dove sta nel fotogramma (all'apertura lo dice già la composizione)
  const framing = (c: typeof c0, t: number, side = true) => figures.map(o => {
    if (!isMannequin(o)) {
      if (!framePosition(s, o, t, aspect)) return `${fig(o)} out of frame`;
      const box = boxInFrame(o, c, t, aspect);
      return `${fig(o)} ${box.whole ? '' : 'partly '}visible ${SIDE(box.x)}`;
    }
    const crop = frameCrop(o, c, t, aspect);
    const at = framePosition(s, o, t, aspect);
    if (!crop) {
      const cut = sideCutOf(s, o, t, aspect);
      return cut ? `partial view of ${fig(o)} at the ${cut} edge of the frame` : at ? `partial view of ${fig(o)} at the ${EDGE(at.x)} edge of the frame` : `${fig(o)} out of frame`;
    }
    // "full shot" non deve promettere una figura intera se un lato esce dal fotogramma
    const edge = sideCutOf(s, o, t, aspect);
    if (edge) return `partial view of ${fig(o)} at the ${edge} edge of the frame`;
    return `${crop.size} of ${fig(o)}${at && side ? ` ${SIDE(at.x)}` : ''}${crop.cut ? `, ${person(o, crop.cut)}` : ''}`;
  });
  const startStill = fol ? !(fol.keys![0].time < 0.05 && fol.keys![0].easing !== 'hold')
    : !camMoves || keys[0].time > 0.05 || keys[0].easing === 'hold';
  const opening = framing(c0, 0, false);
  add(timed, 'camera', `The shot opens on ${startStill ? 'a static' : 'an'} ${angleAdj(c0)}${dutchText(c0)} view with a ${Math.round(c0.focal)}mm lens (full-frame equivalent)${opening.length ? `: ${opening.join('; ')}` : ''}.`, 0, -1);

  // perno dei movimenti di camera (orbite, avvicinamenti): il soggetto principale solo se la camera lo
  // mira davvero (aggancio, o linea di mira che gli passa vicino all'inizio e alla fine del tratto) e
  // si può nominare; altrimenti il centro dell'inquadratura, senza attribuire il movimento a qualcuno
  const subj = subjectObject(s);
  const subjRef = subj && !subj.hidden ? refOf(subj) : null;
  const aimsAtSubject = (t: number) => !!subj && aimsAt(s, subj, t);
  const camEnd = Math.max(keyMoves ? keys[keys.length - 1].time : 0, fol ? fol.keys![fol.keys!.length - 1].time : 0);
  if (fol) {
    const folRef = refOf(fol);
    if (folRef) for (const e of followEvents(s, fol, folRef, { subject: folRef, compact: true })) add(timed, 'camera', e.text, e.t, 0);
    else limitations.push({ code: 'follow_target_not_described', section: 'camera', blocking: true, text_en: 'The camera travels with a shape that is neither a figure nor a named scene object, so the camera movement cannot be described.' });
  } else if (!camMoves) {
    add(timed, 'camera', `${CAP(still)} for the whole shot.`, 0, 0);
  } else {
    if (keys[0].time > 0.05) add(timed, 'camera', `From 0.0s to ${fmt(keys[0].time)}s, ${still}.`, 0, 0);
    keys.slice(0, -1).forEach((k, i) => {
      const next = keys[i + 1];
      if (k.easing === 'hold') {
        add(timed, 'camera', `From ${fmt(k.time)}s to ${fmt(next.time)}s, ${still}.`, k.time, 0);
        return;
      }
      const onSubject = !!subjRef && aimsAtSubject(k.time) && aimsAtSubject(next.time);
      const sA = (onSubject && subjectInfo(s, k.time)) || aimed(k.camera);
      const sB = (onSubject && subjectInfo(s, next.time)) || aimed(next.camera);
      const w: Wording = { subject: onSubject ? subjRef! : 'the center of the frame', compact: true };
      add(timed, 'camera', `From ${fmt(k.time)}s to ${fmt(next.time)}s, ${describeSegment(k, next, sA, sB, w)}.`, k.time, 0);
    });
    if (camEnd < end - 0.05) add(timed, 'camera', `From ${fmt(camEnd)}s to ${fmt(end)}s, ${still}.`, camEnd, 0);
  }
  const target = s.lock.enabled ? lockTarget(s) : null;
  if (target && !target.hidden && objectMoves(target)) {
    const tRef = refOf(target);
    if (tRef) add(timed, 'camera', `Throughout the shot, the camera stays aimed at ${tRef}, following its movement.`, 0, 0);
  }
  // entrate e uscite dall'inquadratura, secondo la causa: movimento della figura → azione (resta anche
  // senza le frasi della camera); solo camera (o tremolio) → camera; entrambi → azione, con il limite
  if (camMoves || movers.length || shaky) {
    for (const o of figures) {
      for (const c of frameChanges(s, o, aspect)) {
        const byFigure = movingAt(o, c.t);
        const byCamera = cameraMovingShare(s, Math.max(0, c.t - CAUSE_WINDOW_S), Math.min(end, c.t + CAUSE_WINDOW_S)) > 0 || (shaky && !byFigure);
        const what = c.enters ? `begins entering the frame from the ${c.side}` : `leaves the frame on the ${c.side}`;
        add(timed, byFigure ? 'action' : 'camera', `At approximately ${fmt(c.t)}s, ${fig(o)} ${what}.`, c.t, 1);
        if (byFigure && byCamera) {
          limitations.push({ code: 'frame_change_depends_on_camera', section: 'action', blocking: false, figure_id: o.id, text_en: `The ${c.enters ? 'entry into' : 'exit from'} the frame at about ${fmt(c.t)}s comes from both the figure's and the camera's movement: with a different camera it may happen at another time.` });
        }
      }
    }
  }
  // figura e camera in movimento insieme: le due descrizioni sono separate, il rapporto sullo schermo è approssimato
  for (const o of movers.filter(x => figures.includes(x))) {
    const k = o.keys!;
    const busy = k.some((x, i) => i < k.length - 1 && x.easing !== 'hold' && cameraMovingShare(s, x.time, k[i + 1].time) > 0);
    if (busy) {
      limitations.push({ code: 'camera_subject_relation_approximate', section: 'camera', blocking: false, figure_id: o.id, text_en: 'The figure and the camera move at the same time: the text describes each movement separately, not the exact changing screen position.' });
    }
  }
  // inquadratura finale
  if (camMoves || movers.length) {
    const tEnd = Math.max(camEnd, ...movers.map(o => o.keys![o.keys!.length - 1].time));
    const last = cameraAt(s, tEnd);
    const parts = framing(last, tEnd);
    add(timed, 'camera', `Final framing: ${angleAdj(last)}${dutchText(last)} view with a ${Math.round(last.focal)}mm lens${parts.length ? `; ${parts.join('; ')}` : ''}.`, end, 9);
  }
  const h = s.handheld;
  if (shaky) {
    const amount = h.intensity < 0.3 ? 'subtle' : h.intensity < 0.65 ? 'noticeable' : 'strong';
    const pace = h.frequency < 0.7 ? 'slow, floating' : h.frequency > 1.6 ? 'quick, nervous' : 'natural';
    add(timed, 'camera', `Handheld camera feel with ${amount}, ${pace} operator shake on top of ${camMoves ? 'the movement' : 'the fixed camera base'}.`, end, 10);
  } else if (camMoves) {
    add(timed, 'camera', 'Smooth, stable camera movement.', end, 10);
  }

  timed.sort((a, b) => a.t - b.t || a.order - b.order);
  const sentences = [...comp, ...timed];
  const parts = toParts(sentences, props);
  const blocking = limitations.some(l => l.blocking);
  const desc: SceneDescription = {
    format: 'stage-scene-description',
    schema_version: 1,
    language: 'English',
    duration_s: s.duration,
    includes_camera: sentences.some(x => x.section === 'camera'),
    completeness: blocking ? 'incomplete' : limitations.length ? 'approximate' : 'complete',
    limitations,
    parts,
  };
  return desc;
}

/** Frasi con segnaposto → parti; frasi separate da un a capo che appartiene alla frase che lo precede. */
function toParts(sentences: Sentence[], props: SceneObject[]): DescriptionPart[] {
  const out: DescriptionPart[] = [];
  const text = (section: Section, t: string) => {
    if (!t) return;
    const prev = out[out.length - 1];
    if (prev && prev.kind === 'text' && prev.section === section) prev.text += t;
    else out.push({ kind: 'text', section, text: t });
  };
  sentences.forEach((x, i) => {
    // maiuscola iniziale anche quando la frase comincia con un riferimento (la mette il Compiler)
    const body = x.text + (i < sentences.length - 1 ? '\n' : '');
    let last = 0;
    for (const m of body.matchAll(REF)) {
      text(x.section, body.slice(last, m.index));
      const o = props.find(p => p.id === m[2]);
      if (m[1] === 'o' && o) {
        const start = (m.index ?? 0) === 0;
        out.push({ kind: 'scene_object', section: x.section, object_id: m[2], text_en: start ? CAP(propRef(o.label!)) : propRef(o.label!) });
      } else out.push({ kind: 'figure', section: x.section, figure_id: m[2] });
      last = (m.index ?? 0) + m[0].length;
    }
    text(x.section, body.slice(last));
  });
  return out;
}

/**
 * Testo composto, per l'anteprima e il TXT di consultazione: le figure con il nome dato in Stage
 * (o la loro etichetta), gli oggetti di scena con il loro testo. Facoltativo: escludere una sezione.
 */
export function composeDescription(s: AppState, d: SceneDescription, exclude: Section[] = []): string {
  s = semanticState(s);
  const name = (id: string) => {
    const o = s.objects.find(x => x.id === id);
    return o ? givenNameOf(o) || guideLabelOf(s, o) : id;
  };
  return d.parts.filter(p => !exclude.includes(p.section)).map(p => (p.kind === 'text' ? p.text : p.kind === 'figure' ? name(p.figure_id) : p.text_en)).join('').trimEnd();
}

/** ID delle figure e degli oggetti di scena citati dalle parti. */
export function descriptionRefs(d: SceneDescription) {
  const figs = [...new Set(d.parts.flatMap(p => (p.kind === 'figure' ? [p.figure_id] : [])))];
  const objs = [...new Set(d.parts.flatMap(p => (p.kind === 'scene_object' ? [p.object_id] : [])))];
  return { figure_ids: figs, scene_object_ids: objs };
}

/** Problemi che impediscono di mettere la descrizione nel pacchetto (limiti concordati, nessun troncamento). */
export function descriptionOverLimits(s: AppState, d: SceneDescription): ('chars' | 'bytes' | 'parts')[] {
  const out: ('chars' | 'bytes' | 'parts')[] = [];
  if ([...composeDescription(s, d)].length > DESCRIPTION_LIMITS.chars) out.push('chars');
  if (new TextEncoder().encode(JSON.stringify(d, null, 2)).length > DESCRIPTION_LIMITS.bytes) out.push('bytes');
  if (d.parts.length > DESCRIPTION_LIMITS.parts) out.push('parts');
  return out;
}
