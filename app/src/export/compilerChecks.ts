import { groupInfo, semanticState } from './semantic';
import type { AppState } from '../store';
import type { TKey } from '../i18n';
import { compilerFigures, guideLabelOf, guideNameOf, isNamedProp, roleOf, supportOf } from './prompt';
import { objectMoves } from '../engine/subjectMotion';

/**
 * Controlli sulle figure da associare nel Compiler (contratto v1 del pacchetto Stage → Compiler):
 * gli errori bloccheranno il pacchetto, gli avvisi no. Si controlla l'etichetta finale, quella che
 * compare nel testo e nel manifest (dopo la sostituzione delle virgolette doppie).
 */
export interface CompilerIssue {
  level: 'error' | 'warning';
  key: TKey;
  params?: Record<string, string | number>;
}

/** Lunghezza massima dell'etichetta di una figura. */
export const LABEL_MAX = 200;
/** Durata minima di un cut nel Compiler. */
export const CUT_MIN_SECONDS = 4;

const norm = (x: string) => x.trim().toLowerCase();

export function compilerChecks(s: AppState): CompilerIssue[] {
  s = semanticState(s);
  const issues: CompilerIssue[] = [];
  const figures = compilerFigures(s);
  const labels = figures.map(o => ({ o, label: guideLabelOf(s, o) }));
  for (const { o, label } of labels) {
    const name = o.label?.trim() || o.name;
    if (!label.trim()) issues.push({ level: 'error', key: 'check.labelEmpty', params: { name } });
    if (/[\r\n]/.test(label)) issues.push({ level: 'error', key: 'check.labelLines', params: { name } });
    if (/[<>{}]/.test(label)) issues.push({ level: 'error', key: 'check.labelChars', params: { name } });
    if (label.length > LABEL_MAX) issues.push({ level: 'error', key: 'check.labelLong', params: { name, max: LABEL_MAX } });
  }
  // etichette uguali (senza maiuscole e spazi esterni): A"B e A'B diventano la stessa
  const seen = new Map<string, string>();
  const dup = new Set<string>();
  for (const { label } of labels) {
    const k = norm(label);
    if (seen.has(k)) dup.add(label.replace(/\r?\n/g, ' '));
    else seen.set(k, label);
  }
  for (const label of dup) issues.push({ level: 'error', key: 'check.labelDup', params: { label } });
  // stessa sagoma e stesso colore con nomi diversi: i nomi non si vedono nel video
  // (se due etichette sono già uguali c'è l'errore, l'avviso non serve)
  const groups = new Map<string, string[]>();
  for (const { o, label } of labels) {
    const g = norm(guideNameOf(s, o));
    groups.set(g, [...(groups.get(g) ?? []), norm(label)]);
  }
  for (const [g, ls] of groups) {
    if (ls.length > 1 && new Set(ls).size === ls.length) issues.push({ level: 'warning', key: 'check.sameLook', params: { shape: g.replace(/^the /, '') } });
  }
  // forme semplici "oggetto di scena" senza nome: non si sa cosa rappresentano (gli oggetti importati da
  // Blender no: senza nome sono la planimetria della scena)
  const unnamed = s.objects.filter(o => !o.hidden && o.kind !== 'importato' && roleOf(o) === 'prop' && !o.label?.trim());
  if (unnamed.length) issues.push({ level: 'warning', key: 'check.unnamedProps', params: { n: unnamed.length, names: unnamed.map(o => o.name).join(', ') } });
  // oggetti di scena che si muovono: nel contratto v1 il Compiler trasferisce solo camera e figure associate
  const props = s.objects.filter(o => !o.hidden && isNamedProp(o));
  // gruppo con nome con un pezzo che si muove: il gruppo si descrive com'è all'inizio
  const movingGroups = props.filter(o => groupInfo(o)?.parts.some(objectMoves));
  if (movingGroups.length) issues.push({ level: 'warning', key: 'check.groupMoves', params: { names: movingGroups.map(o => o.label!.trim()).join(', ') } });
  const movingProps = props.filter(objectMoves);
  if (movingProps.length) issues.push({ level: 'warning', key: 'check.propMoves', params: { names: movingProps.map(o => o.label!.trim()).join(', ') } });
  // due oggetti di scena con lo stesso nome: nel testo si distinguono solo per la sagoma
  const twins = [...new Set(props.map(o => norm(o.label!)).filter((n, i, a) => a.indexOf(n) !== i))];
  if (twins.length) issues.push({ level: 'warning', key: 'check.propTwins', params: { names: twins.join(', ') } });
  // manichino seduto/sdraiato su un blocco che il prompt esclude: la seduta sparirebbe dalla scena
  for (const o of figures) {
    const sup = supportOf(s, o);
    if (sup && !isNamedProp(sup) && roleOf(sup) !== 'subject') issues.push({ level: 'warning', key: 'check.supportBlock', params: { name: o.label?.trim() || o.name, block: sup.label?.trim() || sup.name } });
  }
  if (s.duration < CUT_MIN_SECONDS) issues.push({ level: 'warning', key: 'check.short', params: { d: s.duration, min: CUT_MIN_SECONDS } });
  return issues;
}
