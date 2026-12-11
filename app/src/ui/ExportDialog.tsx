import { useRef, useState, type ReactNode } from 'react';
import { setState, store, useApp } from '../store';
import { pause } from '../timeline';
import { exportSize, exportStill, exportVideo, stillFrame, videoSupported, type Resolution, type StillKind } from '../export/video';
import { DEFAULT_TOKENS, generateCompilerPrompt, generatePicturePrompt, generatePrompt, generateRef2vaPrompt } from '../export/prompt';
import { pickSaveTarget, sanitizeFileName } from '../export/files';
import { compilerChecks } from '../export/compilerChecks';
import { exportPackage, packageBlockers, type PackageParts } from '../export/package';
import { composeDescription, generateSceneDescription } from '../export/sceneDescription';
import { useT, type TKey } from '../i18n';
import { SubjectPicker } from './Panel';

function readTokens(): typeof DEFAULT_TOKENS {
  try {
    return { ...DEFAULT_TOKENS, ...JSON.parse(localStorage.getItem('stage:tokens') ?? '{}') };
  } catch {
    return DEFAULT_TOKENS;
  }
}

/** Controlli sulle figure per il Compiler: gli errori bloccheranno il pacchetto, gli avvisi no. */
function CompilerChecks() {
  const t = useT();
  // si ricalcola quando cambiano oggetti, stile o durata
  useApp(s => s.objects);
  useApp(s => s.style);
  useApp(s => s.duration);
  const issues = compilerChecks(store.getState());
  if (!issues.length) return null;
  const blocking = issues.some(i => i.level === 'error');
  return (
    <div className="checks" role="status" aria-label={t('check.title')}>
      {issues.map((i, n) => <p key={n} className={i.level === 'error' ? 'check-error' : 'warn'}>{t(i.key, i.params)}</p>)}
      {blocking && <p className="muted">{t('check.blocking')}</p>}
    </div>
  );
}

