import { useEffect, useMemo, useState, useCallback } from 'react';
import { getFirestore, collection, query, where, onSnapshot } from 'firebase/firestore';
import { recordSale, recordPayment } from '../../lib/store.js';
import { saleQueueKey } from '../../lib/workspace.js';
import QuantityInput from './QuantityInput.jsx';
import DiscountInput from './DiscountInput.jsx';
import { allocate, baseUnit, describeQty, describeTiers, discountAmount, DISCOUNT_REASONS, formatStock, plural, priceFor, sellUnits, STAFF_DISCOUNT_LIMIT_PCT } from '../../lib/pricing.js';
import CameraScanner from '../../components/CameraScanner.jsx';
import CustomerPicker from './CustomerPicker.jsx';
import Calculator from './Calculator.jsx';
import useHardwareScanner from './useHardwareScanner.js';
import useStaffNames from '../../hooks/useStaffNames.js';
import SalesHistory from './SalesHistory.jsx';
import GuestSplit from './GuestSplit.jsx';
import { guestTotals } from './guestSplit.js';
import { useLocation, useNavigate } from 'react-router-dom';
import { boughtTogether, capacityOf, expiredQty, isPrescriptionOnly } from '../../lib/intelligence.js';
import { billLines, depositsByMethod } from '../bookings/bookingLogic.js';
import { doc, setDoc, limit, orderBy } from 'firebase/firestore';
import { toReceipt, printReceipt, printInvoice, whatsappLink, printQuote, METHODS } from './receipt.js';

// ── Offline-first sync queue ────────────────────────────────────────────────
// Each sale carries a client-generated saleId; it is the Firestore document id,
// an idempotency key, so replaying the queue after a power/internet drop can never
// double-post stock or journal entries.
// Payments against an invoice work the same way: { type: 'payment', paymentId, saleId, ... },
// paymentId is the idempotency key. Queue order is kept, so a sale always syncs before its payments.
let QKEY = 'radi.saleQueue';   // set per business inside the component
const loadQ = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
const saveQ = (q) => localStorage.setItem(QKEY, JSON.stringify(q));
const dayPlus = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA'); // YYYY-MM-DD, local time
let syncing = false;
const OFFLINE_DAYS = 5;
const load = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } };
// every typed word must be found; failing that, the letters in order within the name ("sgr" finds "Sugar")
const matches = (p, s) => {
  const all = [p.name, p.sku, p.barcode, p.category].join(' ').toLowerCase();
  if (s.split(/\s+/).every((w) => all.includes(w))) return true;
  let i = 0; for (const c of String(p.name).toLowerCase()) if (c === s[i]) i++;
  return s.length > 2 && i === s.length;
};

// Service businesses often fill in "Menu Category" instead of "Category": both make a menu tab.
const menuGroup = (p) => String(p.category || p.custom?.menuCategory || '').trim();

