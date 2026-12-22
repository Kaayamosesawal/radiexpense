import { useState } from 'react';

const MIN = 0.25;
const PRESETS = [0.25, 0.5, 0.75, 1];
const WHOLE_PRESETS = [1, 2, 5, 10];   // boxes, sacks and packets are counted whole; loose pieces use the base unit

const round = (n) => Math.round(n * 100) / 100;

// Up to 1, +/- move by 0.25. Above 1, they move by 1.
const increase = (q) => round(q < 1 ? Math.min(q + 0.25, 1) : q + 1);
const decrease = (q) => round(Math.max(q > 1 ? q - 1 : q - 0.25, MIN));

// Accepts "2", "1.5", ".75" or "0,5". Returns null if not a valid quantity.
function parse(text, whole) {
  const n = Number(text.trim().replace(',', '.'));
  if (!Number.isFinite(n) || n >= 10000) return null;
  if (whole) return Number.isInteger(n) && n >= 1 ? n : null;
  return round(n) >= MIN ? round(n) : null;
}

/**
 * `units` = names of the units this item sells in, base unit first (e.g. ['pc', 'box', 'sack']).
 * With more than one, a unit dropdown shows next to the quantity. Any unit except the first is counted in whole numbers.
 */
export default function QuantityInput({ value, onChange, units = [], unit, onUnitChange }) {
  // null means "not typing", so the box shows the cart value
  const [draft, setDraft] = useState(null);
  const whole = units.length > 1 && unit !== units[0];
  const min = whole ? 1 : MIN;
  const presets = whole ? WHOLE_PRESETS : PRESETS;

  const set = (q) => {
    setDraft(null);
    onChange(q);
  };

  // Applied on leaving the box, so a barcode scanned into it can't become a quantity
  const commit = () => {
    const n = draft === null ? null : parse(draft, whole);
    if (n !== null) onChange(n);
    setDraft(null);
  };

  const up = (q) => (whole ? q + 1 : increase(q));
  const down = (q) => (whole ? Math.max(q - 1, 1) : decrease(q));
  const button = 'h-9 min-w-9 rounded border border-white/30 px-2 text-sm disabled:opacity-40';

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <button type="button" className={button} aria-label="Decrease quantity"
          disabled={value <= min} onClick={() => set(down(value))}>−</button>
        <input
          type="text"
          inputMode={whole ? 'numeric' : 'decimal'}
          aria-label="Quantity"
          className="h-9 w-16 rounded border border-white/30 bg-transparent text-center text-sm"
          value={draft ?? String(value)}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <button type="button" className={button} aria-label="Increase quantity"
          onClick={() => set(up(value))}>+</button>
        {units.length > 1 && onUnitChange && (
          <select aria-label="Unit" value={unit} onChange={(e) => onUnitChange(e.target.value)}
            className="h-9 rounded border border-white/30 bg-transparent px-1 text-sm font-bold">
            {units.map((u) => <option key={u} value={u} className="text-black">{u}</option>)}
          </select>)}
      </div>
      <div className="flex gap-1">
        {presets.map((p) => (
          <button key={p} type="button" aria-pressed={value === p}
            className={`${button} ${value === p ? 'bg-radi-orange font-semibold' : ''}`}
            onClick={() => set(p)}>{p}</button>
        ))}
      </div>
    </div>
  );
}
