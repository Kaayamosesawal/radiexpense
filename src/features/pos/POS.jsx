import { useEffect, useMemo, useState, useCallback } from 'react';
import { getFirestore, collection, query, where, onSnapshot } from 'firebase/firestore';
import { recordSale, recordPayment } from '../../lib/store.js';
import QuantityInput from './QuantityInput.jsx';
import CameraScanner from '../../components/CameraScanner.jsx';
import CustomerPicker from './CustomerPicker.jsx';
import useHardwareScanner from './useHardwareScanner.js';
import SalesHistory from './SalesHistory.jsx';
import { toReceipt, printReceipt, printInvoice, whatsappLink, METHODS } from './receipt.js';

// ── Offline-first sync queue ────────────────────────────────────────────────
// Each sale carries a client-generated saleId; it is the Firestore document id,
// an idempotency key, so replaying the queue after a power/internet drop can never
// double-post stock or journal entries.
// Payments against an invoice work the same way: { type: 'payment', paymentId, saleId, ... },
// paymentId is the idempotency key. Queue order is kept, so a sale always syncs before its payments.
const QKEY = 'radi.saleQueue';
const loadQ = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
const saveQ = (q) => localStorage.setItem(QKEY, JSON.stringify(q));
const dayPlus = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA'); // YYYY-MM-DD, local time
let syncing = false;

