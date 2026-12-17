import { useEffect, useState } from 'react';
import { getFirestore, collection, query, where, onSnapshot } from 'firebase/firestore';
import { toReceipt, printReceipt, getWidth, setWidth } from './receipt.js';

const day = (ms) => new Date(ms).toLocaleDateString('en-CA'); // YYYY-MM-DD, local time
// Quote every cell, and stop spreadsheets treating text as a formula
const cell = (v) => `"${String(v).replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;

export default function SalesHistory({ uid, shop, queued }) {
  const [saved, setSaved] = useState([]); const [error, setError] = useState('');
  const [roll, setRoll] = useState(getWidth);
  const [from, setFrom] = useState(day(Date.now())); const [to, setTo] = useState(day(Date.now()));

  useEffect(() => onSnapshot(query(collection(getFirestore(), 'sales'), where('uid', '==', uid)),
    (s) => setSaved(s.docs.map((d) => toReceipt(d.id, d.data()))),
    (e) => setError(e.message)), [uid]);

  const done = new Set(saved.map((r) => r.id));
  const rows = [
    ...saved,
    ...queued.filter((s) => s.receipt && !done.has(s.saleId)).map((s) => ({ ...toReceipt(s.saleId, { ...s, lines: s.receipt }), waiting: true })),
  ].filter((r) => day(r.date) >= from && day(r.date) <= to).sort((a, b) => b.date - a.date);

  const exportCsv = () => {
    const table = [['Receipt', 'Date', 'Items', 'Total', 'VAT', 'Method', 'Received', 'Change', 'Status'],
      ...rows.map((r) => [r.id, new Date(r.date).toLocaleString(), r.lines.map((l) => `${l.qty} x ${l.name}`).join('; '),
        r.total, r.vat, r.method, r.received, r.change, r.waiting ? 'Waiting to sync' : 'Synced'])];
    const url = URL.createObjectURL(new Blob(['\ufeff' + table.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: `sales-${from}-to-${to}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="mt-4 rounded-3xl bg-white p-4 shadow-premium">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-black">Sales history</h2>
        <select aria-label="Receipt paper width" value={roll} onChange={(e) => { setRoll(Number(e.target.value)); setWidth(e.target.value); }} className="rounded border p-1 text-sm">
          <option value={80}>80mm receipt</option><option value={58}>58mm receipt</option>
        </select>
        <input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded border p-1 text-sm" />
        <input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} className="rounded border p-1 text-sm" />
        <button type="button" onClick={exportCsv} disabled={!rows.length} className="rounded-xl border px-3 py-1 text-sm font-bold disabled:opacity-40">Export to Excel (CSV)</button>
      </div>
      <p className="mt-2 text-sm font-bold">{rows.length} sales, UGX {rows.reduce((s, r) => s + r.total, 0).toLocaleString()}</p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <ul className="max-h-96 divide-y overflow-y-auto">{rows.map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-2 py-2 text-sm">
          <span className="min-w-0"><span className="block truncate">{r.lines.map((l) => `${l.qty} x ${l.name}`).join(', ')}</span>
            <span className="text-xs text-gray-500">{new Date(r.date).toLocaleString()}, {r.method}{r.waiting && ', waiting to sync'}</span></span>
          <span className="flex shrink-0 items-center gap-2"><b>UGX {r.total.toLocaleString()}</b>
            <button type="button" onClick={() => printReceipt(r, shop)} className="rounded border px-2 py-1">Receipt</button></span>
        </li>))}</ul>
    </section>
  );
}