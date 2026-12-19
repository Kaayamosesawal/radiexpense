// Loan maths for every common lending method. Pure functions, no Firebase, safe to use in the UI and in booksStore.js.
// Loan documents store: interestMethod, ratePct, ratePeriod, repayments, frequency, fee, installment,
// totalInterest, totalRepay, periodicInterest (see buildTerms).

export const METHODS = [
  ['reducing', 'Reducing balance (most banks)'],
  ['flat', 'Flat rate (money lenders, SACCOs)'],
  ['interest_only', 'Interest only, principal at the end'],
  ['fixed_total', 'Fixed total to repay (no rate)'],
];
export const RATE_PERIODS = [['year', 'per year', 1], ['month', 'per month', 12], ['week', 'per week', 52]];
export const FREQS = [['monthly', 'Monthly', 12], ['biweekly', 'Every 2 weeks', 26], ['weekly', 'Weekly', 52]];

const perYear = (list, key) => list.find((x) => x[0] === key)?.[2] || 1;
const r0 = (n) => Math.round(n);

// Repayments per year for a frequency key ('monthly' = 12, 'biweekly' = 26, 'weekly' = 52). booksStore.js imports this.
export const perYearOf = (frequency) => perYear(FREQS, frequency || 'monthly');

export const methodLabel = (m) => (METHODS.find((x) => x[0] === m) || METHODS[0])[1].split(' (')[0].split(',')[0];

// Nominal yearly rate as a percentage (12 = 12% a year), whatever period the lender quoted it in.
// Accepts a loan/terms object ({ ratePct, ratePeriod }) or the two values: annualRatePct(l) or annualRatePct(ratePct, ratePeriod).
// Used by booksLedger.js for accrued interest, and below so every calculation reads the rate the same way.
export function annualRatePct(l, ratePeriod) {
  const obj = l !== null && typeof l === 'object';
  const pct = Number(obj ? (l.ratePct ?? l.rate) : l) || 0;
  const period = (obj ? l.ratePeriod : ratePeriod) || 'year';
  return pct * perYear(RATE_PERIODS, period);
}

// Works out instalment and total cost from what the lender told the borrower.
// t: { interestMethod, principal, ratePct, ratePeriod, repayments, frequency, totalRepay }
export function buildTerms(t) {
  const P = Number(t.principal) || 0, n = Math.max(0, Math.floor(Number(t.repayments) || 0));
  const zero = { installment: 0, totalInterest: 0, totalRepay: 0, periodicInterest: 0 };
  if (!P || !n) return zero;
  const freq = perYear(FREQS, t.frequency || 'monthly'), years = n / freq;
  const annual = annualRatePct(t) / 100;   // nominal yearly rate
  let installment, totalInterest, periodic = 0;
  switch (t.interestMethod || 'reducing') {
    case 'flat': totalInterest = P * annual * years; installment = (P + totalInterest) / n; break;
    case 'interest_only': periodic = (P * annual) / freq; totalInterest = periodic * n; installment = periodic; break;
    case 'fixed_total': totalInterest = Math.max(0, (Number(t.totalRepay) || 0) - P); installment = (P + totalInterest) / n; break;
    default: { const i = annual / freq; installment = i ? (P * i) / (1 - Math.pow(1 + i, -n)) : P / n; totalInterest = installment * n - P; }
  }
  return { installment: r0(installment), totalInterest: r0(totalInterest), totalRepay: r0(P + totalInterest), periodicInterest: r0(periodic) };
}

// Repayment table for the preview on the loan form.
export function schedule(t) {
  const P = Number(t.principal) || 0, n = Math.min(Math.floor(Number(t.repayments) || 0), 120), m = t.interestMethod || 'reducing';
  const x = buildTerms(t); if (!P || !n || !x.installment) return [];
  const freq = perYear(FREQS, t.frequency || 'monthly'), annual = annualRatePct(t) / 100;
  const rows = []; let bal = P;
  for (let no = 1; no <= n; no++) {
    let interest, principal;
    if (m === 'reducing') { interest = r0(bal * (annual / freq)); principal = no === n ? bal : x.installment - interest; }
    else if (m === 'interest_only') { interest = x.periodicInterest; principal = no === n ? bal : 0; }
    else { interest = r0(x.totalInterest / n); principal = no === n ? bal : r0(P / n); }
    bal = Math.max(0, bal - principal);
    rows.push({ no, pay: principal + interest, interest, principal, balance: bal });
  }
  return rows;
}

// Interest still to be paid, worked out by method. `accrued` is accruedInterest(loan) from booksLedger (reducing balance).
export function interestOwing(l, accrued = 0) {
  const m = l.interestMethod || 'reducing';
  if (m === 'reducing') return accrued;
  if (m === 'interest_only') return Number(l.periodicInterest) || 0;
  return Math.max(0, (Number(l.totalInterest) || 0) - (Number(l.interestPaid) || 0));
}
export const interestLabel = (l) => {
  const m = l.interestMethod || 'reducing';
  return m === 'reducing' ? 'Interest due now' : m === 'interest_only' ? 'Interest each payment' : 'Interest still to pay';
};
export const payoff = (l, accrued = 0) => (Number(l.balance) || 0) + interestOwing(l, accrued);

// Suggested principal / interest split for a payment. The user may overwrite it with the lender’s own figures.
export function suggestSplit(l, amount, accrued = 0) {
  const a = Number(amount) || 0; if (a <= 0) return { principal: 0, interest: 0 };
  const m = l.interestMethod || 'reducing', bal = Number(l.balance) || 0;
  let interest;
  if (m === 'reducing') interest = accrued;
  else if (m === 'interest_only') interest = Number(l.periodicInterest) || 0;
  else {
    const total = (Number(l.principal) || 0) + (Number(l.totalInterest) || 0);
    interest = total ? (a * (Number(l.totalInterest) || 0)) / total : 0;           // each payment carries interest in proportion
    interest = Math.min(interest, Math.max(0, (Number(l.totalInterest) || 0) - (Number(l.interestPaid) || 0)));
  }
  interest = Math.min(r0(interest), a);
  const principal = Math.min(a - interest, bal);
  return { principal, interest: a - principal };
}

// Instalment converted to a monthly figure so weekly and monthly loans can be added together.
export const monthlyEquivalent = (l) => ((Number(l.installment) || 0) * perYear(FREQS, l.frequency || 'monthly')) / 12;

export function chipText(l) {
  const m = l.interestMethod || 'reducing';
  const n = l.repayments || l.months;
  const per = (RATE_PERIODS.find((x) => x[0] === (l.ratePeriod || 'year')) || RATE_PERIODS[0])[1];
  const rate = m === 'fixed_total' ? 'fixed total' : `${l.ratePct}% ${per}`;
  const label = m === 'reducing' ? '' : m === 'flat' ? ' flat' : m === 'interest_only' ? ' interest only' : '';
  return `${rate}${label} · ${n} ${l.frequency === 'weekly' ? 'wk' : l.frequency === 'biweekly' ? 'x2wk' : 'mo'}`;
}