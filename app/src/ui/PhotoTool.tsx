import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_PHOTO_ALIGN, LINES_1VP, LINES_2VP, setState, setStyle, store, useApp, type AppState, type EnvPhoto, type PhotoAlign } from '../store';
import { aspectValue, FOCAL_MAX, FOCAL_MIN, pitchDegrees } from '../engine/cameraOps';
import { clampVisible, frameToPhoto, lightFromShadow, photoToFrame, toVisible, visibleWindow, solvePhotoMatch, type LightMatchResult, type PhotoLine, type PhotoMatchResult, type PhotoPoint } from '../engine/photoMatch';
import { toBaseCamera } from '../engine/subjectMotion';
import { useT, type TKey } from '../i18n';
import { NumInput } from './NumInput';

// Foto dell'ambiente sotto la vista camera e strumento di allineamento con le linee di fuga.
// La foto è solo un riferimento in Stage: non entra nel video guida, nelle immagini guida né nel
// pacchetto per il Compiler.

const MAX_SIDE = 2560;
const MAX_BYTES = 40 * 1048576;

/** Legge la foto e la ridimensiona (lato lungo al massimo 2560 px, JPEG). */
async function readPhoto(file: File): Promise<Pick<EnvPhoto, 'data' | 'width' | 'height'>> {
  if (file.size > MAX_BYTES) throw new Error('tooBig');
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error('badFile');
  }
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const width = Math.round(bmp.width * k);
  const height = Math.round(bmp.height * k);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  c.getContext('2d')!.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  return { data: c.toDataURL('image/jpeg', 0.9), width, height };
}

/** Risultato dell'allineamento con le linee attuali (null senza foto). */
export function photoMatchOf(s: Pick<AppState, 'photo' | 'aspect'>): PhotoMatchResult | null {
  const p = s.photo;
  if (!p || !p.width || !p.height) return null;
  const a = p.align;
  return solvePhotoMatch({
    photoAspect: p.width / p.height,
    aspect: s.aspect,
    lines: a.lines,
    mode: a.mode,
    focal: a.focalKind === 'manual' ? { kind: 'manual', mm: a.focalMm } : { kind: 'rect', corners: a.rect, ratio: a.rectSides[0] / a.rectSides[1] },
    origin: a.origin,
    scale: a.scaleKind === 'height' ? { kind: 'height', meters: a.height } : { kind: 'distance', a: a.ref[0], b: a.ref[1], meters: a.refMeters },
  });
}

/** Porta la camera sulla foto (focale dentro i limiti di Stage). */
function applyMatch() {
  const s = store.getState();
  const r = photoMatchOf(s);
  if (!r?.ok) return;
  const focal = Math.min(FOCAL_MAX, Math.max(FOCAL_MIN, r.focal));
  setState({ camera: toBaseCamera(s, { ...r.camera, focal }) });
}

/** Luce dall'ombra con la camera ricavata dalla foto (null se non si può). */
export function lightMatchOf(s: Pick<AppState, 'photo' | 'aspect'>): LightMatchResult | null {
  const p = s.photo;
  const r = photoMatchOf(s);
  if (!p || !r?.ok) return null;
  const sh = shadowOf(p.align, p.width / p.height, aspectValue(s.aspect));
  const camera = { ...r.camera, focal: Math.min(FOCAL_MAX, Math.max(FOCAL_MIN, r.focal)) };
  return lightFromShadow(camera, s.aspect, p.width / p.height, sh[0], sh[1], sh[2]);
}

const patchAlign = (p: Partial<PhotoAlign>) =>
  setState(s => ({ photo: s.photo && { ...s.photo, align: { ...s.photo.align, ...p } } }));

// ---------------------------------------------------------------------------
// Sopra la vista camera
// ---------------------------------------------------------------------------

type HandleId = `l${0 | 1 | 2 | 3}${0 | 1}` | 'o' | `r${0 | 1}` | `k${0 | 1 | 2 | 3}` | `s${0 | 1 | 2}`;

