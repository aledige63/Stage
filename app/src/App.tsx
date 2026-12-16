import { useEffect, useRef, useState } from 'react';
import { currentEngine, Engine, type DirSide } from './engine/Engine';
import { Panel, RightPanel } from './ui/Panel';
import { Timeline } from './ui/Timeline';
import { ProjectBar } from './ui/ProjectBar';
import { PhotoOverlay } from './ui/PhotoTool';
import { SceneMenu } from './ui/SceneMenu';
import { setState, useApp } from './store';
import { useT, type TKey } from './i18n';

const DIR_SIDES: DirSide[] = ['top', 'bottom', 'left', 'right', 'front', 'back'];

export default function App() {
  const shotArea = useRef<HTMLDivElement>(null);
  const shotFrame = useRef<HTMLDivElement>(null);
  const shotCanvas = useRef<HTMLCanvasElement>(null);
  const dirArea = useRef<HTMLDivElement>(null);
  const dirCanvas = useRef<HTMLCanvasElement>(null);
  const aspect = useApp(s => s.aspect);
  const thirds = useApp(s => s.thirds);
  const center = useApp(s => s.center);
  const safe = useApp(s => s.safe);
  const lightBg = useApp(s => s.style.bg === 'chiaro');
  const t = useT();
  const notice = useApp(s => s.notice);
  const faceEdit = useApp(s => s.faceEdit);
  const lang = useApp(s => s.lang);
  const [shown, setShown] = useState<string | null>(null);
  // l'avviso resta qualche secondo dopo l'ultima volta che è stato richiesto
  useEffect(() => {
    if (!notice) return;
    setShown(notice.key);
    const timer = setTimeout(() => { setShown(null); setState({ notice: null }); }, 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const engine = new Engine({
      shotArea: shotArea.current!,
      shotFrame: shotFrame.current!,
      shotCanvas: shotCanvas.current!,
      dirArea: dirArea.current!,
      dirCanvas: dirCanvas.current!,
    });
    return () => engine.dispose();
  }, []);

  return (
    <div className="app">
      <Panel />
      <div className="workspace">
        <ProjectBar />
        <main className="views">
          <section className="view">
            <header>{t('shot.title')} <span>{aspect}</span></header>
            <div className="shot-area" ref={shotArea} tabIndex={0}>
              <div className={lightBg ? 'shot-frame ov-dark' : 'shot-frame'} ref={shotFrame}>
                <canvas ref={shotCanvas} />
                <PhotoOverlay />
                {thirds && (
                  <div className="thirds"><i /><i /><i /><i /></div>
                )}
                {center && <div className="center-cross" />}
                {safe && (
                  <>
                    <div className="safe action"><span>{t('safe.action')}</span></div>
                    <div className="safe title"><span>{t('safe.title')}</span></div>
                  </>
                )}
              </div>
              {shown && <div className="notice" role="status">{t(shown as TKey)}</div>}
            </div>
            <footer className="hint">{t('shot.hint')}</footer>
          </section>
          <section className="view director">
            <header className="dir-head">
              {t('dir.title')}
              <span className="dir-sides" role="group" aria-label={t('dirview.label')}>
                {DIR_SIDES.map(side => (
                  <button key={side} title={t(`dirview.${side}.title` as TKey)} onClick={() => currentEngine?.viewFrom(side)}>
                    {t(`dirview.${side}` as TKey)}
                  </button>
                ))}
              </span>
            </header>
            <div className="dir-area" ref={dirArea}>
              <canvas ref={dirCanvas} />
              {faceEdit && (
                <div className="face-edit" role="status">
                  <strong>{t(faceEdit.kind === 'extrude' ? 'faceedit.extrude' : 'faceedit.move', {
                    v: faceEdit.typed !== null ? faceEdit.typed + '▏' : faceEdit.cm.toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: faceEdit.kind === 'move' ? 'exceptZero' : 'auto' }),
                  })}</strong>
                  <span>{t('faceedit.hint')}</span>
                </div>
              )}
            </div>
            <footer className="hint">{t('dir.hint')}</footer>
          </section>
        </main>
        <Timeline />
      </div>
      <RightPanel />
      <SceneMenu />
    </div>
  );
}
