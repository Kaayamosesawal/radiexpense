import { useState } from 'react';
import { collection, query, where, orderBy, limit } from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { Link } from 'react-router-dom';
import { useBusiness } from '../lib/business.js';
import { useLive, ugx } from '../hooks/useLive.js';
import { Alert } from '../components/ui.jsx';
import { useAuth } from '../hooks/useAuth.jsx';
import Announcements from '../features/announcements/Banner.jsx';
import TradingCash from '../features/books/TradingCash.jsx';
import SalesTrend from '../features/dashboard/SalesTrend.jsx';

const Card = ({ label, value, sub, accent }) => (
  <div className={`rounded-3xl p-4 shadow-premium ${accent ? 'bg-radi-dark text-white' : 'bg-white'}`}>
    <p className={`text-xs font-bold ${accent ? 'text-orange-300' : 'text-gray-500'}`}>{label}</p>
    <p className="mt-1 text-xl font-black">{value}</p>{sub && <p className="text-xs opacity-60">{sub}</p>}
  </div>);

const PAY = { cash: 'Cash', mtn_momo: 'MTN MoMo', airtel_money: 'Airtel Money', card: 'Card', bank: 'Bank transfer', credit: 'Credit' };
const when = (ms) => new Date(ms).toLocaleString('en-UG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function History({ owner }) {
  const [count, setCount] = useState(10); const [open, setOpen] = useState('');
  const history = useLive(() => owner && query(collection(db, 'sales'), where('uid', '==', owner), orderBy('createdAt', 'desc'), limit(count)), [owner, count]);
  return (
    <div className="rounded-3xl bg-white p-4 shadow-premium">
      <h2 className="mb-2 font-black">Sales history</h2>
      <Alert>{history.error}</Alert>
      {!history.items.length && !history.error && <p className="text-sm text-gray-500">{history.loading ? 'Loading…' : 'No sales yet.'}</p>}
      <ul className="divide-y text-sm">
        {history.items.map((s) => (
          <li key={s.id}>
            <button className="flex w-full items-center justify-between gap-3 py-2 text-left" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? '' : s.id)}>
              <span className="min-w-0"><span className="block truncate font-bold">{(s.lines || []).map((l) => l.name).join(', ') || 'Sale'}</span>
                <span className="text-xs text-gray-500">{when(s.createdAt)} · {(s.tenders || []).map((t) => PAY[t.method] || t.method).join(', ')}</span></span>
              <b className="shrink-0">{ugx(s.total)}</b>
            </button>
            {open === s.id && <ul className="mb-2 rounded-2xl bg-orange-50 p-3 text-xs">
              {(s.lines || []).map((l, i) => <li key={i} className="flex justify-between gap-3 py-0.5"><span>{l.qty} × {l.name}</span><span>{ugx(l.gross)}</span></li>)}</ul>}
          </li>))}
      </ul>
      {history.items.length === count && <button className="mt-2 w-full text-sm font-bold text-radi-orange underline" onClick={() => setCount(count + 10)}>Show more</button>}
    </div>);
}