/** Testo del prompt modificabile, con copia, salvataggio e rigenerazione. */
function PromptBox({ title, note, make, fileName, rows, setStatus, children, collapsed, counter, onText }: {
  title: TKey; note: TKey; make: () => string; fileName: string; rows: number; collapsed?: boolean;
  /** mostra il numero di caratteri */
  counter?: boolean;
  setStatus: (s: string) => void; children?: ReactNode;
  /** riceve il testo attuale e quello generato da cui parte (per sapere se è stato modificato a mano) */
  onText?: (text: string, generatedFrom: string) => void;
}) {
  const t = useT();
  const [generated, setGenerated] = useState(make);
  const [text, setTextState] = useState(generated);
  const setText = (v: string, from = generated) => {
    setTextState(v);
    onText?.(v, from);
  };
  const regen = () => {
    const g = make();
    setGenerated(g);
    setText(g, g);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(t('ex.copied'));
    } catch {
      setStatus(t('ex.copyFail'));
    }
  };

  const save = async () => {
    const target = await pickSaveTarget(fileName, t('file.text'), 'text/plain', '.txt');
    if (!target) return;
    await target.write(new Blob([text], { type: 'text/plain' }));
    setStatus(t('ex.promptSaved'));
  };

  const body = (
    <>
      <p className="muted">{t(note)}</p>
      {children}
      <textarea value={text} onChange={e => setText(e.target.value)} rows={rows} spellCheck={false} aria-label={t(title)} />
      {counter && <p className="muted">{t('ex.chars', { n: text.length.toLocaleString() })}</p>}
      <div className="row">
        <button onClick={copy}>{t('ex.copy')}</button>
        <button onClick={save}>{t('ex.saveTxt')}</button>
        <span className="spacer" />
        <button onClick={regen} title={t('ex.regenTitle')}>{t('ex.regen')}</button>
      </div>
    </>
  );
  // richiuso: un esempio da aprire solo se serve
  return collapsed ? (
    <section>
      <details>
        <summary><h3>{t(title)}</h3></summary>
        {body}
      </details>
    </section>
  ) : (
    <section>
      <h3>{t(title)}</h3>
      {body}
    </section>
  );
}

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const aspect = useApp(s => s.aspect);
  const res = useApp(s => s.exportRes);
  const silentAudio = useApp(s => s.exportAudio);
  const duration = useApp(s => s.duration);
  const fps = useApp(s => s.fps);
  const keyCount = useApp(s => s.keyframes.length);
  const projectName = useApp(s => s.projectName);
  const t = useT();

  const [tokens, setTokens] = useState(readTokens);
  const [ref2vaKey, setRef2vaKey] = useState(0);
  const [stillKind, setStillKind] = useState<StillKind>('initial');
  const [parts, setParts] = useState<PackageParts>({ video: true, opening: true, closing: true, project: true, description: false });
  // testo Compiler come appare nel riquadro (null = non toccato: il pacchetto lo rigenera)
  const compilerText = useRef<{ text: string; generatedFrom: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [status, setStatus] = useState('');
  const abort = useRef<AbortController | null>(null);

  const [w, h] = exportSize(aspect, res);
  const baseName = `${sanitizeFileName(projectName)}_${aspect.replace(':', 'x')}_${res}p_${duration}s`;
  const busy = progress !== null;

  const runExport = async () => {
    pause();
    const target = await pickSaveTarget(baseName + '.mp4', t('file.video'), 'video/mp4', '.mp4');
    if (!target) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setProgress(0);
    setStatus(t('ex.rendering', { w, h }));
    try {
      const blob = await exportVideo({ res, silentAudio, signal: ctrl.signal, onProgress: setProgress });
      await target.write(blob);
      setStatus(t('ex.saved', { name: baseName + '.mp4', mb: (blob.size / 1e6).toFixed(1) }));
    } catch (e) {
      const err = e as Error;
      setStatus(err.name === 'AbortError' ? t('ex.cancelled') : t('ex.error', { msg: err.message }));
    } finally {
      setProgress(null);
      abort.current = null;
    }
  };

  // immagine guida: sempre un fotogramma del video guida (stesso tempo, stessa camera, stesso tremolio)
  const saveStill = async (kind: StillKind) => {
    pause();
    setStillKind(kind);
    const f = stillFrame(store.getState(), kind);
    const name = `${baseName}_${kind === 'frame' ? `frame${String(f.index).padStart(4, '0')}` : kind}.png`;
    const target = await pickSaveTarget(name, t('file.image'), 'image/png', '.png');
    if (!target) return;
    try {
      const out = await exportStill(res, kind);
      await target.write(out.blob);
      setStatus(t('ex.stillSaved', { name, frame: out.index, s: out.videoTime.toFixed(3) }));
    } catch (e) {
      setStatus(t('ex.error', { msg: (e as Error).message }));
    }
  };

  const runPackage = async () => {
    pause();
    const st = store.getState();
    const vt = compilerText.current ?? undefined;
    const blockers = packageBlockers(st, parts, vt);
    if (blockers.length) {
      setStatus(blockers.join(' '));
      return;
    }
    const name = `${baseName}.stage-compiler.zip`;
    const target = await pickSaveTarget(name, t('file.zip'), 'application/zip', '.zip');
    if (!target) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setProgress(0);
    setStatus(t('pkg.building'));
    try {
      const { blob } = await exportPackage({ res, silentAudio, parts, videoText: vt, signal: ctrl.signal, onProgress: setProgress });
      await target.write(blob);
      setStatus(t('pkg.saved', { name, mb: (blob.size / 1e6).toFixed(1) }));
    } catch (e) {
      const err = e as Error;
      setStatus(err.name === 'AbortError' ? t('ex.cancelled') : t('ex.error', { msg: err.message }));
    } finally {
      setProgress(null);
      abort.current = null;
    }
  };

  const setToken = (key: keyof typeof DEFAULT_TOKENS, value: string) => {
    const next = { ...tokens, [key]: value };
    setTokens(next);
    try {
      localStorage.setItem('stage:tokens', JSON.stringify(next));
    } catch {
      // preferenza non salvabile
    }
  };

  return (
    <div className="modal-backdrop" onPointerDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal" role="dialog" aria-label={t('ex.title')}>
        <header>
          <h2>{t('ex.title')}</h2>
          <button onClick={onClose} disabled={busy} aria-label={t('ex.close')}>✕</button>
        </header>

        <section>
          <h3>{t('ex.video')}</h3>
          <div className="row">
            <div className="seg">
              {([720, 1080] as Resolution[]).map(r => (
                <button key={r} className={r === res ? 'on' : ''} disabled={busy} onClick={() => setState({ exportRes: r })}>{r}p</button>
              ))}
            </div>
            <span className="muted">{w}×{h} · {aspect} · {fps} fps · {duration} s · {Math.round(duration * fps)} {t('ex.frames')}</span>
          </div>
          <SubjectPicker disabled={busy} />
          <label className="check">
            <input type="checkbox" checked={silentAudio} disabled={busy} onChange={e => setState({ exportAudio: e.target.checked })} />
            {t('ex.audio')}
          </label>
          {keyCount < 2 && <p className="warn">{keyCount === 0 ? t('ex.noKeys') : t('ex.oneKey')}</p>}
          {!videoSupported() && <p className="warn">{t('ex.noVideo')}</p>}
          <div className="row">
            {busy ? (
              <>
                <div className="progress"><div style={{ width: `${(progress ?? 0) * 100}%` }} /></div>
                <button onClick={() => abort.current?.abort()}>{t('ex.cancel')}</button>
              </>
            ) : (
              <button className="primary" disabled={!videoSupported()} onClick={runExport}>{t('ex.exportMp4')}</button>
            )}
          </div>
        </section>

        <section>
          <h3>{t('ex.stills')}</h3>
          <p className="muted">{t('ex.stillsNote')}</p>
          <div className="row">
            {(['initial', 'final', 'frame'] as StillKind[]).map(k => (
              <button key={k} disabled={busy} onClick={() => saveStill(k)}>{t(`ex.still.${k}`)}</button>
            ))}
          </div>
        </section>

        <PromptBox title="ex.prompt" note="ex.promptNote" rows={9} fileName={baseName + '.txt'}
          make={() => generatePrompt(store.getState())} setStatus={setStatus} />
        <PromptBox title="ex.compiler" note="ex.compilerNote" rows={12} fileName={baseName + '_compiler.txt'}
          make={() => generateCompilerPrompt(store.getState())} setStatus={setStatus} counter
          onText={(text, generatedFrom) => { compilerText.current = { text, generatedFrom }; }}>
          <CompilerChecks />
        </PromptBox>
        {/* testo dell'ultima immagine scelta (la chiave lo ricrea) */}
        <PromptBox key={`pic-${stillKind}`} title="ex.picture" note="ex.pictureNote" rows={8} fileName={`${baseName}_${stillKind}_picture.txt`}
          make={() => { const st = store.getState(); return generatePicturePrompt(st, stillKind, stillFrame(st, stillKind).sceneTime); }} setStatus={setStatus} counter>
          <div className="seg">
            {(['initial', 'final', 'frame'] as StillKind[]).map(k => (
              <button key={k} className={k === stillKind ? 'on' : ''} onClick={() => setStillKind(k)}>{t(`ex.still.${k}`)}</button>
            ))}
          </div>
        </PromptBox>
        {/* anteprima della descrizione autonoma (nel pacchetto entra quella generata, non questa copia) */}
        <PromptBox collapsed title="ex.sceneDesc" note="ex.sceneDescNote" rows={10} fileName={baseName + '_scene_action.txt'}
          make={() => { const st = store.getState(); const d = generateSceneDescription(st); return `${composeDescription(st, d)}\n\n[${d.completeness}${d.limitations.length ? `: ${d.limitations.map(l => l.text_en).join(' ')}` : ''}]`; }}
          setStatus={setStatus} counter />
        {/* la chiave ricrea il testo quando cambiano i segnaposto */}
        <PromptBox key={ref2vaKey} collapsed title="ex.ref2va" note="ex.ref2vaNote" rows={12} fileName={baseName + '_ref2va.txt'}
          make={() => generateRef2vaPrompt(store.getState(), tokens)} setStatus={setStatus}>
          <div className="row tokens">
            <label>{t('ex.tokenSubject')} <input value={tokens.subject} onChange={e => setToken('subject', e.target.value)} onBlur={() => setRef2vaKey(k => k + 1)} /></label>
            <label>{t('ex.tokenVideo')} <input value={tokens.video} onChange={e => setToken('video', e.target.value)} onBlur={() => setRef2vaKey(k => k + 1)} /></label>
          </div>
        </PromptBox>

        <section>
          <h3>{t('pkg.title')}</h3>
          <p className="muted">{t('pkg.note')}</p>
          <div className="row">
            {(['video', 'opening', 'closing', 'project', 'description'] as (keyof PackageParts)[]).map(k => (
              <label key={k} className="check">
                <input type="checkbox" checked={parts[k]} disabled={busy} onChange={e => setParts({ ...parts, [k]: e.target.checked })} />
                {t(`pkg.part.${k}`)}
              </label>
            ))}
          </div>
          <div className="row">
            <button className="primary" disabled={busy || (parts.video && !videoSupported())} onClick={runPackage}>{t('pkg.export')}</button>
          </div>
        </section>

        <p className="status">{status}</p>
      </div>
    </div>
  );
}
