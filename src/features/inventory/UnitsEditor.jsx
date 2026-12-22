import { baseUnit } from '../../lib/pricing.js';
import { Field, inputCls } from '../../components/ui.jsx';

const SUGGEST = [['box', 12], ['packet', 10], ['sack', 50], ['carton', 24], ['dozen', 12]];
const small = 'rounded-xl border-2 border-gray-200 bg-white px-3 py-1 text-xs font-black hover:border-orange-400';

/**
 * Drop this into the add / edit item form. It edits two lists on the item:
 *   units: [{ name, factor, price, barcode }]   boxes, sacks, packets... (factor = base units in one; blank price = retail x factor)
 *   tiers: [{ minQty, price }]                  wholesale: from minQty base units, each one costs `price`
 *
 *   <UnitsEditor unit={form.unit} price={form.price} units={form.units || []} tiers={form.tiers || []}
 *                onChange={(patch) => setForm({ ...form, ...patch })} />
 *
 * Before saving, run  cleanUnits(form.units)  and  cleanTiers(form.tiers)  from lib/pricing.js and store the results on the item.
 */
export default function UnitsEditor({ unit, price, units = [], tiers = [], onChange }) {
  const base = baseUnit({ unit });
  const retail = Number(price) || 0;
  const setUnit = (i, patch) => onChange({ units: units.map((u, k) => (k === i ? { ...u, ...patch } : u)) });
  const setTier = (i, patch) => onChange({ tiers: tiers.map((t, k) => (k === i ? { ...t, ...patch } : t)) });

  return (
    <div className="space-y-4 rounded-2xl bg-orange-50/60 p-3 sm:col-span-2">
      <div>
        <p className="text-sm font-black">Selling units (boxes, sacks, packets)</p>
        <p className="text-xs text-gray-600">Stock is counted in <b>{base}</b>. Add the bigger units you buy and sell, for example 1 box = 24 {base}. Leave the price empty to charge the {base} price × the number inside.</p>
        {units.map((u, i) => {
          const f = Number(u.factor) || 0; const pr = Number(u.price) || 0;
          return (
            <div key={i} className="mt-2 grid grid-cols-2 items-end gap-2 sm:grid-cols-5">
              <Field label="Name"><input className={inputCls} value={u.name || ''} placeholder="box" onChange={(e) => setUnit(i, { name: e.target.value })} /></Field>
              <Field label={`${base} inside`}><input className={inputCls} type="number" min="2" step="1" value={u.factor ?? ''} onChange={(e) => setUnit(i, { factor: e.target.value })} /></Field>
              <Field label="Price (UGX)"><input className={inputCls} type="number" min="0" step="any" value={u.price ?? ''} placeholder={f > 1 && retail ? String(retail * f) : 'auto'} onChange={(e) => setUnit(i, { price: e.target.value })} /></Field>
              <Field label="Barcode (optional)"><input className={inputCls} value={u.barcode || ''} onChange={(e) => setUnit(i, { barcode: e.target.value })} /></Field>
              <button type="button" className={small} onClick={() => onChange({ units: units.filter((_, k) => k !== i) })}>Remove</button>
              {f > 1 && pr > 0 && <p className="col-span-full text-xs text-gray-500">= UGX {Math.round(pr / f).toLocaleString()} per {base}{retail > 0 && pr / f < retail ? ` (${Math.round((1 - pr / f / retail) * 100)}% cheaper than selling singly)` : ''}</p>}
            </div>);
        })}
        <div className="mt-2 flex flex-wrap gap-2">
          {SUGGEST.filter(([n]) => !units.some((u) => String(u.name).toLowerCase() === n)).map(([n, f]) => (
            <button key={n} type="button" className={small} onClick={() => onChange({ units: [...units, { name: n, factor: f, price: '', barcode: '' }] })}>+ {n}</button>))}
          <button type="button" className={small} onClick={() => onChange({ units: [...units, { name: '', factor: '', price: '', barcode: '' }] })}>+ Other unit</button>
        </div>
      </div>

      <div>
        <p className="text-sm font-black">Wholesale prices</p>
        <p className="text-xs text-gray-600">When a customer buys at least this many {base} (boxes and sacks count as the {base} inside them), each {base} costs the lower price. Retail price is UGX {retail.toLocaleString()} per {base}.</p>
        {tiers.map((t, i) => (
          <div key={i} className="mt-2 grid grid-cols-3 items-end gap-2">
            <Field label={`From (${base})`}><input className={inputCls} type="number" min="1" step="any" value={t.minQty ?? ''} onChange={(e) => setTier(i, { minQty: e.target.value })} /></Field>
            <Field label={`Price per ${base} (UGX)`}><input className={inputCls} type="number" min="0" step="any" value={t.price ?? ''} onChange={(e) => setTier(i, { price: e.target.value })} /></Field>
            <button type="button" className={small} onClick={() => onChange({ tiers: tiers.filter((_, k) => k !== i) })}>Remove</button>
            {retail > 0 && Number(t.price) >= retail && <p className="col-span-full text-xs font-bold text-red-600">Wholesale should be lower than the retail price, or it will never apply.</p>}
          </div>))}
        <button type="button" className={`${small} mt-2`} onClick={() => onChange({ tiers: [...tiers, { minQty: '', price: '' }] })}>+ Add wholesale price</button>
      </div>
    </div>);
}
