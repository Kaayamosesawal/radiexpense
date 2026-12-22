import { useMemo, useState } from 'react';
import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';
import { CHART } from '../../lib/booksLedger.js';
import { exportJournal } from '../../lib/booksPdf.js';
import { downloadLedgerCsv } from '../../lib/booksExtras.js';
import { Alert, btn, inputCls } from '../../components/ui.jsx';
import { Card, Empty, f, fmt } from './booksUi.jsx';

const EVENT_LABEL = {
  SALE: 'Sale', RETURN: 'Return', EXPENSE: 'Expense', SUPPLIER_PAYMENT: 'Supplier payment', RESTOCK: 'Restock',
  STOCK_ADJUSTMENT: 'Stock adjustment', LOAN_DRAW: 'Loan received', LOAN_PAYMENT: 'Loan repayment',
  SAVINGS_DEPOSIT: 'Savings deposit', SAVINGS_WITHDRAW: 'Savings withdrawal', SHIFT_VARIANCE: 'Till over/short', MANUAL: 'Adjustment', RECEIPT: 'Goods received', CUSTOMER_PAYMENT: 'Customer payment',
};
const label = (t) => EVENT_LABEL[t] || String(t || 'Other').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const PAGE = 300;

/** General journal: the full record of every double-entry posting, newest first. Loads straight from the journal, so it never depends on the period picker. */
export default function Journal({ biz, range }) {
  const o = biz.ownerUid;
  const [cap, setCap] = useState(PAGE);          // how many entries to fetch from the server
  const [scope, setScope] = useState('all');     // 'all' = everything, 'period' = the period picked at the top of Books
  const [type, setType] = useState('all');
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(50);        // how many are drawn on screen

  const live = useLive(() => o && query(collection(db, 'journalEntries'), where('uid', '==', o), orderBy('createdAt', 'desc'), limit(cap)), [o, cap]);
  const entries = live.items || [];
  const mayHaveMore = entries.length >= cap;

  const types = useMemo(() => [...new Set(entries.map((e) => e.eventType))].filter(Boolean).sort(), [entries]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return entries
      .filter((e) => scope === 'all' || (e.createdAt >= range.from && e.createdAt <= range.to))
      .filter((e) => type === 'all' || e.eventType === type)
      .filter((e) => !s || [e.description, e.memo, e.eventType, ...(e.lines || []).flatMap((l) => [l.account, l.memo, CHART[l.account]?.name])].some((v) => String(v || '').toLowerCase().includes(s)))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [entries, scope, type, q, range]);

  const sumOf = (k) => rows.reduce((s, e) => s + (e.lines || []).reduce((x, l) => x + (Number(l[k]) || 0), 0), 0);
  const pdfRange = scope === 'period' || !rows.length ? range : { from: rows[rows.length - 1].createdAt, to: rows[0].createdAt };
  const reset = (fn) => (e) => { fn(e.target.value); setShown(50); };

  return (
    <div className="space-y-3">
      <Card title="Journal" action={<div className="flex items-center gap-2"><span className="text-xs text-gray-500">{rows.length} entries</span>
        <button className={btn.primary} disabled={!rows.length} onClick={() => exportJournal(biz, pdfRange, rows.map((e) => ({ ...e, lines: e.lines || [] })))}>Export PDF</button>
        <button className={btn.outline} disabled={!rows.length} onClick={() => downloadLedgerCsv(rows.map((e) => ({ ...e, lines: e.lines || [] })))}>Export CSV</button></div>}>
        <div className="flex flex-wrap gap-2">
          <select className={`${inputCls} !w-auto`} value={scope} onChange={reset(setScope)} aria-label="Date range">
            <option value="all">All entries</option><option value="period">Selected period only</option>
          </select>
          <select className={`${inputCls} !w-auto`} value={type} onChange={reset(setType)} aria-label="Entry type">
            <option value="all">All types</option>{types.map((t) => <option key={t} value={t}>{label(t)}</option>)}
          </select>
          <input className={`${inputCls} min-w-0 flex-1`} placeholder="Search account or description" value={q} onChange={reset(setQ)} />
        </div>
        <Alert>{live.error?.message || live.error}</Alert>
        {live.loading ? <p className="text-sm text-gray-500">Loading…</p> : rows.length === 0 ? <Empty>No journal entries found.</Empty> : (
          <div className="space-y-3">
            {rows.slice(0, shown).map((e) => (
              <div key={e.id || `${e.createdAt}-${e.eventType}`} className="rounded-2xl border p-3">
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <b>{label(e.eventType)}</b><span className="text-xs text-gray-500">{fmt(e.createdAt)}</span>
                </div>
                {(e.description || e.memo) && <p className="mb-1 text-xs text-gray-500">{e.description || e.memo}</p>}
                <div className="overflow-x-auto"><table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-gray-400"><th>Account</th><th className="text-right">Debit</th><th className="text-right">Credit</th></tr></thead>
                  <tbody>{(e.lines || []).map((l, i) => (
                    <tr key={i}>
                      <td className={`py-0.5 ${l.credit && !l.debit ? 'pl-4 text-gray-600' : ''}`}>{l.account} {CHART[l.account]?.name || l.accountName || ''}{l.memo && <span className="ml-2 text-xs text-gray-400">{l.memo}</span>}</td>
                      <td className="text-right tabular-nums">{l.debit ? f(l.debit) : ''}</td>
                      <td className="text-right tabular-nums">{l.credit ? f(l.credit) : ''}</td>
                    </tr>))}</tbody>
                </table></div>
              </div>))}
            {rows.length > shown && <button className="w-full rounded-2xl bg-orange-50 py-2 text-sm font-black text-radi-orange" onClick={() => setShown((n) => n + 50)}>Show more ({rows.length - shown} left on screen)</button>}
            {mayHaveMore && <button className="w-full rounded-2xl border py-2 text-sm font-black" onClick={() => setCap((n) => n + PAGE)}>Load older entries (loaded {entries.length})</button>}
            <p className="flex justify-between border-t pt-2 text-sm font-black"><span>Totals (shown by filters)</span><span className="tabular-nums">Dr {f(sumOf('debit'))} · Cr {f(sumOf('credit'))}</span></p>
          </div>)}
      </Card>
    </div>);
}