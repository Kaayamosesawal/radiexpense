import { useState } from 'react';
import { adjustStock } from '../../lib/queued.js';
import { formatStock } from '../../lib/pricing.js';
import { Alert, btn, inputCls } from '../../components/ui.jsx';

const REASONS = ['Damaged', 'Expired', 'Stolen', 'Internal use'];

// Stocktake and write-offs for the main branch. Bundles hold no stock of their own.
export default function StockCount({ biz, products, stock }) {
  const [counts, setCounts] = useState({}); const [cat, setCat] = useState(''); const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [off, setOff] = useState({ id: '', qty: '', reason: REASONS[0] }); const [note, setNote] = useState({ kind: 'success', text: '' });
  const onHand = new Map(stock.filter((s) => s.branchId === (biz.branchId || 'main')).map((s) => [s.productId, s.qty]));
  const items = products.filter((p) => !p.components?.length).sort((a, b) => a.name.localeCompare(b.name));
  const categories = [...new Set(items.map((p) => p.category).filter(Boolean))].sort();
  const diff = (p) => Math.round((Number(counts[p.id]) - (onHand.get(p.id) || 0)) * 1000) / 1000;
  const changed = items.filter((p) => (counts[p.id] ?? '') !== '' && Number(counts[p.id]) >= 0 && diff(p) !== 0);
  if (!biz.can('adjust')) return <p className="p-4 text-sm font-bold">Your role can’t adjust stock.</p>;

  // each scan of an item adds one to its count
  const scan = (e) => {
    if (e.key !== 'Enter') return;
    const p = items.find((x) => code.trim() && (x.barcode === code.trim() || x.sku === code.trim()));
    if (p) setCounts((c) => ({ ...c, [p.id]: String((Number(c[p.id]) || 0) + 1) }));
    setNote(p ? { kind: 'success', text: `Counted 1 ${p.name}` } : { kind: 'error', text: 'No item with that code.' }); setCode('');
  };
  const run = async (work, done) => {
    setBusy(true);
    try { await work(); setNote({ kind: 'success', text: done }); } catch (e) { setNote({ kind: 'error', text: e.message }); }
    setBusy(false);
  };
  const saveCount = () => window.confirm(`Change stock for ${changed.length} item(s) to the counted figures?`) && run(async () => {
    for (const p of changed) {
      await adjustStock(biz, { adjId: `cnt_${Date.now()}_${p.id}`, productId: p.id, qtyDelta: diff(p), reason: 'Stock count' });
      setCounts((c) => ({ ...c, [p.id]: '' }));   // a retry never repeats a saved line
    }
  }, 'Stock count saved.');
  const writeOff = () => {
    const n = Number(off.qty);
    if (!off.id || !(n > 0) || n > (onHand.get(off.id) || 0)) return setNote({ kind: 'error', text: 'Choose an item and a quantity no higher than the stock on hand.' });
    if (!window.confirm(`Write off ${n}? This records a loss and can’t be undone.`)) return;
    run(async () => { await adjustStock(biz, { adjId: `wo_${Date.now()}_${off.id}`, productId: off.id, qtyDelta: -n, reason: off.reason, writeOff: true }); setOff({ ...off, qty: '' }); }, 'Write-off recorded.');
  };

  return (
    <div className="space-y-3">
      <Alert kind={note.kind}>{note.text}</Alert>
      {biz.can('writeoff') && (
        <div className="flex flex-wrap gap-2 rounded-3xl bg-white p-4 shadow-premium">
          <b className="w-full">Write off stock</b>
          <select aria-label="Item" className={`${inputCls} !w-auto`} value={off.id} onChange={(e) => setOff({ ...off, id: e.target.value })}><option value="">Choose item…</option>{items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <input aria-label="Quantity" type="number" min="0" step="any" placeholder="Quantity" className={`${inputCls} !w-28`} value={off.qty} onChange={(e) => setOff({ ...off, qty: e.target.value })} />
          <select aria-label="Reason" className={`${inputCls} !w-auto`} value={off.reason} onChange={(e) => setOff({ ...off, reason: e.target.value })}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select>
          <button type="button" className={btn.danger} disabled={busy} onClick={writeOff}>Write off</button>
        </div>)}
      <div className="rounded-3xl bg-white p-4 shadow-premium">
        <div className="flex flex-wrap items-center gap-2">
          <b className="mr-auto">Stock count</b>
          <select aria-label="Category" className={`${inputCls} !w-auto`} value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{categories.map((c) => <option key={c}>{c}</option>)}</select>
          <button type="button" className={btn.primary} disabled={busy || !changed.length} onClick={saveCount}>Save count ({changed.length})</button>
        </div>
        <input aria-label="Scan to count" placeholder="Scan a barcode to count it" className={`${inputCls} mt-2`} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={scan} />
        <ul className="divide-y text-sm">{items.filter((p) => !cat || p.category === cat).map((p) => (
          <li key={p.id} className="flex items-center gap-2 py-2">
            <span className="min-w-0 flex-1 truncate">{p.name} <span className="text-xs text-gray-500">system: {formatStock(p, onHand.get(p.id) || 0)}</span></span>
            {(counts[p.id] ?? '') !== '' && <b className={diff(p) < 0 ? 'text-red-600' : 'text-green-700'}>{diff(p) > 0 ? '+' : ''}{diff(p)}</b>}
            <input aria-label={`Counted ${p.name}`} type="number" min="0" step="any" className="w-24 rounded border p-1" value={counts[p.id] ?? ''} onChange={(e) => setCounts({ ...counts, [p.id]: e.target.value })} />
          </li>))}</ul>
      </div>
    </div>);
}