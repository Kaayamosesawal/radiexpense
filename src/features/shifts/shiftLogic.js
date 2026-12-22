const sum = (list, f) => list.reduce((s, x) => s + Number(f(x) || 0), 0);

/** Deposits this person received since `from`. Older bookings without a deposit ledger fall back to depositPaid. */
export const depositsTaken = (bookings, uid, from) => bookings.flatMap((b) =>
  b.depositLedger?.length
    ? b.depositLedger.filter((d) => d.at >= from && (d.by || b.createdBy) === uid)
    : b.depositPaid > 0 && b.createdAt >= from && b.createdBy === uid ? [{ amount: b.depositPaid, method: b.depositMethod || 'cash' }] : []);

// Sale tenders marked `deposit` were already counted when the deposit was received.
export const expectedCash = ({ float = 0, paidOut = 0, sales = [], payments = [], deposits = [] }) =>
  Number(float || 0) +
  sum(sales, (s) => sum((s.tenders || []).filter((t) => t.method === 'cash' && !t.deposit), (t) => t.amount)) +
  sum(payments.filter((p) => p.method === 'cash'), (p) => p.amount) +
  sum(deposits.filter((d) => d.method === 'cash'), (d) => d.amount) -
  Number(paidOut || 0);

export function earnings(sales = [], shifts = [], rates = {}) {
  const by = {};
  const row = (id) => (by[id] ||= { id, sales: 0, tips: 0, variances: 0 });
  sales.forEach((s) => {
    const key = s.cashierUid || s.staffUid || 'unassigned';
    row(key).sales += Number(s.total || 0);
  });
  shifts.forEach((s) => {
    const key = s.staffUid || 'unassigned';
    const r = row(key);
    r.tips += Number(s.tips || 0);
    r.variances += Number(s.variance || 0);
  });
  return Object.values(by).map((r) => {
    const rate = Number(rates[r.id]) || 0;
    const commission = Math.round((r.sales * rate) / 100);
    return { ...r, rate, commission, totalPayout: commission + r.tips };
  });
}

export function buildHandoverRecord({
  uid,
  branchId = 'main',
  staffUid,
  handedTo = '',
  float = 0,
  counted = 0,
  paidOut = 0,
  tips = 0,
  expected = 0,
  note = '',
}) {
  const nFloat = Math.round(Number(float) || 0);
  const nCounted = Math.round(Number(counted) || 0);
  const nPaidOut = Math.round(Number(paidOut) || 0);
  const nTips = Math.round(Number(tips) || 0);
  const nExpected = Math.round(Number(expected) || 0);
  return {
    uid,
    branchId,
    staffUid,
    handedTo: String(handedTo || '').trim(),
    float: nFloat,
    counted: nCounted,
    paidOut: nPaidOut,
    tips: nTips,
    expectedCash: nExpected,
    variance: nCounted - nExpected,
    note: String(note || '').trim(),
    createdAt: Date.now(),
  };
}
