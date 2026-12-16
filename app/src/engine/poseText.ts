import { cleanPose, POSE_PRESET_IDS, POSE_PRESETS, poseValue, type MannequinPose, type PosePresetId } from './pose';

/**
 * La posa del manichino in parole inglesi osservabili (description_en del pacchetto per il Compiler e
 * frase nei prompt). Le pose pronte hanno una frase fissa; le pose fatte con i cursori si descrivono
 * dagli angoli, solo per ciò che si vede (sotto le soglie un'articolazione non si nomina).
 * "its left" = la sinistra del manichino. Una posa è ferma: si descrive la posa, non un'azione.
 */

const PRESET_TEXT: Record<PosePresetId, string> = {
  standing: 'standing upright with its arms relaxed at its sides',
  walk: 'standing in a static mid-stride pose, its left leg forward and its arms slightly swung',
  point: 'standing and pointing straight ahead with its right arm, head turned slightly to its right',
  handsUp: 'standing with both arms raised straight up',
  armsCrossed: 'standing with its arms crossed over its chest',
  crouch: 'crouching low on both feet, knees deeply bent, torso leaning forward',
  kneel: 'kneeling upright on both knees',
  oneKnee: 'kneeling on its right knee with its left foot planted in front',
  sitFloor: 'sitting on the floor with its legs extended forward',
  sitChair: 'seated upright with its knees bent at a right angle, both feet on the floor and its arms lowered at its sides',
  lieBack: 'lying flat on its back',
  lieFront: 'lying face down with its arms stretched forward past its head',
  lieSide: 'lying on its left side with its knees slightly bent',
};

/** Posa pronta se la posa è ancora esattamente quella; altrimenti undefined. */
export function presetOf(pose: MannequinPose | undefined): PosePresetId | undefined {
  const mine = JSON.stringify(cleanPose(pose ?? {}));
  return POSE_PRESET_IDS.find(id => JSON.stringify(cleanPose(POSE_PRESETS[id])) === mine);
}

/** Atteggiamento di base del corpo, per le regole (seduto su qualcosa, a terra...). */
export type Posture = 'standing' | 'seated' | 'sittingFloor' | 'kneeling' | 'crouching' | 'lying';

export function postureOf(pose: MannequinPose | undefined): Posture {
  const v = (k: Parameters<typeof poseValue>[1]) => poseValue(pose, k);
  if (Math.abs(v('bodyLean')) >= 60 || Math.abs(v('bodySide')) >= 60) return 'lying';
  const legs = (['l', 'r'] as const).map(sd => ({ fwd: v(`${sd}LegForward`), knee: v(`${sd}Knee`) }));
  const up = legs.filter(l => l.fwd >= 60);
  if (up.length === 2) {
    if (legs.every(l => l.knee >= 110)) return 'crouching';
    if (legs.every(l => l.knee >= 45)) return 'seated';
    return 'sittingFloor';
  }
  // ginocchio a terra: coscia verticale (poco avanti) e ginocchio piegato
  if (legs.some(l => l.fwd < 30 && l.knee >= 60)) return 'kneeling';
  return 'standing';
}

const side = (x: number) => (x > 0 ? 'its left' : 'its right');

function armText(f: number, sd: number, e: number): string {
  const up = Math.max(f, sd);
  let t = '';
  if (up >= 150) t = 'raised straight up';
  else if (f >= 60 && f >= sd) t = f <= 110 && e < 20 ? 'pointing straight ahead' : f > 110 ? 'raised high in front' : 'raised forward';
  else if (sd >= 60) t = 'raised out to the side';
  else if (f <= -30) t = 'swung back';
  else if (up >= 30) t = f >= sd ? 'slightly raised forward' : 'slightly raised to the side';
  if (!t) return e >= 60 ? 'bent at the elbow' : '';
  return e >= 60 && t !== 'pointing straight ahead' ? `${t}, elbow bent` : t;
}

