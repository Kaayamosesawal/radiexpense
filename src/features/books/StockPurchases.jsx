// Every restock, listed automatically from the purchase record that "Restock" saves (nothing is typed twice).
import { useState } from 'react';
import { collection, query, where } from 'firebase/firestore';
import { db } from '../../firebase/config.js';
import { useLive, ugx } from '../../hooks/useLive.js';
import { Alert, Chip } from '../../components/ui.jsx';

const when = (ms) => new Date(ms).toLocaleString('en-UG', { dateStyle: 'medium', timeStyle: 'short' });

export default function StockPurchases({ biz, range }) {
  const o = biz.ownerUid;
  const list = useLive(() => o && query(collection(db, 'purchases'), where('uid', '==', o)), [o]);
  const [shown, setShown] = useState(20);
  const rows = list.items
    .filter((p) => !range || (p.createdAt >= range.from && p.createdAt <= range.to))
    .filter((p) => biz.role === 'owner' || (p.branchId || 'main') === biz.branchId)
    .sort((a, b) => b.createdAt - a.createdAt);
  const sum = (k) => rows.reduce((s, p) => s + (p[k] || 0), 0);

  return (
    <div className="rounded-3xl bg-white p-4 shadow-premium">
      <h2 className="font-black">Stock purchases (recorded automatically) · {ugx(sum('total'))}</h2>
      <p className="mb-2 text-xs text-gray-500">Paid {ugx(sum('paid'))} · still owed {ugx(sum('balance'))}. Stock counts as cost of goods in your profit when it sells, so don’t enter it again as an expense.</p>
      <Alert>{list.error}</Alert>
      {!rows.length && <p className="text-sm text-gray-500">{list.loading ? 'Loading…' : 'No restocks to show.'}</p>}
      {rows.slice(0, shown).map((p) => (
        <div key={p.id} className="border-t py-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span><b>{when(p.createdAt)}</b>{p.supplier && <span className="text-xs text-gray-500"> · {p.supplier}</span>}</span>
            <span className="flex items-center gap-2">
              {p.efrisInvoiceNo ? <Chip tone="green">EFRIS {p.efrisInvoiceNo}</Chip> : <Chip tone="amber">No EFRIS invoice</Chip>}
              <b>{ugx(p.total)}</b></span>
          </div>
          {(p.lines || []).map((l, i) => (
            <div key={i} className="flex justify-between gap-2 text-xs text-gray-600">
              <span>{l.name} × {l.unitQty > 0 ? `${l.unitQty.toLocaleString()} ${l.unit}${l.unitQty !== l.qty ? ` (${l.qty.toLocaleString()} in stock units)` : ''}` : l.qty.toLocaleString()}</span>
              <span>{ugx(Math.round(l.qty * l.unitCost))}</span>
            </div>))}
          {p.balance > 0 && <p className="text-xs font-bold text-red-700">Still owed: {ugx(p.balance)}</p>}
        </div>))}
      {rows.length > shown && <button type="button" className="text-sm font-bold underline" onClick={() => setShown(shown + 50)}>Show more</button>}
    </div>);
}
