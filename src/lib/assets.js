// Long-term assets (pure rules, no database). Cost model: straight-line depreciation; land is never depreciated.
import * as L from '../../shared/ledger.js';

export const ASSET_CLASSES = {
  land: { label: 'Land', account: L.ACCOUNTS.LAND, years: 0 },
  building: { label: 'Buildings', account: L.ACCOUNTS.BUILDINGS, years: 20 },
  machinery: { label: 'Machinery & equipment', account: L.ACCOUNTS.MACHINERY, years: 5 },
  vehicle: { label: 'Vehicles', account: L.ACCOUNTS.VEHICLES, years: 4 },
  furniture: { label: 'Furniture & computers', account: L.ACCOUNTS.FURNITURE, years: 5 },
};

/** Builds the register from the adjustment entries (the books are the only record, so the two can never disagree). */
export function assetRegister(entries) {
  const m = new Map();
  for (const e of [...entries].sort((a, b) => a.createdAt - b.createdAt)) {
    if (e.kind === 'ASSET_BUY') m.set(e.asset.id, { ...e.asset, boughtAt: e.createdAt, value: e.asset.cost, accumulated: 0, surplus: 0, lossTaken: 0, owed: e.asset.owed || 0, sold: false, depreciated: new Set() });
  }
  for (const e of entries) {
    const a = m.get(e.assetId); if (!a) continue;
    if (e.kind === 'DEPRECIATION') { a.accumulated += e.amount; a.depreciated.add(e.month); }
    if (e.kind === 'REVALUE') { a.value += e.delta; a.surplus += e.surplusDelta; a.lossTaken += e.lossDelta; }
    if (e.kind === 'ASSET_PAY') a.owed -= e.amount;
    if (e.kind === 'ASSET_SALE') a.sold = true;
  }
  return [...m.values()].map((a) => ({ ...a, book: a.value - a.accumulated })).sort((a, b) => b.boughtAt - a.boughtAt);
}

/** Monthly charges not yet posted, for every month that has fully ended (the month of purchase counts as a full month). */
export function depreciationDue(register, now = Date.now()) {
  const due = [];
  for (const a of register) {
    if (a.sold || !a.months) continue;
    const base = a.cost - (a.residual || 0), each = Math.floor(base / a.months), start = new Date(a.boughtAt);
    for (let i = 0; i < a.months; i++) {
      const end = new Date(start.getFullYear(), start.getMonth() + i + 1, 1).getTime() - 1;
      if (end >= now) break;
      const d = new Date(end), month = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
      const amount = i === a.months - 1 ? base - each * (a.months - 1) : each;   // the last month takes the rounding
      if (!a.depreciated.has(month) && amount > 0) due.push({ asset: a, month, amount, at: end });
    }
  }
  return due;
}

/** Lines for selling or scrapping: the gain or loss is what you got, less what the books still carried it at. */
export function disposalLines(a, proceeds, cashAccount) {
  const gain = proceeds - (a.value - a.accumulated);
  return [L.line(cashAccount, proceeds, 0), L.line(L.ACCOUNTS.ACC_DEPRECIATION, a.accumulated, 0), L.line(ASSET_CLASSES[a.cls].account, 0, a.value),
    ...(gain > 0 ? [L.line(L.ACCOUNTS.ASSET_GAIN, 0, gain)] : [L.line(L.ACCOUNTS.ASSET_LOSS, -gain, 0)])];
}

/** Revaluing land: a rise goes to equity (not profit); a fall uses up that surplus first, and only the rest is a loss. */
export function revaluation(a, newValue) {
  const delta = newValue - a.value;
  if (delta >= 0) {
    const recovered = Math.min(a.lossTaken, delta), surplus = delta - recovered;
    return { delta, surplusDelta: surplus, lossDelta: -recovered,
      lines: [L.line(L.ACCOUNTS.LAND, delta, 0), L.line(L.ACCOUNTS.ASSET_GAIN, 0, recovered), L.line(L.ACCOUNTS.REVALUATION, 0, surplus)] };
  }
  const fromSurplus = Math.min(a.surplus, -delta), loss = -delta - fromSurplus;
  return { delta, surplusDelta: -fromSurplus, lossDelta: loss,
    lines: [L.line(L.ACCOUNTS.REVALUATION, fromSurplus, 0), L.line(L.ACCOUNTS.ASSET_LOSS, loss, 0), L.line(L.ACCOUNTS.LAND, 0, -delta)] };
}
