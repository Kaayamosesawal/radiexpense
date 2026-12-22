// Pure helpers for the Pro inventory features: best sellers, expiry, stock alerts, movements.
export const DAY = 864e5;
const pad = (n) => String(n).padStart(2, '0');
const isoLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Any date-ish cell (Date, Excel serial, 2026-12-31, 31/12/2026, 31/12/26) → 'YYYY-MM-DD', or null. */
export function toIsoDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return isNaN(v) ? null : isoLocal(new Date(v.getTime() + 12 * 36e5));   // +12h: immune to midnight/timezone drift
  if (typeof v === 'number') return v > 20000 && v < 80000 ? new Date(Date.UTC(1899, 11, 30) + v * DAY).toISOString().slice(0, 10) : null;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);                                          // day first (Uganda/UK order)
  if (m) {
    let [, d, mo, y] = m.map(Number); if (y < 100) y += 2000;
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    const t = new Date(y, mo - 1, d); return t.getMonth() === mo - 1 ? isoLocal(t) : null;
  }
  const t = Date.parse(s); return isNaN(t) ? null : isoLocal(new Date(t + 12 * 36e5));
}

export const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const daysLeft = (iso) => (iso ? Math.round((new Date(`${iso}T00:00:00`).getTime() - startOfToday()) / DAY) : null);
export const fmtDate = (ms) => new Date(ms).toLocaleDateString('en-UG', { dateStyle: 'medium' });

// ── Best sellers ────────────────────────────────────────────────────────────
/** share = % of total units or revenue. ABC: A = top 80% of the total, B = next 15%, C = the long tail. */
export function rankBestSellers(sales, by = 'revenue') {
  const m = new Map();
  for (const s of sales) for (const l of s.lines || []) {
    const r = m.get(l.productId) || { productId: l.productId, name: l.name, units: 0, revenue: 0, orders: 0 };
    r.units += l.qty; r.revenue += l.gross; r.orders += 1; m.set(l.productId, r);
  }
  const rows = [...m.values()].sort((a, b) => b[by] - a[by]);
  const total = rows.reduce((s, r) => s + r[by], 0) || 1;
  let cum = 0;
  return { total, rows: rows.map((r, i) => { const share = (r[by] / total) * 100; const before = cum; cum += share;
    return { ...r, rank: i + 1, share, cum, abc: before < 80 ? 'A' : before < 95 ? 'B' : 'C' }; }) };
}

// ── Stock levels & expiry ───────────────────────────────────────────────────
export function onHandMap(stock) { const m = new Map(); stock.forEach((s) => m.set(s.productId, (m.get(s.productId) || 0) + s.qty)); return m; }

export function stockAlerts(products, onHand) {
  // Only items with a reorder level are watched: menu items, services and bundles hold no stock of their own.
  return products.filter((p) => p.reorderLevel > 0).map((p) => { const n = onHand.get(p.id) || 0, rl = p.reorderLevel;
    const status = n <= 0 ? 'out' : n <= rl ? 'low' : 'ok';
    return { p, n, status, suggest: status === 'ok' ? 0 : Math.max(Math.ceil(rl * 2 - n), 1) };
  }).filter((r) => r.status !== 'ok').sort((a, b) => (a.status === b.status ? a.n - b.n : a.status === 'out' ? -1 : 1));
}

export const EXPIRY_BANDS = { expired: 'Expired', week: '≤ 7 days', month: '≤ 30 days', sixty: '≤ 60 days', quarter: '≤ 90 days' };
export const expiryBand = (d) => (d < 0 ? 'expired' : d <= 7 ? 'week' : d <= 30 ? 'month' : d <= 60 ? 'sixty' : d <= 90 ? 'quarter' : 'ok');

export function expiryRows(stock, products) {
  const name = new Map(products.map((p) => [p.id, p]));
  return stock.flatMap((s) => (s.batches || []).filter((b) => b.expiry && b.qty > 0).map((b) => {
    const d = daysLeft(b.expiry);
    return { key: `${s.id}|${b.batch}|${b.expiry}`, productId: s.productId, branchId: s.branchId, name: name.get(s.productId)?.name || s.productId,
      batch: b.batch, expiry: b.expiry, qty: b.qty, days: d, band: expiryBand(d), value: b.qty * (s.avgCost || 0) };
  })).sort((a, b) => a.days - b.days);
}

/** Earliest expiry per product (only batches that still have stock). */
export function nextExpiryMap(stock) {
  const m = new Map();
  stock.forEach((s) => (s.batches || []).forEach((b) => { if (b.expiry && b.qty > 0 && (!m.has(s.productId) || b.expiry < m.get(s.productId))) m.set(s.productId, b.expiry); }));
  return m;
}

// ── Movements ───────────────────────────────────────────────────────────────
export const MOVE_LABEL = { RECEIPT: 'Received', SALE: 'Sold', RETURN: 'Returned', ADJUSTMENT: 'Adjusted', WRITE_OFF: 'Written off', TRANSFER: 'Transfer' };
export const isIncoming = (m) => m.qty > 0;
export const isOutgoing = (m) => m.qty < 0;