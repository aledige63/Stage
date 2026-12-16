import { useRef, useState, type ReactNode } from 'react';
import {
  addObject, CAMERA_SEL, DEFAULT_LIGHT, COLOR_HEX, COLOR_IDS, colorCss, DEFAULT_CAMERA, isMannequin, MANNEQUIN_HEIGHT, objectHeight, objectSize, removeObject, setCamera,
  setState, setStyle, store, subjectObject, SUBJECT_HEIGHT_MAX, SUBJECT_HEIGHT_MIN, TARGET_SEL, updateObject, useApp,
  type AddableKind, type BlenderScene, type FollowMode, type ObjectPose, type SceneObject, type SubjectMode, type Vec3,
  type ObjectRole, type ObjectGroup, isGroupSel,
} from '../store';
import {
  distance, FOCAL_MAX, FOCAL_MIN, frame, MIN_HEIGHT, moveCameraTo, pitchDegrees, ROLL_MAX, setHeight, type Action, type Framing,
} from '../engine/cameraOps';
import { press, release } from '../engine/input';
import { currentPose, currentSubject, effectiveCamera, lockTarget, posedSubjectScale, toBaseCamera } from '../engine/subjectMotion';
import { canExtrude, extrudeObject, moveObject, setLock } from '../timeline';
import { clickObject, deleteGroup, duplicateSelection, openSceneMenu, enterObject, groupSelection, leaveGroup, renameGroup, selectGroupOf, selectionIds, ungroup, updateMembers } from '../groups';
import { BOX_FACES } from '../engine/extrude';
import { NumInput } from './NumInput';
import { cleanPose, mirrorPose, POSE_GROUPS, POSE_JOINTS, POSE_PRESET_IDS, POSE_PRESETS, poseValue, type MannequinPose, type PoseGroup, type PoseKey, type PosePresetId } from '../engine/pose';
import { importBlenderFile, removeBlenderScene } from '../engine/blenderImport';
import { objectLabel, useT, type TKey } from '../i18n';
import { PhotoPanel } from './PhotoTool';

function Seg<T extends string | number>({ value, options, onChange, disabled }: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="seg">
      {options.map(([v, label]) => (
        <button key={String(v)} className={v === value ? 'on' : ''} disabled={disabled} onClick={() => onChange(v)}>{label}</button>
      ))}
    </div>
  );
}

function readOpen(id: string) {
  try {
    return localStorage.getItem('stage:sec:' + id) !== 'closed';
  } catch {
    return true;
  }
}

/** Sezione richiudibile: lo stato aperto/chiuso resta salvato nel browser. */
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const [open, setOpen] = useState(() => readOpen(id));
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem('stage:sec:' + id, open ? 'closed' : 'open');
    } catch {
      // preferenza non salvabile
    }
  };
  return (
    <section className={open ? 'open' : 'closed'}>
      <h2>
        <button className="sec-toggle" onClick={toggle} aria-expanded={open}>
          <span className="chev" aria-hidden="true">{open ? '▾' : '▸'}</span>{title}
        </button>
      </h2>
      {open && children}
    </section>
  );
}

/** Pulsante "tieni premuto" per un movimento continuo di camera. */
function Jog({ action, sign, label, keyHint }: { action: Action; sign: number; label: string; keyHint: string }) {
  const id = `ui:${action}:${sign}`;
  return (
    <button
      className="jog"
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); press(id, action, sign); }}
      onPointerUp={() => release(id)}
      onPointerCancel={() => release(id)}
      onLostPointerCapture={() => release(id)}
    >
      {label}<kbd>{keyHint}</kbd>
    </button>
  );
}

const MOVES: { action: Action; minus: [string, string]; plus: [string, string] }[] = [
  { action: 'orbitAz', minus: ['◀', '←'], plus: ['▶', '→'] },
  { action: 'orbitEl', minus: ['▼', '↓'], plus: ['▲', '↑'] },
  { action: 'dolly', minus: ['Out', 'S'], plus: ['In', 'W'] },
  { action: 'truck', minus: ['◀', 'A'], plus: ['▶', 'D'] },
  { action: 'pedestal', minus: ['▼', 'F'], plus: ['▲', 'R'] },
  { action: 'crane', minus: ['▼', 'G'], plus: ['▲', 'T'] },
  { action: 'pan', minus: ['◀', 'J'], plus: ['▶', 'L'] },
  { action: 'tilt', minus: ['▼', 'K'], plus: ['▲', 'I'] },
  { action: 'roll', minus: ['↺', 'U'], plus: ['↻', 'O'] },
  { action: 'zoom', minus: ['Out', 'X'], plus: ['In', 'Z'] },
];

// Pan e roll hanno il segno "positivo" verso sinistra/antiorario
const PLUS_SIGN: Partial<Record<Action, number>> = { pan: -1, roll: 1 };

