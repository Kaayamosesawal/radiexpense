import { splitVat } from '../../../shared/ledger.js';

const money = (n) => `UGX ${Number(n || 0).toLocaleString()}`;
export const METHODS = { cash: 'Cash', mtn_momo: 'MTN MoMo', airtel_money: 'Airtel Money', card: 'Card', bank: 'Bank transfer' };

// One shape for new, queued and saved sales
export function toReceipt(id, sale) {
  const t = sale.tenders?.[0] || {};
  const total = sale.total ?? t.amount;
  return {
    id, total, lines: sale.lines,
    vat: sale.vat ?? sale.lines.reduce((s, l) => s + splitVat(l.gross, l.taxCategory).vat, 0),
    date: t.soldAt || sale.createdAt, method: METHODS[t.method] || t.method,
    received: t.received ?? total, change: (t.received ?? total) - total,
  };
}

// Thermal roll width in mm (80 or 58), remembered on this device
const KEY = 'radi.receiptWidth';
export const getWidth = () => { try { return localStorage.getItem(KEY) === '58' ? 58 : 80; } catch { return 80; } };
export const setWidth = (w) => { try { localStorage.setItem(KEY, String(w)); } catch { /* keep the default */ } };

export function printReceipt(r, shop) {
  const w = window.open('', '_blank', 'width=360,height=600');
  if (!w) return alert('Allow pop-ups to print receipts.');
  const d = w.document;
  d.title = 'Receipt';
  const narrow = getWidth() === 58;
  d.head.appendChild(d.createElement('style')).textContent = '@page{margin:0}';
  // printable area is narrower than the roll: 48mm on 58mm paper, 72mm on 80mm
  d.body.style.cssText = `width:${narrow ? 48 : 72}mm;margin:0 auto;padding:2mm 0 6mm;color:#000;font:${narrow ? 10 : 12}px monospace;overflow-wrap:anywhere`;
  const add = (left, right = '', css = '') => {
    const row = d.body.appendChild(d.createElement('div'));
    row.style.cssText = `display:flex;justify-content:space-between;gap:8px;${css}`;
    for (const text of [left, right]) row.appendChild(d.createElement('span')).textContent = text;
    row.lastChild.style.cssText = 'white-space:nowrap;text-align:right';
  };
  const rule = 'border-top:1px dashed;margin-top:6px;padding-top:6px';
  add(shop, '', 'justify-content:center;font-weight:bold');
  add(new Date(r.date).toLocaleString());
  add(`No. ${r.id.slice(0, 8).toUpperCase()}`);
  add('', '', rule);
  r.lines.forEach((l) => add(`${l.name} (${l.qty} x ${Number(l.unitPrice).toLocaleString()})`, money(l.gross)));
  add('TOTAL', money(r.total), `${rule};font-weight:bold`);
  add('VAT included', money(r.vat));
  add('Paid by', r.method);
  add('Amount received', money(r.received));
  add('Change', money(r.change), 'font-weight:bold');
  add('Thank you', '', `${rule};justify-content:center`);
  w.focus(); w.print();
}