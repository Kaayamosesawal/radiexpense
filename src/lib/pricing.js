// Selling units, wholesale prices and discounts, shared by the POS, restock, import, receipts and reports.
//
// Stock is ALWAYS stored in the item's BASE unit (product.unit, e.g. "pc"). Bigger units are only a way of
// selling and receiving:
//   product.units = [{ name: 'box', factor: 24, price: 48000, barcode: '' }]   factor = base units in one box;
//                                                                              price blank = base price x factor
//   product.tiers = [{ minQty: 12, price: 1800 }]                              wholesale: from 12 base units, each costs 1,800
// Selling "2 boxes" therefore takes 48 pcs out of stock.

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r3 = (n) => Math.round(n * 1000) / 1000;
const fmt = (n) => String(r3(num(n)));

export const baseUnit = (p) => String(p?.unit || '').trim() || 'pc';

/** Every unit this item can be sold in. The base unit is always first (factor 1). */
export function sellUnits(p) {
  const base = { name: baseUnit(p), factor: 1, price: num(p?.price), barcode: '', base: true };
  const extra = (p?.units || [])
    .map((u) => ({ name: String(u?.name || '').trim(), factor: num(u?.factor), price: u?.price === '' || u?.price == null ? null : num(u.price), barcode: String(u?.barcode || '').trim(), base: false }))
    .filter((u) => u.name && u.factor > 1 && u.name.toLowerCase() !== base.name.toLowerCase());
  return [base, ...extra];
}

export const unitDef = (p, name) => {
  const all = sellUnits(p);
  return all.find((u) => u.name.toLowerCase() === String(name || '').toLowerCase()) || all[0];
};

/** Best wholesale tier for this many base units, or null. */
export function tierFor(p, baseQty) {
  return [...(p?.tiers || [])]
    .map((t) => ({ minQty: num(t.minQty), price: num(t.price) }))
    .filter((t) => t.minQty > 0 && t.price > 0)
    .sort((a, b) => b.minQty - a.minQty)
    .find((t) => baseQty >= t.minQty) || null;
}

/**
 * Price of `qty` x `unitName` of product p.
 * unitPrice = price of ONE selling unit (box, sack, pc) after any wholesale tier. A tier only applies when it is cheaper.
 */
export function priceFor(p, unitName, qty) {
  const u = unitDef(p, unitName);
  const baseQty = r3(num(qty) * u.factor);
  const retail = Math.round(u.price ?? num(p?.price) * u.factor);
  const tier = tierFor(p, baseQty);
  const wholesale = tier ? Math.round(tier.price * u.factor) : null;
  const useTier = wholesale !== null && wholesale < retail;
  return { unit: u.name, factor: u.factor, baseQty, retail, unitPrice: useTier ? wholesale : retail, tier: useTier ? tier : null };
}

// ── Text ────────────────────────────────────────────────────────────────────
const FIXED = new Set(['kg', 'g', 'l', 'ml', 'm', 'cm', 'mm', 'oz', 'lb']);
export const plural = (name, n = 2) => {
  const s = String(name || '');
  if (Math.abs(n) === 1 || !s || FIXED.has(s.toLowerCase()) || /s$/i.test(s)) return s;
  return /(x|ch|sh|z)$/i.test(s) ? `${s}es` : `${s}s`;
};

/** 77 pcs with box = 24 -> "3 boxes + 5 pcs" */
export function formatStock(p, baseQty) {
  const total = r3(num(baseQty));
  const base = baseUnit(p);
  const big = sellUnits(p).filter((u) => !u.base).sort((a, b) => b.factor - a.factor);
  if (!big.length || total <= 0) return `${fmt(total)} ${plural(base, total)}`;
  let left = total; const parts = [];
  for (const u of big) {
    const n = Math.floor(left / u.factor + 1e-9);
    if (n > 0) { parts.push(`${n} ${plural(u.name, n)}`); left = r3(left - n * u.factor); }
  }
  if (left > 0 || !parts.length) parts.push(`${fmt(left)} ${plural(base, left)}`);
  return parts.join(' + ');
}

/** A sold or received line: "2 sacks" when it has a unit, otherwise the plain number (old sales). */
export function describeQty(l) {
  const n = l?.unitQty ?? l?.qty;
  return l?.unit ? `${fmt(n)} ${plural(l.unit, num(n))}` : fmt(n);
}