const COLORS = { a: '#ff5a4f', b: '#3fb0ff', origin: '#ffd23f', ref: '#ff9f1c', rect: '#4cd964', sun: '#ffe066', shadow: '#c58cff' };

/** Punti di partenza dello strumento luce: base, cima, punta dell'ombra. */
const DEFAULT_SHADOW: [PhotoPoint, PhotoPoint, PhotoPoint] = [[0.62, 0.86], [0.62, 0.62], [0.78, 0.9]];

/** Ingrandimento della lente, suo lato in pixel, rallentamento con Shift. */
const ZOOM = 4;
const LOUPE = 180;
const FINE = 0.2;

/** Ombra della luce: quella segnata, altrimenti la posizione di partenza dentro la parte visibile della foto. */
function shadowOf(align: PhotoAlign, pa: number, fa: number): [PhotoPoint, PhotoPoint, PhotoPoint] {
  return align.shadow ?? DEFAULT_SHADOW.map(p => toVisible(p, pa, fa)) as [PhotoPoint, PhotoPoint, PhotoPoint];
}

/**
 * Le posizioni di partenza di linee, rettangolo, segmento di scala e origine, dentro la parte della foto
 * che si vede: una foto che non è 16:9 viene ritagliata, e le maniglie nella parte tagliata non si
 * potrebbero prendere.
 */
function startHandles(mode: PhotoAlign['mode'], pa: number, fa: number): Pick<PhotoAlign, 'lines' | 'rect' | 'ref' | 'origin'> {
  const map = <T extends PhotoPoint[]>(list: T) => list.map(p => toVisible(p, pa, fa)) as T;
  return {
    lines: (mode === '1vp' ? LINES_1VP : LINES_2VP).map(l => map(l)) as PhotoAlign['lines'],
    rect: map(DEFAULT_PHOTO_ALIGN.rect),
    ref: map(DEFAULT_PHOTO_ALIGN.ref),
    origin: toVisible(DEFAULT_PHOTO_ALIGN.origin, pa, fa),
  };
}

const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);

/** Le maniglie sono ancora nelle posizioni di partenza della foto intera, non toccate dall'utente. */
function untouchedStart(a: PhotoAlign): boolean {
  const d = DEFAULT_PHOTO_ALIGN;
  return same(a.lines, a.mode === '1vp' ? LINES_1VP : LINES_2VP) && same(a.rect, d.rect) && same(a.ref, d.ref) && same(a.origin, d.origin);
}

function handlePoint(align: PhotoAlign, id: HandleId, pa: number, fa: number): PhotoPoint {
  if (id === 'o') return align.origin;
  if (id[0] === 's') return shadowOf(align, pa, fa)[Number(id[1])];
  if (id[0] === 'k') return align.rect[Number(id[1])];
  if (id[0] === 'r') return align.ref[Number(id[1])];
  return align.lines[Number(id[1])][Number(id[2])];
}

function moveHandle(align: PhotoAlign, id: HandleId, p: PhotoPoint, pa: number, fa: number): Partial<PhotoAlign> {
  if (id === 'o') return { origin: p };
  if (id[0] === 's') {
    const shadow = [...shadowOf(align, pa, fa)] as [PhotoPoint, PhotoPoint, PhotoPoint];
    shadow[Number(id[1])] = p;
    return { shadow };
  }
  if (id[0] === 'k') {
    const rect = [...align.rect] as PhotoAlign['rect'];
    rect[Number(id[1])] = p;
    return { rect };
  }
  if (id[0] === 'r') {
    const ref = [...align.ref] as PhotoLine;
    ref[Number(id[1])] = p;
    return { ref };
  }
  const lines = align.lines.map(l => [...l]) as PhotoAlign['lines'];
  lines[Number(id[1])][Number(id[2])] = p;
  return { lines };
}

