import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { useMemo, useState } from 'react';
import { db } from '../../firebase/config.js';
import { ugx, useLive } from '../../hooks/useLive.js';
import { Alert } from '../../components/ui.jsx';

const LIMIT = 3000;
const label = (d, opts) => d.toLocaleDateString('en-UG', opts);
const short = (n) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** Sales total for each of the last 7, 14 or 30 days. Tap a bar to read that day. */
export default function SalesTrend({ owner }) {
  const [days, setDays] = useState(7); const [picked, setPicked] = useState(null);
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - (days - 1));
  const since = start.getTime();
  const sales = useLive(() => owner && query(collection(db, 'sales'), where('uid', '==', owner), where('createdAt', '>=', since), orderBy('createdAt', 'desc'), limit(LIMIT)), [owner, since]);

  const bars = useMemo(() => {
    const list = Array.from({ length: days }, (_, i) => { const d = new Date(since); d.setDate(d.getDate() + i); return { date: d, total: 0, count: 0 }; });
    const byDay = new Map(list.map((b) => [b.date.toDateString(), b]));
    sales.items.forEach((s) => { const b = byDay.get(new Date(s.soldAt || s.createdAt).toDateString()); if (b) { b.total += s.total || 0; b.count += 1; } });
    return list;
  }, [sales.items, since, days]);

  const max = Math.max(...bars.map((b) => b.total), 1);
  const total = bars.reduce((s, b) => s + b.total, 0);
  const shown = bars[picked ?? bars.length - 1] || bars[bars.length - 1];

  return (
    <div className="rounded-3xl bg-white p-4 shadow-premium">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-black">Sales trend</h2>
        <div className="flex gap-1 rounded-xl bg-gray-100 p-1 text-xs font-black">
          {[7, 14, 30].map((n) => <button key={n} type="button" aria-pressed={days === n} onClick={() => { setDays(n); setPicked(null); }} className={`rounded-lg px-3 py-1 ${days === n ? 'bg-white shadow' : 'text-gray-500'}`}>{n} days</button>)}
        </div>
      </div>
      <Alert>{sales.error}</Alert>
      <p className="mt-2 text-sm" aria-live="polite"><b>{label(shown.date, { weekday: 'short', day: 'numeric', month: 'short' })}: {ugx(shown.total)}</b>
        <span className="text-gray-500"> from {shown.count} sale{shown.count === 1 ? '' : 's'}</span></p>
      <p className="mt-2 text-xs text-gray-400">{short(max > 1 ? max : 0)}</p>
      <div className="flex h-40 items-stretch gap-1 border-b border-t border-gray-100">
        {bars.map((b, i) => (
          <button key={b.date.getTime()} type="button" onClick={() => setPicked(i)} onMouseEnter={() => setPicked(i)}
            aria-label={`${label(b.date, { dateStyle: 'medium' })}: ${ugx(b.total)}`} className="flex min-w-0 flex-1 flex-col justify-end">
            <span className={`block w-full rounded-t ${b === shown ? 'bg-radi-orange' : 'bg-orange-200'}`} style={{ height: `${b.total ? Math.max((b.total / max) * 100, 2) : 0}%` }} />
          </button>))}
      </div>
      <div className="mt-1 flex gap-1 text-[10px] text-gray-500">
        {bars.map((b, i) => <span key={b.date.getTime()} className="flex min-w-0 flex-1 justify-center whitespace-nowrap">
          {days === 7 ? label(b.date, { weekday: 'short' }) : (bars.length - 1 - i) % (days === 14 ? 3 : 7) === 0 ? label(b.date, { day: 'numeric', month: 'short' }) : ''}</span>)}
      </div>
      <p className="mt-2 text-xs text-gray-500">{sales.loading ? 'Loading…' : `${ugx(total)} in ${days} days, about ${ugx(Math.round(total / days))} a day.`}
        {sales.items.length >= LIMIT && ` Only the latest ${LIMIT} sales are counted, so earlier days may be low.`}</p>
    </div>);
}
