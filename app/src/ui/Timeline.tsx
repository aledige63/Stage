import { useCallback, useRef, useState } from 'react';
import { colorCss, setState, store, useApp, type Easing, type Keyframe, type ObjectKey, type SceneObject } from '../store';
import { EASING_LABELS, panDelta, segmentPath } from '../engine/interpolation';
import {
  applyPreset, clearKeyframes, deleteKeyframe, deleteObjectKey, DURATION_MAX, DURATION_MIN, FPS_OPTIONS, jumpKey, keyOwner, pause, PRESETS, refreshKeyframe, refreshObjectKey,
  seek, setDuration, setFps, setKeyframe, setObjectKey, togglePlay, updateKeyframe, updateObjectKey, type PresetId,
  focusKey, keyTimes, selectedKeyIds, selectSingleKey, shiftKeys, toggleKeySelection,
} from '../timeline';
import { objectLabel, useT, type TKey } from '../i18n';
import { KeyMenu, type KeyMenuTarget } from './KeyMenu';
import { NumInput } from './NumInput';

type OpenMenu = (e: React.MouseEvent, key: string, obj?: string) => void;

const EASINGS: Easing[] = ['linear', 'in', 'out', 'inout', 'hold'];

/** Gruppo di keyframe in trascinamento: tempo del puntatore all'inizio e tempi di partenza. */
let groupDrag: { from: number; start: Map<string, number>; moved: boolean } | null = null;

/** Keyframe selezionati, come stringa stabile per i selettori. */
const useSelectedKeys = () => new Set(useApp(s => selectedKeyIds(s).join(',')).split(','));

/**
 * Pressione su un keyframe (camera o oggetto). Shift+clic lo aggiunge o lo toglie dalla selezione;
 * un clic su un keyframe di un gruppo lo prepara a spostare tutto il gruppo; altrimenti lo seleziona da solo.
 */
function pressKey(e: React.PointerEvent, id: string, time: number, timeAt: (x: number) => number) {
  e.stopPropagation();
  pause();
  groupDrag = null;
  const ids = selectedKeyIds(store.getState());
  const inGroup = ids.length > 1 && ids.includes(id);
  // clic destro: seleziona senza spostare la testina (serve a "duplica qui")
  if (e.button === 2) { if (!inGroup) selectSingleKey(id); else focusKey(id); return; }
  if (e.shiftKey) { toggleKeySelection(id); return; }
  e.currentTarget.setPointerCapture(e.pointerId);
  if (inGroup) {
    focusKey(id);
    groupDrag = { from: timeAt(e.clientX), start: keyTimes(store.getState(), ids), moved: false };
  } else {
    selectSingleKey(id);
  }
  seek(time);
}