export default function Dashboard() {
  const biz = useBusiness(); const o = biz.ownerUid;
  const { isStaff, hasOwn } = useAuth();
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const sales = useLive(() => o && query(collection(db, 'sales'), where('uid', '==', o), where('createdAt', '>=', day.getTime()), orderBy('createdAt', 'desc'), limit(500)), [o]);
  const products = useLive(() => o && query(collection(db, 'products'), where('uid', '==', o)), [o]);
  const stock = useLive(() => o && query(collection(db, 'stock'), where('uid', '==', o)), [o]);
  const money = biz.can('view_reports');
  const journal = useLive(() => o && money && query(collection(db, 'journalEntries'), where('uid', '==', o), where('createdAt', '>=', day.getTime()), orderBy('createdAt', 'desc'), limit(1000)), [o, money]);
  // One loading screen until everything is in, so zeros and "Add your first item" never flash before the real figures.
  if (biz.loading || sales.loading || products.loading || stock.loading) return (
    <div role="status" aria-label="Loading your workspace" className="space-y-4 p-4">
      <div className="h-12 w-48 animate-pulse rounded-2xl bg-gray-100 motion-reduce:animate-none" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-28 animate-pulse rounded-3xl bg-gray-100 motion-reduce:animate-none" />)}</div>
      <div className="h-56 animate-pulse rounded-3xl bg-gray-100 motion-reduce:animate-none" />
    </div>);

  const total = sales.items.reduce((s, x) => s + x.total, 0);
  const cogs = sales.items.reduce((s, x) => s + (x.cogs || 0), 0);
  const onHand = new Map(); stock.items.forEach((s) => onHand.set(s.productId, (onHand.get(s.productId) || 0) + s.qty));
  const low = products.items.filter((p) => p.reorderLevel > 0 && (onHand.get(p.id) || 0) <= p.reorderLevel);
  const today = new Date(); const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const expiring = stock.items.flatMap((s) => (s.batches || []).filter((b) => b.expiry && b.expiry <= soon && b.qty > 0).map((b) => ({ ...b, productId: s.productId })));
  const name = (id) => products.items.find((p) => p.id === id)?.name || id;
  const unfiscal = sales.items.filter((s) => ['FISCAL_FAILED', 'FISCAL_RETRYING'].includes(s.fiscalStatus)).length;

  return (
    <div className="space-y-4 p-4">
      <div><h1 className="text-xl font-black">Hello{biz.owner?.fullName ? `, ${biz.owner.fullName.split(' ')[0]}` : ''} 👋</h1>
        <p className="text-sm text-gray-500">{today.toLocaleDateString('en-UG', { dateStyle: 'full' })}</p></div>
      <Announcements uid={biz.uid} />
      {isStaff && !hasOwn && <Link to="/new-business" className="block rounded-3xl border-2 border-orange-200 bg-white p-4 text-sm font-black">🏪 Have your own business too? Create your own account →</Link>}
      <Alert>{biz.error || sales.error}</Alert>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card accent label="Sales today" value={ugx(total)} sub={`${sales.items.length} sale${sales.items.length === 1 ? '' : 's'}`} />
        {biz.can('view_reports') && <Card label="Gross profit today" value={ugx(total - cogs)} sub="after cost of goods (incl. VAT)" />}
        <Card label={biz.sector === 'service' ? 'Services & supplies' : 'Items in catalogue'} value={products.items.length} sub={biz.isPro ? 'Unlimited (Pro)' : `of ${biz.limits?.products ?? 100} on Free`} />
        <Card label="Low stock" value={low.length} sub="at or below reorder level" />
      </div>
      {money && !journal.error && <TradingCash entries={journal.items} label="today" />}
      {!biz.isPro && <Link to="/profile" className="block rounded-3xl bg-radi-orange p-4 text-sm font-black text-white shadow-orange">Go Pro: unlimited items, Excel import and EFRIS. See Silver, Gold and Platinum →</Link>}
      {biz.sector === 'service' && biz.can('sell') && <Link to="/bookings" className="block rounded-3xl bg-white p-4 text-sm font-black shadow-premium">📅 {biz.type.bookings.map((b) => b.title).join(' · ')} →</Link>}
      {biz.isPro && biz.can('manage_inventory') && <Link to="/inventory" state={{ tab: 'smart' }} className="block rounded-3xl bg-white p-4 text-sm font-black shadow-premium">💡 Insights: what to restock, what is at risk →</Link>}
      <SalesTrend owner={o} />
      <History owner={o} />
      {unfiscal > 0 && <Alert>{unfiscal} sale(s) not yet fiscalised with URA. They retry automatically; see Books for details.</Alert>}
      {low.length > 0 && <div className="rounded-3xl bg-white p-4 shadow-premium"><h2 className="mb-2 font-black">Reorder soon</h2>
        <ul className="divide-y text-sm">{low.slice(0, 8).map((p) => <li key={p.id} className="flex justify-between py-2"><span>{p.name}</span><b>{onHand.get(p.id) || 0} {p.unit}</b></li>)}</ul></div>}
      {expiring.length > 0 && <div className="rounded-3xl bg-white p-4 shadow-premium"><h2 className="mb-2 font-black">Expiring within 30 days</h2>
        <ul className="divide-y text-sm">{expiring.slice(0, 8).map((b, i) => <li key={i} className="flex justify-between py-2"><span>{name(b.productId)} · batch {b.batch || '—'}</span><b>{b.expiry} · {b.qty}</b></li>)}</ul></div>}
      {!products.items.length && !products.loading && <Link to="/inventory" className="block rounded-3xl border-2 border-dashed border-orange-300 p-6 text-center font-black text-radi-orange">{biz.sector === 'service' ? 'Add your first service →' : 'Add your first item →'}</Link>}
    </div>);
}