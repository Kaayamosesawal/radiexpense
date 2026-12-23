import { useState } from 'react';
import * as XLSX from 'xlsx';
import { importProducts } from '../../lib/store.js';
import { toIsoDate } from '../../lib/inventoryAnalytics.js';
import { BUSINESS_TYPES, IMPORT_COLUMNS, mapHeaders } from '../../../shared/tiers.js';
import { cleanTiers, cleanUnits, parseTiersText, parseUnitsText } from '../../lib/pricing.js';

export function downloadTemplate(businessType = 'retail', bt = BUSINESS_TYPES[businessType]) {
  const head = [...IMPORT_COLUMNS.map((c) => c.aliases[0]), ...bt.fields];   // preset extras become custom fields
  const ws = XLSX.utils.aoa_to_sheet([head]);
  const help = XLSX.utils.aoa_to_sheet([
    ['Column', 'How to fill it', 'Example'],
    ['unit', 'The smallest unit you count stock in (pc, kg, bottle). Opening stock, reorder level, selling price and cost price are all per this unit.', 'pc'],
    ['selling units', 'Bigger units you sell or buy in: name=pieces in one, with an optional price after @. Separate several with ;', 'box=24@48000; sack=50'],
    ...(bt.sector === 'service' ? [['item type', 'Write “service” for services (no stock is kept); leave blank for supplies and products.', 'service']] : []),
    ['wholesale prices', 'quantity=price each. From that many of the smallest unit, each one costs the lower price. Separate several with ;', '12=1800; 100=1700'],
  ]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Inventory'); XLSX.utils.book_append_sheet(wb, help, 'How to fill');
  XLSX.writeFile(wb, `radiexpense-${businessType}-template.xlsx`);
}

const LABEL = { name: 'Item name', sku: 'SKU', barcode: 'Barcode', category: 'Category', unit: 'Unit', price: 'Selling price', cost: 'Cost price', qty: 'Opening stock', reorderLevel: 'Reorder level', taxCategory: 'Tax', batch: 'Batch no.', expiry: 'Expiry date', kind: 'Service or product', units: 'Selling units', tiers: 'Wholesale prices' };

export default function ImportInventory({ biz, businessType = 'retail', type = BUSINESS_TYPES[businessType], onDone }) {
  const [rows, setRows] = useState([]); const [mapping, setMapping] = useState({}); const [sheet, setSheet] = useState('');
  const [busy, setBusy] = useState(false); const [result, setResult] = useState(null); const [error, setError] = useState('');

  if (!biz.isPro) return (
    <div className="rounded-3xl border border-orange-200 bg-orange-50 p-6 text-center">
      <p className="font-black text-radi-dark">Excel import is a Pro feature</p>
      <p className="text-sm text-gray-600 mt-1">Upgrade to Silver, Gold or Platinum to build your inventory from a spreadsheet.</p>
    </div>);

  async function onFile(e) {
    setError(''); setResult(null);
    const f = e.target.files?.[0]; if (!f) return;
    try {
      // raw:true keeps real dates as Date objects, so expiry dates survive whatever format the sheet displays them in.
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      const data = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: true });
      if (!data.length) throw new Error('The first sheet is empty');
      const m = mapHeaders(Object.keys(data[0]));           // best guess; the user can change any column below
      setMapping(Object.fromEntries(Object.entries(m).map(([h, k]) => [h, k.startsWith('custom:') ? 'custom' : k])));
      setRows(data); setSheet(f.name);
    } catch (x) { setError(x.message); }
  }

  const final = Object.fromEntries(Object.entries(mapping).map(([h, t]) => [h, t === 'custom' ? `custom:${h}` : t]));
  const targets = Object.values(mapping);
  const missing = ['name', 'price'].filter((k) => !targets.includes(k));
  const dupes = IMPORT_COLUMNS.map((c) => c.key).filter((k) => targets.filter((t) => t === k).length > 1);
  const expiryHeader = Object.keys(mapping).find((h) => mapping[h] === 'expiry');
  const badDates = expiryHeader ? rows.filter((r) => r[expiryHeader] !== '' && !toIsoDate(r[expiryHeader])).length : 0;
  const norm = (v) => (v instanceof Date ? toIsoDate(v) : v);                           // Dates → plain text for the importer
  const clean = () => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, norm(v)])));
  const nameHeader = Object.keys(mapping).find((h) => mapping[h] === 'name');
  const names = nameHeader ? rows.map((r) => String(r[nameHeader]).trim().toLowerCase()).filter(Boolean) : [];
  const repeated = names.length - new Set(names).size;
  const customCount = targets.filter((t) => t === 'custom').length;
  // Selling units / wholesale prices are text like "box=24@48000; sack=50" and "12=1800; 100=1700"; check we can read them before importing
  const unitsHeader = Object.keys(mapping).find((h) => mapping[h] === 'units'), tiersHeader = Object.keys(mapping).find((h) => mapping[h] === 'tiers');
  const readable = (r) => ({ u: unitsHeader ? cleanUnits(parseUnitsText(r[unitsHeader])).length : 0, t: tiersHeader ? cleanTiers(parseTiersText(r[tiersHeader])).length : 0 });
  const unread = rows.filter((r) => { const k = readable(r); return (unitsHeader && String(r[unitsHeader]).trim() && !k.u) || (tiersHeader && String(r[tiersHeader]).trim() && !k.t); }).length;
  const withUnits = rows.filter((r) => { const k = readable(r); return k.u || k.t; }).length;

  async function submit() {
    setBusy(true); setError('');
    try {
      const out = await importProducts(biz, { rows: clean(), mapping: final, defaultTax: type.defaultTax });
      setResult(out); setRows([]); setMapping({}); onDone?.(out);
    } catch (x) { setError(x.message); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4 rounded-3xl bg-white p-5 shadow-premium">
      <div className="flex flex-wrap items-center gap-3">
        <input type="file" accept=".xlsx,.xls,.csv" onChange={onFile} className="text-sm" />
        <button onClick={() => downloadTemplate(businessType, type)} className="text-sm font-bold text-radi-orange underline">Download {BUSINESS_TYPES[businessType]?.label} template</button>
      </div>
      {rows.length > 0 && (<>
        <p className="text-sm text-gray-600"><b>{sheet}</b>: {rows.length} rows. Check how each column is used. We guessed from the headings; change any you like. “Custom field” keeps the column as your own extra column on every item.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {Object.keys(mapping).map((h) => (
            <label key={h} className="flex items-center justify-between gap-2 rounded-2xl bg-orange-50/60 p-2 text-sm">
              <span className="min-w-0 truncate font-bold" title={h}>{h}</span>
              <select value={mapping[h]} onChange={(e) => setMapping({ ...mapping, [h]: e.target.value })} className="rounded-xl border-2 border-gray-200 bg-white p-1.5 text-xs">
                {IMPORT_COLUMNS.map((c) => <option key={c.key} value={c.key}>{LABEL[c.key]}</option>)}
                <option value="custom">Custom field</option><option value="ignore">Ignore this column</option>
              </select>
            </label>))}
        </div>
        {missing.length > 0 && <p className="text-sm font-bold text-red-600">Choose a column for: {missing.map((k) => LABEL[k]).join(', ')}</p>}
        {dupes.length > 0 && <p className="text-sm font-bold text-red-600">Two columns are set to “{LABEL[dupes[0]]}”. Pick one and set the other to Custom or Ignore.</p>}
        {unread > 0 && <p className="text-sm font-bold text-amber-700">{unread} row(s) have selling units or wholesale prices we couldn’t read, so those will be skipped. Use the form box=24@48000; sack=50 and 12=1800; 100=1700.</p>}
        {repeated > 0 && <p className="text-sm font-bold text-amber-700">{repeated} row(s) repeat an item name in this file. Check them before importing.</p>}
        {withUnits > 0 && <p className="text-sm text-green-700">{withUnits} item(s) will be set up with selling units or wholesale prices.</p>}
        {badDates > 0 && <p className="text-sm font-bold text-amber-700">{badDates} expiry date(s) couldn’t be read, so those items will be saved without an expiry. Use dates like 31/12/2026.</p>}
        <div className="overflow-x-auto"><table className="w-full text-left text-xs">
          <thead><tr>{Object.keys(rows[0]).map((h) => <th key={h} className="p-2 font-black">{h}<span className="block font-normal text-gray-400">{mapping[h] === 'custom' ? 'custom' : mapping[h] === 'ignore' ? 'ignored' : LABEL[mapping[h]]}</span></th>)}</tr></thead>
          <tbody>{rows.slice(0, 5).map((r, i) => <tr key={i} className="border-t">{Object.values(r).map((v, j) => <td key={j} className="p-2">{String(norm(v))}</td>)}</tr>)}</tbody>
        </table></div>
        <button disabled={busy || missing.length > 0 || dupes.length > 0} onClick={submit} className="rounded-2xl bg-radi-orange px-5 py-3 font-black text-white shadow-orange disabled:opacity-40">
          {busy ? 'Importing…' : `Import ${rows.length} items${customCount ? ` (+${customCount} custom column${customCount > 1 ? 's' : ''})` : ''}`}</button>
      </>)}
      {error && <p className="text-sm font-bold text-red-600">{error}</p>}
      {result && <p className="text-sm font-bold text-green-700">Created {result.created}, updated {result.updated}, skipped {result.skipped}.
        {result.errors?.map((e) => <span key={e.row} className="block font-normal text-red-600">Row {e.row}: {e.error}</span>)}</p>}
    </div>);
}