export const describeUnits = (p) => sellUnits(p).filter((u) => !u.base).map((u) => `${u.name} (${u.factor} ${plural(baseUnit(p), u.factor)})`).join(', ');
export const describeTiers = (p) => [...(p?.tiers || [])].sort((a, b) => num(a.minQty) - num(b.minQty))
  .map((t) => `${num(t.minQty)}+ @ ${num(t.price).toLocaleString()}`).join(', ');

// ── Cleaning before saving or importing ─────────────────────────────────────
export function cleanUnits(list) {
  const seen = new Set();
  return (list || []).map((u) => ({
    name: String(u?.name || '').trim(), factor: num(u?.factor),
    price: u?.price === '' || u?.price == null || !(num(u.price) > 0) ? null : Math.round(num(u.price)),
    barcode: String(u?.barcode || '').trim(),
  })).filter((u) => {
    const k = u.name.toLowerCase();
    if (!u.name || !(u.factor > 1) || seen.has(k)) return false;
    seen.add(k); return true;
  });
}
export function cleanTiers(list) {
  const seen = new Set();
  return (list || []).map((t) => ({ minQty: num(t?.minQty), price: num(t?.price) }))
    .filter((t) => t.minQty > 0 && t.price > 0 && !seen.has(t.minQty) && seen.add(t.minQty))
    .sort((a, b) => a.minQty - b.minQty);
}

/** Excel text -> units.  "box=24@48000; sack=50"  (price after @ is optional) */
export function parseUnitsText(text) {
  return String(text ?? '').split(/[;\n]/).map((s) => s.trim()).filter(Boolean).map((part) => {
    const m = part.match(/^([^=@:]+?)\s*[=:]\s*(\d+(?:[.,]\d+)?)\s*(?:@\s*([\d,]+(?:\.\d+)?))?$/);
    return m ? { name: m[1].trim(), factor: Number(m[2].replace(',', '.')), price: m[3] ? Number(m[3].replace(/,/g, '')) : null } : null;
  }).filter(Boolean);
}
/** Excel text -> wholesale tiers.  "12=1800; 100=1700"  (from 12 base units each costs 1800) */
export function parseTiersText(text) {
  return String(text ?? '').split(/[;\n]/).map((s) => s.trim()).filter(Boolean).map((part) => {
    const m = part.match(/^(\d+(?:\.\d+)?)\s*\+?\s*[=@:]\s*([\d,]+(?:\.\d+)?)$/);
    return m ? { minQty: Number(m[1]), price: Number(m[2].replace(/,/g, '')) } : null;
  }).filter(Boolean);
}

// ── Discounts (haggling) ────────────────────────────────────────────────────
// A discount is { mode, value }: 'ugx' = this much off, 'pct' = this percent off, 'final' = the agreed price to charge.
export const DISCOUNT_MODES = [['ugx', 'UGX off'], ['pct', '% off'], ['final', 'Agreed price']];
export const DISCOUNT_REASONS = ['Customer haggled', 'Bulk buyer', 'Regular customer', 'Damaged or near expiry', 'Other'];
// Cashiers can give up to this much off a line without the owner or a manager, and never below cost.
export const STAFF_DISCOUNT_LIMIT_PCT = 10;

export function discountAmount(base, d) {
  if (!d || d.value === '' || d.value == null) return 0;
  const v = Number(d.value);
  const b = Math.max(0, Math.round(base));
  if (!Number.isFinite(v) || v < 0 || !b) return 0;
  if (d.mode === 'pct') return Math.min(b, Math.round((b * Math.min(v, 100)) / 100));
  if (d.mode === 'final') return v > 0 ? Math.max(0, b - Math.round(v)) : 0;
  return Math.min(b, Math.round(v));
}

/** Splits a whole-shilling amount across lines in proportion to their weights, without losing a shilling. */
export function allocate(amount, weights) {
  const total = weights.reduce((s, w) => s + w, 0);
  const a = Math.min(Math.max(0, Math.round(amount)), total);
  if (!a || !total) return weights.map(() => 0);
  const out = weights.map((w) => Math.floor((a * w) / total));
  let left = a - out.reduce((s, x) => s + x, 0);
  for (let i = 0; left > 0; i++) { const k = i % out.length; if (out[k] < weights[k]) { out[k]++; left--; } }
  return out;
}
