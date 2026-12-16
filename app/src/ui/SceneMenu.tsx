import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addObject, colorCss, isGroupSel, setState, store, useApp, type AddableKind, type SceneObject, type Vec3 } from '../store';
import { canExtrude, extrudeObject, moveObject } from '../timeline';
import {
  deleteSelection, duplicateSelection, groupSelection, leaveGroup, selectGroupOf, selectionIds, ungroup, updateMembers,
} from '../groups';
import { objectLabel, useT, type TKey } from '../i18n';

// Menu del clic destro sulla scena (vista regia ed elenco degli oggetti): le funzioni del gizmo, di
// estrusione, duplica, gruppi, visibilità, ombra ed elimina; nel vuoto, aggiungi un oggetto in quel punto.

const ADDABLE: AddableKind[] = ['manichino', 'cubo', 'sfera', 'cilindro', 'pannello'];

export function SceneMenu() {
  const target = useApp(s => s.sceneMenu);
  const close = useCallback(() => setState({ sceneMenu: null }), []);
  return target ? <SceneMenuBody key={`${target.x},${target.y},${target.objectId ?? ''}`} onClose={close} /> : null;
}

function SceneMenuBody({ onClose }: { onClose: () => void }) {
  const target = useApp(s => s.sceneMenu)!;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: target.x, top: target.y });
  const t = useT();
  const gizmo = useApp(s => s.gizmo);
  const selectedId = useApp(s => s.selectedId);
  const objects = useApp(s => s.objects);
  const groups = useApp(s => s.groups);
  const sel = useApp(s => selectionIds(s).join(',')).split(',').filter(Boolean);

  // il menu resta dentro la finestra
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const top = target.y + r.height > innerHeight - 8 ? Math.max(8, target.y - r.height) : target.y;
    setPos({ left: Math.max(8, Math.min(target.x, innerWidth - r.width - 8)), top });
    el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [target]);

  useEffect(() => {
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    addEventListener('pointerdown', away, true);
    addEventListener('keydown', key, true);
    addEventListener('resize', onClose);
    addEventListener('blur', onClose);
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('keydown', key, true);
      removeEventListener('resize', onClose);
      removeEventListener('blur', onClose);
    };
  }, [onClose]);

  const run = (fn: () => void) => () => { fn(); onClose(); };
  const item = (label: string, fn: () => void, opts: { on?: boolean; disabled?: boolean; danger?: boolean; keys?: string } = {}) => (
    <button key={label} role="menuitem" className={`${opts.on ? 'on' : ''} ${opts.danger ? 'danger' : ''}`} disabled={opts.disabled} onClick={run(fn)}>
      <span className="km-check">{opts.on ? '✓' : ''}</span>{label}{opts.keys && <small>{opts.keys}</small>}
    </button>
  );

  // --- nel vuoto: aggiungi un oggetto nel punto del pavimento cliccato
  if (!target.objectId) {
    const add = (k: AddableKind) => {
      addObject(k);
      const s = store.getState();
      const o = s.objects.find(x => x.id === s.selectedId);
      if (o && target.floor) moveObject(o.id, { pos: [target.floor[0], o.pos[1], target.floor[2]] as Vec3 });
    };
    return (
      <div ref={ref} className="key-menu" role="menu" style={{ left: pos.left, top: pos.top }} onContextMenu={e => e.preventDefault()}>
        <div className="km-head">{t(target.floor ? 'sm.addHere' : 'sm.add')}</div>
        {ADDABLE.map(k => item(t(`kind.${k}` as TKey), () => add(k)))}
      </div>
    );
  }

  const group = isGroupSel(selectedId) ? groups.find(g => g.id === selectedId) : undefined;
  const picked = objects.filter(o => sel.includes(o.id));
  const single = !group && picked.length === 1 ? picked[0] : undefined;
  const memberOf = single?.groupId ? groups.find(g => g.id === single.groupId) : undefined;
  const clicked = objects.find(o => o.id === target.objectId);
  const several = picked.length > 1;
  const canScale = !several && !!single && single.kind !== 'manichino';
  const hidden = picked.length > 0 && picked.every(o => o.hidden);
  const shadow = picked.every(o => !o.noShadow);
  // un solo passo di Annulla per tutti gli oggetti selezionati
  const patchPicked = (p: Partial<SceneObject>) => (group ? updateMembers(group.id, p)
    : setState(s => ({ objects: s.objects.map(o => (sel.includes(o.id) ? { ...o, ...p } : o)) })));
  const title = group ? group.name : single ? objectLabel(single) : t('sm.many', { n: picked.length });

  return (
    <div ref={ref} className="key-menu" role="menu" style={{ left: pos.left, top: pos.top }} onContextMenu={e => e.preventDefault()}>
      <div className="km-head">
        {single && <i className="obj-dot" style={{ background: colorCss(single) }} />}
        {group ? '▾ ' : ''}{title}
      </div>
      {item(t('gizmo.translate'), () => setState({ gizmo: 'translate' }), { on: gizmo === 'translate' || (!canScale && gizmo === 'scale'), keys: 'M' })}
      {item(t('gizmo.rotate'), () => setState({ gizmo: 'rotate' }), { on: gizmo === 'rotate', keys: 'R' })}
      {item(t('gizmo.scale'), () => setState({ gizmo: 'scale' }), { on: canScale && gizmo === 'scale', disabled: !canScale, keys: 'S' })}
      {target.face && canExtrude(clicked) && (
        <>
          <hr />
          {item(t('sm.extrude'), () => extrudeObject(clicked.id, target.face!, false, target.cell), { keys: 'E' })}
          {item(t('sm.extrudeApart'), () => extrudeObject(clicked.id, target.face!, true, target.cell), { keys: 'Ctrl+E' })}
        </>
      )}
      <hr />
      {item(t('sm.duplicate'), () => duplicateSelection(), { disabled: picked.every(o => o.kind === 'importato'), keys: 'Ctrl+D' })}
      {several && !group && item(t('sm.group'), () => groupSelection(), { keys: 'Ctrl+G' })}
      {group && item(t('sm.ungroup'), () => ungroup(group.id), { keys: 'Ctrl+Shift+G' })}
      {memberOf && single && item(t('group.selectGroup'), () => selectGroupOf(single.id))}
      {memberOf && single && item(t('group.leave'), () => leaveGroup(single.id))}
      <hr />
      {item(t(hidden ? 'obj.show' : 'obj.hide'), () => patchPicked({ hidden: hidden ? undefined : true }))}
      {item(t('obj.shadow'), () => patchPicked({ noShadow: shadow ? true : undefined }), { on: shadow })}
      <hr />
      {item(t(group ? 'group.delete' : several ? 'sm.deleteMany' : 'obj.delete'), () => deleteSelection(), { danger: true })}
    </div>
  );
}