export default function POS({ biz, branchId = biz.branchId || 'main' }) {
  const names = useStaffNames(biz);
  const [products, setProducts] = useState([]); const [q, setQ] = useState('');
  const [cart, setCart] = useState([]); const [method, setMethod] = useState('cash');
  if (biz.ownerUid) QKEY = saleQueueKey(biz.ownerUid);
  const [pending, setPending] = useState(loadQ().length);
  useEffect(() => setPending(loadQ().length), [biz.ownerUid]); const [msg, setMsg] = useState(''); const [failed, setFailed] = useState('');

  useEffect(() => onSnapshot(query(collection(getFirestore(), 'products'), where('uid', '==', biz.ownerUid)),
    (s) => setProducts(s.docs.map((d) => ({ id: d.id, ...d.data() })))), [biz.ownerUid]);

  const [stock, setStock] = useState([]); const [scanning, setScanning] = useState(false); const [scanNote, setScanNote] = useState('');
  useEffect(() => onSnapshot(query(collection(getFirestore(), 'stock'), where('uid', '==', biz.ownerUid)),
    (s) => setStock(s.docs.map((d) => d.data()))), [biz.ownerUid]);

  const [customers, setCustomers] = useState([]);
  useEffect(() => onSnapshot(query(collection(getFirestore(), 'customers'), where('uid', '==', biz.ownerUid)),
    (s) => setCustomers(s.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => console.error('customers', e)), [biz.ownerUid]);

  const [received, setReceived] = useState(''); const [last, setLast] = useState(null);
  // haggling: per-line discounts live on the cart lines; this one comes off the whole bill
  const noDisc = { mode: 'ugx', value: '' };
  const [billDisc, setBillDisc] = useState(noDisc); const [billOpen, setBillOpen] = useState(false); const [reason, setReason] = useState(DISCOUNT_REASONS[0]);
  const [openLine, setOpenLine] = useState(null);
  // terms: 'now' = paid in full, 'part' = part payment, balance on credit, 'later' = invoice, nothing paid yet
  const [terms, setTerms] = useState('now'); const [customer, setCustomer] = useState(null); const [due, setDue] = useState(() => dayPlus(7));

  // Favourites and held carts stay on this device
  const FKEY = `radi.favs.${biz.ownerUid}`, HKEY = `radi.heldCarts.${biz.ownerUid}.${branchId}`;
  const [favs, setFavs] = useState(() => load(FKEY)); const [held, setHeld] = useState(() => load(HKEY)); const [tab, setTab] = useState(() => (load(FKEY).length ? '★' : 'All'));   // never open on an empty menu
  const [split, setSplit] = useState(null); const [calc, setCalc] = useState(false);
  const [guests, setGuests] = useState(null);
  useEffect(() => { if (!cart.length) setGuests(null); }, [cart.length]);
  const emptyCart = () => { setCart([]); setBooking(null); };
  const toggleFav = (id) => { const next = favs.includes(id) ? favs.filter((x) => x !== id) : [...favs, id]; localStorage.setItem(FKEY, JSON.stringify(next)); setFavs(next); };
  const saveHeld = (list) => { localStorage.setItem(HKEY, JSON.stringify(list)); setHeld(list); };
  const hold = () => {
    if (!cart.length) return;
    saveHeld([...held, { id: crypto.randomUUID(), at: Date.now(), cart, billDisc, reason, customer, booking }]);
    emptyCart(); setReceived(''); setTerms('now'); setCustomer(null); setSplit(null); setGuests(null);
  };
  const recall = (h) => {
    if (cart.length) return;
    // today's prices and stock details, with what the buyer chose
    setCart(h.cart.map((l) => ({ ...l, ...products.find((p) => p.id === l.id), key: l.key, sellUnit: l.sellUnit, qty: l.qty, disc: l.disc })));
    setBillDisc(h.billDisc); setReason(h.reason); setCustomer(h.customer); setBooking(h.booking || null);
    saveHeld(held.filter((x) => x.id !== h.id));
  };

  // ── Booking being billed (service businesses) ────────────────────────────
  const [booking, setBooking] = useState(null);
  const location = useLocation(); const navigate = useNavigate();
  const incoming = location.state?.booking;
  useEffect(() => {
    if (!incoming || !products.length) return;
    const { lines, unbilled } = billLines(incoming);
    const items = lines.flatMap(({ productId, qty }) => {
      const p = products.find((x) => x.id === productId); const unit = p && baseUnit(p);
      return p ? [{ ...p, key: `${p.id}|${unit}`, sellUnit: unit, qty, disc: { mode: 'ugx', value: '' } }] : [];
    });
    setCart(items); setTerms('now'); setSplit(null); setGuests(null); setReceived('');
    setBooking({ id: incoming.id, name: incoming.name, phone: incoming.phone, deposits: depositsByMethod(incoming), unbilled, missing: lines.length - items.length });
    navigate(location.pathname, { replace: true, state: null });   // going back must not load it twice
  }, [incoming, products]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Intelligence: past sales drive "often bought together" ───────────────
  const [history, setHistory] = useState([]); const [rxSeen, setRxSeen] = useState(false);
  useEffect(() => onSnapshot(query(collection(getFirestore(), 'sales'), where('uid', '==', biz.ownerUid), orderBy('createdAt', 'desc'), limit(300)),
    (s) => setHistory(s.docs.map((d) => d.data())), () => setHistory([])), [biz.ownerUid]);   // no access: simply no suggestions
  useEffect(() => { if (!cart.length) setRxSeen(false); }, [cart.length]);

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
        queue = loadQ().slice(1); saveQ(queue); setPending(queue.length); continue;
      }
      if (queue[0].bookingId) {   // only once the sale is really saved
        setDoc(doc(getFirestore(), 'bookings', queue[0].bookingId), { uid: biz.ownerUid, branchId: queue[0].branchId, saleId: queue[0].saleId, status: 'done', checkedOut: true, billedAt: Date.now() }, { merge: true })
          .catch((e) => setFailed(`Sale saved, but the booking could not be marked as billed: ${e.message}`));
      }
      queue = loadQ().slice(1); saveQ(queue); setPending(queue.length);
    }
    syncing = false;
  }, [biz.uid, biz.loading, biz.ownerUid, biz.role, biz.isPro]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { window.addEventListener('online', flush); flush(); return () => window.removeEventListener('online', flush); }, [flush]);

  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s) return products.filter((p) => matches(p, s)).slice(0, 8);
    return products.filter((p) => (tab === 'All' || (tab === '★' ? favs.includes(p.id) : menuGroup(p) === tab)));
  }, [q, products, tab, favs]);
  const categories = useMemo(() => [...new Set(products.map(menuGroup).filter((c) => c && c !== 'All'))].sort(), [products]);
  // Price every cart line: unit price (retail or wholesale tier) x qty, less the line discount, then a share of the bill discount.
  // Each line's `gross` is what the customer really pays for it, so VAT on the receipt is worked out on the discounted amount.
  const priced = useMemo(() => {
    const rows = cart.map((l) => {
      const pr = priceFor(l, l.sellUnit, l.qty);
      const gross0 = Math.round(pr.unitPrice * l.qty); // whole shillings per line
      const own = discountAmount(gross0, l.disc);
      return { l, pr, gross0, own, net: gross0 - own };
    });
    const afterLines = rows.reduce((s, r) => s + r.net, 0);
    const bill = discountAmount(afterLines, billDisc);
    const share = allocate(bill, rows.map((r) => r.net));
    return { afterLines, bill, subtotal: rows.reduce((s, r) => s + r.gross0, 0),
      rows: rows.map((r, i) => ({ ...r, gross: r.net - share[i], discount: r.own + share[i] })) };
  }, [cart, billDisc]);
  const total = priced.afterLines - priced.bill;
  const discountTotal = priced.subtotal - total;
  useEffect(() => { if (!cart.length) { setBillDisc(noDisc); setBillOpen(false); setOpenLine(null); } }, [cart.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cashiers: no more than STAFF_DISCOUNT_LIMIT_PCT off a line and never below cost. Owners and managers can, with a warning.
  const unrestricted = biz.can('override_price');   // owner and manager; the server checks the same permission
  const flags = priced.rows.flatMap((r) => {
    if (r.discount <= 0) return [];
    const loss = Math.round((r.l.cost || 0) * r.pr.baseQty) - r.gross;
    const pct = r.gross0 > 0 ? (r.discount / r.gross0) * 100 : 0;
    return [
      ...(loss > 0 ? [{ kind: 'loss', text: `${r.l.name}: below cost, you lose UGX ${loss.toLocaleString()}` }] : []),
      ...(pct > STAFF_DISCOUNT_LIMIT_PCT ? [{ kind: 'limit', text: `${r.l.name}: ${pct.toFixed(0)}% off is more than ${STAFF_DISCOUNT_LIMIT_PCT}%` }] : []),
    ];
  });
  const blocked = !unrestricted && flags.length > 0;

  const keyOf = (id, unit) => `${id}|${unit}`;
  const setQty = (key, qty) => setCart((c) => c.map((l) => l.key === key ? { ...l, qty } : l));
  const remove = (key) => { if (cart.length === 1) setBooking(null); setCart((c) => c.filter((l) => l.key !== key)); };
  const setDisc = (key, disc) => setCart((c) => c.map((l) => l.key === key ? { ...l, disc } : l));
  // Change a line's unit (pc -> box). Boxes, sacks and packets are whole numbers; the same item in the same unit merges into one line.
  const setUnit = (key, unit) => setCart((c) => {
    const line = c.find((l) => l.key === key); if (!line) return c;
    const nk = keyOf(line.id, unit);
    const qty = unit === baseUnit(line) ? line.qty : Math.max(1, Math.round(line.qty));
    const twin = c.find((l) => l.key === nk && l !== line);
    if (twin) return c.filter((l) => l !== line).map((l) => l === twin ? { ...l, qty: l.qty + qty } : l);
    return c.map((l) => l === line ? { ...l, key: nk, sellUnit: unit, qty } : l);
  });

  const credit = terms !== 'now';
  // Deposits already taken on a booking pay part of the bill; `payable` is what is left to collect now.
  const depositTenders = [];
  if (booking) {
    let room = total;
    for (const [m, a] of Object.entries(booking.deposits)) { const use = Math.min(a, room); if (use > 0) depositTenders.push({ method: m, amount: use }); room -= use; }
  }
  const depositUsed = depositTenders.reduce((s, x) => s + x.amount, 0);
  const depositExtra = booking ? Object.values(booking.deposits).reduce((s, a) => s + a, 0) - depositUsed : 0;
  const payable = total - depositUsed;
  const byGuest = terms === 'now' && !depositUsed && guests !== null;
  const owes = byGuest ? guestTotals(priced.rows.map((r) => ({ key: r.l.key, gross: r.gross })), guests.n, guests.shares) : [];
  const parts = byGuest ? owes.map((amount, i) => ({ method: guests.methods[i] || 'cash', amount, payer: `Guest ${i + 1}` })) : split;
  const splitting = terms === 'now' && parts !== null;
  const splitSum = (parts || []).reduce((s, x) => s + Number(x.amount || 0), 0);
  const cashNow = terms === 'now' && !splitting && method === 'cash' && payable > 0;
  // paid = what the customer hands over today; applied = the part of it that settles this sale
  const paid = terms === 'later' ? 0 : terms === 'part' || cashNow ? Number(received) : payable;
  const applied = Math.min(paid, payable);
  const balance = payable - applied;
  const enough = terms === 'later' ? Boolean(customer && due)
    : terms === 'part' ? Boolean(customer && due && received !== '' && paid > 0 && paid < payable)
    : splitting ? splitSum === payable
    : payable <= 0 || method !== 'cash' || (received !== '' && paid >= payable && paid <= 100000000);
  const change = paid - payable;
  // Too long unsynced: stop new sales. Nothing queued is deleted.
  const oldest = loadQ()[0];
  const stale = Boolean(oldest) && Date.now() - (oldest.soldAt || oldest.paidAt) > OFFLINE_DAYS * 864e5;
  const shop = biz.owner?.businessName || biz.owner?.name || 'Sales receipt';

  const add = (p, unit = baseUnit(p)) => {
    const key = keyOf(p.id, unit);
    setCart((c) => c.find((l) => l.key === key) ? c.map((l) => l.key === key ? { ...l, qty: l.qty + 1 } : l)
      : [...c, { ...p, key, sellUnit: unit, qty: 1, disc: noDisc }]);
    setQ('');
  };
  // Stock on hand, less sales still waiting to sync (queued payments don't move stock)
  const onHand = new Map(stock.filter((s) => s.branchId === branchId).map((s) => [s.productId, s.qty]));
  if (pending) loadQ().filter((s) => !s.type && s.branchId === branchId).forEach((s) => s.lines.forEach((l) => {
    const parts = products.find((p) => p.id === l.productId)?.components;
    (parts?.length ? parts : [{ productId: l.productId, qty: 1 }]).forEach((c) => onHand.set(c.productId, (onHand.get(c.productId) || 0) - c.qty * l.qty));
  }));
  const left = (p) => {
    const can = capacityOf(p, onHand);
    if (p.isService) return can === null ? 'Service' : `Service · supplies for ${can} more`;
    return can !== null ? `${can} can be made` : `${formatStock(p, onHand.get(p.id) || 0)} left`;
  };
  const rx = biz.type?.regulated ? cart.filter(isPrescriptionOnly) : [];
  const branchStock = stock.filter((s) => s.branchId === branchId);
  const expired = cart.map((l) => ({ l, n: expiredQty(branchStock, l.id) })).filter((x) => x.n > 0);
  // Pharmacies and drug shops: no sale while a batch is expired (the oldest batch leaves stock first), and no prescription medicine unchecked.
  const unsafe = Boolean(biz.type?.regulated && (expired.length || (rx.length && !rxSeen)));
  const suggestions = boughtTogether(history, cart.map((l) => l.id)).map((id) => products.find((p) => p.id === id)).filter((p) => p && (p.isService || p.components?.length || (onHand.get(p.id) || 0) > 0));

  const onCode = (code) => {
    const p = products.find((x) => x.barcode === code || x.sku === code);
    const boxed = p ? null : products.map((x) => ({ x, u: sellUnits(x).find((u) => !u.base && u.barcode && u.barcode === code) })).find((m) => m.u);
    if (p) add(p); else if (boxed) add(boxed.x, boxed.u.name);
    setScanNote(p ? `Added ${p.name}` : boxed ? `Added 1 ${boxed.u.name} of ${boxed.x.name}` : `No item with code ${code}`);
  };
  useHardwareScanner((code) => { if (biz.can('sell')) onCode(code); });

  const onEnter = (e) => { if (e.key !== 'Enter' || !q.trim()) return; const exact = products.find((p) => p.barcode === q.trim() || p.sku === q.trim()); if (exact) add(exact); else if (hits[0]) add(hits[0]); };

  // A payment against an existing invoice (called from Sales history)
  const queuePayment = (p) => { saveQ([...loadQ(), { type: 'payment', cashierName: biz.userName || '', ...p }]); setPending(loadQ().length); setFailed(''); flush(); };

  async function checkout() {
    if (!cart.length || !enough || blocked || stale || unsafe) return;
    const soldAt = Date.now();
    if (blocked) return;
    // qty is always in the item's base unit (that is what stock is kept in); unit/unitQty keep what was actually sold ("2 sack")
    const sale = { saleId: crypto.randomUUID(), branchId, soldAt, total, cashierName: biz.userName || '', ...(booking && { bookingId: booking.id }),
      subtotal: priced.subtotal, discount: discountTotal, ...(discountTotal > 0 && { discountReason: reason }),
      lines: priced.rows.map((r) => ({ productId: r.l.id, qty: r.pr.baseQty, unit: r.pr.unit, unitQty: r.l.qty, factor: r.pr.factor, unitPrice: r.pr.unitPrice, discount: r.discount, gross: r.gross, ...(r.l.serial?.trim() && { serial: r.l.serial.trim() }) })),
      // nothing paid today = no tender; a part payment is one tender for the amount paid
      tenders: [...depositTenders.map((x) => ({ ...x, received: x.amount, soldAt, deposit: true })),
        ...(splitting ? parts.filter((x) => Number(x.amount) > 0).map((x) => ({ method: x.method, amount: Number(x.amount), received: Number(x.amount), soldAt, ...(x.payer && { payer: x.payer }) }))
          : applied > 0 ? [{ method, amount: applied, received: paid, soldAt }] : [])],
      // kept with the queued sale so a receipt can be printed while offline
      receipt: priced.rows.map((r) => ({ name: r.l.name, qty: r.pr.baseQty, unitQty: r.l.qty, unit: r.pr.unit, unitPrice: r.pr.unitPrice, discount: r.discount, gross: r.gross, taxCategory: r.l.taxCategory, ...(r.l.serial?.trim() && { serial: r.l.serial.trim() }) })),
      ...(credit && { credit: true, dueDate: due, customer: { id: customer.id, name: customer.name, phone: customer.phone || '' } }) };
    setLast(toReceipt(sale.saleId, { ...sale, lines: sale.receipt })); setReceived('');
    setFailed('');
    saveQ([...loadQ(), sale]); setPending(loadQ().length);
    emptyCart(); setMsg(credit ? 'Invoice recorded ✓' : 'Sale recorded ✓');           // never wait on the network (or URA) at the counter
    setSplit(null); setGuests(null); setTerms('now'); setCustomer(null); setDue(dayPlus(7)); setReason(DISCOUNT_REASONS[0]);
    flush(); setTimeout(() => setMsg(''), 2500);
  }

  const chooseTerms = (v) => { setTerms(v); setReceived(''); setSplit(null); setGuests(null); };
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
        {!q && <div className="mt-2 flex flex-wrap gap-2">{['All', '★', ...categories].map((c) => (
          <button key={c} type="button" aria-pressed={tab === c} onClick={() => setTab(c)} className={`rounded-xl border-2 border-orange-200 px-3 py-2 text-sm font-bold ${tab === c ? 'bg-orange-100' : ''}`}>{c === '★' ? '★ Favourites' : c}</button>))}</div>}
        <ul className="mt-3 divide-y">{hits.map((p) => (
          <li key={p.id}>
            <button type="button" aria-pressed={favs.includes(p.id)} aria-label={`Favourite ${p.name}`} onClick={() => toggleFav(p.id)} className="float-left p-3">{favs.includes(p.id) ? '★' : '☆'}</button>
            <button onClick={() => add(p)} className="flex w-full justify-between p-3 text-left hover:bg-orange-50"><span><span className="block font-bold">{p.name}</span><span className="text-xs text-gray-500">{left(p)}{p.tiers?.length ? ` · wholesale ${describeTiers(p)}` : ''}</span></span><span>UGX {p.price?.toLocaleString()} <span className="text-xs text-gray-500">/ {baseUnit(p)}</span></span></button>
            {sellUnits(p).length > 1 && <div className="flex flex-wrap gap-2 px-3 pb-2">{sellUnits(p).filter((u) => !u.base).map((u) => (
              <button key={u.name} type="button" onClick={() => add(p, u.name)} className="rounded-xl border-2 border-orange-200 px-3 py-1 text-xs font-bold hover:bg-orange-50">+ {u.name} · UGX {priceFor(p, u.name, 1).unitPrice.toLocaleString()}</button>))}</div>}
          </li>))}</ul>
      </section>
      <aside className="rounded-3xl bg-radi-dark p-4 text-white">
        <div className="flex justify-between text-xs"><b>Cart</b><span className={pending ? 'text-radi-orange font-bold' : 'opacity-60'}>{pending ? `${pending} waiting to sync` : navigator.onLine ? 'Online' : 'Offline'}</span></div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={() => setCalc(!calc)} className={chip}>Calculator</button>
          {cart.length > 0 && <>
            <button type="button" onClick={hold} className={chip}>Hold cart</button>
            <button type="button" onClick={() => { printQuote(priced.rows, total, shop, customer, biz.userName); hold(); }} className={chip}>Quotation</button></>}
          {!cart.length && held.map((h) => (
            <button key={h.id} type="button" onClick={() => recall(h)} className={chip}>Recall {h.customer?.name || new Date(h.at).toLocaleTimeString()} ({h.cart.length})</button>))}
        </div>
        {calc && <Calculator onUse={setReceived} />}
        {booking && (
          <div className="mt-2 space-y-1 rounded-xl bg-white/10 p-2 text-xs">
            <p className="font-bold">Billing booking: {booking.name}</p>
            {booking.unbilled > 0 && <p className="font-bold text-amber-300">UGX {booking.unbilled.toLocaleString()} on this booking has no catalogue item. Add an item for it before charging.</p>}
            {booking.missing > 0 && <p className="font-bold text-amber-300">{booking.missing} item(s) on this booking no longer exist.</p>}
            <button type="button" className="underline" onClick={() => { emptyCart(); setReceived(''); }}>Stop billing this booking</button>
          </div>)}
        <ul className="my-3 space-y-2">{priced.rows.map((r) => {
          const l = r.l; const cap = capacityOf(l, onHand); const short = cap !== null ? r.pr.baseQty > cap : !l.isService && r.pr.baseQty > (onHand.get(l.id) || 0);
          return (
          <li key={l.key} className="space-y-1 text-sm">
            <div className="flex justify-between gap-2"><span>{l.name} <span className="text-xs opacity-60">{left(l)}</span></span><span>UGX {r.gross.toLocaleString()}</span></div>
            <p className="text-xs opacity-70">UGX {r.pr.unitPrice.toLocaleString()} per {r.pr.unit}
              {r.pr.tier && <b className="text-radi-orange"> · wholesale price ({r.pr.tier.minQty}+ {plural(baseUnit(l), r.pr.tier.minQty)})</b>}
              {r.pr.factor > 1 && ` · ${r.pr.baseQty.toLocaleString()} ${plural(baseUnit(l), r.pr.baseQty)} in total`}</p>
            {short && <p className="text-xs font-bold text-red-400">Not enough in stock for this quantity</p>}
            <div className="flex items-start justify-between gap-2">
              <QuantityInput value={l.qty} onChange={(qty) => setQty(l.key, qty)} units={sellUnits(l).map((u) => u.name)} unit={l.sellUnit} onUnitChange={(u) => setUnit(l.key, u)} />
              <span className="flex flex-col items-end gap-2">
                <button type="button" onClick={() => remove(l.key)} className="text-xs underline opacity-70">Remove</button>
                <button type="button" aria-expanded={openLine === l.key} onClick={() => setOpenLine(openLine === l.key ? null : l.key)} className="text-xs font-bold text-radi-orange underline">{r.own > 0 ? `Discount −${r.own.toLocaleString()}` : 'Discount'}</button>
              </span>
            </div>
            {biz.type?.serials && !l.isService && <input aria-label={`Serial or IMEI for ${l.name}`} placeholder="Serial / IMEI (optional)" maxLength={200} value={l.serial || ''} onChange={(e) => setCart((c) => c.map((x) => x.key === l.key ? { ...x, serial: e.target.value } : x))} className="w-full rounded-lg border border-white/30 bg-transparent px-2 py-1 text-xs" />}
            {openLine === l.key && <DiscountInput label="Discount on this item" base={r.gross0} value={l.disc} onChange={(d) => setDisc(l.key, d)} />}
          </li>); })}</ul>
        {suggestions.length > 0 && (
          <div className="mb-3">
            <p className="text-xs opacity-70">Often bought together</p>
            <div className="flex flex-wrap gap-2">{suggestions.map((p) => <button key={p.id} type="button" onClick={() => add(p)} className={chip}>+ {p.name}</button>)}</div>
          </div>)}
        {expired.map(({ l, n }) => <p key={l.key} className="mb-1 text-xs font-bold text-red-400">{l.name}: {n} {baseUnit(l)} in stock has expired. {biz.type?.regulated ? 'Write it off under Stock → Lifecycle before selling.' : 'Check the batch you hand over.'}</p>)}
        {rx.length > 0 && (
          <label className="mb-3 flex items-start gap-2 rounded-xl border border-amber-300 p-2 text-xs font-bold text-amber-300">
            <input type="checkbox" checked={rxSeen} onChange={(e) => setRxSeen(e.target.checked)} />
            <span>Prescription only: {rx.map((l) => l.name).join(', ')}. I have seen a valid prescription.</span></label>)}
        {cart.length > 0 && (
          <div className="mb-3 space-y-2">
            <button type="button" aria-expanded={billOpen} onClick={() => setBillOpen(!billOpen)} className={`${chip} w-full`}>{priced.bill > 0 ? `Bill discount −UGX ${priced.bill.toLocaleString()}` : 'Buyer is haggling? Discount the whole bill'}</button>
            {billOpen && <DiscountInput label="Discount on the whole bill" base={priced.afterLines} value={billDisc} onChange={setBillDisc} />}
            {discountTotal > 0 && (<>
              <div className="flex justify-between text-sm"><span>Subtotal</span><span>UGX {priced.subtotal.toLocaleString()}</span></div>
              <div className="flex justify-between text-sm font-bold text-radi-orange"><span>Discount</span><span>−UGX {discountTotal.toLocaleString()}</span></div>
              <select aria-label="Reason for discount" value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-xl bg-white/10 p-2 text-sm">
                {DISCOUNT_REASONS.map((x) => <option key={x} value={x} className="text-black">{x}</option>)}</select>
            </>)}
            {flags.map((f, i) => <p key={i} className={`text-xs font-bold ${unrestricted ? 'text-amber-300' : 'text-red-400'}`}>{f.text}</p>)}
            {blocked && <p className="text-xs font-bold text-red-400">Ask the owner or a manager to approve this discount, or reduce it.</p>}
          </div>)}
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
        {depositUsed > 0 && (
          <div className="mb-3 rounded-xl bg-white/10 p-2 text-sm">
            <div className="flex justify-between"><span>Deposit already paid</span><span>−UGX {depositUsed.toLocaleString()}</span></div>
            <div className="flex justify-between font-black"><span>To collect</span><span>UGX {payable.toLocaleString()}</span></div>
          </div>)}
        {depositExtra > 0 && <p className="mb-3 text-xs font-bold text-amber-300">The deposit is UGX {depositExtra.toLocaleString()} more than the bill. Refund the difference.</p>}
        {terms === 'now' && !depositUsed && cart.length > 0 && (
          <label className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={byGuest} onChange={(e) => { setSplit(null); setGuests(e.target.checked ? { n: 2, shares: {}, methods: {} } : null); }} />Split bill by guest or item</label>)}
        {byGuest && cart.length > 0 && <GuestSplit rows={priced.rows} totals={owes} value={guests} onChange={setGuests} />}
        {terms === 'now' && !byGuest && cart.length > 0 && (
          <label className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={splitting} onChange={(e) => setSplit(e.target.checked ? [{ method: 'cash', amount: '' }, { method: 'mtn_momo', amount: '' }] : null)} />Split payment</label>)}
        {splitting && !byGuest && (
          <div className="mb-3 space-y-2">
            {split.map((x, i) => {
              const set = (patch) => setSplit(split.map((y, j) => (j === i ? { ...y, ...patch } : y)));
              return (
              <div key={i} className="flex gap-2">
                <select aria-label="Payment method" value={x.method} onChange={(e) => set({ method: e.target.value })} className="rounded-xl bg-white/10 p-2 text-sm">
                  {Object.entries(METHODS).map(([v, l]) => <option key={v} value={v} className="text-black">{l}</option>)}</select>
                <input inputMode="numeric" aria-label="Amount" value={x.amount ? Number(x.amount).toLocaleString('en-US') : ''} onChange={(e) => set({ amount: e.target.value.replace(/\D/g, '') })} className="w-full rounded-xl bg-white p-2 font-bold text-black" />
              </div>); })}
            <button type="button" onClick={() => setSplit([...split, { method: 'card', amount: '' }])} className="text-xs underline">Add method</button>
            <p className="text-sm font-bold">{splitSum === payable ? 'Amounts match the total' : splitSum < payable ? `Remaining: UGX ${(payable - splitSum).toLocaleString()}` : `Over by UGX ${(splitSum - payable).toLocaleString()}`}</p>
          </div>)}
        {terms !== 'later' && !splitting && payable > 0 && (
          <select aria-label="Payment method" value={method} onChange={(e) => setMethod(e.target.value)} className="mb-3 w-full rounded-xl bg-white/10 p-2 text-sm">
            {Object.entries(METHODS).map(([v, l]) => <option key={v} value={v} className="text-black">{l}</option>)}</select>)}
        {(cashNow || terms === 'part') && cart.length > 0 && (
          <div className="mb-3 space-y-2">
            <label className="block text-sm">{terms === 'part' ? 'Amount paid now (UGX)' : 'Amount received (UGX)'}
              <input type="text" inputMode="numeric" value={received ? Number(received).toLocaleString('en-US') : ''} onChange={(e) => setReceived(e.target.value.replace(/\D/g, ''))} className="mt-1 w-full rounded-xl bg-white p-2 text-lg font-bold text-black" />
            </label>
            {cashNow && <button type="button" onClick={() => setReceived(String(payable))} className="text-xs underline">Exact amount</button>}
            {received !== '' && (terms === 'part'
              ? <p className={`text-xl font-black ${enough ? 'text-radi-orange' : 'text-red-400'}`}>{enough ? `On credit: UGX ${balance.toLocaleString()}` : 'Must be less than the total'}</p>
              : <p className={`text-xl font-black ${enough ? 'text-green-400' : 'text-red-400'}`}>
                {change < 0 ? `Short by UGX ${(-change).toLocaleString()}` : enough ? `Change: UGX ${change.toLocaleString()}` : 'Check the amount'}</p>)}
          </div>)}
        {terms === 'later' && cart.length > 0 && <p className="mb-3 text-sm font-bold text-radi-orange">On credit: UGX {payable.toLocaleString()}</p>}
        <button onClick={checkout} disabled={!cart.length || !enough || blocked || stale || unsafe} className="w-full rounded-2xl bg-radi-orange p-3 font-black shadow-orange disabled:opacity-40">
          {terms === 'later' ? `Create invoice, UGX ${total.toLocaleString()}` : terms === 'part' ? 'Record part payment' : `Charge UGX ${payable.toLocaleString()}`}</button>
        {stale && <p className="mt-2 text-sm font-bold text-red-400">Sales have waited over {OFFLINE_DAYS} days to sync. Connect to the internet to keep selling.</p>}
        {credit && cart.length > 0 && !customer && <p className="mt-2 text-center text-xs opacity-70">Choose a customer to continue</p>}
        {last && !cart.length && (
          <div className="mt-3 space-y-1 rounded-xl bg-white/10 p-3 text-sm">
            {last.lines.map((l, i) => <div key={i} className="flex justify-between gap-2"><span>{describeQty(l)} x {l.name}</span><span>{(l.gross + Number(l.discount || 0)).toLocaleString()}</span></div>)}
            {last.discount > 0 && <div className="flex justify-between text-radi-orange"><span>Discount</span><span>−{last.discount.toLocaleString()}</span></div>}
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
              <a href={whatsappLink(last, shop)} target="_blank" rel="noreferrer" className="block w-full rounded-xl border border-white/40 p-2 text-center font-bold">Send receipt on WhatsApp</a>
            </>)}
          </div>)}
        {failed && <p className="mt-2 text-center text-sm font-bold text-red-400">{failed}</p>}
        {msg && <p className="mt-2 text-center text-sm font-bold text-radi-orange">{msg}</p>}
      </aside>
    </div>
    <SalesHistory names={names} userName={biz.userName} branchId={biz.role === 'owner' ? null : branchId} uid={biz.ownerUid} shop={shop} queued={loadQ()} onPay={queuePayment} />
    </>);
}