import { DISCOUNT_MODES, discountAmount } from '../../lib/pricing.js';

/**
 * Haggle control for the dark cart panel. value = { mode: 'ugx' | 'pct' | 'final', value: '' }.
 * `base` is the amount the discount comes off, so we can show what it works out to.
 */
export default function DiscountInput({ value, onChange, base, label }) {
  const d = value || { mode: 'ugx', value: '' };
  const off = discountAmount(base, d);
  const set = (patch) => onChange({ ...d, ...patch });
  const clean = (t) => (d.mode === 'pct' ? t.replace(/[^\d.]/g, '').slice(0, 5) : t.replace(/\D/g, ''));
  return (
    <div className="space-y-1 rounded-xl bg-white/10 p-2">
      <div className="flex items-center justify-between text-xs font-bold"><span>{label}</span><span className="opacity-70">Now UGX {Math.round(base).toLocaleString()}</span></div>
      <div className="grid grid-cols-3 gap-1">
        {DISCOUNT_MODES.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={d.mode === k} onClick={() => set({ mode: k, value: '' })}
            className={`rounded-lg border border-white/30 p-1 text-xs font-bold ${d.mode === k ? 'bg-radi-orange' : ''}`}>{l}</button>))}
      </div>
      <input type="text" inputMode="decimal" aria-label={label}
        placeholder={d.mode === 'pct' ? 'e.g. 5' : d.mode === 'final' ? 'Price the buyer agreed to' : 'e.g. 2,000'}
        value={d.mode === 'pct' ? d.value : d.value ? Number(d.value).toLocaleString('en-US') : ''}
        onChange={(e) => set({ value: clean(e.target.value) })}
        className="w-full rounded-lg bg-white p-2 font-bold text-black" />
      {off > 0 && <p className="text-xs font-bold text-radi-orange">Takes off UGX {off.toLocaleString()}, buyer pays UGX {(Math.round(base) - off).toLocaleString()}</p>}
    </div>);
}