function NumField({ label, value, step, onChange, min, max }: {
  label: string; value: number; step: number; onChange: (v: number) => void; min?: number; max?: number;
}) {
  // trascinare la lettera a destra/sinistra cambia il valore di un passo ogni 4 px (Shift = fine)
  const scrub = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const v0 = value;
    const decimals = (String(step).split('.')[1] ?? '').length + 1;
    const move = (m: PointerEvent) => {
      const k = m.shiftKey ? 0.1 : 1;
      let v = v0 + Math.round((m.clientX - x0) / 4) * step * k;
      if (min !== undefined) v = Math.max(min, v);
      if (max !== undefined) v = Math.min(max, v);
      onChange(Number(v.toFixed(decimals)));
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return (
    <label className="num">
      <span onPointerDown={scrub} title="↔">{label}</span>
      <NumInput step={step} min={min} max={max} value={value} onChange={onChange} />
    </label>
  );
}

function CameraSection() {
  const camera = useApp(s => s.camera);
  const speed = useApp(s => s.speed);
  const t = useT();
  // distanza e inclinazione della camera vista: con il target agganciato contano dal punto agganciato
  const seenDistance = useApp(s => distance(effectiveCamera(s)));
  const pitch = useApp(s => pitchDegrees(effectiveCamera(s)));
  const look = pitch < -1 ? t('cam.lookDown') : pitch > 1 ? t('cam.lookUp') : t('cam.level');

  const applyFraming = (kind: Framing) => {
    const s = store.getState();
    // senza soggetto si inquadra il centro della scena
    setState({ camera: toBaseCamera(s, frame(effectiveCamera(s), currentSubject(s)?.pos ?? [0, 0, 0], kind, s.aspect, posedSubjectScale(s))) });
  };

  return (
    <Section id="camera" title={t('cam.title')}>
      <div className="readout">
        <div><span>{t('cam.focalShort')}</span><b>{camera.focal.toFixed(0)} mm</b></div>
        <div><span>{t('cam.distance')}</span><b>{seenDistance.toFixed(2)} m</b></div>
        <div className="editable" title={t('cam.heightField')}>
          <span>{t('cam.height')}</span>
          <NumInput step={0.05} min={MIN_HEIGHT} digits={2} value={camera.pos[1]} aria-label={t('cam.heightField')}
            onChange={y => {
              const s = store.getState();
              setState({ camera: toBaseCamera(s, setHeight(effectiveCamera(s), y)) });
            }} />
          <b>m</b>
        </div>
        <div><span>{t('cam.roll')}</span><b>{camera.roll.toFixed(0)}°</b></div>
      </div>
      <p className="tilt-line">{t('cam.tilt')} <b>{pitch.toFixed(0)}°</b> · {look}</p>

      <div className="jogs">
        {MOVES.map(m => {
          const plus = PLUS_SIGN[m.action] ?? 1;
          return (
            <div className="jog-row" key={m.action}>
              <span>{t(`move.${m.action}` as TKey)}</span>
              <Jog action={m.action} sign={-plus} label={m.minus[0]} keyHint={m.minus[1]} />
              <Jog action={m.action} sign={plus} label={m.plus[0]} keyHint={m.plus[1]} />
            </div>
          );
        })}
      </div>

      <label className="field">
        <span>{t('cam.speed')} <output>{speed.toFixed(2)}×</output></span>
        <input type="range" min={0.1} max={3} step={0.05} value={speed}
          onChange={e => setState({ speed: Number(e.target.value) })} />
      </label>
      <label className="field">
        <span>{t('cam.focal')} <output>{camera.focal.toFixed(0)} mm</output></span>
        <input type="range" min={Math.log(FOCAL_MIN)} max={Math.log(FOCAL_MAX)} step={0.001} value={Math.log(camera.focal)}
          onChange={e => setCamera({ focal: Math.exp(Number(e.target.value)) })} />
      </label>
      <div className="seg small">
        {[14, 24, 35, 50, 85, 135].map(f => (
          <button key={f} className={Math.round(camera.focal) === f ? 'on' : ''} onClick={() => setCamera({ focal: f })}>{f}</button>
        ))}
      </div>
      <label className="field">
        <span>{t('cam.roll')} <output>{camera.roll.toFixed(0)}°</output></span>
        <input type="range" min={-ROLL_MAX} max={ROLL_MAX} step={1} value={camera.roll}
          onChange={e => setCamera({ roll: Number(e.target.value) })} />
      </label>

      <h3>{t('cam.frame')}</h3>
      <div className="seg">
        <button onClick={() => applyFraming('intera')}>{t('frame.full')}</button>
        <button onClick={() => applyFraming('mezza')}>{t('frame.medium')}</button>
        <button onClick={() => applyFraming('primo')}>{t('frame.close')}</button>
      </div>
      <button className="wide" onClick={() => setState({ camera: DEFAULT_CAMERA })}>{t('cam.reset')}</button>
      <p className="note">{t('cam.note')}</p>
      <LockControls />
    </Section>
  );
}

// altezza dei punti rapidi in proporzione all'altezza del soggetto
const LOCK_POINTS: [TKey, number][] = [['lock.head', 0.92], ['lock.chest', 0.72], ['lock.waist', 0.55]];

function LockControls() {
  const lock = useApp(s => s.lock);
  const objects = useApp(s => s.objects);
  const subject = useApp(subjectObject);
  const target = useApp(lockTarget);
  const follow = lock.follow ?? 'off';
  const t = useT();
  const height = target ? objectHeight(target) : MANNEQUIN_HEIGHT;
  // manichino: parti del corpo; altri oggetti: il loro centro
  const points: [TKey, number][] = isMannequin(target) ? LOCK_POINTS : [['lock.center', 0]];
  const chooseTarget = (id: string) => {
    const s = store.getState();
    const next = id ? s.objects.find(o => o.id === id) ?? null : subjectObject(s);
    // punto di partenza sensato per il nuovo oggetto: il petto di un manichino, il centro degli altri
    const y = isMannequin(next) ? Number((objectHeight(next!) * 0.72).toFixed(2)) : 0;
    setLock({ targetId: id || null, offset: [0, y, 0] });
  };
  return (
    <>
      <h3>{t('lock.title')}</h3>
      <label className="check">
        <input type="checkbox" checked={lock.enabled && !!target} disabled={!target && !objects.length} onChange={e => setLock({ enabled: e.target.checked })} />
        {t('lock.enable')}
      </label>
      <label className="field">
        <span>{t('follow.label')}</span>
        <select value={follow} disabled={!objects.length} onChange={e => setLock({ follow: e.target.value === 'off' ? undefined : e.target.value as FollowMode })}>
          <option value="off">{t('follow.off')}</option>
          <option value="parallel">{t('follow.parallel')}</option>
          <option value="behind">{t('follow.behind')}</option>
        </select>
      </label>
      {(lock.enabled || follow !== 'off') && (
        <label className="field">
          <span>{t('lock.target')}</span>
          <select value={lock.targetId ?? ''} onChange={e => chooseTarget(e.target.value)}>
            <option value="">{t('lock.subject')}{subject ? ` (${objectLabel(subject)})` : ''}</option>
            {objects.map(o => <option key={o.id} value={o.id}>{objectLabel(o)}</option>)}
          </select>
        </label>
      )}
      {(lock.enabled || follow !== 'off') && !target && <p className="note">{t('lock.noSubject')}</p>}
      {lock.enabled && target && (
        <>
          <div className="seg small">
            {points.map(([key, k]) => {
              const y = Number((height * k).toFixed(2));
              const on = Math.abs(lock.offset[1] - y) < 0.01 && Math.abs(lock.offset[0]) < 0.01 && Math.abs(lock.offset[2]) < 0.01;
              return <button key={key} className={on ? 'on' : ''} onClick={() => setLock({ offset: [0, y, 0] })}>{t(key)}</button>;
            })}
          </div>
          <Vec3Fields label={t('lock.point')} value={lock.offset} step={0.05} onChange={offset => setLock({ offset })} />
        </>
      )}
      <p className="note">{t('lock.note')}</p>
      {follow !== 'off' && <p className="note">{t('follow.note')}</p>}
    </>
  );
}

function Vec3Fields({ label, value, step, onChange, only }: {
  label: string; value: Vec3; step: number; onChange: (v: Vec3) => void; only?: number[];
}) {
  const axes = ['X', 'Y', 'Z'];
  return (
    <div className="vec">
      <span className="vec-label">{label}</span>
      {axes.map((a, i) => (only && !only.includes(i)) ? null : (
        <NumField key={a} label={a} value={value[i]} step={step}
          onChange={v => { const next = [...value] as Vec3; next[i] = v; onChange(next); }} />
      ))}
    </div>
  );
}

function ObjectEditor({ obj }: { obj: SceneObject }) {
  const gizmo = useApp(s => s.gizmo);
  const fromSide = useApp(s => s.scaleFromSide);
  const memberOf = useApp(s => (obj.groupId ? s.groups.find(g => g.id === obj.groupId) : undefined));
  const shadows = useApp(s => s.style.shadows !== false);
  const isSubject = useApp(s => s.subjectId === obj.id);
  // posa del momento: può venire dalla timeline dell'oggetto o essere stata spostata a mano
  const poseJson = useApp(s => {
    const o = s.objects.find(x => x.id === obj.id);
    return o ? JSON.stringify(currentPose(s, o)) : 'null';
  });
  const t = useT();
  const pose = (JSON.parse(poseJson) as ObjectPose | null) ?? obj;
  const mann = obj.kind === 'manichino';
  const color = obj.color ?? 'grigio';
  const modes: ['translate' | 'rotate' | 'scale', string][] = [['translate', t('gizmo.translate')], ['rotate', t('gizmo.rotate')]];
  if (!mann) modes.push(['scale', t('gizmo.scale')]);
  const move = (p: Partial<ObjectPose>) => moveObject(obj.id, p);
  const lang = useApp(s => s.lang);
  const size = objectSize(obj, pose.scale);
  const m = (n: number) => n.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="editor">
      <label className="field">
        <span>{t('obj.name')}</span>
        <input type="text" className="obj-rename" value={obj.label ?? ''} placeholder={objectLabel({ ...obj, label: undefined })}
          onChange={e => updateObject(obj.id, { label: e.target.value || undefined })} />
      </label>
      <p className="note">{t('obj.nameHint')}</p>
      {memberOf && (
        <div className="member-of">
          <p className="note">{t('group.memberOf', { name: memberOf.name })}</p>
          <div className="seg small">
            <button onClick={() => selectGroupOf(obj.id)}>{t('group.selectGroup')}</button>
            <button onClick={() => leaveGroup(obj.id)}>{t('group.leave')}</button>
          </div>
        </div>
      )}
      {!mann && (
        <>
          <span className="field-label">{t('obj.role')}</span>
          <Seg value={obj.role ?? 'prop'} options={ROLES.map(r => [r, t(`obj.role.${r}`)] as [ObjectRole, string])}
            onChange={r => updateObject(obj.id, { role: r === 'prop' ? undefined : r })} />
          <p className="note">{t(`obj.roleHint.${obj.role ?? 'prop'}`)}</p>
        </>
      )}
      <Seg value={mann && gizmo === 'scale' ? 'translate' : gizmo} options={modes} onChange={g => setState({ gizmo: g })} />
      {!mann && gizmo === 'scale' && (
        <label className="check">
          <input type="checkbox" checked={fromSide} onChange={e => setState({ scaleFromSide: e.target.checked })} />
          {t('gizmo.fromSide')}
        </label>
      )}
      <p className="note">{t('gizmo.keys')}</p>
      <Vec3Fields label={t('obj.position')} value={pose.pos} step={0.1} onChange={pos => move({ pos })} only={mann ? [0, 2] : undefined} />
      <Vec3Fields label={t('obj.rotation')} value={pose.rot} step={5} onChange={rot => move({ rot: mann ? [0, rot[1], 0] : rot })} only={mann ? [1] : undefined} />
      {mann ? (
        <div className="vec">
          <span className="vec-label">{t('obj.height')}</span>
          <NumField label="m" value={objectHeight(obj)} step={0.05} min={SUBJECT_HEIGHT_MIN} max={SUBJECT_HEIGHT_MAX}
            onChange={h => updateObject(obj.id, { height: Math.min(SUBJECT_HEIGHT_MAX, Math.max(SUBJECT_HEIGHT_MIN, h)) })} />
        </div>
      ) : (
        <>
          <Vec3Fields label={t('obj.scale')} value={pose.scale} step={0.1} onChange={scale => move({ scale: scale.map(v => Math.max(0.05, v)) as Vec3 })} />
          {size && <p className="note">{t('obj.size', { x: m(size[0]), y: m(size[1]), z: m(size[2]) })}</p>}
        </>
      )}
      {mann && <PoseEditor id={obj.id} />}
      {canExtrude(obj) && (
        <>
          <h3>{t('extrude.title')}</h3>
          <div className="seg grid2 small">
            {BOX_FACES.map(f => (
              <button key={`${f.axis}${f.sign}`} onClick={e => extrudeObject(obj.id, f, e.ctrlKey || e.metaKey || e.shiftKey)}>
                {t(`extrude.${'xyz'[f.axis]}${f.sign > 0 ? '+' : '-'}` as TKey)}
              </button>
            ))}
          </div>
          <p className="note">{t('extrude.note')}</p>
        </>
      )}
      <label className="check">
        <input type="checkbox" checked={!obj.noShadow} disabled={!shadows} onChange={e => updateObject(obj.id, { noShadow: e.target.checked ? undefined : true })} />
        {t('obj.shadow')}
      </label>
      <h3>{t('obj.color')}</h3>
      <div className="swatches">
        {COLOR_IDS.map(c => (
          <button key={c} className={c === color ? 'on' : ''} title={t(`color.${c}` as TKey)} aria-label={t(`color.${c}` as TKey)}
            style={{ background: c === 'grigio' ? colorCss({ tone: obj.tone }) : COLOR_HEX[c] }}
            onClick={() => updateObject(obj.id, { color: c })} />
        ))}
      </div>
      {color === 'grigio' && (
        <label className="field">
          <span>{t('obj.tone')}</span>
          <input type="range" min={0} max={1} step={0.01} value={obj.tone} onChange={e => updateObject(obj.id, { tone: Number(e.target.value) })} />
        </label>
      )}
      <label className="check">
        <input type="checkbox" checked={isSubject} onChange={e => setState({ subjectId: e.target.checked ? obj.id : null })} />
        {t('obj.isSubject')}
      </label>
      <p className="note">{t(obj.keys?.length ? 'obj.animated' : 'obj.animateHint')}</p>
      {obj.kind !== 'importato' && <button className="wide" onClick={() => duplicateSelection()}>{t('obj.duplicate')}</button>}
      <button className="wide danger" onClick={() => removeObject(obj.id)}>{t('obj.delete')}</button>
    </div>
  );
}

