import { collection, query, where } from 'firebase/firestore';
import { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { saveProduct } from '../lib/store.js';
import { db } from '../firebase/config.js';
import { useBusiness } from '../lib/business.js';
import { useLive, ugx } from '../hooks/useLive.js';
import BarcodeLabel from '../features/inventory/BarcodeLabel.jsx';
import CameraScanner from '../components/CameraScanner.jsx';
import { newBarcode } from '../lib/barcode.js';
import ImportInventory from '../features/inventory/ImportInventory.jsx';
import BestSellers from '../features/inventory/BestSellers.jsx';
import Lifecycle from '../features/inventory/LifeCycle.jsx';
import UnitsEditor from '../features/inventory/UnitsEditor.jsx';
import StockCount from '../features/inventory/StockCount.jsx';
import { downloadShelfLabels } from '../features/inventory/labelSheet.js';
import ItemsTable from '../features/inventory/ItemsTable.jsx';
import { BranchPicker } from '../features/branches/Branches.jsx';
import RestockModal from '../features/inventory/RestockModal.jsx';
import Payables from '../features/inventory/Payables.jsx';
import Insights from '../features/inventory/Insights.jsx';
import { holdsStock } from '../lib/intelligence.js';
import ProGate from '../features/inventory/ProGate.jsx';
import { exportInventory } from '../lib/exportInventory.js';
import { daysLeft, nextExpiryMap, onHandMap, stockAlerts } from '../lib/inventoryAnalytics.js';
import { Alert, Field, Modal, btn, inputCls } from '../components/ui.jsx';

const BLANK = { name: '', sku: '', barcode: '', category: '', unit: 'pc', price: '', cost: '', openingQty: '', batch: '', expiry: '', reorderLevel: '', variants: '', units: [], tiers: [], components: [], taxCategory: 'standard', custom: {}, isService: false, minutes: '' };

export default function InventoryPage() {
  const biz = useBusiness(); const o = biz.ownerUid;
  const products = useLive(() => o && query(collection(db, 'products'), where('uid', '==', o)), [o]);
  const allStock = useLive(() => o && query(collection(db, 'stock'), where('uid', '==', o)), [o]);
  const stock = useMemo(() => ({ ...allStock, items: allStock.items.filter((s) => (s.branchId || 'main') === biz.branchId) }), [allStock.items, allStock.loading, allStock.error, biz.branchId]);
  const [form, setForm] = useState(null); const [q, setQ] = useState(''); const [busy, setBusy] = useState(false);
  const [note, setNote] = useState({ kind: 'success', text: '' }); const [showImport, setShowImport] = useState(false);
  const [label, setLabel] = useState(null); const [scanning, setScanning] = useState(false);
  const [restock, setRestock] = useState(null);   // null = closed, { productId? } = open
  const [tab, setTab] = useState(useLocation().state?.tab || 'items'); const [filter, setFilter] = useState('all');
  const type = biz.type || { fields: [] }, service = biz.sector === 'service';
  const stocked = products.items.filter(holdsStock);   // services and recipes hold no stock of their own

  const onHand = useMemo(() => onHandMap(stock.items), [stock.items]);
  const nextExpiry = useMemo(() => nextExpiryMap(stock.items), [stock.items]);
  // Per-item facts used by the Pro table and filters: on hand, stock value, next expiry.
  const info = useMemo(() => {
    const m = new Map(); products.items.forEach((p) => m.set(p.id, { n: 0, value: 0, expiry: nextExpiry.get(p.id) || '' }));
    stock.items.forEach((s) => { const x = m.get(s.productId); if (x) { x.n += s.qty; x.value += s.qty * (s.avgCost || 0); } });
    return m;
  }, [products.items, stock.items, nextExpiry]);
  const alertIds = useMemo(() => { const m = new Map(); stockAlerts(products.items, onHand).forEach((a) => m.set(a.p.id, a.status)); return m; }, [products.items, onHand]);
  const customKeys = useMemo(() => [...new Set(products.items.flatMap((p) => Object.keys(p.custom || {})))].sort(), [products.items]);
  const counts = useMemo(() => ({
    low: [...alertIds.values()].filter((v) => v === 'low').length, out: [...alertIds.values()].filter((v) => v === 'out').length,
    soon: [...nextExpiry.values()].filter((d) => daysLeft(d) >= 0 && daysLeft(d) <= 30).length, expired: [...nextExpiry.values()].filter((d) => daysLeft(d) < 0).length,
  }), [alertIds, nextExpiry]);
  const passes = (p) => ({ all: true, low: alertIds.get(p.id) === 'low', out: alertIds.get(p.id) === 'out',
    soon: nextExpiry.has(p.id) && daysLeft(nextExpiry.get(p.id)) >= 0 && daysLeft(nextExpiry.get(p.id)) <= 30, expired: nextExpiry.has(p.id) && daysLeft(nextExpiry.get(p.id)) < 0 })[filter];
  const rows = products.items.filter((p) => (!biz.isPro || passes(p)) && `${p.name} ${p.sku} ${p.barcode} ${p.category}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  if (biz.loading) return <p className="p-6 text-sm text-gray-500">Loading…</p>;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setNote({ text: '' });
    try {
      // Items without a barcode get one; a manufacturer's barcode is kept.
      const barcode = String(form.barcode || '').trim() || (form.isService ? '' : newBarcode(new Set(products.items.map((p) => p.barcode))));
      // "S, M, L" makes one item per variant, each with its own barcode and stock
      const variants = form.id ? [] : [...new Set(String(form.variants || '').split(',').map((v) => v.trim()).filter(Boolean))];
      let created = false;
      if (variants.length) {
        const taken = new Set(products.items.map((p) => p.barcode)), done = [];
        for (const v of variants) {
          const code = newBarcode(taken); taken.add(code);
          try { await saveProduct(biz, { ...form, name: `${form.name} - ${v}`, sku: form.sku && `${form.sku}-${v}`, barcode: code, custom: { ...form.custom, variantOf: form.name, variant: v } }); done.push(v); }
          catch (x) { setForm({ ...form, variants: variants.filter((y) => !done.includes(y)).join(', ') }); throw x; }
        }
      } else ({ created } = await saveProduct(biz, { ...form, barcode }));
      setForm(null); setScanning(false); setNote({ kind: 'success', text: 'Item saved.' });
      if (created && barcode) setLabel({ name: form.name, price: form.price, barcode });
    }
    catch (x) { setNote({ kind: 'error', text: x.message }); }
    setBusy(false);
  };
  const edit = (p) => setForm({ ...BLANK, ...p, custom: p.custom || {} });
  const add = (isService = false) => setForm({ ...BLANK, taxCategory: type.defaultTax, isService, unit: isService ? (type.booking?.nights ? 'night' : 'service') : 'pc' });

  return (
    <div className="space-y-4 p-4">
      <BranchPicker biz={biz} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-black">{service ? 'Services & Supplies' : 'Inventory'} <span className="text-sm font-normal text-gray-400">{products.items.length}{biz.isPro ? '' : ` / ${biz.limits.products}`} items</span></h1>
        <div className="flex flex-wrap gap-2">
          {biz.isPro && <button className={btn.outline} disabled={!products.items.length} onClick={() => exportInventory({ products: products.items, info })}>Export Excel</button>}
          <button className={btn.outline} disabled={!rows.some((p) => p.barcode)} onClick={() => downloadShelfLabels(rows)}>Shelf labels</button>
          <button className={btn.outline} disabled={!stocked.length} onClick={() => setRestock({})}>Restock</button>
          <button className={btn.outline} onClick={() => setShowImport(!showImport)}>Import Excel{!biz.isPro && ' 🔒'}</button>{service && <button className={btn.primary} onClick={() => add(true)}>+ Add service</button>}<button className={service ? btn.outline : btn.primary} onClick={() => add(false)}>+ Add {service ? 'supply / product' : 'item'}</button></div>
      </div>
      <div className="flex gap-1 overflow-x-auto rounded-2xl bg-gray-100 p-1 text-xs font-black sm:text-sm">
        {[['items', 'Items'], ['smart', `Insights${biz.isPro ? '' : ' 🔒'}`], ['best', `${service ? 'Popular' : 'Sellers'}${biz.isPro ? '' : ' 🔒'}`], ['life', `Lifecycle${biz.isPro ? '' : ' 🔒'}`], ['count', `Count${biz.isPro ? '' : ' 🔒'}`], ['owed', 'Payables']].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`flex-auto shrink-0 whitespace-nowrap rounded-xl px-3 py-2 ${tab === k ? 'bg-white shadow' : 'text-gray-500'}`}>{l}
            {k === 'life' && biz.isPro && counts.out + counts.low + counts.expired + counts.soon > 0 && <span className="ml-1 rounded-full bg-radi-orange px-1.5 text-xs text-white">{counts.out + counts.low + counts.expired + counts.soon}</span>}</button>))}
      </div>
      <Alert kind={note.kind}>{note.text}</Alert><Alert>{biz.error || products.error}</Alert>
      {showImport && <ImportInventory biz={biz} businessType={biz.owner?.businessType || 'retail'} type={biz.type} onDone={() => setShowImport(false)} />}
      {tab === 'smart' && (biz.isPro ? <Insights biz={biz} products={products.items} stock={stock.items} />
        : <ProGate title="Smart insights" points={service
          ? ['Which supplies will run out, and how much to order', 'How many more of each service your supplies allow', 'Low-margin services and your busiest times']
          : ['Days of stock left and how much to order', 'Items likely to expire before they sell', 'Low-margin, slow and overstocked items, and your busiest times']} />)}
      {tab === 'best' && (biz.isPro ? <BestSellers biz={biz} products={products.items} stock={stock.items} />
        : <ProGate title="Best-selling items" points={['Rank every item by revenue or units, with its % share of sales', 'A / B / C class so you know which items must never run out', 'Spot dead stock: items in stock that aren’t selling']} />)}
      {tab === 'life' && (biz.isPro ? <Lifecycle biz={biz} products={products.items} stock={stock.items} />
        : <ProGate title="Stock life-cycle tracking" points={['Expiry dates by batch: expired, ≤ 7, ≤ 30, ≤ 90 days', 'Low and out-of-stock alerts with suggested order quantities', 'Filter incoming and outgoing stock by date and type', 'One-tap write-off of expired stock']} />)}

      {tab === 'count' && (biz.isPro ? <StockCount biz={biz} products={stocked} stock={stock.items} />
        : <ProGate title="Stock counts and write-offs" points={['Count by category and correct differences', 'Record damaged, expired, stolen or internal-use stock']} />)}
      {tab === 'owed' && <Payables biz={biz} />}

      {tab === 'items' && (<>
        <input className={inputCls} type="search" placeholder="Search name, SKU, barcode or category" value={q} onChange={(e) => setQ(e.target.value)} />
        {biz.isPro ? (<>
          {(() => {
            const all = [...info.values()], cost = all.reduce((s, x) => s + x.value, 0), retail = products.items.reduce((s, p) => s + Math.max(info.get(p.id)?.n || 0, 0) * (p.price || 0), 0);
            return <div className="grid grid-cols-3 gap-2">{[['Stock at cost', cost], ['At selling price', retail], ['Possible gross profit', retail - cost]].map(([l, v]) => (
              <div key={l} className="rounded-2xl bg-white p-3 shadow-premium"><p className="text-xs text-gray-500">{l}</p><b>{ugx(v)}</b></div>))}</div>;
          })()}
          <div className="flex flex-wrap gap-2">
            {[['all', 'All', products.items.length], ['low', 'Low stock', counts.low], ['out', 'Out of stock', counts.out], ['soon', 'Expiring ≤30d', counts.soon], ['expired', 'Expired', counts.expired]].map(([k, l, n]) => (
              <button key={k} onClick={() => setFilter(k)} className={`rounded-full px-3 py-1.5 text-xs font-black ${filter === k ? 'bg-radi-orange text-white' : 'bg-white text-gray-600 shadow-premium'}`}>{l} ({n})</button>))}
          </div>
          <ItemsTable rows={rows} info={info} customKeys={customKeys} ownerUid={biz.ownerUid} onOpen={edit} onRestock={(p) => setRestock({ productId: p.id })} />
        </>) : (<>
          <div className="overflow-hidden rounded-3xl bg-white shadow-premium">
            {!rows.length && <p className="p-6 text-center text-sm text-gray-500">{products.loading ? 'Loading…' : service ? 'Nothing yet. Add your services (rooms, hairstyles, menu items) and the supplies they use.' : 'No items yet. Add one, or import an Excel sheet.'}</p>}
            {rows.map((p) => { const n = onHand.get(p.id) || 0; const low = p.reorderLevel > 0 && n <= p.reorderLevel; return (
              <div key={p.id} className="flex items-center gap-2 border-b p-3 last:border-0 hover:bg-orange-50">
                <button onClick={() => edit(p)} className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left">
                  <span className="min-w-0"><span className="block truncate font-bold">{p.name}</span><span className="text-xs text-gray-500">{[p.category, p.sku || p.barcode].filter(Boolean).join(' · ')}</span></span>
                  <span className="shrink-0 text-right"><b className="block text-sm">{ugx(p.price)}</b><span className={`text-xs font-bold ${low ? 'text-red-600' : 'text-gray-500'}`}>{p.isService ? 'Service' : <>{n} {p.unit}{low && ' · low'}</>}</span></span>
                </button>
                {holdsStock(p) && <button onClick={() => setRestock({ productId: p.id })} className="shrink-0 rounded-xl border-2 border-gray-200 px-3 py-1 text-xs font-black hover:border-orange-400">Restock</button>}
              </div>); })}
          </div>
          <p className="text-center text-xs text-gray-500">Free plan: up to {biz.limits.products} items. <b>Pro</b> adds unlimited items, custom tables, best sellers and expiry tracking (see the tabs above).</p>
        </>)}
      </>)}

      {form && (
        <Modal title={`${form.id ? 'Edit' : 'New'} ${form.isService ? 'service' : service ? 'supply / product' : 'item'}`} onClose={() => { setForm(null); setScanning(false); }}>
          <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" required className="sm:col-span-2"><input className={inputCls} required value={form.name} onChange={set('name')} /></Field>
            <Field label="Selling price (UGX, VAT-inclusive)" required><input className={inputCls} type="number" min="0" required value={form.price} onChange={set('price')} /></Field>
            {form.isService && (!type.booking?.nights || type.bookings?.some((b) => !b.nights)) && <Field label="Duration (minutes)"><input className={inputCls} type="number" min="0" value={form.minutes || ''} onChange={set('minutes')} /></Field>}
            <Field label={form.isService ? 'Direct cost (UGX, optional)' : 'Cost price (UGX)'}><input className={inputCls} type="number" min="0" value={form.cost} onChange={set('cost')} /></Field>
            {!form.id && !form.isService && <Field label="Opening quantity"><input className={inputCls} type="number" min="0" value={form.openingQty} onChange={set('openingQty')} /></Field>}
            {!form.id && !form.isService && biz.isPro && <Field label="Batch no. (optional)"><input className={inputCls} value={form.batch} onChange={set('batch')} /></Field>}
            {!form.id && !form.isService && biz.isPro && <Field label="Expiry date (optional)"><input className={inputCls} type="date" value={form.expiry} onChange={set('expiry')} /></Field>}
            {!form.isService && (<>
            <Field label="Reorder level"><input className={inputCls} type="number" min="0" value={form.reorderLevel} onChange={set('reorderLevel')} /></Field>
            <Field label="SKU"><input className={inputCls} value={form.sku} onChange={set('sku')} /></Field>
            <div>
              <Field label="Barcode"><input className={inputCls} placeholder="Leave blank to create one" value={form.barcode} onChange={set('barcode')} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} /></Field>
              <button type="button" className="text-sm font-bold underline" onClick={() => setScanning(!scanning)}>{scanning ? 'Close camera' : 'Scan with camera'}</button>
              {scanning && <CameraScanner onScan={(code) => { setForm((f) => f && { ...f, barcode: code }); setScanning(false); }} />}
            </div>
            </>)}
            <Field label="Category"><input className={inputCls} value={form.category} onChange={set('category')} /></Field>
            <Field label="Unit"><input className={inputCls} placeholder="pc, kg, box…" value={form.unit} onChange={set('unit')} /></Field>
            <Field label="Tax"><select className={inputCls} value={form.taxCategory} onChange={set('taxCategory')}><option value="standard">Standard 18% VAT</option><option value="zero">Zero-rated</option><option value="exempt">Exempt</option></select></Field>
            {!form.isService && (<>
            {!form.id && <Field label="Variants (optional, e.g. S, M, L)" className="sm:col-span-2"><input className={inputCls} value={form.variants} onChange={set('variants')} /></Field>}
            <UnitsEditor unit={form.unit} price={form.price} units={form.units || []} tiers={form.tiers || []} onChange={(patch) => setForm({ ...form, ...patch })} />
            </>)}
            <div className="space-y-2 sm:col-span-2">
              <p className="text-sm font-black">{form.isService ? 'Supplies used each time (optional)' : 'Bundle or recipe parts (leave empty for a normal item)'}</p>
              {(form.components || []).map((c, i) => {
                const change = (patch) => setForm({ ...form, components: form.components.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
                return (
                <div key={i} className="flex gap-2">
                  <select aria-label="Part" className={inputCls} value={c.productId} onChange={(e) => change({ productId: e.target.value })}><option value="">Choose item…</option>
                    {stocked.filter((p) => p.id !== form.id).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>)}</select>
                  <input aria-label="Quantity used" type="number" min="0" step="any" className={`${inputCls} !w-28`} value={c.qty} onChange={(e) => change({ qty: e.target.value })} />
                  <button type="button" className="text-xs font-bold underline" onClick={() => setForm({ ...form, components: form.components.filter((_, k) => k !== i) })}>Remove</button>
                </div>); })}
              <button type="button" className="text-sm font-bold underline" onClick={() => setForm({ ...form, components: [...(form.components || []), { productId: '', qty: 1 }] })}>+ Add {form.isService ? 'supply' : 'part'}</button>
            </div>
            {type.fields.map((f) => <Field key={f} label={f.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())}>
              <input className={inputCls} value={form.custom[f] || ''} onChange={(e) => setForm({ ...form, custom: { ...form.custom, [f]: e.target.value } })} /></Field>)}
            <div className="flex gap-2 sm:col-span-2"><button type="button" className={btn.outline} onClick={() => { setForm(null); setScanning(false); }}>Cancel</button>{form.id && !form.isService && <button type="button" className={btn.outline} onClick={() => { setRestock({ productId: form.id }); setForm(null); setScanning(false); }}>Restock</button>}{form.id && form.barcode && <button type="button" className={btn.outline} onClick={() => { setLabel(form); setForm(null); setScanning(false); }}>Barcode label</button>}<button className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
          </form>
        </Modal>)}
      {restock && <RestockModal biz={biz} products={stocked} info={info} productId={restock.productId} onClose={() => setRestock(null)} onDone={(text) => { setRestock(null); setNote({ kind: 'success', text }); }} />}
      {label && <Modal title="Barcode label" onClose={() => setLabel(null)}><BarcodeLabel {...label} /></Modal>}
    </div>);
}