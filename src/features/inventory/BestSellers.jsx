import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { useMemo, useState } from 'react';
import { db } from '../../firebase/config.js';
import { ugx, useLive } from '../../hooks/useLive.js';
import { DAY, rankBestSellers, startOfToday } from '../../lib/inventoryAnalytics.js';
import { Alert, Chip, inputCls } from '../../components/ui.jsx';
import { holdsStock, usageMap } from '../../lib/intelligence.js';
import { formatStock } from '../../lib/pricing.js';

const LIMIT = 3000;
const ABC = { A: 'green', B: 'amber', C: 'gray' };

export default function BestSellers({ biz, products, stock }) {
  const o = biz.ownerUid; const [days, setDays] = useState(30); const [by, setBy] = useState('revenue');
  const since = useMemo(() => startOfToday() - (days - 1) * DAY, [days]);
  const sales = useLive(() => query(collection(db, 'sales'), where('uid', '==', o), where('createdAt', '>=', since), orderBy('createdAt', 'desc'), limit(LIMIT)), [o, since]);
  const { rows, total } = useMemo(() => rankBestSellers(sales.items, by), [sales.items, by]);

  // Stock that hasn't sold at all in the period, biggest cash tied up first.
  const sold = usageMap(sales.items, products);   // supplies used by services count as moving
  const dead = useMemo(() => products.filter(holdsStock).map((p) => {
    const st = stock.filter((s) => s.productId === p.id);
    return { p, n: st.reduce((a, s) => a + s.qty, 0), value: st.reduce((a, s) => a + s.qty * (s.avgCost || 0), 0) };
  }).filter((r) => r.n > 0 && !sold.has(r.p.id)).sort((a, b) => b.value - a.value).slice(0, 10), [products, stock, rows]); // eslint-disable-line

  const metric = (v) => (by === 'revenue' ? ugx(v) : v.toLocaleString());
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select className={`${inputCls} !w-auto`} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          {[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d === 365 ? '12 months' : `${d} days`}</option>)}</select>
        <select className={`${inputCls} !w-auto`} value={by} onChange={(e) => setBy(e.target.value)} aria-label="Rank by">
          <option value="revenue">Rank by revenue</option><option value="units">Rank by units sold</option></select>
        <span className="text-xs text-gray-500">{sales.items.length} sales · {metric(total === 1 && !rows.length ? 0 : total)} total</span>
      </div>
      <Alert>{sales.error}</Alert>
      {sales.items.length >= LIMIT && <Alert>Showing the latest {LIMIT} sales only. Choose a shorter period for exact figures.</Alert>}

      <div className="overflow-x-auto rounded-3xl bg-white shadow-premium">
        <table className="w-full min-w-[34rem] text-left text-sm">
          <thead><tr className="text-xs text-gray-500"><th className="p-3">#</th><th>Item</th><th className="text-right">Units</th><th className="text-right">Revenue</th><th className="text-right">Margin (est.)</th><th className="w-40 p-3">Share of {by === 'revenue' ? 'revenue' : 'units'}</th><th>Class</th></tr></thead>
          <tbody>
            {!rows.length && <tr><td colSpan={7} className="p-6 text-center text-gray-500">{sales.loading ? 'Loading…' : 'No sales in this period yet.'}</td></tr>}
            {rows.slice(0, 50).map((r) => (
              <tr key={r.productId} className="border-t">
                <td className="p-3 font-black text-gray-400">{r.rank}</td><td className="font-bold">{r.name}</td>
                <td className="text-right">{r.units.toLocaleString()}</td><td className="text-right">{ugx(r.revenue)}</td>
                <td className="text-right">{(() => { const cost = products.find((p) => p.id === r.productId)?.cost; return cost > 0 && r.revenue > 0 ? `${Math.round((1 - (r.units * cost) / r.revenue) * 100)}%` : '—'; })()}</td>
                <td className="p-3"><div className="flex items-center gap-2"><div className="h-2 flex-1 rounded-full bg-orange-100"><div className="h-2 rounded-full bg-radi-orange" style={{ width: `${Math.min(r.share, 100)}%` }} /></div><b className="w-14 text-right text-xs">{r.share.toFixed(1)}%</b></div></td>
                <td><Chip tone={ABC[r.abc]}>{r.abc}</Chip></td>
              </tr>))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-500">Units are counted in each item's base unit (pieces, kg…), so boxes, sacks and packets add up correctly. Class A items make up the first 80% of your {by === 'revenue' ? 'revenue' : 'units sold'}: never let them run out. B is the next 15%, C is the long tail.</p>

      {dead.length > 0 && (
        <div className="rounded-3xl bg-white p-4 shadow-premium">
          <h3 className="font-black">Not selling in this period</h3><p className="mb-2 text-xs text-gray-500">In stock but zero sales. Cash tied up, biggest first.</p>
          <ul className="divide-y text-sm">{dead.map((r) => <li key={r.p.id} className="flex justify-between py-2"><span>{r.p.name}</span><span className="text-gray-600">{formatStock(r.p, r.n)} · <b>{ugx(r.value)}</b></span></li>)}</ul>
        </div>)}
    </div>);
}