/** Etichetta di un'articolazione: braccia e gambe hanno le stesse voci a destra e a sinistra. */
const jointLabel = (key: PoseKey): TKey =>
  `pose.${/^[lr](Arm|Leg|Elbow|Knee)/.test(key) ? key[1].toLowerCase() + key.slice(2) : key}` as TKey;

/** Cursori della posa del manichino, a gruppi richiudibili. */
function PoseEditor({ id }: { id: string }) {
  const t = useT();
  // posa mostrata ora: con i keyframe è quella del tempo corrente (o quella in sospeso)
  const poseJson = useApp(s => {
    const o = s.objects.find(x => x.id === id);
    return JSON.stringify(cleanPose(o && currentPose(s, o).pose) ?? {});
  });
  const pose = JSON.parse(poseJson) as MannequinPose;
  const animated = useApp(s => !!s.objects.find(o => o.id === id)?.keys?.length);
  const [open, setOpen] = useState<PoseGroup | null>(null);
  // senza keyframe cambia la posa fissa; con i keyframe resta in sospeso finché non si salva il keyframe
  const set = (next: MannequinPose | undefined) => {
    const s = store.getState();
    const o = s.objects.find(x => x.id === id);
    if (!o) return;
    if (o.keys?.length) setState({ pendingPoses: { ...s.pendingPoses, [id]: { ...currentPose(s, o), pose: cleanPose(next) } } });
    else updateObject(id, { pose: cleanPose(next) });
  };
  const setJoint = (key: PoseKey, v: number) => set({ ...pose, [key]: v });
  const changed = (g: PoseGroup) => POSE_JOINTS.some(j => j.group === g && poseValue(pose, j.key) !== 0);
  const preset = POSE_PRESET_IDS.find(p => JSON.stringify(cleanPose(POSE_PRESETS[p]) ?? {}) === poseJson) ?? '';
  const y = useApp(s => {
    const o = s.objects.find(x => x.id === id);
    return o ? currentPose(s, o).pos[1] : 0;
  });
  const toFloor = () => {
    const s = store.getState();
    const o = s.objects.find(x => x.id === id);
    if (!o) return;
    const p = currentPose(s, o).pos;
    moveObject(id, { pos: [p[0], 0, p[2]] });
  };
  return (
    <div className="pose">
      <h3>{t('pose.title')}</h3>
      <label className="field">
        <span>{t('pose.presets')}</span>
        <select value={preset} onChange={e => e.target.value && set(POSE_PRESETS[e.target.value as PosePresetId])}>
          {!preset && <option value="">{t('pose.custom')}</option>}
          {POSE_PRESET_IDS.map(p => <option key={p} value={p}>{t(`pose.preset.${p}` as TKey)}</option>)}
        </select>
      </label>
      {POSE_GROUPS.map(g => (
        <div key={g} className="pose-group">
          <button className={`pose-toggle${changed(g) ? ' changed' : ''}`} aria-expanded={open === g} onClick={() => setOpen(open === g ? null : g)}>
            <span className="chev" aria-hidden="true">{open === g ? '▾' : '▸'}</span>{t(`pose.${g}` as TKey)}
          </button>
          {open === g && POSE_JOINTS.filter(j => j.group === g).map(j => {
            const v = poseValue(pose, j.key);
            return (
              <label key={j.key} className="field" title={t('pose.reset')} onDoubleClick={() => setJoint(j.key, 0)}>
                <span>{t(jointLabel(j.key))} <output>{Math.round(v)}°</output></span>
                <input type="range" min={j.min} max={j.max} step={1} value={v} onChange={e => setJoint(j.key, Number(e.target.value))} />
              </label>
            );
          })}
        </div>
      ))}
      <div className="seg small pose-actions">
        <button onClick={() => set(mirrorPose(pose, 'l'))} title={t('pose.mirror')}>{t('pose.mirrorL')}</button>
        <button onClick={() => set(mirrorPose(pose, 'r'))} title={t('pose.mirror')}>{t('pose.mirrorR')}</button>
        <button onClick={() => set(undefined)}>{t('pose.neutral')}</button>
      </div>
      <button className="wide" onClick={toFloor} disabled={Math.abs(y) < 1e-4} title={t('pose.floorHint')}>{t('pose.floor')}</button>
      <p className="note">{t(animated ? 'pose.noteAnimated' : 'pose.note')}</p>
    </div>
  );
}

