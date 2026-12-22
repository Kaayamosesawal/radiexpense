// Pure "smart" logic shared by Inventory insights and the POS. No Firebase here, so it is easy to test.
import { DAY, daysLeft } from './inventoryAnalytics.js';

const r3 = (n) => Math.round(n * 1000) / 1000;
export const byId = (products) => new Map(products.map((p) => [p.id, p]));
export const holdsStock = (p) => !p.isService && !p.components?.length;

/** Base units of each stocked item used by these sales. Services and recipes count as the supplies they consume. */
export function usageMap(sales, products) {
  const map = byId(products), used = new Map();
  const add = (id, q) => used.set(id, r3((used.get(id) || 0) + q));
  for (const s of sales) for (const l of s.lines || []) {
    const p = map.get(l.productId);
    if (p?.components?.length) p.components.forEach((c) => add(c.productId, c.qty * l.qty));
    else if (!p?.isService) add(l.productId, l.qty);
  }
  return used;
}

export function onHandByProduct(stock, branchId) {
  const m = new Map(); stock.forEach((s) => { if (!branchId || (s.branchId || 'main') === branchId) m.set(s.productId, r3((m.get(s.productId) || 0) + s.qty)); });
  return m;
}

/** How many more times a service/recipe can be delivered with the supplies on hand. null = not limited by stock. */
export function capacityOf(p, onHand) {
  const parts = (p.components || []).filter((c) => c.qty > 0);
  if (!parts.length) return null;
  return Math.max(0, Math.min(...parts.map((c) => Math.floor((onHand.get(c.productId) || 0) / c.qty + 1e-9))));
}

export function expiredQty(stock, productId) {
  return stock.filter((s) => s.productId === productId).flatMap((s) => s.batches || [])
    .reduce((n, b) => n + (b.expiry && b.qty > 0 && daysLeft(b.expiry) < 0 ? b.qty : 0), 0);
}

export const isPrescriptionOnly = (p) => /^(y|yes|true|1|rx|pom)$/i.test(String(p?.custom?.prescriptionOnly ?? '').trim());

/** Items most often sold in the same sale as what is already in the cart. */
export function boughtTogether(sales, cartIds, limit = 3, minTimes = 2) {
  const inCart = new Set(cartIds), score = new Map();
  if (!inCart.size) return [];
  for (const s of sales) {
    const ids = [...new Set((s.lines || []).map((l) => l.productId))];
    if (!ids.some((id) => inCart.has(id))) continue;
    ids.filter((id) => !inCart.has(id)).forEach((id) => score.set(id, (score.get(id) || 0) + 1));
  }
  return [...score].filter(([, n]) => n >= minTimes).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => id);
}

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const top = (m) => [...m].sort((a, b) => b[1] - a[1])[0];

/**
 * Plain-language advice from stock and the last `days` days of sales.
 * Returns [{ id, tone: 'red'|'amber'|'green'|'gray', title, hint, rows: [{ key, name, text }] }], most urgent first.
 */