export function PhotoOverlay() {
  const photo = useApp(s => s.photo);
  const editing = useApp(s => s.photoEditing);
  const aspect = useApp(s => s.aspect);
  const svg = useRef<SVGSVGElement>(null);
  // maniglia trascinata e ultima posizione del puntatore (lo spostamento è relativo: con Shift è fine)
  const [drag, setDrag] = useState<HandleId | null>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  // maniglie di grandezza fissa sullo schermo: larghezza del fotogramma in pixel
  const [widthPx, setWidthPx] = useState(800);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidthPx(el.clientWidth || 800));
    ro.observe(el);
    return () => ro.disconnect();
  }, [editing, photo?.data]);
  const result = useMemo(() => (editing ? photoMatchOf({ photo, aspect }) : null), [editing, photo, aspect]);

  const lightTool = useApp(s => s.photoLightTool);
  // con lo strumento aperto la camera segue le linee, e con lo strumento luce anche il sole segue l'ombra
  useEffect(() => {
    if (!editing) return;
    applyMatch();
    if (lightTool) {
      const l = lightMatchOf(store.getState());
      const s = store.getState();
      if (l?.ok && s.photo?.align.shadow) {
        setStyle({ light: {
          azimuth: Math.round(l.light.azimuth * 10) / 10,
          elevation: Math.round(l.light.elevation * 10) / 10,
          source: 'photo_shadow',
          photoId: s.photo.id,
          shadow: s.photo.align.shadow,
        } });
      }
    }
  }, [editing, lightTool, photo?.align, photo?.width, aspect]);

  // foto appena caricata (maniglie ancora nelle posizioni di partenza): se non è 16:9 una parte resta
  // fuori dal fotogramma, quindi le maniglie partono dentro la parte visibile
  useEffect(() => {
    const p = store.getState().photo;
    if (!editing || !p?.width || !p.height || !untouchedStart(p.align)) return;
    const pa = p.width / p.height;
    const fa = aspectValue(store.getState().aspect);
    const { u, v } = visibleWindow(pa, fa);
    if (u[0] === 0 && v[0] === 0) return;
    patchAlign(startHandles(p.align.mode, pa, fa));
  }, [editing, photo?.id, photo?.width, photo?.height, aspect]);

  if (!photo?.data || !(photo.show || editing)) return null;
  const fa = aspectValue(aspect);
  const pa = photo.width / photo.height;
  const F = (p: PhotoPoint) => {
    const q = photoToFrame(p, pa, fa);
    return [q[0], -q[1]] as const;
  };

  const onMove = (e: React.PointerEvent) => {
    const s = store.getState();
    if (!drag || !svg.current || !last.current || !s.photo) return;
    const r = svg.current.getBoundingClientRect();
    const k = e.shiftKey ? FINE : 1;
    const dx = ((e.clientX - last.current.x) / r.width) * 2 * k;
    const dy = (((e.clientY - last.current.y) / r.width) * 2) * k;
    last.current = { x: e.clientX, y: e.clientY };
    const q = photoToFrame(handlePoint(s.photo.align, drag, pa, fa), pa, fa);
    // la maniglia resta dentro la parte visibile della foto, dove si può riprendere
    const p = clampVisible(frameToPhoto([q[0] + dx, q[1] - dy], pa, fa), pa, fa);
    patchAlign(moveHandle(s.photo.align, drag, [Number(p[0].toFixed(5)), Number(p[1].toFixed(5))], pa, fa));
  };
  const endDrag = () => { setDrag(null); last.current = null; };

  // un pixel dello schermo in unità del fotogramma
  const unit = 2 / Math.max(100, widthPx);
  const handle = (id: HandleId, p: PhotoPoint, color: string) => {
    const [x, y] = F(p);
    return (
      <circle key={id} className="ph-handle" cx={x} cy={y} r={unit * 8} fill="none" stroke={color} vectorEffect="non-scaling-stroke"
        onPointerDown={e => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          last.current = { x: e.clientX, y: e.clientY };
          setDrag(id);
        }}
        onPointerUp={endDrag} onPointerCancel={endDrag} />
    );
  };

  const a = photo.align;
  const vps = result?.ok ? result.vps.map(v => [v[0], -v[1]] as const) : null;
  const segment = (l: PhotoLine, color: string, key: string, vp?: readonly [number, number]) => {
    const [x1, y1] = F(l[0]);
    const [x2, y2] = F(l[1]);
    // prolungamento tratteggiato fino al punto di fuga, dall'estremo più vicino
    const near = vp && (Math.hypot(vp[0] - x1, vp[1] - y1) < Math.hypot(vp[0] - x2, vp[1] - y2) ? [x1, y1] : [x2, y2]);
    return (
      <g key={key}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        {vp && near && <line x1={near[0]} y1={near[1]} x2={vp[0]} y2={vp[1]} stroke={color} strokeWidth={1} strokeDasharray="4 4" opacity={0.7} vectorEffect="non-scaling-stroke" />}
      </g>
    );
  };
  // orizzonte, prolungato oltre il fotogramma
  const horizon = result?.ok ? [result.horizon[0][0], -result.horizon[0][1], result.horizon[1][0], -result.horizon[1][1]] : null;
  const one = a.mode === '1vp';
  const lineIdx = one ? [0, 1, 2] : [0, 1, 2, 3];
  const rectShown = one && a.focalKind === 'rect';
  const rectPts = a.rect.map(F);
  const [rx1, ry1] = F(a.ref[0]);
  const [rx2, ry2] = F(a.ref[1]);

  // linee, rettangolo, segmento e origine (u = un pixel in unità del fotogramma: la lente lo rimpicciolisce)
  const guides = (u: number) => (
    <>
      {horizon && <line x1={horizon[0]} y1={horizon[1]} x2={horizon[2]} y2={horizon[3]} stroke="#fff" strokeWidth={1} strokeDasharray="6 4" opacity={0.8} vectorEffect="non-scaling-stroke" />}
          {lineIdx.map(i => segment(a.lines[i], i < 2 ? COLORS.a : COLORS.b, 'l' + i, vps?.[i < 2 ? 0 : 1]))}
          {rectShown && (
            <>
              <polygon points={rectPts.map(p => p.join(',')).join(' ')} fill="rgba(76,217,100,.15)" stroke={COLORS.rect} strokeWidth={2} vectorEffect="non-scaling-stroke" />
              {[0, 1].map(k => {
                const p = rectPts[k];
                const q = rectPts[k + 1];
                return (
                  <text key={'s' + k} x={(p[0] + q[0]) / 2} y={(p[1] + q[1]) / 2 + (k === 0 ? u * 18 : 0)} dx={k === 1 ? u * 8 : 0}
                    fill={COLORS.rect} fontSize={u * 12} textAnchor={k === 1 ? 'start' : 'middle'} className="ph-label" vectorEffect="non-scaling-stroke">{a.rectSides[k]} m</text>
                );
              })}
            </>
          )}
          {a.scaleKind === 'distance' && (
            <>
              <line x1={rx1} y1={ry1} x2={rx2} y2={ry2} stroke={COLORS.ref} strokeWidth={2} strokeDasharray="8 3" vectorEffect="non-scaling-stroke" />
              <text x={(rx1 + rx2) / 2} y={(ry1 + ry2) / 2 - u * 10} fill={COLORS.ref} fontSize={u * 13} textAnchor="middle" className="ph-label" vectorEffect="non-scaling-stroke">{a.refMeters} m</text>
            </>
          )}
      {lightTool && (() => {
        const [b, tp, tip] = shadowOf(a, pa, fa).map(F);
        return (
          <g>
            <line x1={b[0]} y1={b[1]} x2={tp[0]} y2={tp[1]} stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            <line x1={b[0]} y1={b[1]} x2={tip[0]} y2={tip[1]} stroke={COLORS.shadow} strokeWidth={2} vectorEffect="non-scaling-stroke" />
            <line x1={tip[0]} y1={tip[1]} x2={tp[0]} y2={tp[1]} stroke={COLORS.sun} strokeWidth={1.5} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
          </g>
        );
      })()}
      {(() => {
        const [ox, oy] = F(a.origin);
        return (
          <g>
            <line x1={ox - u * 14} y1={oy} x2={ox + u * 14} y2={oy} stroke={COLORS.origin} strokeWidth={2} vectorEffect="non-scaling-stroke" />
            <line x1={ox} y1={oy - u * 14} x2={ox} y2={oy + u * 14} stroke={COLORS.origin} strokeWidth={2} vectorEffect="non-scaling-stroke" />
          </g>
        );
      })()}
    </>
  );

  // lente: la foto ingrandita attorno al punto trascinato, nell'angolo opposto del fotogramma
  let loupe: React.ReactNode = null;
  if (drag) {
    const W = widthPx;
    const H = W / fa;
    const [cx, cy] = F(handlePoint(a, drag, pa, fa));
    const px = ((cx + 1) / 2) * W;
    const py = ((cy * fa + 1) / 2) * H;
    const sx = pa >= fa ? pa / fa : 1;
    const sy = pa >= fa ? 1 / fa : 1 / pa;
    const Dw = sx * W;
    const Dh = sy * W;
    const left = (W - Dw) / 2;
    const top = (H - Dh) / 2;
    // nei fotogrammi piccoli la lente non supera metà altezza
    const L = Math.round(Math.min(LOUPE, H * 0.55));
    const w = L / ZOOM / (W / 2);
    loupe = (
      <div className="ph-loupe" style={{
        width: L, height: L,
        ...(px < W / 2 ? { right: 8 } : { left: 8 }),
        ...(py < H / 2 ? { bottom: 8 } : { top: 8 }),
        backgroundImage: `url(${photo.data})`,
        backgroundSize: `${Dw * ZOOM}px ${Dh * ZOOM}px`,
        backgroundPosition: `${L / 2 - (px - left) * ZOOM}px ${L / 2 - (py - top) * ZOOM}px`,
      }}>
        <svg viewBox={`${cx - w / 2} ${cy - w / 2} ${w} ${w}`}>
          {guides(unit / ZOOM)}
          <circle cx={cx} cy={cy} r={(unit / ZOOM) * 10} fill="none" stroke="#fff" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
    );
  }

  return (
    <>
      <img className="env-photo" src={photo.data} alt="" style={{ opacity: photo.opacity }} />
      {editing && (
        <svg ref={svg} className="photo-tool" viewBox={`-1 ${-1 / fa} 2 ${2 / fa}`} preserveAspectRatio="none"
          onPointerMove={onMove} onPointerUp={endDrag}>
          {guides(unit)}
          {lineIdx.flatMap(i => a.lines[i].map((p, j) => handle(`l${i}${j}` as HandleId, p, i < 2 ? COLORS.a : COLORS.b)))}
          {rectShown && a.rect.map((p, k) => handle(`k${k}` as HandleId, p, COLORS.rect))}
          {a.scaleKind === 'distance' && [handle('r0', a.ref[0], COLORS.ref), handle('r1', a.ref[1], COLORS.ref)]}
          {handle('o', a.origin, COLORS.origin)}
          {lightTool && shadowOf(a, pa, fa).map((p, i) => handle(`s${i}` as HandleId, p, ['#fff', COLORS.sun, COLORS.shadow][i]))}
        </svg>
      )}
      {editing && loupe}
    </>
  );
}

