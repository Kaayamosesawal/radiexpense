import { useEffect, useState } from 'react';
import { getFirestore, collection, query, where, onSnapshot } from 'firebase/firestore';
import { toReceipt, printReceipt, printInvoice, downloadInvoicePdf, whatsappLink, getWidth, setWidth, num, METHODS } from './receipt.js';
import { printPdf } from '../../lib/pdf.js';
import { describeQty } from '../../lib/pricing.js';

const day = (ms) => new Date(ms).toLocaleDateString('en-CA'); // YYYY-MM-DD, local time
// Quote every cell, and stop spreadsheets treating text as a formula
const cell = (v) => `"${String(v).replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
const STATUS = { paid: 'Paid', part: 'Part paid', unpaid: 'Unpaid' };
const statusOf = (r) => (r.writtenOff ? 'Written off' : STATUS[r.status]);

export default function SalesHistory({ uid, shop, queued, onPay, branchId = null, names = {}, userName = '' }) {
  const [sales, setSales] = useState([]); const [pays, setPays] = useState([]); const [error, setError] = useState('');
  const [roll, setRoll] = useState(getWidth);
  const [from, setFrom] = useState(day(Date.now())); const [to, setTo] = useState(day(Date.now()));
  const [show, setShow] = useState('all'); // all | owing | paid
  const [payFor, setPayFor] = useState(null); const [amount, setAmount] = useState(''); const [payMethod, setPayMethod] = useState('cash');

  useEffect(() => onSnapshot(query(collection(getFirestore(), 'sales'), where('uid', '==', uid)),
    (s) => setSales(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (e) => setError(e.message)), [uid]);
  useEffect(() => onSnapshot(query(collection(getFirestore(), 'payments'), where('uid', '==', uid)),
    (s) => setPays(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (e) => setError(e.message)), [uid]);

  // Saved payments plus any still waiting to sync, grouped by sale
  const paidIds = new Set(pays.map((p) => p.id));
  const bySale = new Map();
  [...pays, ...queued.filter((p) => p.type === 'payment' && !paidIds.has(p.paymentId))
    .map((p) => ({ id: p.paymentId, cashierName: p.cashierName, saleId: p.saleId, amount: p.amount, method: p.method, received: p.received, paidAt: p.paidAt }))]
    .forEach((p) => bySale.set(p.saleId, [...(bySale.get(p.saleId) || []), { ...p, cashierName: p.cashierName || names[p.cashierUid] }]));

  const done = new Set(sales.map((s) => s.id));
  const today = day(Date.now());
  const rows = [
    ...sales.map((s) => ({ id: s.id, sale: s })),
    ...queued.filter((s) => !s.type && s.receipt && !done.has(s.saleId)).map((s) => ({ id: s.saleId, sale: { ...s, lines: s.receipt }, waiting: true })),
  ].filter(({ sale }) => !branchId || (sale.branchId || 'main') === branchId)
    .map(({ id, sale, waiting }) => ({ ...toReceipt(id, { ...sale, cashierName: sale.cashierName || names[sale.cashierUid] }, bySale.get(id) || []), waiting }))
    // "Owing" ignores the date range: an unpaid invoice matters however old it is
    .filter((r) => show === 'owing' ? r.balance > 0 : day(r.date) >= from && day(r.date) <= to && (show !== 'paid' || r.balance === 0))
    .sort((a, b) => b.date - a.date);

  const exportCsv = () => {
    const table = [['Receipt', 'Date', 'Customer', 'Items', 'Discount', 'Discount reason', 'Total', 'VAT', 'Paid', 'Balance', 'Due date', 'Method', 'Received', 'Change', 'Payment status', 'Sync status'],
      ...rows.map((r) => [r.id, new Date(r.date).toLocaleString(), r.customer?.name || '', r.lines.map((l) => `${describeQty(l)} x ${l.name}`).join('; '),
        r.discount, r.discountReason, r.total, r.vat, r.paid, r.balance, r.dueDate, r.method, r.received, r.change, statusOf(r), r.waiting ? 'Waiting to sync' : 'Synced'])];
    const url = URL.createObjectURL(new Blob(['\ufeff' + table.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: `sales-${show === 'owing' ? 'owing' : `${from}-to-${to}`}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportPdf = () => {
    const sum = (f) => rows.reduce((s, r) => s + f(r), 0);
    const n = (v) => Number(v || 0).toLocaleString();
    const range = show === 'owing' ? 'unpaid and part paid sales' : `${from} to ${to}${show === 'paid' ? ', paid only' : ''}`;
    printPdf({
      title: show === 'owing' ? 'Sales owing' : 'Sales history',
      subtitle: `${shop} | ${range} | ${rows.length} sales | amounts in UGX`,
      landscape: true,
      headers: ['Receipt', 'Date', 'Customer', 'Items', 'Total', 'Paid', 'Balance', 'Status'],
      rows: [
        ...rows.map((r) => [num(r), new Date(r.date).toLocaleString('en-UG', { dateStyle: 'short', timeStyle: 'short' }), r.customer?.name || '\u00a0',
          r.lines.map((l) => `${describeQty(l)} x ${l.name}`).join('; '), n(r.total), n(r.paid), n(r.balance),
          `${statusOf(r)}${r.dueDate && r.balance > 0 ? `, due ${r.dueDate}` : ''}${r.waiting ? ' (not synced)' : ''}`]),
        ...(rows.length ? [['TOTAL', '\u00a0', '\u00a0', '\u00a0', n(sum((r) => r.total)), n(sum((r) => r.paid)), n(sum((r) => r.balance)), '\u00a0']] : []),
      ],
      filename: `sales-${show === 'owing' ? 'owing' : `${from}-to-${to}`}.pdf`,
    });
  };

  const startPay = (r) => { setPayFor(r.id); setAmount(String(r.balance)); setPayMethod('cash'); };
  const savePay = (r) => {
    const n = Math.round(Number(amount));
    if (!(n > 0 && n <= r.balance)) return;
    const p = { paymentId: crypto.randomUUID(), saleId: r.id, method: payMethod, amount: n, received: n, paidAt: Date.now() };
    onPay(p); setPayFor(null);
    // the receipt is made now, from this payment (works offline)
    printReceipt(r, shop, { amount: n, method: METHODS[payMethod], received: n, date: p.paidAt, balanceAfter: r.balance - n, servedBy: userName });
  };
  const btn = 'rounded border px-2 py-1';

  return (
    <section className="mt-4 rounded-3xl bg-white p-4 shadow-premium">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-black">Sales history</h2>
        <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)} className="rounded border p-1 text-sm">
          <option value="all">All sales</option><option value="owing">Owing (unpaid or part paid)</option><option value="paid">Paid</option>
        </select>
        <select aria-label="Receipt paper width" value={roll} onChange={(e) => { setRoll(Number(e.target.value)); setWidth(e.target.value); }} className="rounded border p-1 text-sm">
          <option value={80}>80mm receipt</option><option value={58}>58mm receipt</option>
        </select>
        {show !== 'owing' && <>
          <input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded border p-1 text-sm" />
          <input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} className="rounded border p-1 text-sm" />
        </>}
        <button type="button" onClick={exportCsv} disabled={!rows.length} className="rounded-xl border px-3 py-1 text-sm font-bold disabled:opacity-40">Export to Excel (CSV)</button>
        <button type="button" onClick={exportPdf} disabled={!rows.length} className="rounded-xl border px-3 py-1 text-sm font-bold disabled:opacity-40">Export to PDF</button>
      </div>
      <p className="mt-2 text-sm font-bold">{rows.length} sales, UGX {rows.reduce((s, r) => s + r.total, 0).toLocaleString()}
        {rows.some((r) => r.balance > 0) && <span className="text-orange-600">, owing UGX {rows.reduce((s, r) => s + r.balance, 0).toLocaleString()}</span>}</p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <ul className="max-h-96 divide-y overflow-y-auto">{rows.map((r) => {
        const overdue = r.balance > 0 && r.dueDate && r.dueDate < today;
        return (
        <li key={r.id} className="py-2 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0">
              <span className="block truncate">{r.customer && <b>{r.customer.name}: </b>}{r.lines.map((l) => `${describeQty(l)} x ${l.name}`).join(', ')}</span>
              <span className="text-xs text-gray-500">{new Date(r.date).toLocaleString()}{r.method && `, ${r.method}`}{r.waiting && ', waiting to sync'}</span>
              {r.discount > 0 && <span className="block text-xs text-orange-600">Discount UGX {r.discount.toLocaleString()}{r.discountReason && ` (${r.discountReason})`}</span>}
              {r.writtenOff > 0 && <span className="block text-xs font-bold text-red-600">Written off UGX {r.writtenOff.toLocaleString()}</span>}
              {r.balance > 0 && <span className={`block text-xs font-bold ${overdue ? 'text-red-600' : 'text-orange-600'}`}>
                {statusOf(r)}, owes UGX {r.balance.toLocaleString()}{r.dueDate && `, due ${r.dueDate}`}{overdue && ' (overdue)'}</span>}
            </span>
            <b className="shrink-0">UGX {r.total.toLocaleString()}</b>
          </div>
          <div className="mt-1 flex flex-wrap justify-end gap-2">
            {!r.credit && <button type="button" onClick={() => printReceipt(r, shop)} className={btn}>Receipt</button>}
            {!r.credit && <a href={whatsappLink(r, shop)} target="_blank" rel="noreferrer" className={btn}>WhatsApp</a>}
            {r.credit && <>
              <button type="button" onClick={() => printInvoice(r, shop)} className={btn}>Invoice</button>
              <button type="button" onClick={() => downloadInvoicePdf(r, shop)} className={btn}>Invoice PDF</button>
              {r.balance > 0 && <a href={whatsappLink(r, shop)} target="_blank" rel="noreferrer" className={btn}>WhatsApp</a>}
              {r.payments.map((p) => <button key={p.id} type="button" onClick={() => printReceipt(r, shop, p)} className={btn}>Receipt UGX {p.amount.toLocaleString()}</button>)}
              {r.balance > 0 && !r.waiting && <button type="button" onClick={() => startPay(r)} className={`${btn} bg-orange-50 font-bold`}>Record payment</button>}
            </>}
          </div>
          {payFor === r.id && (
            <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
              <input type="text" inputMode="numeric" aria-label="Amount paid" value={amount ? Number(amount).toLocaleString('en-US') : ''} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} className="w-32 rounded border p-1" />
              <select aria-label="Payment method" value={payMethod} onChange={(e) => setPayMethod(e.target.value)} className="rounded border p-1">
                {Object.entries(METHODS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              <button type="button" onClick={() => savePay(r)} disabled={!(Number(amount) > 0 && Number(amount) <= r.balance)} className={`${btn} font-bold disabled:opacity-40`}>Save and print receipt</button>
              <button type="button" onClick={() => setPayFor(null)} className="text-xs underline">Cancel</button>
              {Number(amount) > r.balance && <span className="w-full text-right text-xs text-red-600">More than the balance of UGX {r.balance.toLocaleString()}</span>}
            </div>)}
        </li>);
      })}</ul>
    </section>
  );
}