/** Trascinamento di un keyframe: tutto il gruppo, oppure quello solo. */
function dragKey(e: React.PointerEvent, timeAt: (x: number) => number, single: (t: number) => void) {
  if (e.buttons !== 1 || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
  if (groupDrag) {
    groupDrag.moved = true;
    shiftKeys(groupDrag.start, timeAt(e.clientX) - groupDrag.from);
  } else {
    single(timeAt(e.clientX));
  }
}

/** Rilascio: un clic senza trascinare su un keyframe del gruppo lo seleziona da solo. */
function releaseKey(id: string) {
  if (groupDrag && !groupDrag.moved) selectSingleKey(id);
  groupDrag = null;
}

function Track({ onMenu }: { onMenu: OpenMenu }) {
  const ref = useRef<HTMLDivElement>(null);
  const duration = useApp(s => s.duration);
  const time = useApp(s => s.time);
  const keyframes = useApp(s => s.keyframes);
  const sel = useSelectedKeys();
  const t = useT();

  const pct = (x: number) => `${(x / duration) * 100}%`;
  const timeAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return ((clientX - r.left) / r.width) * duration;
  };

  const onScrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    pause();
    e.currentTarget.setPointerCapture(e.pointerId);
    seek(timeAt(e.clientX));
  };

  const ticks = [];
  for (let s = 0; s <= Math.floor(duration); s++) ticks.push(s);

  return (
    <div
      className="tl-track"
      ref={ref}
      onPointerDown={onScrub}
      onPointerMove={e => { if (e.buttons === 1 && e.currentTarget.hasPointerCapture(e.pointerId)) seek(timeAt(e.clientX)); }}
    >
      {ticks.map(s => (
        <div key={s} className="tl-tick" style={{ left: pct(s) }}><span>{s}s</span></div>
      ))}
      {keyframes.slice(0, -1).map((k, i) => {
        const next = keyframes[i + 1];
        const path = segmentPath(k.camera, next.camera, k.path);
        return (
          <div
            key={k.id + '-seg'}
            className={`tl-seg ${k.easing}`}
            style={{ left: pct(k.time), width: pct(next.time - k.time) }}
            title={`${EASING_LABELS[k.easing]} · ${path === 'pan' ? t('tl.segPan') : path === 'arc' ? t('tl.segArc') : t('tl.segLinear')}`}
            onPointerDown={e => { if (e.button === 2) e.stopPropagation(); setState({ selectedKey: k.id, selectedObjKey: null }); }}
            onContextMenu={e => onMenu(e, k.id)}
          >
            <span>{EASING_LABELS[k.easing]}{path === 'pan' ? ' ⟳' : path === 'arc' ? ' ⌒' : ''}</span>
          </div>
        );
      })}
      {keyframes.map(k => (
        <div
          key={k.id}
          className={`tl-key ${sel.has(k.id) ? 'on' : ''}`}
          style={{ left: pct(k.time) }}
          onPointerDown={e => pressKey(e, k.id, k.time, timeAt)}
          onContextMenu={e => onMenu(e, k.id)}
          onPointerMove={e => dragKey(e, timeAt, time => updateKeyframe(k.id, { time }))}
          onPointerUp={() => releaseKey(k.id)}
          title={t('tl.dragKey', { t: k.time.toFixed(2) })}
        />
      ))}
      <div className="tl-head" style={{ left: pct(time) }} />
    </div>
  );
}

/** Traccia di un oggetto, sotto quella della camera. */
function ObjectTrack({ obj, onMenu }: { obj: SceneObject; onMenu: OpenMenu }) {
  const ref = useRef<HTMLDivElement>(null);
  const duration = useApp(s => s.duration);
  const time = useApp(s => s.time);
  const sel = useSelectedKeys();
  const t = useT();
  const keys = obj.keys ?? [];
  const label = objectLabel(obj);

  const pct = (x: number) => `${(x / duration) * 100}%`;
  const timeAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return ((clientX - r.left) / r.width) * duration;
  };

  return (
    <div
      className="tl-track obj"
      ref={ref}
      style={{ '--obj': colorCss(obj) } as React.CSSProperties}
      onPointerDown={e => { if (e.button !== 0) return; pause(); e.currentTarget.setPointerCapture(e.pointerId); seek(timeAt(e.clientX)); }}
      onPointerMove={e => { if (e.buttons === 1 && e.currentTarget.hasPointerCapture(e.pointerId)) seek(timeAt(e.clientX)); }}
    >
      <span className="tl-lane"><i className="obj-dot" style={{ background: colorCss(obj) }} />{label}</span>
      {keys.slice(0, -1).map((k, i) => {
        const next = keys[i + 1];
        return (
          <div key={k.id + '-seg'} className={`tl-seg ${k.easing}`} style={{ left: pct(k.time), width: pct(next.time - k.time) }}
            title={EASING_LABELS[k.easing]}
            onPointerDown={e => { if (e.button === 2) e.stopPropagation(); setState({ selectedObjKey: k.id, selectedKey: null, selectedId: obj.id }); }}
            onContextMenu={e => onMenu(e, k.id, obj.id)}>
            <span>{EASING_LABELS[k.easing]}</span>
          </div>
        );
      })}
      {keys.map(k => (
        <div
          key={k.id}
          className={`tl-key ${sel.has(k.id) ? 'on' : ''}`}
          style={{ left: pct(k.time) }}
          onPointerDown={e => pressKey(e, k.id, k.time, timeAt)}
          onContextMenu={e => onMenu(e, k.id, obj.id)}
          onPointerMove={e => dragKey(e, timeAt, time => updateObjectKey(obj.id, k.id, { time }))}
          onPointerUp={() => releaseKey(k.id)}
          title={t('tl.dragSubjKey', { name: label, t: k.time.toFixed(2) })}
        />
      ))}
      <div className="tl-head" style={{ left: pct(time) }} />
    </div>
  );
}