/** Camera o target selezionati in vista regia: modo del gizmo e coordinate. */
function CameraSelEditor({ onTarget }: { onTarget: boolean }) {
  const gizmo = useApp(s => s.gizmo);
  const locked = useApp(s => s.lock.enabled);
  const offset = useApp(s => s.lock.offset);
  const camJson = useApp(s => JSON.stringify(effectiveCamera(s)));
  const t = useT();
  const cam = JSON.parse(camJson) as ReturnType<typeof effectiveCamera>;
  const set = (patch: Partial<typeof cam>) => {
    const s = store.getState();
    setState({ camera: toBaseCamera(s, { ...effectiveCamera(s), ...patch }) });
  };
  if (onTarget && locked) {
    return (
      <div className="editor">
        <p className="note">{t('camsel.lockPointHint')}</p>
        <Vec3Fields label={t('lock.point')} value={offset} step={0.05} onChange={o => setLock({ offset: o })} />
      </div>
    );
  }
  return (
    <div className="editor">
      {!onTarget && (
        <Seg value={gizmo === 'rotate' ? 'rotate' : 'translate'} options={[['translate', t('gizmo.translate')], ['rotate', t('gizmo.rotate')]]}
          onChange={g => setState({ gizmo: g })} />
      )}
      <p className="note">{t(onTarget ? 'camsel.targetHint' : locked ? 'camsel.lockedHint' : 'camsel.cameraHint')}</p>
      <Vec3Fields label={t('camsel.position')} value={cam.pos} step={0.1}
        onChange={pos => { const s = store.getState(); setState({ camera: toBaseCamera(s, moveCameraTo(effectiveCamera(s), pos)) }); }} />
      {!locked && <Vec3Fields label={t('camsel.target')} value={cam.target} step={0.1} onChange={target => set({ target })} />}
      <p className="note">{t('camsel.keyHint')}</p>
    </div>
  );
}