export default function POS({ biz, branchId = 'main' }) {
  const [products, setProducts] = useState([]); const [q, setQ] = useState('');
  const [cart, setCart] = useState([]); const [method, setMethod] = useState('cash');
  const [pending, setPending] = useState(loadQ().length); const [msg, setMsg] = useState(''); const [failed, setFailed] = useState('');

  useEffect(() => onSnapshot(query(collection(getFirestore(), 'products'), where('uid', '==', biz.ownerUid)),
    (s) => setProducts(s.docs.map((d) => ({ id: d.id, ...d.data() })))), [biz.ownerUid]);

  const [stock, setStock] = useState([]); const [scanning, setScanning] = useState(false); const [scanNote, setScanNote] = useState('');
  useEffect(() => onSnapshot(query(collection(getFirestore(), 'stock'), where('uid', '==', biz.ownerUid)),
    (s) => setStock(s.docs.map((d) => d.data()))), [biz.ownerUid]);

  const [customers, setCustomers] = useState([]);
  useEffect(() => onSnapshot(query(collection(getFirestore(), 'customers'), where('uid', '==', biz.ownerUid)),
    (s) => setCustomers(s.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => console.error('customers', e)), [biz.ownerUid]);

  const [received, setReceived] = useState(''); const [last, setLast] = useState(null);
  // terms: 'now' = paid in full, 'part' = part payment, balance on credit, 'later' = invoice, nothing paid yet
  const [terms, setTerms] = useState('now'); const [customer, setCustomer] = useState(null); const [due, setDue] = useState(() => dayPlus(7));

  const flush = useCallback(async () => {
    if (!biz.uid || biz.loading || syncing) return;
    syncing = true;
    let queue = loadQ();
    while (queue.length && navigator.onLine) {
      try { await (queue[0].type === 'payment' ? recordPayment(biz, queue[0]) : recordSale(biz, queue[0])); }
      catch (e) {
        // Only a sale or payment that can never succeed is dropped; anything else (offline, permissions) stays queued.
        if (![400, 404, 409].includes(e.status)) { setFailed(`Sales not synced yet: ${e.message}`); break; }
        setFailed(`A ${queue[0].type === 'payment' ? 'payment' : 'sale'} was rejected: ${e.message}`);
      }
      queue = loadQ().slice(1); saveQ(queue); setPending(queue.length);
    }
    syncing = false;
  }, [biz.uid, biz.loading, biz.ownerUid, biz.role, biz.isPro]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { window.addEventListener('online', flush); flush(); return () => window.removeEventListener('online', flush); }, [flush]);

  const hits = useMemo(() => {
    const s = q.trim().toLowerCase(); if (!s) return [];
    return products.filter((p) => [p.name, p.sku, p.barcode].some((v) => String(v || '').toLowerCase().includes(s))).slice(0, 8);
  }, [q, products]);
  const total = cart.reduce((s, l) => s + Math.round(l.price * l.qty), 0); // whole shillings per line
  const setQty = (id, qty) => setCart((c) => c.map((l) => l.id === id ? { ...l, qty } : l));
  const remove = (id) => setCart((c) => c.filter((l) => l.id !== id));

  const credit = terms !== 'now';
  const cashNow = terms === 'now' && method === 'cash';
  // paid = what the customer hands over today; applied = the part of it that settles this sale
  const paid = terms === 'later' ? 0 : terms === 'part' || cashNow ? Number(received) : total;
  const applied = Math.min(paid, total);
  const balance = total - applied;
  const enough = terms === 'later' ? Boolean(customer && due)
    : terms === 'part' ? Boolean(customer && due && received !== '' && paid > 0 && paid < total)
    : method !== 'cash' || (received !== '' && paid >= total && paid <= 100000000);
  const change = paid - total;
  const shop = biz.owner?.businessName || biz.owner?.name || 'Sales receipt';

  const add = (p) => { setCart((c) => c.find((l) => l.id === p.id) ? c.map((l) => l.id === p.id ? { ...l, qty: l.qty + 1 } : l) : [...c, { ...p, qty: 1 }]); setQ(''); };
  // Stock on hand, less sales still waiting to sync (queued payments don't move stock)
  const onHand = new Map(stock.filter((s) => s.branchId === branchId).map((s) => [s.productId, s.qty]));
  if (pending) loadQ().filter((s) => !s.type && s.branchId === branchId).forEach((s) => s.lines.forEach((l) => {
    const parts = products.find((p) => p.id === l.productId)?.components;
    (parts?.length ? parts : [{ productId: l.productId, qty: 1 }]).forEach((c) => onHand.set(c.productId, (onHand.get(c.productId) || 0) - c.qty * l.qty));
  }));
  const left = (p) => p.components?.length ? '' : `${Math.round((onHand.get(p.id) || 0) * 1000) / 1000} ${p.unit || 'pc'} left`;

  const onCode = (code) => {
    const p = products.find((x) => x.barcode === code || x.sku === code);
    if (p) add(p);
    setScanNote(p ? `Added ${p.name}` : `No item with code ${code}`);
  };
  useHardwareScanner((code) => { if (biz.can('sell')) onCode(code); });

  const onEnter = (e) => { if (e.key !== 'Enter') return; const exact = products.find((p) => p.barcode === q.trim() || p.sku === q.trim()); if (exact) add(exact); else if (hits[0]) add(hits[0]); };

  // A payment against an existing invoice (called from Sales history)
  const queuePayment = (p) => { saveQ([...loadQ(), { type: 'payment', ...p }]); setPending(loadQ().length); setFailed(''); flush(); };

  async function checkout() {
    if (!cart.length || !enough) return;
    const soldAt = Date.now();
    const sale = { saleId: crypto.randomUUID(), branchId, soldAt, total,
      lines: cart.map((l) => ({ productId: l.id, qty: l.qty })),
      // nothing paid today = no tender; a part payment is one tender for the amount paid
      tenders: applied > 0 ? [{ method, amount: applied, received: paid, soldAt }] : [],
      // kept with the queued sale so a receipt can be printed while offline
      receipt: cart.map((l) => ({ name: l.name, qty: l.qty, unitPrice: l.price, gross: Math.round(l.price * l.qty), taxCategory: l.taxCategory })),
      ...(credit && { credit: true, dueDate: due, customer: { id: customer.id, name: customer.name, phone: customer.phone || '' } }) };
    setLast(toReceipt(sale.saleId, { ...sale, lines: sale.receipt })); setReceived('');
    setFailed('');
    saveQ([...loadQ(), sale]); setPending(loadQ().length);
    setCart([]); setMsg(credit ? 'Invoice recorded ✓' : 'Sale recorded ✓');           // never wait on the network (or URA) at the counter
    setTerms('now'); setCustomer(null); setDue(dayPlus(7));
    flush(); setTimeout(() => setMsg(''), 2500);
  }

  const chooseTerms = (v) => { setTerms(v); setReceived(''); };
  const chip = 'rounded-xl border border-white/30 p-2 text-xs font-bold';

  if (!biz.can('sell')) return <p className="p-6 font-bold">Your role can’t make sales.</p>;
  return (
    <>
    <div className="grid gap-4 md:grid-cols-[1fr_360px]">
      <section className="rounded-3xl bg-white p-4 shadow-premium">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onEnter} placeholder="Scan barcode or search item…" className="w-full rounded-2xl border-2 border-orange-200 p-3 outline-none focus:border-radi-orange" />
        <button type="button" onClick={() => { setScanning(!scanning); setScanNote(''); }} className="mt-2 w-full rounded-2xl border-2 border-orange-200 p-3 font-bold">{scanning ? 'Close scanner' : 'Scan'}</button>
        {scanning && <CameraScanner onScan={onCode} />}
        {scanNote && <p className="mt-2 text-sm font-bold">{scanNote}</p>}
        <ul className="mt-3 divide-y">{hits.map((p) => (
          <li key={p.id}><button onClick={() => add(p)} className="flex w-full justify-between p-3 text-left hover:bg-orange-50"><span><span className="block font-bold">{p.name}</span><span className="text-xs text-gray-500">{left(p)}</span></span><span>UGX {p.price?.toLocaleString()}</span></button></li>))}</ul>
      </section>
      <aside className="rounded-3xl bg-radi-dark p-4 text-white">
        <div className="flex justify-between text-xs"><b>Cart</b><span className={pending ? 'text-radi-orange font-bold' : 'opacity-60'}>{pending ? `${pending} waiting to sync` : navigator.onLine ? 'Online' : 'Offline'}</span></div>
        <ul className="my-3 space-y-2">{cart.map((l) => (
          <li key={l.id} className="space-y-1 text-sm">
            <div className="flex justify-between gap-2"><span>{l.name} <span className="text-xs opacity-60">{left(l)}</span></span><span>UGX {Math.round(l.price * l.qty).toLocaleString()}</span></div>
            <div className="flex items-start justify-between gap-2">
              <QuantityInput value={l.qty} onChange={(qty) => setQty(l.id, qty)} />
              <button type="button" onClick={() => remove(l.id)} className="text-xs underline opacity-70">Remove</button>
            </div>
          </li>))}</ul>
        <div className="mb-3 grid grid-cols-3 gap-1">
          {[['now', 'Paid in full'], ['part', 'Part payment'], ['later', 'Pay later']].map(([v, l]) => (
            <button key={v} type="button" aria-pressed={terms === v} onClick={() => chooseTerms(v)} className={`${chip} ${terms === v ? 'bg-radi-orange' : ''}`}>{l}</button>))}
        </div>
        {credit && (
          <div className="mb-3 space-y-2">
            <CustomerPicker uid={biz.ownerUid} customers={customers} value={customer} onChange={setCustomer} />
            <label className="block text-sm">Pay by
              <input type="date" value={due} min={dayPlus(0)} onChange={(e) => setDue(e.target.value)} className="mt-1 w-full rounded-xl bg-white p-2 text-black" />
            </label>
          </div>)}
        {terms !== 'later' && (
          <select aria-label="Payment method" value={method} onChange={(e) => setMethod(e.target.value)} className="mb-3 w-full rounded-xl bg-white/10 p-2 text-sm">
            {Object.entries(METHODS).map(([v, l]) => <option key={v} value={v} className="text-black">{l}</option>)}</select>)}
        {(cashNow || terms === 'part') && cart.length > 0 && (
          <div className="mb-3 space-y-2">
            <label className="block text-sm">{terms === 'part' ? 'Amount paid now (UGX)' : 'Amount received (UGX)'}
              <input type="text" inputMode="numeric" value={received ? Number(received).toLocaleString('en-US') : ''} onChange={(e) => setReceived(e.target.value.replace(/\D/g, ''))} className="mt-1 w-full rounded-xl bg-white p-2 text-lg font-bold text-black" />
            </label>
            {cashNow && <button type="button" onClick={() => setReceived(String(total))} className="text-xs underline">Exact amount</button>}
            {received !== '' && (terms === 'part'
              ? <p className={`text-xl font-black ${enough ? 'text-radi-orange' : 'text-red-400'}`}>{enough ? `On credit: UGX ${balance.toLocaleString()}` : 'Must be less than the total'}</p>
              : <p className={`text-xl font-black ${enough ? 'text-green-400' : 'text-red-400'}`}>
                {change < 0 ? `Short by UGX ${(-change).toLocaleString()}` : enough ? `Change: UGX ${change.toLocaleString()}` : 'Check the amount'}</p>)}
          </div>)}
        {terms === 'later' && cart.length > 0 && <p className="mb-3 text-sm font-bold text-radi-orange">On credit: UGX {total.toLocaleString()}</p>}
        <button onClick={checkout} disabled={!cart.length || !enough} className="w-full rounded-2xl bg-radi-orange p-3 font-black shadow-orange disabled:opacity-40">
          {terms === 'later' ? `Create invoice, UGX ${total.toLocaleString()}` : terms === 'part' ? 'Record part payment' : `Charge UGX ${total.toLocaleString()}`}</button>
        {credit && cart.length > 0 && !customer && <p className="mt-2 text-center text-xs opacity-70">Choose a customer to continue</p>}
        {last && !cart.length && (
          <div className="mt-3 space-y-1 rounded-xl bg-white/10 p-3 text-sm">
            {last.lines.map((l, i) => <div key={i} className="flex justify-between gap-2"><span>{l.qty} x {l.name}</span><span>{l.gross.toLocaleString()}</span></div>)}
            <div className="flex justify-between font-bold"><span>Total</span><span>UGX {last.total.toLocaleString()}</span></div>
            {last.credit ? (<>
              {last.paid > 0 && <div className="flex justify-between"><span>Paid now</span><span>UGX {last.paid.toLocaleString()}</span></div>}
              <div className="flex justify-between text-lg font-black text-radi-orange"><span>Balance due</span><span>UGX {last.balance.toLocaleString()}</span></div>
              <p className="text-xs opacity-70">{last.customer?.name}, pay by {last.dueDate}</p>
              <button type="button" onClick={() => printInvoice(last, shop)} className="w-full rounded-xl border border-white/40 p-2 font-bold">Print invoice</button>
              <a href={whatsappLink(last, shop)} target="_blank" rel="noreferrer" className="block w-full rounded-xl border border-white/40 p-2 text-center font-bold">Send invoice on WhatsApp</a>
              {last.payments[0] && <button type="button" onClick={() => printReceipt(last, shop, last.payments[0])} className="w-full rounded-xl border border-white/40 p-2 font-bold">Print receipt for UGX {last.payments[0].amount.toLocaleString()} paid</button>}
            </>) : (<>
              <div className="flex justify-between"><span>Received</span><span>UGX {last.received.toLocaleString()}</span></div>
              <div className="flex justify-between text-lg font-black text-green-400"><span>Change</span><span>UGX {last.change.toLocaleString()}</span></div>
              <button type="button" onClick={() => printReceipt(last, shop)} className="w-full rounded-xl border border-white/40 p-2 font-bold">Print receipt</button>
            </>)}
          </div>)}
        {failed && <p className="mt-2 text-center text-sm font-bold text-red-400">{failed}</p>}
        {msg && <p className="mt-2 text-center text-sm font-bold text-radi-orange">{msg}</p>}
      </aside>
    </div>
    <SalesHistory uid={biz.ownerUid} shop={shop} queued={loadQ()} onPay={queuePayment} />
    </>);
}