function ObjectKeyEditor({ obj, k }: { obj: SceneObject; k: ObjectKey }) {
  const t = useT();
  const keys = obj.keys ?? [];
  const isLast = keys[keys.length - 1]?.id === k.id;
  return (
    <div className="tl-editor">
      <b className="obj-label"><i className="obj-dot" style={{ background: colorCss(obj) }} />{objectLabel(obj)} {k.time.toFixed(2)} s</b>
      {isLast ? (
        <span className="muted">{t('tl.lastKey')}</span>
      ) : (
        <>
          <span className="muted">{t('tl.curve')}</span>
          <div className="seg">
            {EASINGS.map(e => (
              <button key={e} className={k.easing === e ? 'on' : ''} onClick={() => updateObjectKey(obj.id, k.id, { easing: e })}>{EASING_LABELS[e]}</button>
            ))}
          </div>
        </>
      )}
      <span className="spacer" />
      <button onClick={() => refreshObjectKey(obj.id, k.id)} title={t('tl.subjUpdateTitle')}>{t('tl.subjUpdate')}</button>
      <button className="danger" onClick={() => deleteObjectKey(obj.id, k.id)}>{t('tl.delete')}</button>
    </div>
  );
}

function KeyEditor({ k }: { k: Keyframe }) {
  const keyframes = useApp(s => s.keyframes);
  const t = useT();
  const isLast = keyframes[keyframes.length - 1]?.id === k.id;
  const next = keyframes[keyframes.findIndex(x => x.id === k.id) + 1];
  const path = next ? segmentPath(k.camera, next.camera, k.path) : k.path;
  // camera ferma: può essere solo una panoramica
  const fixed = next ? segmentPath(k.camera, next.camera, 'arc') === 'pan' : false;
  const turn = next ? (panDelta(k.camera, next.camera, k.extraTurns) * 180) / Math.PI : 0;
  const addTurn = (n: number) => updateKeyframe(k.id, { extraTurns: (k.extraTurns ?? 0) + n });
  return (
    <div className="tl-editor">
      <b>◆ {k.time.toFixed(2)} s</b>
      {isLast ? (
        <span className="muted">{t('tl.lastKey')}</span>
      ) : (
        <>
          <span className="muted">{t('tl.curve')}</span>
          <div className="seg">
            {EASINGS.map(e => (
              <button key={e} className={k.easing === e ? 'on' : ''} onClick={() => updateKeyframe(k.id, { easing: e })}>{EASING_LABELS[e]}</button>
            ))}
          </div>
          <span className="muted">{t('tl.path')}</span>
          <div className="seg">
            <button className={path === 'arc' ? 'on' : ''} disabled={fixed} onClick={() => updateKeyframe(k.id, { path: 'arc' })} title={t('tl.arcTitle')}>{t('tl.arc')}</button>
            <button className={path === 'linear' ? 'on' : ''} disabled={fixed} onClick={() => updateKeyframe(k.id, { path: 'linear' })} title={t('tl.linearTitle')}>{t('tl.linear')}</button>
            <button className={path === 'pan' ? 'on' : ''} onClick={() => updateKeyframe(k.id, { path: 'pan' })} title={t('tl.panTitle')}>{t('tl.pan')}</button>
          </div>
          {path === 'pan' && (
            <>
              <span className="muted">{Math.round(Math.abs(turn))}° {turn > 0 ? t('tl.left') : t('tl.right')}</span>
              <div className="seg">
                <button onClick={() => addTurn(1)} title={t('tl.turnLeft')}>◀ 360°</button>
                <button onClick={() => addTurn(-1)} title={t('tl.turnRight')}>360° ▶</button>
              </div>
            </>
          )}
        </>
      )}
      <span className="spacer" />
      <button onClick={() => refreshKeyframe(k.id)} title={t('tl.updateTitle')}>{t('tl.update')}</button>
      <button className="danger" onClick={() => deleteKeyframe(k.id)}>{t('tl.delete')}</button>
    </div>
  );
}