const ADDABLE: AddableKind[] = ['manichino', 'cubo', 'sfera', 'cilindro', 'pannello'];

/** Righe dell'elenco: ogni gruppo al posto del suo primo membro, seguito dai membri rientrati. */
function sceneRows(objects: SceneObject[], groups: ObjectGroup[]): ({ group: ObjectGroup; obj?: undefined } | { obj: SceneObject; group?: undefined })[] {
  const rows: ({ group: ObjectGroup; obj?: undefined } | { obj: SceneObject; group?: undefined })[] = [];
  const done = new Set<string>();
  for (const o of objects) {
    const g = o.groupId ? groups.find(x => x.id === o.groupId) : undefined;
    if (!g) { rows.push({ obj: o }); continue; }
    if (done.has(g.id)) continue;
    done.add(g.id);
    rows.push({ group: g });
    for (const m of objects) if (m.groupId === g.id) rows.push({ obj: m });
  }
  return rows;
}

/** Più oggetti presi con Shift: si muovono insieme e si possono raggruppare. */
function MultiEditor({ count }: { count: number }) {
  const gizmo = useApp(s => s.gizmo);
  const t = useT();
  return (
    <div className="editor">
      <p className="note">{t('group.multi', { n: count })}</p>
      <Seg value={gizmo === 'rotate' ? 'rotate' : 'translate'} options={[['translate', t('gizmo.translate')], ['rotate', t('gizmo.rotate')]]} onChange={g => setState({ gizmo: g })} />
      <button className="wide" onClick={() => groupSelection()}>{t('group.make')}</button>
      <button className="wide" onClick={() => duplicateSelection()}>{t('obj.duplicate')}</button>
    </div>
  );
}

