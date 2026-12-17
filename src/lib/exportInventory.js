import * as XLSX from 'xlsx';

/** Pro: download the current inventory (with every custom column) as an Excel file. */
export function exportInventory({ products, info }) {
  const custom = [...new Set(products.flatMap((p) => Object.keys(p.custom || {})))];
  const rows = products.map((p) => {
    const x = info.get(p.id) || { n: 0, expiry: '' };
    return { name: p.name, sku: p.sku || '', barcode: p.barcode || '', category: p.category || '', unit: p.unit || '', price: p.price, cost: p.cost || 0,
      'reorder level': p.reorderLevel || 0, tax: p.taxCategory || 'standard', 'Stock now (report only)': x.n, 'Next expiry (report only)': x.expiry || '',
      ...Object.fromEntries(custom.map((k) => [k, p.custom?.[k] ?? ''])) };
  });
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Inventory');
  XLSX.writeFile(wb, `radiexpense-inventory-${new Date().toISOString().slice(0, 10)}.xlsx`);
}