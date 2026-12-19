import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { useMemo } from 'react';
import { db } from '../firebase/config.js';
import { useLive } from './useLive.js';
import * as B from '../lib/booksLedger.js';

export const ENTRY_LIMIT = 8000;
const DAY = 864e5;

export function periodRange(kind, now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth(), q = Math.floor(m / 3) * 3;
  const at = (a, b, c) => new Date(a, b, c).getTime();
  const eod = at(y, m, now.getDate() + 1) - 1;                       // end of today, so new sales keep appearing live
  const r = {
    month: [at(y, m, 1), eod], last: [at(y, m - 1, 1), at(y, m, 1) - 1], quarter: [at(y, q, 1), eod],
    year: [at(y, 0, 1), eod], r12: [eod - 365 * DAY, eod],
  }[kind];
  return { from: r[0], to: r[1] };
}
export const PERIODS = [['month', 'This month'], ['last', 'Last month'], ['quarter', 'This quarter'], ['year', 'This year'], ['r12', 'Last 12 months']];

/** Everything the Books tabs share: journal entries up to the period end (for balances) and sales inside the period. */
export function useBooks(biz, range) {
  const o = biz.ownerUid, on = o && biz.isPro;
  const all = useLive(() => on && query(collection(db, 'journalEntries'), where('uid', '==', o), where('createdAt', '<=', range.to), orderBy('createdAt', 'desc'), limit(ENTRY_LIMIT)), [o, on, range.to]);
  const sales = useLive(() => on && query(collection(db, 'sales'), where('uid', '==', o), where('createdAt', '>=', range.from), where('createdAt', '<=', range.to), orderBy('createdAt', 'desc'), limit(4000)), [o, on, range.from, range.to]);
  return useMemo(() => {
    const period = all.items.filter((e) => e.createdAt >= range.from);
    return { all: all.items, period, sales: sales.items, loading: all.loading, error: all.error || sales.error, truncated: all.items.length >= ENTRY_LIMIT,
      pl: B.profitAndLoss(period), bs: B.balanceSheet(all.items), tb: B.trialBalance(all.items), cf: B.cashFlow(all.items, range.from), vat: B.vatReturn(period, sales.items) };
  }, [all, sales, range.from]); // eslint-disable-line
}

/** Expenses recorded in a date range (uses the existing uid + date index). */
export function useExpenses(biz, range) {
  const o = biz.ownerUid;
  return useLive(() => o && biz.isPro && query(collection(db, 'expenses'), where('uid', '==', o), where('date', '>=', range.from), where('date', '<=', range.to), orderBy('date', 'desc'), limit(1000)), [o, biz.isPro, range.from, range.to]);
}