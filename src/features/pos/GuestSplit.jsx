import { METHODS } from './receipt.js';

export default function GuestSplit({ rows, totals, value, onChange }) {
  const { n, shares, methods } = value;
  const guests = Array.from({ length: n }, (_, i) => i);
  const tap = (r, i) => {
    const next = guests.map((g) => shares[r.l.key]?.[g] || 0);
    next[i] = next[i] >= Math.max(1, Math.floor(r.l.qty)) ? 0 : next[i] + 1;
    onChange({ ...value, shares: { ...shares, [r.l.key]: next } });
  };
  const resize = (d) => onChange({ ...value, n: Math.min(12, Math.max(2, n + d)), shares: d < 0 ? {} : shares });
  const btn = 'rounded-lg border border-white/30 px-2 py-1 text-xs font-bold';
  return (
    <div className="mb-3 space-y-2 text-sm">
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Fewer guests" onClick={() => resize(-1)} className={btn}>−</button>
        <b>{n} guests</b>
        <button type="button" aria-label="More guests" onClick={() => resize(1)} className={btn}>+</button>
        <button type="button" onClick={() => onChange({ ...value, shares: {} })} className="ml-auto text-xs underline">Split equally</button>
      </div>
      <p className="text-xs opacity-70">Tap who had each item. Tap again for more shares. Untouched items are shared by everyone.</p>
      {rows.map((r) => (
        <div key={r.l.key}>
          <p>{r.l.name} · {r.gross.toLocaleString()}</p>
          <div className="flex flex-wrap gap-1">{guests.map((i) => {
            const c = shares[r.l.key]?.[i] || 0;
            return <button key={i} type="button" aria-pressed={c > 0} onClick={() => tap(r, i)} className={`${btn} ${c ? 'bg-radi-orange' : ''}`}>G{i + 1}{c > 1 ? ` ×${c}` : ''}</button>;
          })}</div>
        </div>))}
      {guests.map((i) => (
        <div key={i} className="flex items-center justify-between gap-2">
          <span>Guest {i + 1}</span>
          <select aria-label={`Guest ${i + 1} payment method`} value={methods[i] || 'cash'} onChange={(e) => onChange({ ...value, methods: { ...methods, [i]: e.target.value } })} className="rounded-xl bg-white/10 p-1">
            {Object.entries(METHODS).map(([v, l]) => <option key={v} value={v} className="text-black">{l}</option>)}</select>
          <b>UGX {totals[i].toLocaleString()}</b>
        </div>))}
    </div>);
}