// ---------------------------------------------------------------------------
// Pannello
// ---------------------------------------------------------------------------

const ERRORS: Record<string, TKey> = {
  parallel: 'photo.err.parallel',
  notPerpendicular: 'photo.err.notPerpendicular',
  originAboveHorizon: 'photo.err.origin',
  refAboveHorizon: 'photo.err.ref',
  badScale: 'photo.err.scale',
  horizontalLine: 'photo.err.horizontal',
  rectAboveHorizon: 'photo.err.rectAbove',
  rectNoFocal: 'photo.err.rectNoFocal',
};

/** Cambia modalità; le linee ancora nella posizione di partenza passano a quella dell'altra modalità. */
function setMode(mode: PhotoAlign['mode']) {
  const s = store.getState();
  const p = s.photo;
  const a = p?.align;
  if (!p || !a || a.mode === mode) return;
  const pa = p.width / p.height;
  const fa = aspectValue(s.aspect);
  // linee ancora nella partenza dell'altra modalità (sulla foto intera o nella parte visibile)
  const other = mode === '1vp' ? '2vp' : '1vp';
  const raw = same(a.lines, other === '1vp' ? LINES_1VP : LINES_2VP);
  const fitted = pa > 0 && same(a.lines, startHandles(other, pa, fa).lines);
  patchAlign({ mode, ...(raw ? { lines: mode === '1vp' ? LINES_1VP : LINES_2VP } : fitted ? { lines: startHandles(mode, pa, fa).lines } : {}) });
}