/** Gruppo selezionato: nome, gizmo, colore e ombra di tutti i membri, separa o elimina. */
function GroupEditor({ group }: { group: ObjectGroup }) {
  const gizmo = useApp(s => s.gizmo);
  const members = useApp(s => s.objects).filter(o => o.groupId === group.id);
  const t = useT();
  const color = members.every(o => o.color === members[0]?.color) ? members[0]?.color : undefined;
  return (
    <div className="editor">
      <label className="field">
        <span>{t('group.name')}</span>
        <input type="text" className="obj-rename" value={group.name} onChange={e => renameGroup(group.id, e.target.value)} />
      </label>
      <p className="note">{t('group.about', { n: members.length })}</p>
      <Seg value={gizmo === 'rotate' ? 'rotate' : 'translate'} options={[['translate', t('gizmo.translate')], ['rotate', t('gizmo.rotate')]]} onChange={g => setState({ gizmo: g })} />
      <h3>{t('obj.color')}</h3>
      <div className="swatches">
        {COLOR_IDS.map(c => (
          <button key={c} className={c === color ? 'on' : ''} title={t(`color.${c}` as TKey)} aria-label={t(`color.${c}` as TKey)}
            style={{ background: c === 'grigio' ? colorCss({ tone: 0.55 }) : COLOR_HEX[c] }}
            onClick={() => updateMembers(group.id, { color: c })} />
        ))}
      </div>
      <label className="check">
        <input type="checkbox" checked={members.every(o => !o.noShadow)} onChange={e => updateMembers(group.id, { noShadow: e.target.checked ? undefined : true })} />
        {t('obj.shadow')}
      </label>
      <button className="wide" onClick={() => duplicateSelection()}>{t('obj.duplicate')}</button>
      <button className="wide" onClick={() => ungroup(group.id)}>{t('group.ungroup')}</button>
      <button className="wide danger" onClick={() => deleteGroup(group.id)}>{t('group.delete')}</button>
    </div>
  );
}

function SceneSection() {
  const objects = useApp(s => s.objects);
  const groups = useApp(s => s.groups);
  const selectedId = useApp(s => s.selectedId);
  const sel = useApp(s => selectionIds(s).join(',')).split(',').filter(Boolean);
  const multi = sel.length > 1 && !isGroupSel(selectedId);
  const group = isGroupSel(selectedId) ? groups.find(g => g.id === selectedId) : undefined;
  const subjectId = useApp(s => s.subjectId);
  const selected = objects.find(o => o.id === selectedId);
  const t = useT();
  // gruppi aperti nell'elenco (di base chiusi: si vede solo la riga del gruppo). Un gruppo si apre da solo
  // quando è selezionato uno dei suoi pezzi (doppio clic nella vista regia), così il pezzo si vede.
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const isOpen = (gid: string) => open.has(gid) || selected?.groupId === gid;
  const toggle = (gid: string) => setOpen(prev => {
    const next = new Set(prev);
    if (next.has(gid)) next.delete(gid);
    else next.add(gid);
    return next;
  });

  return (
    <Section id="scene" title={t('scene.title')}>
      <h3>{t('scene.add')}</h3>
      <div className="seg small wrap">
        {ADDABLE.map(k => <button key={k} onClick={() => addObject(k)}>{t(`kind.${k}` as TKey)}</button>)}
      </div>
      <ul className="objects">
        {[CAMERA_SEL, TARGET_SEL].map(id => (
          <li key={id} className={id === selectedId ? 'on cam-row' : 'cam-row'} onClick={() => setState({ selectedId: id === selectedId ? null : id })}>
            <span className="obj-name">{id === CAMERA_SEL ? '🎥 ' + t('camsel.camera') : '◇ ' + t('camsel.targetRow')}</span>
          </li>
        ))}
        {sceneRows(objects, groups).filter(row => !row.obj?.groupId || isOpen(row.obj.groupId)).map(row => {
          if (row.group) {
            const g = row.group;
            const members = objects.filter(o => o.groupId === g.id);
            const hidden = members.every(o => o.hidden);
            return (
              <li key={g.id} className={g.id === selectedId ? 'on group-row' : 'group-row'}
                onContextMenu={e => { e.preventDefault(); setState({ selectedId: g.id, selectedIds: [] }); openSceneMenu(e.clientX, e.clientY, members[0]?.id); }}
                onClick={e => (e.shiftKey ? clickObject(members[0]?.id ?? null, true) : setState({ selectedId: g.id === selectedId ? null : g.id, selectedIds: [] }))}>
                <button className="group-twist" aria-expanded={isOpen(g.id)} title={t(isOpen(g.id) ? 'group.collapse' : 'group.expand')}
                  aria-label={t(isOpen(g.id) ? 'group.collapse' : 'group.expand')}
                  onClick={e => { e.stopPropagation(); toggle(g.id); }}>
                  {isOpen(g.id) ? '▾' : '▸'}
                </button>
                <span className={hidden ? 'obj-name off' : 'obj-name'}>{g.name} <small>({members.length})</small></span>
                <button className="obj-eye" title={t(hidden ? 'obj.show' : 'obj.hide')} aria-label={t(hidden ? 'obj.show' : 'obj.hide')}
                  onClick={e => { e.stopPropagation(); updateMembers(g.id, { hidden: hidden ? undefined : true }); }}>
                  {hidden ? '○' : '●'}
                </button>
              </li>
            );
          }
          const o = row.obj;
          const on = o.id === selectedId || (multi && sel.includes(o.id));
          return (
            <li key={o.id} className={`${on ? 'on' : ''} ${o.groupId ? 'member' : ''}`}
              onContextMenu={e => { e.preventDefault(); if (!sel.includes(o.id)) enterObject(o.id); openSceneMenu(e.clientX, e.clientY, o.id); }}
              onClick={e => (e.shiftKey ? clickObject(o.id, true) : o.id === selectedId ? setState({ selectedId: null, selectedIds: [] }) : enterObject(o.id))}>
              <span className={o.hidden ? 'obj-name off' : 'obj-name'}>
                <i className="obj-dot" style={{ background: colorCss(o) }} />
                {objectLabel(o)}{o.id === subjectId ? ' ★' : ''}{o.keys?.length ? ' ◆' : ''}
              </span>
              <button className="obj-eye" title={t(o.hidden ? 'obj.show' : 'obj.hide')} aria-label={t(o.hidden ? 'obj.show' : 'obj.hide')}
                onClick={e => { e.stopPropagation(); updateObject(o.id, { hidden: !o.hidden || undefined }); }}>
                {o.hidden ? '○' : '●'}
              </button>
            </li>
          );
        })}
      </ul>
      {objects.length > 1 && <p className="note">{t('group.hint')}</p>}
      {selectedId === CAMERA_SEL || selectedId === TARGET_SEL ? <CameraSelEditor onTarget={selectedId === TARGET_SEL} />
        : group ? <GroupEditor group={group} />
        : multi ? <MultiEditor count={sel.length} />
        : selected ? <ObjectEditor obj={selected} /> : <p className="note">{t(objects.length ? 'scene.selectHint' : 'scene.empty')}</p>}
    </Section>
  );
}

