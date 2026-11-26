import { useState } from 'react';

/** Testo scritto → numero: accetta anche la virgola; vuoto, "-" o "1e" non sono numeri. */
export function parseNum(text: string): number | null {
  const s = text.trim().replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

/**
 * Campo numerico che lascia scrivere liberamente: mentre è attivo mostra il testo digitato
 * (anche vuoto o solo "-") e manda il valore solo quando è un numero. Un `<input type="number">`
 * controllato invece rimetteva subito 0 appena il campo si svuotava, e "-90" non si poteva scrivere.
 * ↑/↓ cambiano di un passo (Shift = un decimo), Invio conferma.
 */
export function NumInput({ value, onChange, step = 1, min, max, digits = 3, className, ...rest }: {
  value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; digits?: number;
  className?: string; 'aria-label'?: string; title?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const round = (v: number) => Number(v.toFixed(digits)) + 0;
  return (
    <input type="text" inputMode="decimal" spellCheck={false} autoComplete="off" {...rest}
      className={className ? `numinput ${className}` : 'numinput'}
      value={draft ?? String(round(value))}
      onChange={e => {
        setDraft(e.target.value);
        const v = parseNum(e.target.value);
        if (v !== null) onChange(clamp(v));
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={e => {
        if (e.key === 'Enter') { setDraft(null); e.currentTarget.blur(); return; }
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const d = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 0.1 : 1);
        setDraft(null);
        onChange(clamp(round(value + d)));
      }}
    />
  );
}