/**
 * Campo numerico positivo. Si scrive liberamente (si può cancellare tutto, la virgola vale come punto);
 * `scale` mostra il valore in un'altra unità: 100 = centimetri per un valore salvato in metri.
 */
function MetersField({ label, value, onChange, step = 0.05, scale = 1, digits = 2 }: {
  label: string; value: number; onChange: (v: number) => void; step?: number; scale?: number; digits?: number;
}) {
  return (
    <label className="num wide-num">
      <span>{label}</span>
      <NumInput value={value * scale} step={step} min={step / 10} digits={digits} aria-label={label}
        onChange={v => { if (v > 0) onChange(Number((v / scale).toFixed(6))); }} />
    </label>
  );
}

export function PhotoPanel() {
  const photo = useApp(s => s.photo);
  const editing = useApp(s => s.photoEditing);
  const locked = useApp(s => s.lock.enabled);
  const aspect = useApp(s => s.aspect);
  const result = useMemo(() => photoMatchOf({ photo, aspect }), [photo, aspect]);
  const lightTool = useApp(s => s.photoLightTool);
  const light = useMemo(() => (lightTool ? lightMatchOf({ photo, aspect }) : null), [lightTool, photo, aspect]);
  const camera = useApp(s => s.camera);
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');
  const t = useT();

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setStatus('');
    try {
      const img = await readPhoto(file);
      setState(s => ({
        photo: {
          id: crypto.randomUUID(),
          fileName: file.name,
          ...img,
          show: true,
          opacity: s.photo?.opacity ?? 0.6,
          // stessa foto ricaricata (per esempio da un pacchetto): le linee restano dove erano
          align: s.photo && s.photo.fileName === file.name ? s.photo.align : DEFAULT_PHOTO_ALIGN,
        },
      }));
    } catch (err) {
      setStatus(t((err as Error).message === 'tooBig' ? 'photo.tooBig' : 'photo.badFile'));
    }
  };

  const patch = (p: Partial<EnvPhoto>) => setState(s => ({ photo: s.photo && { ...s.photo, ...p } }));
  const a = photo?.align;

  return (
    <>
      <input ref={input} type="file" accept="image/*" hidden aria-label={t('photo.load')}
        onChange={e => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
      <button className="wide" onClick={() => input.current?.click()}>{t(photo ? 'photo.reload' : 'photo.load')}</button>
      {status && <p className="note">{status}</p>}
      {!photo && <p className="note">{t('photo.note')}</p>}
      {photo && a && (
        <>
          <p className="note">{photo.fileName}{photo.width ? ` · ${photo.width}×${photo.height}` : ''}</p>
          {!photo.data && <p className="note warn">{t('photo.missing')}</p>}
          <label className="check">
            <input type="checkbox" checked={photo.show} onChange={e => patch({ show: e.target.checked })} />
            {t('photo.show')}
          </label>
          <label className="field">
            <span>{t('photo.opacity')} <output>{Math.round(photo.opacity * 100)}%</output></span>
            <input type="range" min={0.1} max={1} step={0.05} value={photo.opacity} onChange={e => patch({ opacity: Number(e.target.value) })} />
          </label>
          <button className={editing ? 'wide on' : 'wide'} disabled={!photo.data} onClick={() => setState({ photoEditing: !editing })}>
            {t(editing ? 'photo.alignClose' : 'photo.align')}
          </button>
          {editing && (
            <>
              <div className="seg">
                <button className={a.mode === '2vp' ? 'on' : ''} onClick={() => setMode('2vp')}>{t('photo.mode2')}</button>
                <button className={a.mode === '1vp' ? 'on' : ''} onClick={() => setMode('1vp')}>{t('photo.mode1')}</button>
              </div>
              <p className="note">{t(a.mode === '1vp' ? 'photo.howto1' : 'photo.howto')}</p>
              {a.mode === '1vp' && (
                <>
                  <div className="seg">
                    <button className={a.focalKind === 'rect' ? 'on' : ''} onClick={() => patchAlign({ focalKind: 'rect' })}>{t('photo.focalRect')}</button>
                    <button className={a.focalKind === 'manual' ? 'on' : ''} onClick={() => patchAlign({ focalKind: 'manual' })}>{t('photo.focalManual')}</button>
                  </div>
                  {a.focalKind === 'rect' ? (
                    <>
                      <MetersField label={t('photo.rectSide1')} value={a.rectSides[0]} scale={100} step={1} digits={1} onChange={v => patchAlign({ rectSides: [v, a.rectSides[1]] })} />
                      <MetersField label={t('photo.rectSide2')} value={a.rectSides[1]} scale={100} step={1} digits={1} onChange={v => patchAlign({ rectSides: [a.rectSides[0], v] })} />
                    </>
                  ) : <MetersField label={t('photo.focalMm')} value={a.focalMm} step={1} digits={1} onChange={v => patchAlign({ focalMm: v })} />}
                </>
              )}
              <div className="seg">
                <button className={a.scaleKind === 'distance' ? 'on' : ''} onClick={() => patchAlign({ scaleKind: 'distance' })}>{t('photo.scaleDistance')}</button>
                <button className={a.scaleKind === 'height' ? 'on' : ''} onClick={() => patchAlign({ scaleKind: 'height' })}>{t('photo.scaleHeight')}</button>
              </div>
              <MetersField label={t(a.scaleKind === 'distance' ? 'photo.refMeters' : 'photo.heightMeters')} value={a.scaleKind === 'distance' ? a.refMeters : a.height}
                {...(a.scaleKind === 'distance' ? { scale: 100, step: 1, digits: 1 } : {})}
                onChange={v => patchAlign(a.scaleKind === 'distance' ? { refMeters: v } : { height: v })} />
              {result && (result.ok ? (
                <p className="note">
                  {t('photo.result', { focal: result.focal.toFixed(0), height: camera.pos[1].toFixed(2), tilt: pitchDegrees(camera).toFixed(0) })}
                  {(result.focal < FOCAL_MIN || result.focal > FOCAL_MAX) && <><br />{t('photo.focalOut', { min: FOCAL_MIN, max: FOCAL_MAX })}</>}
                </p>
              ) : <p className="note warn">{t(ERRORS[result.error])}</p>)}
              {locked && <p className="note warn">{t('photo.locked')}</p>}
              <label className="check">
                <input type="checkbox" checked={lightTool} onChange={e => setState({ photoLightTool: e.target.checked })} />
                {t('photo.lightTool')}
              </label>
              {lightTool && (
                <>
                  <p className="note">{t('photo.lightHowto')}</p>
                  {light && (light.ok
                    ? <p className="note">{t('photo.lightResult', { az: light.light.azimuth.toFixed(0), el: light.light.elevation.toFixed(0), h: light.height.toFixed(2) })}</p>
                    : <p className="note warn">{t(`photo.lightErr.${light.error}` as TKey)}</p>)}
                </>
              )}
              <button className="wide" onClick={() => photo && patchAlign(startHandles(a.mode, photo.width / photo.height, aspectValue(aspect)))}>{t('photo.resetLines')}</button>
            </>
          )}
          <p className="note">{t('photo.onlyHere')}</p>
          <button className="wide danger" onClick={() => setState({ photo: null, photoEditing: false })}>{t('photo.remove')}</button>
        </>
      )}
    </>
  );
}
