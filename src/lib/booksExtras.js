// Pure helpers: accountant CSV export and bank / mobile money statement matching.
import { CHART } from './booksLedger.js';

const cell = (v) => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
export function downloadLedgerCsv(entries) {
  const rows = [['Date', 'Entry', 'Event', 'Description', 'Account code', 'Account', 'Debit', 'Credit'],
    ...entries.flatMap((e) => e.lines.map((l) => [new Date(e.createdAt).toLocaleDateString('en-CA'), e.id, e.eventType, e.description, l.account, CHART[l.account]?.name, l.debit || 0, l.credit || 0]))];
  const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: 'ledger.csv' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const split = (line) => line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.trim().replace(/^"|"$/g, ''));
const num = (v) => Number(String(v || '').replace(/[^\d.-]/g, '')) || 0;
const day = (v) => { const m = String(v).match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/); return (m ? new Date(+m[3], m[2] - 1, +m[1]) : new Date(v)).getTime(); };   // dd/mm/yyyy or ISO

/** Needs a header row with "date" and either "amount" (negative = money out) or "credit"/"debit" (credit = money in). */
export function parseStatement(text) {
  const [head, ...rows] = text.replace(/^\ufeff/, '').split(/\r?\n/).filter((l) => l.trim()).map(split);
  const at = (re) => (head || []).findIndex((h) => re.test(h));
  const d = at(/date|time/i), a = at(/^amount/i), cr = at(/credit|paid in/i), dr = at(/debit|withdraw|paid out/i);
  if (d < 0 || (a < 0 && (cr < 0 || dr < 0))) throw new Error('The file needs a Date column and either Amount, or Credit and Debit.');
  return rows.map((r) => ({ at: day(r[d]), amount: Math.round(a >= 0 ? num(r[a]) : Math.abs(num(r[cr])) - Math.abs(num(r[dr]))), text: r.join(' · ') })).filter((r) => r.at && r.amount);
}

/** Pairs each statement row with one unused ledger movement of the same amount within 2 days, closest date first. */
export function matchStatement(rows, entries, account) {
  const moves = entries.flatMap((e) => e.lines.filter((l) => l.account === account).map((l) => ({ at: e.createdAt, amount: Math.round(l.debit - l.credit), entry: e })));
  const used = new Set();
  return rows.map((r) => {
    const hit = moves.filter((m) => !used.has(m) && m.amount === r.amount && Math.abs(m.at - r.at) <= 2 * 864e5).sort((x, y) => Math.abs(x.at - r.at) - Math.abs(y.at - r.at))[0];
    if (hit) used.add(hit);
    return { ...r, match: hit?.entry };
  });
}
