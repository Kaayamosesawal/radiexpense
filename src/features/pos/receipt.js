import { splitVat } from '../../../shared/ledger.js';

const money = (n) => `UGX ${Number(n || 0).toLocaleString()}`;
export const METHODS = { cash: 'Cash', mtn_momo: 'MTN MoMo', airtel_money: 'Airtel Money', card: 'Card', bank: 'Bank transfer' };

const sum = (list, f) => list.reduce((s, x) => s + Number(f(x) || 0), 0);
export const num = (r) => r.id.slice(0, 8).toUpperCase();

// One shape for new, queued and saved sales.
// `later` = payments made after the sale (invoice payments), as { id, amount, method, received, paidAt }.
// Money paid at the counter lives in sale.tenders; money paid later lives in `later`.
export function toReceipt(id, sale, later = []) {
  const tenders = sale.tenders || [];
  const t = tenders[0] || {};
  const paidNow = sum(tenders, (x) => x.amount);
  const total = sale.total ?? paidNow;
  const date = sale.soldAt || t.soldAt || sale.createdAt;
  const paid = paidNow + sum(later, (p) => p.amount);
  const credited = Number(sale.credited || 0);   // goods returned against this invoice (a credit note, no cash paid out)
  const balance = Math.max(0, total - paid - credited);

  // Every payment in order, each with what was still owing right after it
  let owing = total - credited;
  const payments = [
    ...(paidNow ? [{ id: 'sale', amount: paidNow, method: t.method, received: t.received ?? paidNow, date }] : []),
    ...[...later].sort((a, b) => a.paidAt - b.paidAt)
      .map((p) => ({ id: p.id, amount: p.amount, method: p.method, received: p.received ?? p.amount, date: p.paidAt })),
  ].map((p) => { owing -= p.amount; return { ...p, method: METHODS[p.method] || p.method, balanceAfter: owing }; });

  return {
    id, total, lines: sale.lines,
    vat: sale.vat ?? sale.lines.reduce((s, l) => s + splitVat(l.gross, l.taxCategory).vat, 0),
    date, method: METHODS[t.method] || t.method || '',
    received: t.received ?? paidNow, change: Math.max(0, (t.received ?? paidNow) - paidNow),
    // credit sale / invoice fields
    credit: Boolean(sale.credit) || balance > 0,
    customer: sale.customer || null, dueDate: sale.dueDate || '',
    paid, credited, balance, payments,
    status: balance > 0 ? (paid > 0 ? 'part' : 'unpaid') : 'paid',
  };
}

// Thermal roll width in mm (80 or 58), remembered on this device
const KEY = 'radi.receiptWidth';
export const getWidth = () => { try { return localStorage.getItem(KEY) === '58' ? 58 : 80; } catch { return 80; } };
export const setWidth = (w) => { try { localStorage.setItem(KEY, String(w)); } catch { /* keep the default */ } };

// Opens the print window; `fill` adds the rows
function sheet(shop, fill) {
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
  const centre = 'justify-content:center;font-weight:bold';
  add(shop, '', centre);
  fill(add, rule, centre);
  w.focus(); w.print();
}

// Normal receipt, or (with `payment`) a receipt for money paid against an invoice
export function printReceipt(r, shop, payment) {
  sheet(shop, (add, rule, centre) => {
    if (payment) {
      add('PAYMENT RECEIPT', '', centre);
      add(new Date(payment.date).toLocaleString());
      add(`Invoice No. ${num(r)}`);
      if (r.customer) add('Customer', r.customer.name);
      add('', '', rule);
      add('Invoice total', money(r.total));
      add('Paid by', payment.method);
      add('Amount paid', money(payment.amount), 'font-weight:bold');
      if (payment.balanceAfter > 0) add('Balance due', money(payment.balanceAfter), `${rule};font-weight:bold`);
      else add('Paid in full', '', `${rule};${centre}`);
      add('Thank you', '', `${rule};justify-content:center`);
      return;
    }
    add(new Date(r.date).toLocaleString());
    add(`No. ${num(r)}`);
    add('', '', rule);
    r.lines.forEach((l) => add(`${l.name} (${l.qty} x ${Number(l.unitPrice).toLocaleString()})`, money(l.gross)));
    add('TOTAL', money(r.total), `${rule};font-weight:bold`);
    add('VAT included', money(r.vat));
    add('Paid by', r.method);
    add('Amount received', money(r.received));
    add('Change', money(r.change), 'font-weight:bold');
    add('Thank you', '', `${rule};justify-content:center`);
  });
}

export function printInvoice(r, shop) {
  sheet(shop, (add, rule, centre) => {
    add('INVOICE', '', centre);
    add(new Date(r.date).toLocaleString());
    add(`Invoice No. ${num(r)}`);
    if (r.customer) { add('Customer', r.customer.name); if (r.customer.phone) add('Phone', r.customer.phone); }
    if (r.dueDate) add('Due date', r.dueDate);
    add('', '', rule);
    r.lines.forEach((l) => add(`${l.name} (${l.qty} x ${Number(l.unitPrice).toLocaleString()})`, money(l.gross)));
    add('TOTAL', money(r.total), `${rule};font-weight:bold`);
    add('VAT included', money(r.vat));
    if (r.paid > 0) add('Paid so far', money(r.paid));
    if (r.credited > 0) add('Returns credited', money(r.credited));
    add('BALANCE DUE', money(r.balance), 'font-weight:bold');
    add('Please pay by the due date', '', `${rule};justify-content:center`);
  });
}

// wa.me link with the invoice as a message, for sending to the customer
export function whatsappLink(r, shop) {
  const phone = String(r.customer?.phone || '').replace(/\D/g, '').replace(/^0/, '256');
  const text = [
    `${shop}, invoice ${num(r)}`,
    ...r.lines.map((l) => `${l.qty} x ${l.name}: ${money(l.gross)}`),
    `Total: ${money(r.total)}`,
    r.paid > 0 && `Paid: ${money(r.paid)}`,
    `Balance due: ${money(r.balance)}`,
    r.dueDate && `Due: ${r.dueDate}`,
  ].filter(Boolean).join('\n');
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}