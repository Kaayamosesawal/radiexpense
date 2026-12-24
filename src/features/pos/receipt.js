import { splitVat } from '../../../shared/ledger.js';
import { printPdf } from '../../lib/pdf.js';
import { describeQty } from '../../lib/pricing.js';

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
  const label = [...new Set(tenders.map((x) => METHODS[x.method] || x.method))].join(' + ');
  const given = sum(tenders, (x) => x.received ?? x.amount);
  const date = sale.soldAt || t.soldAt || sale.createdAt;
  const paid = paidNow + sum(later, (p) => p.amount);
  const credited = Number(sale.credited || 0);   // goods returned against this invoice (a credit note, no cash paid out)
  const balance = Math.max(0, total - paid - credited);
  const writtenOff = Number(sale.writtenOff || 0);   // given up as a bad debt, not paid
  // Lines are already net of any discount (their `gross` is what the customer pays); this is the amount given off, for display
  const discount = Math.round(Number(sale.discount ?? sum(sale.lines, (l) => l.discount)) || 0);

  // Every payment in order, each with what was still owing right after it
  let owing = total - credited;
  const payments = [
    ...tenders.filter((x) => x.amount > 0).map((x, i) => ({ id: `sale${i}`, amount: x.amount, method: x.method, received: x.received ?? x.amount, date, servedBy: sale.cashierName || '' })),
    ...[...later].sort((a, b) => a.paidAt - b.paidAt)
      .map((p) => ({ id: p.id, amount: p.amount, method: p.method, received: p.received ?? p.amount, date: p.paidAt, servedBy: p.cashierName || '' })),
  ].map((p) => { owing -= p.amount; return { ...p, method: METHODS[p.method] || p.method, balanceAfter: owing }; });

  return {
    writtenOff,
    id, servedBy: sale.cashierName || '', total, lines: sale.lines, discount, discountReason: sale.discountReason || '',
    vat: sale.vat ?? sale.lines.reduce((s, l) => s + splitVat(l.gross, l.taxCategory).vat, 0),
    date, method: label,
    received: given, change: Math.max(0, given - paidNow),
    tenders, fdn: sale.fdn || '', verificationCode: sale.verificationCode || '', fiscalQr: sale.fiscalQr || '',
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

// ── Receipt footer: logo, small QR code with the details, "Powered by RadiExpense"
// Short plain text so the QR stays small and scans on 58mm and 80mm rolls.
function qrText(r, shop, kind, payment) {
  const cut = (s, n = 18) => (String(s).length > n ? `${String(s).slice(0, n - 1)}~` : String(s));
  const items = r.lines.slice(0, 4).map((l) => `${describeQty(l)} x ${cut(l.name)}: ${Number(l.gross).toLocaleString()}`);
  return [
    shop, `${kind} ${num(r)}`, new Date(payment ? payment.date : r.date).toLocaleString('en-UG', { dateStyle: 'short', timeStyle: 'short' }),
    r.customer && `Customer: ${cut(r.customer.name)}`,
    ...(payment ? [] : [...items, r.lines.length > 4 && `+${r.lines.length - 4} more items`]),
    !payment && r.discount > 0 && `Discount: ${money(r.discount)}`,
    `Total: ${money(r.total)}`,
    !payment && `VAT: ${money(r.vat)}`,
    payment && `Paid: ${money(payment.amount)}`,
    !payment && r.paid > 0 && `Paid: ${money(r.paid)}`,
    r.balance > 0 && `Balance: ${money(payment ? payment.balanceAfter : r.balance)}`,
    r.dueDate && r.balance > 0 && `Due: ${r.dueDate}`,
  ].filter(Boolean).join('\n');
}

const settled = (img) => new Promise((resolve) => {
  img.onload = resolve;
  img.onerror = () => { img.remove(); resolve(); };   // a missing image never blocks printing
});

async function qrImage(text) {
  try {
    const mod = await import('qrcode');                // npm i qrcode
    return await (mod.default || mod).toDataURL(text, { errorCorrectionLevel: 'L', margin: 1, width: 320 });
  } catch { return null; }                             // no QR is better than no receipt
}

async function addFooter(d, narrow, text) {
  const mm = narrow ? 15 : 18;                         // logo and QR are the same square size
  const box = d.body.appendChild(d.createElement('div'));
  box.style.cssText = 'margin-top:8px;break-inside:avoid';

  // one line: logo on the left end, QR code on the right end
  const row = box.appendChild(d.createElement('div'));
  row.style.cssText = 'display:flex;justify-content:space-between;align-items:center';
  const size = `width:${mm}mm;height:${mm}mm`;

  const logo = row.appendChild(d.createElement('img'));
  logo.alt = '';
  logo.style.cssText = `${size};object-fit:contain;filter:grayscale(1) contrast(1.6)`;
  const logoDone = settled(logo);
  logo.src = `${window.location.origin}/logo1.png`;

  const url = await qrImage(text);
  if (url) {
    const qr = row.appendChild(d.createElement('img'));
    qr.alt = '';
    qr.style.cssText = `${size};image-rendering:pixelated`;
    const qrDone = settled(qr);
    qr.src = url;
    await qrDone;
  }

  const by = box.appendChild(d.createElement('div'));
  by.style.cssText = `margin-top:3px;text-align:center;font-size:${narrow ? 8 : 9}px`;
  by.append('Powered by ');
  by.appendChild(d.createElement('b')).textContent = 'RadiExpense';
  await logoDone;
}

// Opens the print window; `fill` adds the rows, `qr` is the text for the QR code
async function sheet(shop, fill, qr) {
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
  await addFooter(d, narrow, qr);                      // images are loaded before the print dialog opens
  w.focus(); w.print();
}

// One row per item ("Rice (2 sacks x 50,000)"), then a discount row under it when the price was haggled down.
// Each row shows what the customer pays for it, i.e. after any discount. A subtotal and discount total follow when there was one.
function addLines(add, r) {
  r.lines.forEach((l) => {
    const off = Math.round(Number(l.discount) || 0);
    add(`${l.name} (${describeQty(l)} x ${Number(l.unitPrice).toLocaleString()})`, money(Number(l.gross) + off));
    if (l.serial) add(`  S/N: ${l.serial}`, '');
    if (off > 0) add('  Discount', `-${money(off)}`);
  });
  if (r.discount > 0) {
    add('Subtotal', money(r.total + r.discount), 'border-top:1px dashed;margin-top:6px;padding-top:6px');
    add(r.discountReason ? `Discount (${r.discountReason})` : 'Discount', `-${money(r.discount)}`);
  }
}

// URA details, once the sale has been fiscalised
function addFiscal(add, r, rule) {
  if (!r.fdn) return;
  add('FDN', r.fdn, rule);
  if (r.verificationCode) add('Verification code', r.verificationCode);
}

// A price offer: nothing is sold or recorded
const addServer = (add, name) => { if (name) add(`Served by: ${name}`); };

export function printQuote(rows, total, shop, customer, servedBy) {
  sheet(shop, (add, rule, centre) => {
    add('QUOTATION (not a receipt)', '', centre);
    add(new Date().toLocaleString());
    addServer(add, servedBy);
    if (customer) add('Customer', customer.name);
    add('', '', rule);
    rows.forEach((r) => add(`${r.l.name} (${r.l.qty} ${r.pr.unit})`, money(r.gross)));
    add('TOTAL', money(total), `${rule};font-weight:bold`);
  }, `${shop}\nQuotation\nTotal: ${money(total)}`);
}

// Normal receipt, or (with `payment`) a receipt for money paid against an invoice
export function printReceipt(r, shop, payment) {
  sheet(shop, (add, rule, centre) => {
    if (payment) {
      add('PAYMENT RECEIPT', '', centre);
      add(new Date(payment.date).toLocaleString());
      add(`Invoice No. ${num(r)}`);
      addServer(add, payment.servedBy);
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
    addServer(add, r.servedBy);
    add('', '', rule);
    addLines(add, r);
    add('TOTAL', money(r.total), `${rule};font-weight:bold`);
    add('VAT included', money(r.vat));
    if (r.tenders.length > 1) r.tenders.forEach((x) => add(`${x.payer ? `${x.payer}, ` : ''}${METHODS[x.method] || x.method}`, money(x.amount)));
    else add('Paid by', r.method);
    add('Amount received', money(r.received));
    add('Change', money(r.change), 'font-weight:bold');
    addFiscal(add, r, rule);
    add('Thank you', '', `${rule};justify-content:center`);
  }, (!payment && r.fiscalQr) || qrText(r, shop, payment ? 'Payment receipt' : 'Receipt', payment));
}

export function printInvoice(r, shop) {
  sheet(shop, (add, rule, centre) => {
    add('INVOICE', '', centre);
    add(new Date(r.date).toLocaleString());
    add(`Invoice No. ${num(r)}`);
    addServer(add, r.servedBy);
    if (r.customer) { add('Customer', r.customer.name); if (r.customer.phone) add('Phone', r.customer.phone); }
    if (r.dueDate) add('Due date', r.dueDate);
    add('', '', rule);
    addLines(add, r);
    add('TOTAL', money(r.total), `${rule};font-weight:bold`);
    add('VAT included', money(r.vat));
    if (r.paid > 0) add('Paid so far', money(r.paid));
    if (r.credited > 0) add('Returns credited', money(r.credited));
    add('BALANCE DUE', money(r.balance), 'font-weight:bold');
    addFiscal(add, r, rule);
    add('Please pay by the due date', '', `${rule};justify-content:center`);
  }, r.fiscalQr || qrText(r, shop, 'Invoice'));
}

// A4 branded invoice (RadiExpense PDF styling) to download or email. The thermal printInvoice stays for the till.
export function downloadInvoicePdf(r, shop) {
  const n = (v) => Number(v || 0).toLocaleString();
  const who = r.customer ? `Customer: ${r.customer.name}${r.customer.phone ? ` (${r.customer.phone})` : ''}` : '';
  return printPdf({
    title: `Invoice ${num(r)}`,
    subtitle: [shop, new Date(r.date).toLocaleDateString('en-UG', { dateStyle: 'long' }), who, r.servedBy && `Served by: ${r.servedBy}`, r.dueDate && `Due ${r.dueDate}`, 'amounts in UGX']
      .filter(Boolean).join(' | '),
    headers: ['Item', 'Qty', 'Unit price', 'Amount'],
    rows: [
      ...r.lines.flatMap((l) => {
        const off = Math.round(Number(l.discount) || 0);
        return [[l.serial ? `${l.name} (S/N: ${l.serial})` : l.name, describeQty(l), n(l.unitPrice), n(Number(l.gross) + off)], ...(off > 0 ? [['\u00a0\u00a0Discount', '\u00a0', '\u00a0', `-${n(off)}`]] : [])];
      }),
      ...(r.discount > 0 ? [['Subtotal', '\u00a0', '\u00a0', n(r.total + r.discount)], [`Discount${r.discountReason ? ` (${r.discountReason})` : ''}`, '\u00a0', '\u00a0', `-${n(r.discount)}`]] : []),
      ['TOTAL', '\u00a0', '\u00a0', n(r.total)],
      ['VAT included', '\u00a0', '\u00a0', n(r.vat)],
      ...(r.paid > 0 ? [['Paid so far', '\u00a0', '\u00a0', n(r.paid)]] : []),
      ...(r.credited > 0 ? [['Returns credited', '\u00a0', '\u00a0', n(r.credited)]] : []),
      ['BALANCE DUE', '\u00a0', '\u00a0', n(r.balance)],
    ],
    filename: `Invoice-${num(r)}.pdf`,
  });
}

// wa.me link with the invoice as a message, for sending to the customer
export function whatsappLink(r, shop) {
  const phone = String(r.customer?.phone || '').replace(/\D/g, '').replace(/^0/, '256');
  const text = [
    `${shop}, ${r.credit ? 'invoice' : 'receipt'} ${num(r)}`,
    r.servedBy && `Served by: ${r.servedBy}`,
    ...r.lines.map((l) => `${describeQty(l)} x ${l.name}${l.serial ? ` (S/N: ${l.serial})` : ''}: ${money(l.gross)}`),
    r.discount > 0 && `Discount: ${money(r.discount)}`,
    `Total: ${money(r.total)}`,
    r.paid > 0 && `Paid: ${money(r.paid)}`,
    r.balance > 0 && `Balance due: ${money(r.balance)}`,
    r.dueDate && `Due: ${r.dueDate}`,
  ].filter(Boolean).join('\n');
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}