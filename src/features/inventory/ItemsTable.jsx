import { useEffect, useMemo, useState } from 'react';
import { ugx } from '../../hooks/useLive.js';
import { daysLeft } from '../../lib/inventoryAnalytics.js';
import { Chip } from '../../components/ui.jsx';
import { baseUnit, describeTiers, describeUnits, formatStock } from '../../lib/pricing.js';

// Built-in columns. `info` = { n: on hand, value: stock value, expiry: next expiry date }.
const COLS = [
  { id: 'stock', label: 'In stock', num: true, get: (p, x) => x.n, show: (p, x) => (p.isService ? 'Service' : p.components?.length ? '—' : formatStock(p, x.n)) },
  { id: 'price', label: 'Price', num: true, get: (p) => p.price, show: (p) => `${ugx(p.price)} / ${baseUnit(p)}` },
  { id: 'cost', label: 'Cost', num: true, get: (p) => p.cost || 0, show: (p) => `${ugx(p.cost)} / ${baseUnit(p)}` },
  { id: 'margin', label: 'Margin', num: true, get: (p) => (p.price > 0 && p.cost > 0 ? ((p.price - p.cost) / p.price) * 100 : -1), show: (p) => (p.price > 0 && p.cost > 0 ? `${(((p.price - p.cost) / p.price) * 100).toFixed(0)}%` : '—') },
  { id: 'value', label: 'Stock value', num: true, get: (p, x) => x.value, show: (p, x) => ugx(x.value) },
  { id: 'expiry', label: 'Next expiry', get: (p, x) => x.expiry || '9999', show: (p, x) => { if (!x.expiry) return '—'; const d = daysLeft(x.expiry); return <Chip tone={d < 0 ? 'red' : d <= 30 ? 'amber' : 'green'}>{x.expiry}</Chip>; } },
  { id: 'category', label: 'Category', get: (p) => p.category || '', show: (p) => p.category || '—' },
  { id: 'sku', label: 'SKU', get: (p) => p.sku || '', show: (p) => p.sku || '—' },
  { id: 'barcode', label: 'Barcode', get: (p) => p.barcode || '', show: (p) => p.barcode || '—' },
  { id: 'unit', label: 'Unit', get: (p) => p.unit || '', show: (p) => p.unit || '—' },
  { id: 'units', label: 'Selling units', get: (p) => describeUnits(p), show: (p) => describeUnits(p) || '—' },
  { id: 'wholesale', label: 'Wholesale prices', get: (p) => describeTiers(p), show: (p) => describeTiers(p) || '—' },
  { id: 'reorderLevel', label: 'Reorder at', num: true, get: (p) => p.reorderLevel || 0, show: (p) => p.reorderLevel || '—' },
  { id: 'taxCategory', label: 'Tax', get: (p) => p.taxCategory || '', show: (p) => p.taxCategory || 'standard' },
];
const DEFAULT = ['stock', 'price', 'category', 'expiry'];

/** Pro "customised table": the user picks columns (including any custom fields from their Excel sheet) and sorts by any of them. */
export default function ItemsTable({ rows, info, customKeys, ownerUid, onOpen, onRestock }) {
  const key = `radi.cols.${ownerUid}`;
  const [shown, setShown] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) || DEFAULT; } catch { return DEFAULT; } });
  const [sort, setSort] = useState({ id: 'name', dir: 1 });
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(shown)); } catch { /* private mode */ } }, [shown, key]);

  const all = useMemo(() => [...COLS, ...customKeys.map((k) => ({ id: `custom:${k}`, label: k, get: (p) => p.custom?.[k] ?? '', show: (p) => p.custom?.[k] ?? '—' }))], [customKeys]);
  const cols = all.filter((c) => shown.includes(c.id));
  const val = (c, p) => (c ? c.get(p, info.get(p.id) || { n: 0, value: 0 }) : p.name.toLowerCase());
  const sorted = useMemo(() => {
    const c = all.find((x) => x.id === sort.id);
    return [...rows].sort((a, b) => { const x = val(c, a), y = val(c, b); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir; });
  }, [rows, sort, all, info]); // eslint-disable-line
  const toggle = (id) => setShown((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const head = (id, label, num) => <th className={`whitespace-nowrap p-3 ${num ? 'text-right' : ''}`}><button onClick={() => setSort({ id, dir: sort.id === id ? -sort.dir : 1 })} className="font-black">{label}{sort.id === id ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>;

  return (
    <div className="space-y-2">
      <details className="relative inline-block">
        <summary className="cursor-pointer rounded-2xl border-2 border-gray-200 bg-white px-4 py-2 text-sm font-bold">Columns ({cols.length})</summary>
        <div className="absolute z-20 mt-1 max-h-72 w-56 overflow-y-auto rounded-2xl border bg-white p-3 text-sm shadow-premium">
          {all.map((c) => <label key={c.id} className="flex items-center gap-2 py-1"><input type="checkbox" className="accent-orange-500" checked={shown.includes(c.id)} onChange={() => toggle(c.id)} />{c.label}{c.id.startsWith('custom:') && <span className="text-xs text-gray-400">custom</span>}</label>)}
        </div>
      </details>
      <div className="overflow-x-auto rounded-3xl bg-white shadow-premium">
        <table className="w-full text-left text-sm">
          <thead><tr className="text-xs text-gray-500">{head('name', 'Item')}{cols.map((c) => <th key={c.id} className={`whitespace-nowrap p-3 ${c.num ? 'text-right' : ''}`}><button onClick={() => setSort({ id: c.id, dir: sort.id === c.id ? -sort.dir : 1 })} className="font-black">{c.label}{sort.id === c.id ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>)}{onRestock && <th className="p-3" />}</tr></thead>
          <tbody>
            {!sorted.length && <tr><td colSpan={cols.length + 1 + (onRestock ? 1 : 0)} className="p-6 text-center text-gray-500">No items match.</td></tr>}
            {sorted.map((p) => <tr key={p.id} onClick={() => onOpen(p)} className="cursor-pointer border-t hover:bg-orange-50">
              <td className="max-w-[14rem] truncate p-3 font-bold">{p.name}</td>
              {cols.map((c) => <td key={c.id} className={`whitespace-nowrap p-3 ${c.num ? 'text-right' : ''}`}>{c.show(p, info.get(p.id) || { n: 0, value: 0 })}</td>)}
              {onRestock && <td className="p-3 text-right">{!p.isService && !p.components?.length && <button onClick={(e) => { e.stopPropagation(); onRestock(p); }} className="rounded-xl border-2 border-gray-200 px-3 py-1 text-xs font-black hover:border-orange-400">Restock</button>}</td>}</tr>)}
          </tbody>
        </table>
      </div>
    </div>);
}