export function buildInsights({ products, stock, sales, type, days = 30, lead = 7, now = Date.now() }) {
  const onHand = onHandByProduct(stock);
  const used = usageMap(sales, products), map = byId(products);
  // A brand-new business has less than `days` of history: don't understate how fast things move.
  const first = sales.reduce((m, s) => Math.min(m, s.createdAt || now), now);
  const span = Math.min(days, Math.max(7, Math.ceil((now - first) / DAY)));
  const rate = (id) => (used.get(id) || 0) / span;
  const out = [];
  const push = (id, tone, title, hint, rows) => rows.length && out.push({ id, tone, title, hint, rows });
  const row = (p, text, key = p.id) => ({ key, name: p.name, text });
  const goods = products.filter(holdsStock);
  const n = (p) => onHand.get(p.id) || 0;
  const unit = (p) => p.unit || 'pc';

  const expired = [], atRisk = [];
  for (const p of goods) {
    const batches = stock.filter((s) => s.productId === p.id).flatMap((s) => s.batches || [])
      .filter((b) => b.expiry && b.qty > 0).sort((a, b) => a.expiry.localeCompare(b.expiry));
    let ahead = 0;   // good stock that sells before this batch (first expiry, first out)
    for (const b of batches) {
      const d = daysLeft(b.expiry);
      if (d < 0) { expired.push(row(p, `${b.qty} ${unit(p)} expired ${b.expiry}`, `${p.id}|${b.batch}|${b.expiry}`)); continue; }
      const canSell = Math.max(0, rate(p.id) * d - ahead);
      const left = Math.floor(b.qty - canSell);
      if (d <= 90 && left > 0) atRisk.push(row(p, `about ${left} of ${b.qty} ${unit(p)} may not sell before ${b.expiry}. Discount or return to supplier`, `${p.id}|${b.batch}|${b.expiry}`));
      ahead += Math.min(b.qty, canSell);
    }
  }
  push('expired', 'red', 'Expired stock on the shelf', 'Remove it and write it off under Stock life-cycle.', expired);

  const running = goods.map((p) => ({ p, r: rate(p.id), left: n(p) })).filter((x) => x.r > 0 && x.left / x.r <= lead)
    .sort((a, b) => a.left / a.r - b.left / b.r);
  push('runout', 'red', type.sector === 'service' ? 'Supplies about to run out' : 'About to run out',
    `Based on the last ${span} days. Order now to cover ${lead} days of delivery plus 2 weeks.`,
    running.map(({ p, r, left }) => row(p, `${left <= 0 ? 'out of stock' : `${Math.max(1, Math.round(left / r))} day(s) left`} · order ${Math.max(1, Math.ceil(r * (lead + 14) - left))} ${unit(p)}`)));

  if (type.sector === 'service') {
    const limited = products.filter((p) => p.components?.length).map((p) => ({ p, c: capacityOf(p, onHand) })).filter((x) => x.c !== null && x.c <= 10).sort((a, b) => a.c - b.c);
    push('capacity', 'amber', 'Services limited by supplies', 'How many more you can deliver before something runs out.',
      limited.map(({ p, c }) => row(p, c === 0 ? 'cannot be delivered: a supply is out' : `only ${c} more`)));
  }
  push('expiry', 'amber', 'Likely to expire unsold', 'Compared with how fast each item has been selling.', atRisk);

  const thin = products.filter((p) => p.price > 0).map((p) => {
    const cost = p.components?.length ? p.components.reduce((s, c) => s + c.qty * (map.get(c.productId)?.cost || 0), 0) : p.cost || 0;
    return { p, cost, margin: (p.price - cost) / p.price };
  }).filter((x) => x.cost > 0 && x.margin < 0.1).sort((a, b) => a.margin - b.margin);
  push('margin', 'amber', 'Low or negative margin', 'Selling price is less than 10% above cost. Review the price.',
    thin.map(({ p, cost, margin }) => row(p, margin < 0 ? `loses UGX ${Math.round(cost - p.price).toLocaleString()} per sale` : `only ${Math.round(margin * 100)}% margin`)));

  const oldEnough = (p) => !p.createdAt || now - p.createdAt > days * DAY;
  const dead = goods.filter((p) => n(p) > 0 && !used.get(p.id) && oldEnough(p)).sort((a, b) => n(b) * (b.cost || 0) - n(a) * (a.cost || 0));
  push('dead', 'gray', type.sector === 'service' ? 'Supplies not being used' : 'Not selling', `No movement in ${days} days. Cash tied up, biggest first.`,
    dead.map((p) => row(p, `${n(p)} ${unit(p)} · UGX ${Math.round(n(p) * (p.cost || 0)).toLocaleString()} at cost`)));

  const over = goods.filter((p) => rate(p.id) > 0 && n(p) / rate(p.id) > 120);
  push('over', 'gray', 'Overstocked', 'More than 4 months of stock. Order less next time.',
    over.map((p) => row(p, `about ${Math.round(n(p) / rate(p.id))} days of stock`)));

  if (type.wholesale) {
    const fast = goods.filter((p) => !p.tiers?.length && rate(p.id) >= 2).sort((a, b) => rate(b.id) - rate(a.id)).slice(0, 8);
    push('tiers', 'green', 'Fast movers without wholesale prices', 'Add a bulk price to win bigger orders.', fast.map((p) => row(p, `${Math.round(rate(p.id) * 30)} ${unit(p)} a month`)));
  }
  if (type.regulated) {
    const noDate = goods.filter((p) => n(p) > 0 && !stock.some((s) => s.productId === p.id && (s.batches || []).some((b) => b.expiry && b.qty > 0)));
    push('nodate', 'amber', 'Medicines with no expiry date recorded', 'Record batch and expiry when you restock, so expiry checks can protect you.', noDate.map((p) => row(p, `${n(p)} ${unit(p)} in stock`)));
  }
  if (type.sector === 'service') {
    const unlinked = products.filter((p) => p.isService && !p.components?.length);
    if (goods.length && type.booking && !type.booking.nights) push('unlinked', 'gray', 'Services with no supplies linked', 'Link the supplies each one uses, to track usage and true profit.', unlinked.map((p) => row(p, 'edit the item and add supplies')));
  }

  // When is it busy? Needs a reasonable amount of history to mean anything.
  if (sales.length >= 20) {
    const wd = new Map(), hr = new Map();
    sales.forEach((s) => { const d = new Date(s.soldAt || s.createdAt); wd.set(d.getDay(), (wd.get(d.getDay()) || 0) + (s.total || 0)); hr.set(d.getHours(), (hr.get(d.getHours()) || 0) + 1); });
    push('peak', 'green', 'Your busiest times', `From ${sales.length} sales. Plan staff and stock around them.`,
      [{ key: 'd', name: WEEKDAY[top(wd)[0]], text: 'highest takings' }, { key: 'h', name: `${top(hr)[0]}:00 to ${top(hr)[0] + 1}:00`, text: 'most customers' }]);
  }
  return out;
}