export function Timeline() {
  const playing = useApp(s => s.playing);
  const time = useApp(s => s.time);
  const duration = useApp(s => s.duration);
  const fps = useApp(s => s.fps);
  const loop = useApp(s => s.loop);
  const dirty = useApp(s => s.dirty);
  const keyframes = useApp(s => s.keyframes);
  const selectedKey = useApp(s => s.selectedKey);
  const objects = useApp(s => s.objects);
  const selectedId = useApp(s => s.selectedId);
  const selectedObjKey = useApp(s => s.selectedObjKey);
  const multi = useApp(s => selectedKeyIds(s).length);
  const objectDirty = useApp(s => Object.keys(s.pendingPoses).length > 0);
  const t = useT();
  const [menu, setMenu] = useState<KeyMenuTarget | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu: OpenMenu = (e, key, obj) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, key, obj }); };
  const selected = keyframes.find(k => k.id === selectedKey);
  const owner = keyOwner(store.getState(), selectedObjKey);
  const ownerKey = owner?.keys?.find(k => k.id === selectedObjKey);
  const current = objects.find(o => o.id === selectedId);
  // una traccia per ogni oggetto animato, più quella dell'oggetto selezionato
  const lanes = objects.filter(o => o.keys?.length || o.id === selectedId);
  const anyObjectKeys = objects.some(o => o.keys?.length);
  const frame = Math.round(time * fps);

  return (
    <div className="timeline">
      <div className="tl-bar">
        <button onClick={() => { pause(); seek(0); }} title={t('tl.start')}>⏮</button>
        <button onClick={() => jumpKey(-1)} title={t('tl.prevKey')}>◀◆</button>
        <button className="play" onClick={togglePlay} title={t('tl.play')}>{playing ? '❚❚' : '▶'}</button>
        <button onClick={() => jumpKey(1)} title={t('tl.nextKey')}>◆▶</button>
        <span className="tl-time">{time.toFixed(2)} s <small>/ {duration.toFixed(1)} s · {t('tl.frame')} {frame}</small></span>
        <button className={`keybtn ${dirty ? 'pulse' : ''}`} onClick={() => { pause(); setKeyframe(); }} title={t('tl.keyTitle')}>
          ◆ Keyframe
        </button>
        <button className={`keybtn subj ${objectDirty ? 'pulse' : ''}`} disabled={!current} onClick={() => { pause(); setObjectKey(); }} title={t('tl.subjKeyTitle')}>
          ● {current ? objectLabel(current) : t('tl.objNone')}
        </button>
        {dirty && <span className="dirty">{t('tl.dirty')}</span>}
        {objectDirty && <span className="dirty subj">{t('tl.subjDirty')}</span>}
        <span className="spacer" />
        <label className="inline">
          {t('tl.preset')}
          <select value="" onChange={e => { if (e.target.value) applyPreset(e.target.value as PresetId); }}>
            <option value="">{t('tl.choose')}</option>
            {PRESETS.map(p => <option key={p} value={p}>{t(`preset.${p}` as TKey)}</option>)}
          </select>
        </label>
        <label className="inline">
          {t('tl.duration')}
          <NumInput min={DURATION_MIN} max={DURATION_MAX} step={0.5} value={duration} onChange={setDuration} />
          s
        </label>
        <div className="seg">
          {FPS_OPTIONS.map(f => (
            <button key={f} className={f === fps ? 'on' : ''} onClick={() => setFps(f)}>{f}</button>
          ))}
        </div>
        <span className="muted">fps</span>
        <label className="inline">
          <input type="checkbox" checked={loop} onChange={e => setState({ loop: e.target.checked })} /> {t('tl.loop')}
        </label>
        <button className="danger" disabled={!keyframes.length && !anyObjectKeys}
          onClick={() => { if (confirm(t('tl.clearConfirm'))) clearKeyframes(); }}>{t('tl.clear')}</button>
      </div>
      <Track onMenu={openMenu} />
      {lanes.map(o => <ObjectTrack key={o.id} obj={o} onMenu={openMenu} />)}
      {menu && <KeyMenu target={menu} onClose={closeMenu} />}
      {multi > 1 ? <div className="tl-editor muted">{t('tl.multi', { n: multi })}</div> : selected ? <KeyEditor k={selected} /> : owner && ownerKey ? <ObjectKeyEditor obj={owner} k={ownerKey} /> : (
        <div className="tl-editor muted">
          {keyframes.length || anyObjectKeys ? t('tl.hintKeys') : t('tl.hintEmpty')}
        </div>
      )}
    </div>
  );
}

// Esposto per test e debug dalla console
(window as unknown as { stage: unknown }).stage = { store };
