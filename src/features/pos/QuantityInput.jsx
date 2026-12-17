import { useState } from 'react';

const MIN = 0.25;
const PRESETS = [0.25, 0.5, 0.75, 1];

const round = (n) => Math.round(n * 100) / 100;

// Up to 1, +/- move by 0.25. Above 1, they move by 1.
const increase = (q) => round(q < 1 ? Math.min(q + 0.25, 1) : q + 1);
const decrease = (q) => round(Math.max(q > 1 ? q - 1 : q - 0.25, MIN));

// Accepts "2", "1.5", ".75" or "0,5". Returns null if not a valid quantity.
function parse(text) {
  const n = Number(text.trim().replace(',', '.'));
  return Number.isFinite(n) && round(n) >= MIN && n < 10000 ? round(n) : null;
}

export default function QuantityInput({ value, onChange }) {
  // null means "not typing", so the box shows the cart value
  const [draft, setDraft] = useState(null);

  const set = (q) => {
    setDraft(null);
    onChange(q);
  };

  // Applied on leaving the box, so a barcode scanned into it can't become a quantity
  const commit = () => {
    const n = draft === null ? null : parse(draft);
    if (n !== null) onChange(n);
    setDraft(null);
  };

  const button = 'h-9 min-w-9 rounded border border-white/30 px-2 text-sm disabled:opacity-40';

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <button type="button" className={button} aria-label="Decrease quantity"
          disabled={value <= MIN} onClick={() => set(decrease(value))}>−</button>
        <input
          type="text"
          inputMode="decimal"
          aria-label="Quantity"
          className="h-9 w-16 rounded border border-white/30 bg-transparent text-center text-sm"
          value={draft ?? String(value)}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <button type="button" className={button} aria-label="Increase quantity"
          onClick={() => set(increase(value))}>+</button>
      </div>
      <div className="flex gap-1">
        {PRESETS.map((p) => (
          <button key={p} type="button" aria-pressed={value === p}
            className={`${button} ${value === p ? 'bg-radi-orange font-semibold' : ''}`}
            onClick={() => set(p)}>{p}</button>
        ))}
      </div>
    </div>
  );
}