function BlenderSection() {
  const scene = useApp(s => s.blenderScene);
  const look = useApp(s => s.style.sceneLook);
  const [status, setStatus] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const t = useT();
  const patch = (p: Partial<BlenderScene>) => setState(s => ({ blenderScene: s.blenderScene && { ...s.blenderScene, ...p } }));

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setStatus(t('blender.loading'));
    try {
      const r = await importBlenderFile(file);
      setStatus(t('blender.done', { n: r.objects }) + (r.subject ? t('blender.doneSubject') : '') + (r.camera ? t('blender.doneCamera') : ''));
    } catch (err) {
      setStatus(t('blender.error', { msg: (err as Error).message }));
    }
  };

  return (
    <Section id="blender" title={t('blender.title')}>
      <input ref={input} type="file" accept=".glb,.gltf" hidden aria-label={t('blender.import')}
        onChange={e => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
      <button className="wide" onClick={() => input.current?.click()}>{t(scene ? 'blender.reimport' : 'blender.import')}</button>
      {status && <p className="note">{status}</p>}
      {scene ? (
        <>
          <p className="note">{scene.fileName} · {(scene.bytes / 1048576).toFixed(2)} MB</p>
          <h3>{t('blender.look')}</h3>
          <Seg value={look} options={[['grigio', t('blender.gray')], ['colori', t('blender.colors')]]} onChange={sceneLook => setStyle({ sceneLook })} />
          <Vec3Fields label={t('blender.moveAll')} value={scene.offset} step={0.1} onChange={offset => patch({ offset })} />
          <div className="vec">
            <span className="vec-label">{t('blender.turnAll')}</span>
            <NumField label="Y" value={scene.yaw} step={5} onChange={yaw => patch({ yaw })} />
          </div>
          <button className="wide danger" onClick={removeBlenderScene}>{t('blender.remove')}</button>
        </>
      ) : <p className="note">{t('blender.note')}</p>}
    </Section>
  );
}

const SUBJECTS: SubjectMode[] = ['manichino', 'cilindro', 'blocco', 'nessuno'];

/** Scelta del soggetto nel video guida: usata nel pannello Soggetto e nella finestra Esporta. */
export function SubjectPicker({ disabled }: { disabled?: boolean }) {
  const subject = useApp(s => s.style.subject);
  const t = useT();
  return (
    <>
      <h3>{t('style.subject')}</h3>
      <div className="seg grid2">
        {SUBJECTS.map(v => (
          <button key={v} className={v === subject ? 'on' : ''} disabled={disabled} onClick={() => setStyle({ subject: v })}>{t(`subject.${v}`)}</button>
        ))}
      </div>
      {subject !== 'manichino' && (
        <p className="note">{t(subject === 'nessuno' ? 'subject.note.none' : 'subject.note.proxy')}</p>
      )}
    </>
  );
}

const HEIGHT_PRESETS: [number, TKey][] = [[1.2, 'subject.h.child'], [1.65, 'subject.h.woman'], [1.78, 'subject.h.man'], [1.9, 'subject.h.tall']];

function SubjectSection() {
  const objects = useApp(s => s.objects);
  const subjectId = useApp(s => s.subjectId);
  const t = useT();
  const subject = objects.find(o => o.id === subjectId);
  const height = subject ? objectHeight(subject) : MANNEQUIN_HEIGHT;
  const set = (h: number) => subject && updateObject(subject.id, { height: Math.min(SUBJECT_HEIGHT_MAX, Math.max(SUBJECT_HEIGHT_MIN, h)) });
  return (
    <Section id="subject" title={t('subject.title')}>
      <label className="field">
        <span>{t('subject.main')}</span>
        <select value={subjectId ?? ''} onChange={e => setState({ subjectId: e.target.value || null })}>
          <option value="">{t('subject.noMain')}</option>
          {objects.map(o => <option key={o.id} value={o.id}>{objectLabel(o)}</option>)}
        </select>
      </label>
      <SubjectPicker />
      {isMannequin(subject) && (
        <>
          <label className="field">
            <span>{t('subject.height')} <output>{height.toFixed(2)} m</output></span>
            <input type="range" min={SUBJECT_HEIGHT_MIN} max={SUBJECT_HEIGHT_MAX} step={0.01} value={height}
              onChange={e => set(Number(e.target.value))} />
          </label>
          <div className="seg small">
            {HEIGHT_PRESETS.map(([h, key]) => (
              <button key={h} className={Math.abs(height - h) < 0.005 ? 'on' : ''} onClick={() => set(h)} title={`${h.toFixed(2)} m`}>{t(key)}</button>
            ))}
          </div>
        </>
      )}
      <p className="note">{t('subject.mainNote')}</p>
    </Section>
  );
}

