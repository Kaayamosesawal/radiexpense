import { collection, query, where } from 'firebase/firestore';
import { useMemo, useRef, useState } from 'react';
import { db } from '../../firebase/config.js';
import { useLive, ugx } from '../../hooks/useLive.js';
import { payPurchase } from '../../lib/queued.js';
import { daysLeft, fmtDate } from '../../lib/inventoryAnalytics.js';
import { Alert, Chip, Field, Modal, btn, inputCls } from '../../components/ui.jsx';
import { PAY_METHODS } from './RestockModal.jsx';
import { describeQty } from '../../lib/pricing.js';
import StockPurchases from '../books/StockPurchases.jsx';

const TONE = { PAID: 'green', PARTIAL: 'amber', UNPAID: 'red' };
const newPayId = () => `pay_${Date.now().toString(36)}${(globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)).replace(/-/g, '').slice(0, 8)}`;

/** Money owed to suppliers for goods taken on credit (free and Pro). Owner, manager and accountant can record payments. */
export default function Payables({ biz }) {
  const o = biz.ownerUid;
  const list = useLive(() => o && query(collection(db, 'purchases'), where('uid', '==', o)), [o]);
  const [showPaid, setShowPaid] = useState(false);
  const [paying, setPaying] = useState(null);
  const [msg, setMsg] = useState('');
  const canPay = ['owner', 'manager', 'accountant'].includes(biz.role);

  const owing = useMemo(() => list.items.filter((x) => x.balance > 0).sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || a.createdAt - b.createdAt), [list.items]);
  const settled = useMemo(() => list.items.filter((x) => !(x.balance > 0)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50), [list.items]);
  const totalOwed = owing.reduce((s, x) => s + x.balance, 0);
  const rows = showPaid ? [...owing, ...settled] : owing;

  return (
    <div className="space-y-3">
      <div className="rounded-3xl bg-white p-4 shadow-premium">
        <p className="text-xs font-bold text-gray-500">Total owed to suppliers</p>
        <p className={`text-2xl font-black ${totalOwed > 0 ? 'text-red-600' : ''}`}>{ugx(totalOwed)}</p>
        <p className="text-xs text-gray-500">{owing.length} unpaid purchase{owing.length === 1 ? '' : 's'}</p>
      </div>
      <Alert>{list.error}</Alert><Alert kind="success">{msg}</Alert>
      <div className="overflow-hidden rounded-3xl bg-white shadow-premium">
        {!rows.length && <p className="p-6 text-center text-sm text-gray-500">{list.loading ? 'Loading…' : 'Nothing owed. Goods taken on credit appear here when you restock with “Paid part” or “Pay later”.'}</p>}
        {rows.map((x) => {
          const d = x.dueDate ? daysLeft(x.dueDate) : null;
          return (
            <div key={x.id} className="flex flex-wrap items-center justify-between gap-2 border-b p-3 text-sm last:border-0">
              <div className="min-w-0">
                <p className="truncate font-bold">{x.supplier || 'Supplier not named'} <Chip tone={TONE[x.status]}>{x.status}</Chip></p>
                <p className="truncate text-xs text-gray-500">{(x.lines || []).map((l) => `${l.name || 'Item'} ×${describeQty(l)}`).join(', ')} · {fmtDate(x.createdAt)}</p>
                {x.balance > 0 && x.dueDate && <p className={`text-xs font-bold ${d < 0 ? 'text-red-600' : 'text-gray-500'}`}>{d < 0 ? `Overdue by ${-d} day${d === -1 ? '' : 's'}` : d === 0 ? 'Due today' : `Due ${x.dueDate}`}</p>}
              </div>
              <div className="flex items-center gap-3">
                <span className="text-right text-xs text-gray-500">Total {ugx(x.total)}<br />Paid {ugx(x.paid)}<b className={`block text-sm ${x.balance > 0 ? 'text-red-600' : 'text-green-700'}`}>{x.balance > 0 ? `Owe ${ugx(x.balance)}` : 'Settled'}</b></span>
                {x.balance > 0 && canPay && <button className={btn.outline} onClick={() => setPaying(x)}>Pay</button>}
              </div>
            </div>);
        })}
      </div>
      {!!settled.length && <button className="text-sm font-bold underline" onClick={() => setShowPaid(!showPaid)}>{showPaid ? 'Hide settled purchases' : `Show settled purchases (${settled.length})`}</button>}
      {!canPay && !!owing.length && <p className="text-xs text-gray-500">Only the owner, a manager or an accountant can record supplier payments.</p>}
      <StockPurchases biz={biz} />
      {paying && <PayModal biz={biz} purchase={paying} onClose={() => setPaying(null)} onDone={(t) => { setPaying(null); setMsg(t); }} />}
    </div>);
}

function PayModal({ biz, purchase, onClose, onDone }) {
  const [amount, setAmount] = useState(String(purchase.balance));
  const [method, setMethod] = useState('cash');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const payId = useRef(newPayId());   // one id per open modal: a double-tap can't pay twice
  const submit = async (e) => {
    e.preventDefault(); setError('');
    const n = Number(amount);
    if (!(n > 0)) return setError('Enter an amount greater than zero.');
    if (n > purchase.balance) return setError(`Only ${ugx(purchase.balance)} is still owed.`);
    setBusy(true);
    try {
      const r = await payPurchase(biz, { payId: payId.current, purchaseId: purchase.id, amount: n, method });
      onDone(r.queued ? 'Payment saved on this device. The balance updates after it syncs.' : r.duplicate ? 'This payment was already recorded.' : r.balance > 0 ? `Paid ${ugx(n)}. Still owed: ${ugx(r.balance)}.` : `Paid ${ugx(n)}. ${purchase.supplier || 'Purchase'} is fully settled.`);
    } catch (x) { setError(x.message); setBusy(false); }
  };
  return (
    <Modal title={`Pay ${purchase.supplier || 'supplier'}`} onClose={onClose}>
      <form onSubmit={submit} className="grid gap-3">
        <p className="text-sm text-gray-600">Balance owed: <b>{ugx(purchase.balance)}</b> of {ugx(purchase.total)}</p>
        <Field label="Amount paying now (UGX)" required><input className={inputCls} type="number" min="1" max={purchase.balance} step="any" required autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Paid by"><select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value)}>{PAY_METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Alert>{error}</Alert>
        <div className="flex gap-2"><button type="button" className={btn.outline} onClick={onClose}>Cancel</button><button className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Record payment'}</button></div>
      </form>
    </Modal>);
}
