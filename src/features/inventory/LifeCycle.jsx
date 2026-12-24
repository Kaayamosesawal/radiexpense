import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { useMemo, useState } from 'react';
import { db } from '../../firebase/config.js';
import { ugx, useLive } from '../../hooks/useLive.js';
import { adjustStock } from '../../lib/queued.js';
import { DAY, EXPIRY_BANDS, MOVE_LABEL, expiryRows, fmtDate, isIncoming, isOutgoing, onHandMap, startOfToday, stockAlerts } from '../../lib/inventoryAnalytics.js';
import { Alert, Chip, btn, inputCls } from '../../components/ui.jsx';
import { printPdf } from '../../lib/pdf.js';
import { holdsStock, usageMap } from '../../lib/intelligence.js';
import { formatStock } from '../../lib/pricing.js';

const TABS = [['alerts', 'Stock alerts'], ['expiry', 'Expiry'], ['in', 'Incoming'], ['out', 'Outgoing']];
const BAND_TONE = { expired: 'red', week: 'red', month: 'amber', sixty: 'amber', quarter: 'amber', ok: 'green' };

export default function Lifecycle({ biz, products, stock }) {
  const o = biz.ownerUid; const [tab, setTab] = useState('alerts'); const [band, setBand] = useState('all');
  const [lead, setLead] = useState(7);   // supplier delivery days
  const [days, setDays] = useState(30); const [type, setType] = useState('all'); const [note, setNote] = useState({ kind: 'success', text: '' }); const [busy, setBusy] = useState('');

  const onHand = useMemo(() => onHandMap(stock), [stock]);
  // Order enough for 7 days of delivery time plus 14 days of selling, at the last 30 days' rate
  const recent = useLive(() => query(collection(db, 'sales'), where('uid', '==', o), where('createdAt', '>=', startOfToday() - 29 * DAY), orderBy('createdAt', 'desc'), limit(3000)), [o]);
  const alerts = useMemo(() => {
    const sold = usageMap(recent.items, products);   // services count as the supplies they use
    const list = new Map(stockAlerts(products, onHand).map((a) => [a.p.id, a]));
    products.forEach((p) => {
      const rate = (sold.get(p.id) || 0) / 30, n = onHand.get(p.id) || 0;
      if (!rate || !holdsStock(p)) return;
      const old = list.get(p.id);
      if (old || n / rate <= lead) list.set(p.id, { p, n, status: old?.status || (n <= 0 ? 'out' : 'low'), suggest: Math.max(old?.suggest || 0, Math.ceil(rate * (lead + 14) - n)) });
    });
    return [...list.values()];
  }, [products, onHand, recent.items, lead]);
  const purchaseOrder = () => printPdf({
    title: 'Purchase order', subtitle: `${biz.owner?.businessName || ''} | ${fmtDate(Date.now())} | costs in UGX are estimates`,
    headers: ['Item', 'In stock', 'Order', 'Est. cost'],
    rows: alerts.map((r) => [r.p.name, formatStock(r.p, r.n), formatStock(r.p, r.suggest), Math.round(r.suggest * (r.p.cost || 0)).toLocaleString()]),
    filename: 'purchase-order.pdf',
  });
  const exp = useMemo(() => expiryRows(stock, products), [stock, products]);
  const shownExp = exp.filter((r) => (band === 'all' ? true : band === 'expired' ? r.band === 'expired' : r.days >= 0 && r.days <= { week: 7, month: 30, sixty: 60, quarter: 90 }[band]));

  const since = useMemo(() => startOfToday() - (days - 1) * DAY, [days]);
  const moving = tab === 'in' || tab === 'out';
  const moves = useLive(() => moving && query(collection(db, 'stockMovements'), where('uid', '==', o), where('createdAt', '>=', since), orderBy('createdAt', 'desc'), limit(1000)), [o, since, moving]);
  const name = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const list = moves.items.filter((m) => (tab === 'in' ? isIncoming(m) : isOutgoing(m)) && (type === 'all' || m.type === type));
  const totalQty = list.reduce((s, m) => s + Math.abs(m.qty), 0), totalVal = list.reduce((s, m) => s + Math.abs(m.value || 0), 0);

  const counts = { alerts: alerts.length, expiry: exp.filter((r) => r.band !== 'ok' && r.days <= 30).length };

  // Writes off every expired batch of a product in one go. FEFO takes the earliest-expiry stock first, which is exactly the expired batches.
  const writeOff = async (productId, branchId, qty, label) => {
    if (!window.confirm(`Write off ${qty} expired unit(s) of ${label}? This posts a loss to your books and cannot be undone.`)) return;
    setBusy(`${branchId}|${productId}`);
    try { await adjustStock(biz, { adjId: `wo_${productId}_${Date.now()}`, branchId, productId, qtyDelta: -qty, reason: 'Expired stock', writeOff: true }); setNote({ kind: 'success', text: `${label}: expired stock written off.` }); }
    catch (e) { setNote({ kind: 'error', text: e.message }); }
    setBusy('');
  };
  const expiredByProduct = new Map();
  exp.filter((r) => r.band === 'expired').forEach((r) => { const k = `${r.branchId}|${r.productId}`; const c = expiredByProduct.get(k) || { ...r, qty: 0 }; c.qty += r.qty; expiredByProduct.set(k, c); });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={tab === k ? btn.primary : btn.outline}>{l}{counts[k] > 0 && <span className="ml-1.5 rounded-full bg-white/30 px-1.5 text-xs">{counts[k]}</span>}</button>)}
      </div>
      <Alert kind={note.kind}>{note.text}</Alert><Alert>{moves.error}</Alert>

      {tab === 'alerts' && <label className="mr-2 text-sm">Supplier delivery days <input type="number" min="1" value={lead} onChange={(e) => setLead(Math.max(1, Number(e.target.value) || 1))} className="w-20 rounded border p-1" /></label>}
      {tab === 'alerts' && alerts.length > 0 && <button className={btn.outline} onClick={purchaseOrder}>Download purchase order</button>}
      {tab === 'alerts' && (
        <div className="overflow-x-auto rounded-3xl bg-white shadow-premium">
          <table className="w-full min-w-[30rem] text-left text-sm"><thead><tr className="text-xs text-gray-500"><th className="p-3">Item</th><th>Status</th><th className="text-right">On hand</th><th className="text-right">Reorder at</th><th className="p-3 text-right">Suggested order</th></tr></thead>
            <tbody>
              {!alerts.length && <tr><td colSpan={5} className="p-6 text-center text-gray-500">All items are above their reorder level 👍 (set a reorder level on each item to get alerts).</td></tr>}
              {alerts.map((r) => <tr key={r.p.id} className="border-t"><td className="p-3 font-bold">{r.p.name}</td><td><Chip tone={r.status === 'out' ? 'red' : 'amber'}>{r.status === 'out' ? 'Out of stock' : 'Low'}</Chip></td>
                <td className="text-right">{formatStock(r.p, r.n)}</td><td className="text-right">{r.p.reorderLevel ? formatStock(r.p, r.p.reorderLevel) : '—'}</td><td className="p-3 text-right font-black">{formatStock(r.p, r.suggest)}</td></tr>)}
            </tbody></table>
        </div>)}

      {tab === 'expiry' && (<>
        <div className="flex flex-wrap gap-2">
          {[['all', 'All dated'], ...Object.entries(EXPIRY_BANDS)].map(([k, l]) => <button key={k} onClick={() => setBand(k)} className={band === k ? btn.primary : btn.outline}>{l}</button>)}
        </div>
        <div className="overflow-x-auto rounded-3xl bg-white shadow-premium">
          <table className="w-full min-w-[34rem] text-left text-sm"><thead><tr className="text-xs text-gray-500"><th className="p-3">Item</th><th>Batch</th><th>Expires</th><th className="text-right">Qty</th><th className="text-right">Value</th><th className="p-3" /></tr></thead>
            <tbody>
              {!shownExp.length && <tr><td colSpan={6} className="p-6 text-center text-gray-500">Nothing here. Expiry dates come from goods received and Excel imports (batch + expiry columns).</td></tr>}
              {shownExp.map((r) => <tr key={r.key} className="border-t"><td className="p-3 font-bold">{r.name}</td><td>{r.batch || '—'}</td>
                <td><Chip tone={BAND_TONE[r.band]}>{r.days < 0 ? `Expired ${-r.days}d ago` : r.days === 0 ? 'Today' : `${r.days}d left`}</Chip> <span className="ml-1 text-xs text-gray-500">{r.expiry}</span></td>
                <td className="text-right">{name.get(r.productId) ? formatStock(name.get(r.productId), r.qty) : r.qty}</td><td className="text-right">{ugx(r.value)}</td>
                <td className="p-3 text-right">{r.band === 'expired' && biz.can('writeoff') && (() => { const g = expiredByProduct.get(`${r.branchId}|${r.productId}`); const k = `${r.branchId}|${r.productId}`;
                  return <button className={btn.danger} disabled={busy === k} onClick={() => writeOff(r.productId, r.branchId, g.qty, r.name)}>Write off {g.qty}</button>; })()}</td></tr>)}
            </tbody></table>
        </div>
      </>)}

      {moving && (<>
        <div className="flex flex-wrap items-center gap-2">
          <select className={`${inputCls} !w-auto`} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">{[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d === 365 ? '12 months' : `${d} days`}</option>)}</select>
          <select className={`${inputCls} !w-auto`} value={type} onChange={(e) => setType(e.target.value)} aria-label="Movement type">
            <option value="all">All types</option>{(tab === 'in' ? ['RECEIPT', 'RETURN', 'ADJUSTMENT'] : ['SALE', 'WRITE_OFF', 'ADJUSTMENT']).map((t) => <option key={t} value={t}>{MOVE_LABEL[t]}</option>)}</select>
          <span className="text-xs text-gray-500">{list.length} movements · {totalQty.toLocaleString()} units · {ugx(totalVal)}</span>
        </div>
        <div className="overflow-x-auto rounded-3xl bg-white shadow-premium">
          <table className="w-full min-w-[30rem] text-left text-sm"><thead><tr className="text-xs text-gray-500"><th className="p-3">Date</th><th>Item</th><th>Type</th><th className="text-right">Qty</th><th className="p-3 text-right">Value</th></tr></thead>
            <tbody>
              {!list.length && <tr><td colSpan={5} className="p-6 text-center text-gray-500">{moves.loading ? 'Loading…' : 'No movements in this period.'}</td></tr>}
              {list.slice(0, 200).map((m) => <tr key={m.id} className="border-t"><td className="p-3 text-xs text-gray-500">{fmtDate(m.createdAt)}</td><td className="font-bold">{name.get(m.productId)?.name || m.productId}</td>
                <td><Chip tone={tab === 'in' ? 'green' : 'orange'}>{MOVE_LABEL[m.type] || m.type}</Chip></td><td className="text-right">{m.qty > 0 ? '+' : '−'}{name.get(m.productId) ? formatStock(name.get(m.productId), Math.abs(m.qty)) : Math.abs(m.qty)}</td><td className="p-3 text-right">{ugx(Math.abs(m.value || 0))}</td></tr>)}
            </tbody></table>
        </div>
      </>)}
    </div>);
}