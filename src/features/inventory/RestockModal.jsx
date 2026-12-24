import { useMemo, useRef, useState } from 'react';
import { receiveGoods } from '../../lib/queued.js';
import { toIsoDate } from '../../lib/inventoryAnalytics.js';
import { ugx } from '../../hooks/useLive.js';
import { baseUnit, formatStock, plural, sellUnits, unitDef } from '../../lib/pricing.js';
import { Alert, Field, Modal, btn, inputCls } from '../../components/ui.jsx';

const newGrnId = () => `grn_${Date.now().toString(36)}${(globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)).replace(/-/g, '').slice(0, 8)}`;
export const PAY_METHODS = [['cash', 'Cash'], ['mobile', 'Mobile money'], ['bank', 'Bank']];

/**
 * Restock = receive a new batch of an existing item (free and Pro).
 * One write adds the quantity, re-averages the cost (stock value rises), appends the batch (Pro: batch no. + expiry),
 * logs a RECEIPT movement and posts the journal entry. Goods taken on credit (paid in part, or not at all) are booked
 * as money owed to the supplier and show up under Payables until they are paid.
 * `info` = Map(productId → { n: on hand, value: stock value }) from the Inventory page.
 * Goods can be received in any of the item's units ("10 boxes" at the cost per box). Stock is kept in the base unit, so the
 * line sent to the server is converted: qty = boxes x pieces per box, unitCost = cost per box / pieces per box.
 */