function StyleSection() {
  const style = useApp(s => s.style);
  const t = useT();
  return (
    <Section id="style" title={t('style.title')}>
      <h3>{t('style.floor')}</h3>
      <Seg value={style.grid} options={(['marcata', 'leggera', 'scacchiera'] as const).map(v => [v, t(`grid.${v}`)])} onChange={grid => setStyle({ grid })} />
      <h3>{t('style.bg')}</h3>
      <Seg value={style.bg} options={(['chiaro', 'medio', 'scuro'] as const).map(v => [v, t(`bg.${v}`)])} onChange={bg => setStyle({ bg })} />
      <label className="check">
        <input type="checkbox" checked={style.refs || style.subject === 'nessuno'} disabled={style.subject === 'nessuno'}
          onChange={e => setStyle({ refs: e.target.checked })} />
        {t('style.refs')}
      </label>
      {style.subject === 'nessuno' && <p className="note">{t('style.refsForced')}</p>}
      <label className="check">
        <input type="checkbox" checked={style.shadows !== false} onChange={e => setStyle({ shadows: e.target.checked ? undefined : false })} />
        {t('style.shadows')}
      </label>
      <label className="check">
        <input type="checkbox" checked={!!style.light} onChange={e => setStyle({ light: e.target.checked ? { ...DEFAULT_LIGHT, source: 'manual' } : undefined })} />
        {t('light.custom')}
      </label>
      {style.light && (
        <>
          <label className="field">
            <span>{t('light.azimuth')} <output>{style.light.azimuth.toFixed(0)}°</output></span>
            <input type="range" min={0} max={360} step={1} value={style.light.azimuth}
              onChange={e => setStyle({ light: { azimuth: Number(e.target.value), elevation: style.light!.elevation, source: 'manual' } })} />
          </label>
          <label className="field">
            <span>{t('light.elevation')} <output>{style.light.elevation.toFixed(0)}°</output></span>
            <input type="range" min={5} max={90} step={1} value={style.light.elevation}
              onChange={e => setStyle({ light: { azimuth: style.light!.azimuth, elevation: Number(e.target.value), source: 'manual' } })} />
          </label>
          <p className="note">{t('light.note')}</p>
        </>
      )}
    </Section>
  );
}

function HandheldSection() {
  const h = useApp(s => s.handheld);
  const t = useT();
  const set = (patch: Partial<typeof h>) => setState(s => ({ handheld: { ...s.handheld, ...patch } }));
  const pace = h.frequency < 0.7 ? t('hh.slow') : h.frequency > 1.6 ? t('hh.nervous') : t('hh.natural');
  return (
    <Section id="handheld" title={t('hh.title')}>
      <label className="check">
        <input type="checkbox" checked={h.enabled} onChange={e => set({ enabled: e.target.checked })} />
        {t('hh.enable')}
      </label>
      <fieldset className="plain" disabled={!h.enabled}>
        <label className="field">
          <span>{t('hh.intensity')} <output>{Math.round(h.intensity * 100)}%</output></span>
          <input type="range" min={0} max={1} step={0.01} value={h.intensity} onChange={e => set({ intensity: Number(e.target.value) })} />
        </label>
        <label className="field">
          <span>{t('hh.frequency')} <output>{pace} ({h.frequency.toFixed(2)}×)</output></span>
          <input type="range" min={0.3} max={3} step={0.05} value={h.frequency} onChange={e => set({ frequency: Number(e.target.value) })} />
        </label>
        <button className="wide" onClick={() => set({ seed: h.seed + 1 })}>{t('hh.variant', { n: h.seed })}</button>
      </fieldset>
      <p className="note">{t('hh.note')}</p>
    </Section>
  );
}

function FormatSection() {
  const aspect = useApp(s => s.aspect);
  const thirds = useApp(s => s.thirds);
  const center = useApp(s => s.center);
  const safe = useApp(s => s.safe);
  const t = useT();
  return (
    <Section id="format" title={t('fmt.title')}>
      <Seg value={aspect} options={[['16:9', '16:9'], ['9:16', '9:16']]} onChange={a => setState({ aspect: a })} />
      <label className="check">
        <input type="checkbox" checked={thirds} onChange={e => setState({ thirds: e.target.checked })} />
        {t('overlay.thirds')}
      </label>
      <label className="check">
        <input type="checkbox" checked={center} onChange={e => setState({ center: e.target.checked })} />
        {t('overlay.center')}
      </label>
      <label className="check">
        <input type="checkbox" checked={safe} onChange={e => setState({ safe: e.target.checked })} />
        {t('overlay.safe')}
      </label>
      <p className="note">{t('overlay.note')}</p>
    </Section>
  );
}

/** Foto dell'ambiente e allineamento della camera alle linee di fuga. */
function PhotoSection() {
  const t = useT();
  return (
    <Section id="photo" title={t('photo.title')}>
      <PhotoPanel />
    </Section>
  );
}

/** Ruoli di una forma, nell'ordine del selettore. */
const ROLES: ObjectRole[] = ['subject', 'prop', 'helper'];

/** Pannello sinistro: tutto ciò che riguarda la camera. */
export function Panel() {
  return (
    <aside className="panel left">
      <h1>Stage</h1>
      <FormatSection />
      <CameraSection />
      <PhotoSection />
      <HandheldSection />
    </aside>
  );
}

/** Pannello destro: soggetto, oggetti della scena, stile del video guida. */
export function RightPanel() {
  return (
    <aside className="panel right">
      <SubjectSection />
      <BlenderSection />
      <SceneSection />
      <StyleSection />
    </aside>
  );
}