/** Descrizione inglese della posa: frase fissa per le pose pronte, altrimenti generata dagli angoli. */
export function describePose(pose: MannequinPose | undefined): string {
  const id = presetOf(pose);
  if (id) return PRESET_TEXT[id];
  const v = (k: Parameters<typeof poseValue>[1]) => poseValue(pose, k);
  const parts: string[] = [];

  // corpo e gambe
  const posture = postureOf(pose);
  if (posture === 'lying') {
    parts.push(Math.abs(v('bodySide')) >= 60 ? `lying on ${side(v('bodySide'))} side` : v('bodyLean') > 0 ? 'lying face down' : 'lying on its back');
  } else if (posture === 'crouching') parts.push('crouching low, knees deeply bent');
  else if (posture === 'seated') parts.push('in a seated position with its knees bent and its feet on the floor');
  else if (posture === 'sittingFloor') parts.push('sitting on the floor with its legs forward');
  else if (posture === 'kneeling') {
    const l = v('lLegForward') < 30 && v('lKnee') >= 60;
    const r = v('rLegForward') < 30 && v('rKnee') >= 60;
    parts.push(l && r ? 'kneeling on both knees' : `kneeling on ${l ? 'its left' : 'its right'} knee`);
  } else {
    const step = (['l', 'r'] as const).find(sd => v(`${sd}LegForward`) >= 20);
    parts.push(step ? `standing with ${step === 'l' ? 'its left' : 'its right'} leg stepping forward` : 'standing');
    if (Math.abs(v('bodyLean')) >= 20) parts.push(v('bodyLean') > 0 ? 'its whole body leaning forward' : 'its whole body leaning back');
    if (Math.abs(v('bodySide')) >= 20) parts.push(`its whole body tilted to ${side(v('bodySide'))}`);
  }
  // busto
  // il bacino porta il busto: nel testo conta la somma (stesse frasi di sempre)
  const bend = v('torsoBend') + v('pelvisBend');
  const lean = v('torsoSide') + v('pelvisSide');
  const twist = v('torsoTwist') + v('pelvisTwist');
  if (bend >= 20) parts.push(bend >= 60 ? 'torso bent deeply forward' : 'torso bent forward');
  else if (bend <= -15) parts.push('torso leaning back');
  if (Math.abs(lean) >= 15) parts.push(`torso leaning to ${side(lean)}`);
  if (Math.abs(twist) >= 20) parts.push(`torso twisted to ${side(twist)}`);
  // testa
  if (Math.abs(v('headTurn')) >= 20) parts.push(`head turned to ${side(v('headTurn'))}`);
  if (v('headNod') >= 20) parts.push('head bowed');
  else if (v('headNod') <= -15) parts.push('head tilted back');
  if (Math.abs(v('headTilt')) >= 15) parts.push(`head tilted to ${side(v('headTilt'))}`);
  // braccia: incrociate, uguali ("both arms…") o una per una
  const arm = (sd: 'l' | 'r') => ({ f: v(`${sd}ArmForward`), sd: v(`${sd}ArmSide`), tw: v(`${sd}ArmTwist`), e: v(`${sd}Elbow`) });
  const L = arm('l');
  const R = arm('r');
  const crossed = [L, R].every(a => a.tw <= -45 && a.e >= 90 && a.f >= 10 && a.f <= 70);
  if (crossed) parts.push('arms crossed over its chest');
  else {
    const lt = armText(L.f, L.sd, L.e);
    const rt = armText(R.f, R.sd, R.e);
    if (lt && lt === rt) parts.push(`both arms ${lt}`);
    else {
      if (lt) parts.push(`its left arm ${lt}`);
      if (rt) parts.push(`its right arm ${rt}`);
    }
  }
  return parts.join(', ');
}

/** La posa conta per il prompt? (in piedi a riposo no) */
export const poseMatters = (pose: MannequinPose | undefined) => describePose(pose) !== PRESET_TEXT.standing && describePose(pose) !== 'standing';

/**
 * Verbo del passaggio da un atteggiamento all'altro ("stands up", "sits down", ...); null se
 * l'atteggiamento resta lo stesso (cambia solo la posa di braccia, busto o testa).
 */
export function postureChange(from: Posture, to: Posture): string | null {
  if (from === to) return null;
  if (to === 'standing') return from === 'lying' ? 'gets up' : 'stands up';
  return { seated: 'sits down', sittingFloor: 'sits down on the floor', kneeling: 'kneels down', crouching: 'crouches down', lying: 'lies down' }[to];
}
