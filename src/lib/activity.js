// Turns the app's own append-only records into audit-log rows. Pure functions (no Firebase), so they are easy to test.
const money = (n) => (n == null || n === '' || Number.isNaN(Number(n)) ? '' : `UGX ${Number(n).toLocaleString('en-UG')}`);
const join = (...p) => p.filter(Boolean).join(' · ');
const text = (v) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));
const items = (d) => (Array.isArray(d.items) ? `${d.items.length} item${d.items.length === 1 ? '' : 's'}` : '');

// Every collection the owner's Audit tab reads. `group` drives the filter; `map` builds the readable line.
export const SOURCES = [
  { name: 'auditLogs', group: 'team', map: (d) => ({ action: plain((d.action || d.type || '').toString()) || 'Activity', details: text(d.details || d.message || d.summary) || join(d.productName, d.qtyDelta != null ? `qty ${d.qtyDelta}` : '', d.price != null ? money(d.price) : '', d.reason) }) },
  { name: 'sales', group: 'sales', map: (d) => ({ action: 'Sale', details: join(money(d.total), d.receiptNo || d.receipt || d.ref, items(d), d.paymentMethod || d.method) }) },
  { name: 'returns', group: 'sales', map: (d) => ({ action: 'Return', details: join(money(d.total ?? d.amount ?? d.refund), d.reason, d.receiptNo) }) },
  { name: 'stockMovements', group: 'stock', map: (d) => ({ action: `Stock ${String(d.type || 'movement').toLowerCase().replace(/_/g, ' ')}`, details: join(d.productName || d.name || 'Deleted item', d.qty != null ? `qty ${d.qty}` : '', d.reason || d.note) }) },
  { name: 'purchases', group: 'stock', map: (d) => ({ action: 'Restock on credit', details: join(d.supplierName || d.supplier, money(d.total), d.balance ? `owing ${money(d.balance)}` : '') }) },
  { name: 'journalEntries', group: 'books', map: (d) => ({ action: 'Journal entry', details: join(plain(d.description || d.memo || d.narration || d.ref), money(d.totalDebit)) }) },
  { name: 'supplierPayments', group: 'books', map: (d) => ({ action: 'Supplier payment', details: join(d.supplierName || d.supplier, money(d.amount), d.method) }) },
];

export const GROUPS = { all: 'All activity', sales: 'Sales & returns', stock: 'Stock', books: 'Books', team: 'Team & settings' };

const actorOf = (d) => [d.cashierUid, d.actor?.uid ?? d.actor, d.actorUid, d.createdBy, d.postedBy, d.userId, d.by].find((v) => typeof v === 'string' && v && v !== 'system') || null;
// Record ids mean nothing to a reader: "POS sale 3f2a9c…" becomes "POS sale", "WRITE_OFF wo_…" becomes "Write off".
const plain = (v) => text(v).replace(/\s+(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{16,}/g, '').replace(/\b[A-Z]+(_[A-Z]+)+\b|\b(ADJUSTMENT|RETURN|DISCOUNT)\b/g, (w) => w[0] + w.slice(1).toLowerCase().replace(/_/g, ' '));

// Stock, restock and return records don't all say who made them. The journal entry, audit event or transfer
// written by the same action does, so borrow the person from there. Never guesses: no link means no name.
export function linkActors({ journalEntries = [], auditLogs = [], stockTransfers = [] }) {
  const by = new Map();
  journalEntries.forEach((j) => { if (j.sourceId && actorOf(j)) by.set(String(j.sourceId), actorOf(j)); });
  auditLogs.forEach((a) => { if (actorOf(a)) by.set(a.id, actorOf(a)); });
  const moved = new Map(stockTransfers.map((t) => [t.id, t]));
  return (name, d) => {
    if (actorOf(d) || !['stockMovements', 'purchases', 'supplierPayments', 'returns'].includes(name)) return d;
    const t = moved.get(d.refId);
    const found = (t && (d.type === 'TRANSFER_IN' ? t.receivedBy : t.dispatchedBy)) || by.get(d.id) || by.get(d.refId) || by.get(String(d.id).replace(/_\d+$/, ''));
    return found ? { ...d, by: found } : d;
  };
}
export const timeOf = (d) => {
  const v = d.createdAt ?? d.at ?? d.date ?? d.timestamp;
  const t = v?.toDate ? v.toDate() : v ? new Date(v) : null;
  return t && !Number.isNaN(+t) ? t : null;
};

export const toActivity = (src, id, d) => ({
  id: `${src.name}:${id}`, group: src.group, time: timeOf(d), actor: actorOf(d),
  actorName: d.actorName || d.cashierName || d.userName || null, ...src.map(d),
});