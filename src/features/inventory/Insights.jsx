import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { useMemo, useState } from 'react';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';
import { DAY, startOfToday } from '../../lib/inventoryAnalytics.js';
import { buildInsights } from '../../lib/intelligence.js';
import { Alert, Chip, inputCls } from '../../components/ui.jsx';

const TAG = { red: 'Act now', amber: 'Watch', green: 'Opportunity', gray: 'Review' };

/** "Smart insights" tab: advice worked out from this business's own stock and last 30 days of sales. */
export default function Insights({ biz, products, stock }) {
  const o = biz.ownerUid; const [lead, setLead] = useState(7); const [open, setOpen] = useState({});
  const sales = useLive(() => query(collection(db, 'sales'), where('uid', '==', o), where('createdAt', '>=', startOfToday() - 29 * DAY), orderBy('createdAt', 'desc'), limit(3000)), [o]);
  const list = useMemo(() => buildInsights({ products, stock, sales: sales.items, type: biz.type, lead }), [products, stock, sales.items, biz.type, lead]);

  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm font-bold">Supplier delivery takes
        <select className={`${inputCls} !w-auto`} value={lead} onChange={(e) => setLead(Number(e.target.value))}>
          {[1, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''}</option>)}</select></label>
      <Alert>{sales.error}</Alert>
      {sales.loading ? <p className="text-sm text-gray-500">Analysing…</p>
        : !list.length && <p className="rounded-3xl bg-white p-6 text-center text-sm text-gray-500 shadow-premium">Nothing needs your attention. Advice appears here as you add stock and record sales.</p>}
      {!sales.loading && list.map((c) => (
        <section key={c.id} className="rounded-3xl bg-white p-4 shadow-premium">
          <div className="flex items-center justify-between gap-2"><h3 className="font-black">{c.title}</h3><Chip tone={c.tone}>{TAG[c.tone]} · {c.rows.length}</Chip></div>
          <p className="text-xs text-gray-500">{c.hint}</p>
          <ul className="mt-2 divide-y text-sm">{(open[c.id] ? c.rows : c.rows.slice(0, 5)).map((r) => <li key={r.key} className="flex justify-between gap-3 py-2"><b>{r.name}</b><span className="text-right text-gray-600">{r.text}</span></li>)}</ul>
          {c.rows.length > 5 && <button className="text-sm font-bold text-radi-orange underline" onClick={() => setOpen({ ...open, [c.id]: !open[c.id] })}>{open[c.id] ? 'Show less' : `Show all ${c.rows.length}`}</button>}
        </section>))}
    </div>);
}