const costFor = (prod, unitName) => (prod?.cost ? String(Math.round(prod.cost * unitDef(prod, unitName).factor * 100) / 100) : '');
export default function RestockModal({ biz, products, info, productId, onClose, onDone }) {
  const sorted = useMemo(() => [...products].sort((a, b) => a.name.localeCompare(b.name)), [products]);
  const first = sorted.find((p) => p.id === productId) || sorted[0];
  const [id, setId] = useState(first?.id || '');
  const [qty, setQty] = useState('');
  const [unit, setUnit] = useState(first ? baseUnit(first) : '');   // the unit the goods arrive in
  const [cost, setCost] = useState(first?.cost ? String(first.cost) : '');
  const [batch, setBatch] = useState('');
  const [extra, setExtra] = useState('');   // transport, duty, offloading
  const [expiry, setExpiry] = useState('');
  const [supplier, setSupplier] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');   // supplier's EFRIS invoice / receipt number
  const [mode, setMode] = useState('full');          // full | part | none
  const [paidAmt, setPaidAmt] = useState('');
  const [method, setMethod] = useState('cash');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const grnId = useRef(newGrnId());   // one id per open modal: a double-tap or retry can't receive the goods twice

  const p = sorted.find((x) => x.id === id);
  const cur = info.get(id) || { n: 0, value: 0 };
  const q = Number(qty) || 0, c = Number(cost) || 0;           // q and c are in the chosen unit (boxes, sacks, pcs)
  const U = p ? unitDef(p, unit) : { name: '', factor: 1 };
  const baseQ = Math.round(q * U.factor * 1000) / 1000;        // the same goods in the base unit
  const landed = mode === 'full' ? Math.round(Number(extra) || 0) : 0;   // only when paid now, so it is never booked as owed to the supplier
  const total = Math.round(q * c) + landed, newN = Math.round((cur.n + baseQ) * 1000) / 1000, newValue = Math.round(cur.value + total);
  const paid = mode === 'full' ? total : mode === 'none' ? 0 : Math.min(Math.round(Number(paidAmt) || 0), total);
  const owed = total - paid;

  const pick = (e) => { const np = sorted.find((x) => x.id === e.target.value); setId(e.target.value); setUnit(np ? baseUnit(np) : ''); setCost(costFor(np, np ? baseUnit(np) : '')); };
  const pickUnit = (e) => { setUnit(e.target.value); setCost(costFor(p, e.target.value)); };
  const submit = async (e) => {
    e.preventDefault(); setError('');
    if (!p) return setError('Choose an item to restock.');
    if (!(q > 0)) return setError('Enter a quantity greater than zero.');
    if (U.factor > 1 && !Number.isInteger(q)) return setError(`${plural(U.name)} must be whole numbers. Receive loose ${plural(baseUnit(p))} in ${baseUnit(p)}.`);
    if (!(c >= 0) || cost === '') return setError(`Enter the cost price per ${U.name} (0 if free).`);
    if (mode === 'part' && !(Number(paidAmt) > 0 && Number(paidAmt) < total)) return setError('Part payment must be more than 0 and less than the total cost.');
    if (owed > 0 && !supplier.trim()) return setError('Enter the supplier you owe.');
    setBusy(true);
    try {
      const res = await receiveGoods(biz, { grnId: grnId.current, supplier, efrisInvoiceNo: invoiceNo, paid, method, dueDate: owed > 0 ? due || null : null,
        lines: [{ productId: p.id, name: p.name, qty: baseQ, unitCost: Math.round(((q * c + landed) / baseQ) * 10000) / 10000, unit: U.name, unitQty: q, unitCostPerUnit: (q * c + landed) / q, ...(biz.isPro && { batch: batch.trim(), expiry: toIsoDate(expiry) }) }] });
      onDone(res.queued ? 'Restock saved on this device. Stock updates after it syncs.' : res.duplicate ? 'This restock was already recorded.'
        : `Restocked ${p.name}: +${q} ${plural(U.name, q)}${U.factor > 1 ? ` (${baseQ} ${plural(baseUnit(p), baseQ)})` : ''}. Now ${formatStock(p, newN)} in stock.${res.owed > 0 ? ` You owe ${supplier.trim()} ${ugx(res.owed)}.` : ''}`);
    } catch (x) { setError(x.message); setBusy(false); }
  };

  return (
    <Modal title="Restock item" onClose={onClose}>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field label="Item" required className="sm:col-span-2">
          <select className={inputCls} value={id} onChange={pick} required>{sorted.map((x) => <option key={x.id} value={x.id}>{x.name}{x.sku ? ` (${x.sku})` : ''}</option>)}</select>
        </Field>
        {p && sellUnits(p).length > 1 && (
          <Field label="Received in" className="sm:col-span-2"><select className={inputCls} value={unit} onChange={pickUnit}>
            {sellUnits(p).map((u) => <option key={u.name} value={u.name}>{u.name}{u.base ? '' : ` (${u.factor} ${plural(baseUnit(p), u.factor)})`}</option>)}</select></Field>)}
        <Field label={`Quantity received${U.name ? ` (${plural(U.name)})` : ''}`} required><input className={inputCls} type="number" min="0" step={U.factor > 1 ? '1' : 'any'} required autoFocus value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        <Field label={`Cost price per ${U.name || 'unit'} (UGX)`} required><input className={inputCls} type="number" min="0" step="any" required value={cost} onChange={(e) => setCost(e.target.value)} /></Field>
        {mode === 'full' && <Field label="Transport, duty and other costs (UGX)" className="sm:col-span-2"><input className={inputCls} type="number" min="0" value={extra} onChange={(e) => setExtra(e.target.value)} /></Field>}
        {biz.isPro && <Field label="Batch no. (optional)"><input className={inputCls} value={batch} onChange={(e) => setBatch(e.target.value)} /></Field>}
        {biz.isPro && <Field label="Expiry date (optional)"><input className={inputCls} type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></Field>}

        <Field label="Supplier" className="sm:col-span-2"><input className={inputCls} placeholder={mode === 'full' ? 'Optional' : 'Who do you owe?'} value={supplier} onChange={(e) => setSupplier(e.target.value)} /></Field>
        <Field label="Supplier’s EFRIS invoice / receipt no. (if they use EFRIS)" className="sm:col-span-2"><input className={inputCls} maxLength={60} value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} /></Field>
        <Field label="Payment" className="sm:col-span-2">
          <div className="flex gap-1 rounded-2xl bg-gray-100 p-1 text-sm font-black">
            {[['full', 'Paid in full'], ['part', 'Paid part'], ['none', 'Pay later']].map(([k, l]) => (
              <button type="button" key={k} onClick={() => setMode(k)} className={`flex-1 rounded-xl py-2 ${mode === k ? 'bg-white shadow' : 'text-gray-500'}`}>{l}</button>))}
          </div>
        </Field>
        {mode === 'part' && <Field label="Amount paid now (UGX)" required><input className={inputCls} type="number" min="1" max={total || undefined} required value={paidAmt} onChange={(e) => setPaidAmt(e.target.value)} /></Field>}
        {mode !== 'none' && <Field label="Paid by"><select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value)}>{PAY_METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
        {owed > 0 && <Field label="Promise to pay by (optional)"><input className={inputCls} type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>}

        <div className="rounded-2xl bg-orange-50 p-3 text-sm sm:col-span-2">
          {U.factor > 1 && q > 0 && <div className="flex justify-between"><span className="text-gray-600">Adds</span><b>{baseQ} {plural(baseUnit(p), baseQ)} · UGX {Math.round(total / baseQ).toLocaleString()} each</b></div>}
          <div className="flex justify-between"><span className="text-gray-600">In stock</span><b>{p ? `${formatStock(p, cur.n)} → ${formatStock(p, newN)}` : ''}</b></div>
          <div className="flex justify-between"><span className="text-gray-600">Stock value</span><b>{ugx(cur.value)} → {ugx(newValue)}</b></div>
          <div className="flex justify-between"><span className="text-gray-600">This batch costs</span><b>{ugx(total)}</b></div>
          <div className="flex justify-between"><span className="text-gray-600">Paid now</span><b>{ugx(paid)}</b></div>
          {owed > 0 && <div className="flex justify-between text-red-700"><span>Still owed to supplier</span><b>{ugx(owed)}</b></div>}
        </div>
        <div className="sm:col-span-2"><Alert>{error}</Alert></div>
        <div className="flex gap-2 sm:col-span-2"><button type="button" className={btn.outline} onClick={onClose}>Cancel</button><button className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Add to stock'}</button></div>
      </form>
    </Modal>);
}