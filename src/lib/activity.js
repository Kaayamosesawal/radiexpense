// Turns the app's own append-only records into audit-log rows. Pure functions (no Firebase), so they are easy to test.
const money = (n) => (n == null || n === '' || Number.isNaN(Number(n)) ? '' : `UGX ${Number(n).toLocaleString('en-UG')}`);
const join = (...p) => p.filter(Boolean).join(' · ');
const text = (v) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));
const items = (d) => (Array.isArray(d.items) ? `${d.items.length} item${d.items.length === 1 ? '' : 's'}` : '');

// Every collection the owner's Audit tab reads. `group` drives the filter; `map` builds the readable line.
export const SOURCES = [
  { name: 'auditLogs', group: 'team', map: (d) => ({ action: text(d.action || d.type) || 'Activity', details: text(d.details || d.message || d.summary) }) },
  { name: 'sales', group: 'sales', map: (d) => ({ action: 'Sale', details: join(money(d.total), d.receiptNo || d.receipt || d.ref, items(d), d.paymentMethod || d.method) }) },
  { name: 'returns', group: 'sales', map: (d) => ({ action: 'Return', details: join(money(d.total ?? d.amount ?? d.refund), d.reason, d.receiptNo) }) },
  { name: 'stockMovements', group: 'stock', map: (d) => ({ action: `Stock ${String(d.type || 'movement').toLowerCase()}`, details: join(d.productName || d.name || d.productId, d.qty != null ? `qty ${d.qty}` : '', d.reason || d.note) }) },
  { name: 'purchases', group: 'stock', map: (d) => ({ action: 'Restock on credit', details: join(d.supplierName || d.supplier, money(d.total), d.balance ? `owing ${money(d.balance)}` : '') }) },
  { name: 'journalEntries', group: 'books', map: (d) => ({ action: 'Journal entry', details: join(d.description || d.memo || d.narration || d.ref, money(d.totalDebit)) }) },
  { name: 'supplierPayments', group: 'books', map: (d) => ({ action: 'Supplier payment', details: join(d.supplierName || d.supplier, money(d.amount), d.method) }) },
];

export const GROUPS = { all: 'All activity', sales: 'Sales & returns', stock: 'Stock', books: 'Books', team: 'Team & settings' };

const actorOf = (d) => d.cashierUid || d.actor || d.actorUid || d.createdBy || d.userId || d.by || null;
export const timeOf = (d) => {
  const v = d.createdAt ?? d.at ?? d.date ?? d.timestamp;
  const t = v?.toDate ? v.toDate() : v ? new Date(v) : null;
  return t && !Number.isNaN(+t) ? t : null;
};

export const toActivity = (src, id, d) => ({
  id: `${src.name}:${id}`, group: src.group, time: timeOf(d), actor: actorOf(d),
  actorName: d.actorName || d.cashierName || d.userName || null, ...src.map(d),
});