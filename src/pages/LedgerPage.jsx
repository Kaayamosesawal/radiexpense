import { collection, query, where, orderBy, limit } from 'firebase/firestore';
import { useState } from 'react';
import { requeueEfris } from '../lib/store.js';
import { db } from '../firebase/config.js';
import { useBusiness } from '../lib/business.js';
import { useLive, ugx } from '../hooks/useLive.js';
import { Alert, Chip, btn } from '../components/ui.jsx';
import Payables from '../features/inventory/Payables.jsx';

const TONE = { DONE: 'green', PENDING: 'amber', FAILED: 'red', DEAD: 'red' };

export default function LedgerPage() {
  const biz = useBusiness(); const o = biz.ownerUid; const [open, setOpen] = useState(''); const [msg, setMsg] = useState('');
  const je = useLive(() => o && biz.isPro && query(collection(db, 'journalEntries'), where('uid', '==', o), orderBy('createdAt', 'desc'), limit(50)), [o, biz.isPro]);
  const jobs = useLive(() => o && biz.isPro && query(collection(db, 'efrisQueue'), where('uid', '==', o), orderBy('createdAt', 'desc'), limit(30)), [o, biz.isPro]);
  if (biz.loading) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (!biz.isPro) return <div className="m-4 rounded-3xl bg-orange-50 p-6 text-center"><p className="font-black">Ledger and EFRIS reports are Pro features</p><p className="mt-1 text-sm text-gray-600">Your sales are still being recorded in the books. Upgrade from Profile to view them.</p></div>;

  const requeue = async (id) => { try { await requeueEfris(id); setMsg('Job re-queued.'); } catch (e) { setMsg(e.message); } };
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-black">Books</h1><Alert>{je.error || jobs.error}</Alert><Alert kind="success">{msg}</Alert>
      <section>
        <h2 className="mb-2 font-black">Supplier payables <span className="text-xs font-normal text-gray-400">(goods received on credit)</span></h2>
        <Payables biz={biz} />
      </section>
      <section className="rounded-3xl bg-white p-4 shadow-premium">
        <h2 className="mb-2 font-black">Journal entries <span className="text-xs font-normal text-gray-400">(immutable)</span></h2>
        {!je.items.length && <p className="text-sm text-gray-500">Nothing posted yet. Make a sale or receive stock.</p>}
        {je.items.map((e) => (
          <div key={e.id} className="border-t py-2 text-sm">
            <button className="flex w-full items-center justify-between text-left" onClick={() => setOpen(open === e.id ? '' : e.id)}>
              <span><Chip tone="orange">{e.eventType}</Chip> <span className="ml-2">{e.description}</span></span><b>{ugx(e.totalDebit)}</b></button>
            {open === e.id && <table className="mt-2 w-full text-xs"><thead><tr className="text-left text-gray-400"><th>Account</th><th className="text-right">Debit</th><th className="text-right">Credit</th></tr></thead>
              <tbody>{e.lines.map((l, i) => <tr key={i}><td>{l.account} {l.accountName}</td><td className="text-right">{l.debit ? l.debit.toLocaleString() : ''}</td><td className="text-right">{l.credit ? l.credit.toLocaleString() : ''}</td></tr>)}</tbody></table>}
          </div>))}
      </section>
      <section className="rounded-3xl bg-white p-4 shadow-premium">
        <h2 className="mb-2 font-black">EFRIS fiscalisation queue</h2>
        {!biz.owner?.efris?.enabled && <p className="mb-2 text-sm text-amber-700">EFRIS is off. Add your TIN and device number in Profile to start fiscalising sales.</p>}
        {!jobs.items.length && <p className="text-sm text-gray-500">No jobs yet.</p>}
        {jobs.items.map((j) => (
          <div key={j.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm">
            <span><Chip tone={TONE[j.status]}>{j.status}</Chip> <span className="ml-2">{j.type} · {j.refId.slice(0, 8)}</span>{j.fdn && <span className="ml-2 text-xs text-gray-500">FDN {j.fdn}</span>}</span>
            <span className="text-xs text-gray-500">{j.lastError && `${j.lastError} (try ${j.attempts})`}</span>
            {['FAILED', 'DEAD'].includes(j.status) && <button className={btn.outline} onClick={() => requeue(j.id)}>Retry</button>}
          </div>))}
      </section>
    </div>);
}
