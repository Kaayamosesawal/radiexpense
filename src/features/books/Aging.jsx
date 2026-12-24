import { useState } from 'react';
import { collection, limit, query, where } from 'firebase/firestore';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';
import { payPurchase, recordPayment } from '../../lib/queued.js';
import { TENDERS } from '../../lib/booksLedger.js';
import { Alert, btn, inputCls } from '../../components/ui.jsx';
import { Card, Empty, f, ugx } from './booksUi.jsx';

const BUCKETS = ['Not due', '1–30 days', '31–60', '61–90', 'Over 90'];
const daysLate = (d) => Math.floor((Date.now() - (d.dueDate ? new Date(`${d.dueDate}T23:59:59`).getTime() : d.createdAt)) / 864e5);
const bucket = (d) => { const n = daysLate(d); return n <= 0 ? 0 : n <= 30 ? 1 : n <= 60 ? 2 : n <= 90 ? 3 : 4; };
const intl = (p) => String(p || '').replace(/\D/g, '').replace(/^0/, '256');

/** One customer or supplier. A payment settles the oldest bills first. */
function Party({ p, supplier, biz, onMsg }) {
  const [amount, setAmount] = useState(''); const [method, setMethod] = useState('cash'); const [busy, setBusy] = useState(false);
  const [ref, setRef] = useState(() => `${Date.now()}`);   // kept until success, so a retry cannot pay twice
  const text = encodeURIComponent(`Hello ${p.name}, a reminder from ${biz.owner?.businessName || 'us'}: your balance is UGX ${f(p.total)}. Thank you.`);
  const pay = async () => {
    const value = Math.round(Number(amount));
    if (!(value > 0 && value <= p.total)) return onMsg({ kind: 'error', text: `Enter an amount up to ${ugx(p.total)}.` });
    setBusy(true); let left = value;
    try {
      for (const d of p.docs) {
        const part = Math.min(left, d.balance); if (!part) break;
        const id = `${ref}_${d.id}`;
        await (supplier ? payPurchase(biz, { payId: id, purchaseId: d.id, amount: part, method }) : recordPayment(biz, { paymentId: id, saleId: d.id, amount: part, method }));
        left -= part;
      }
      setAmount(''); setRef(`${Date.now()}`); onMsg({ kind: 'success', text: `Payment of ${ugx(value)} recorded.` });
    } catch (e) { setRef(`${Date.now()}`); setAmount(''); onMsg({ kind: 'error', text: `${e.message} ${ugx(value - left)} of ${ugx(value)} was recorded. Check the balance before paying again.` }); }
    setBusy(false);
  };
  return (
    <div className="space-y-2 border-t py-3 text-sm">
      <div className="flex justify-between gap-2"><b>{p.name}</b><b>{ugx(p.total)}</b></div>
      <p className="text-xs text-gray-500">{p.sums.map((s, i) => s > 0 && <span key={i} className={`mr-3 ${i > 1 ? 'font-bold text-red-600' : ''}`}>{BUCKETS[i]}: {f(s)}</span>)}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${inputCls} !w-32`} type="number" min="1" max={p.total} placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <select className={`${inputCls} !w-auto`} value={method} onChange={(e) => setMethod(e.target.value)}>{TENDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <button className={btn.primary} disabled={busy || !amount} onClick={pay}>{supplier ? 'Pay supplier' : 'Receive payment'}</button>
        {!supplier && p.phone && <><a className="underline" target="_blank" rel="noreferrer" href={`https://wa.me/${intl(p.phone)}?text=${text}`}>WhatsApp reminder</a><a className="underline" href={`sms:+${intl(p.phone)}?body=${text}`}>SMS</a></>}
      </div>
    </div>);
}

export default function Aging({ biz }) {
  const o = biz.ownerUid; const [supplier, setSupplier] = useState(false); const [msg, setMsg] = useState({ kind: 'success', text: '' });
  const sales = useLive(() => o && query(collection(db, 'sales'), where('uid', '==', o), where('credit', '==', true), limit(3000)), [o]);
  const buys = useLive(() => o && query(collection(db, 'purchases'), where('uid', '==', o), limit(3000)), [o]);
  const src = supplier ? buys : sales, map = new Map();
  for (const d of [...(src.items || [])].filter((x) => x.balance > 0).sort((a, b) => a.createdAt - b.createdAt)) {
    const key = supplier ? d.supplier : d.customer?.id;
    const p = map.get(key) || { key, name: supplier ? d.supplier : d.customer?.name, phone: d.customer?.phone, total: 0, sums: [0, 0, 0, 0, 0], docs: [] };
    p.total += d.balance; p.sums[bucket(d)] += d.balance; p.docs.push(d); map.set(key, p);
  }
  const parties = [...map.values()].sort((a, b) => b.total - a.total);
  return (
    <div className="space-y-3">
      <div className="flex gap-2">{[[false, 'Customers owe you'], [true, 'You owe suppliers']].map(([k, l]) => <button key={l} className={supplier === k ? btn.primary : btn.outline} onClick={() => setSupplier(k)}>{l}</button>)}</div>
      <Alert kind={msg.kind}>{msg.text}</Alert><Alert>{src.error?.message || src.error}</Alert>
      <Card title="Aging by days overdue" action={<b>{ugx(parties.reduce((s, p) => s + p.total, 0))}</b>}>
        {!parties.length && <Empty>{src.loading ? 'Loading…' : 'Nothing outstanding.'}</Empty>}
        {parties.map((p) => <Party key={`${supplier}-${p.key}`} p={p} supplier={supplier} biz={biz} onMsg={setMsg} />)}
      </Card>
    </div>);
}
