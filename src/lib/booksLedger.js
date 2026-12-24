// Books engine: pure report functions (P&L, balance sheet, trial balance, cash flow, VAT return, EFRIS eligibility).
// Sales, restocking, returns and stock adjustments are already journalled automatically by store.js.
import * as L from '../../shared/ledger.js';
import { annualRatePct, buildTerms } from './loanTerms.js';

export const EXTRA = { SAVINGS: L.ACCOUNTS.SAVINGS, LOANS: L.ACCOUNTS.LOANS, INTEREST: L.ACCOUNTS.INTEREST };   // kept for older imports
export const CHART = L.CHART;
export const CASH_CODES = L.CASH_CODES;

export const TENDERS = [['cash', 'Cash'], ['mtn_momo', 'MTN MoMo'], ['airtel_money', 'Airtel Money'], ['card', 'Card'], ['bank', 'Bank transfer']];
export const EXPENSE_CATEGORIES = ['Rent', 'Utilities', 'Transport & fuel', 'Salaries & wages', 'Marketing', 'Repairs & maintenance', 'Licences & taxes', 'Airtime & internet', 'Supplies', 'Other'];
export const LOAN_FEE_CATEGORY = 'Loan fees';   // upfront loan fees show in the P&L under operating expenses with this name

// ── Journal builders (now live in shared/ledger.js; these names are kept so existing imports keep working) ──
export const expenseJournal = L.expenseEntry;
export const supplierPaymentJournal = L.supplierPaymentEntry;
export const loanDrawJournal = L.loanDrawEntry;
export const loanPaymentJournal = L.loanPaymentEntry;
export const savingsJournal = L.savingsEntry;

// Only accounts the reports below know how to total, so a manual entry cannot unbalance the balance sheet.
export const MANUAL_ACCOUNTS = Object.values(L.CHART).filter((a) => ['ASSET', 'LIABILITY'].includes(a.type) || ['3000', '4000', '4100', '5000', '5100', '5200', '6000', '6100'].includes(a.code)).map((a) => a.code).sort();

// ── Reports (pure) ──────────────────────────────────────────────────────────
export function balances(entries) {
  const m = new Map();
  for (const e of entries) for (const l of e.lines) { const b = m.get(l.account) || { debit: 0, credit: 0 }; b.debit += l.debit; b.credit += l.credit; m.set(l.account, b); }
  return m;
}
const cr = (m, c) => (m.get(c)?.credit || 0) - (m.get(c)?.debit || 0);   // credit-normal balance
const dr = (m, c) => -cr(m, c);                                          // debit-normal balance

export function profitAndLoss(entries) {
  const m = balances(entries);
  const sales = cr(m, '4000'), returns = dr(m, '4100'), netSales = sales - returns, cogs = dr(m, '5000');
  const grossProfit = netSales - cogs, shrinkage = dr(m, '5100'), cashShort = dr(m, '5200'), interest = dr(m, '6100');
  const cat = new Map();
  for (const e of entries) for (const l of e.lines) if (l.account === '6000') cat.set(l.memo || 'Other', (cat.get(l.memo || 'Other') || 0) + l.debit - l.credit);
  const opex = [...cat.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
  const opexTotal = opex.reduce((s, r) => s + r.amount, 0);
  const depreciation = dr(m, '6200'), badDebts = dr(m, '6300'), assetLoss = dr(m, '6400'), assetGain = cr(m, '4200');
  // Every cost or gain below gross profit that isn't an operating expense; reports print this list as it is.
  const other = [['Write-offs & damaged returns', shrinkage], ['Till over/short', cashShort], ['Loan interest & fees', interest], ['Depreciation', depreciation],
    ['Bad debts written off', badDebts], ['Loss on assets', assetLoss], ['Less: gain on assets', 0 - assetGain]];
  const otherTotal = other.reduce((s, [, v]) => s + v, 0);
  const net = grossProfit - opexTotal - otherTotal;
  return { other, otherTotal, depreciation, badDebts, sales, returns, netSales, cogs, grossProfit, shrinkage, cashShort, opex, opexTotal, interest, net,
    grossMargin: netSales ? (grossProfit / netSales) * 100 : 0, netMargin: netSales ? (net / netSales) * 100 : 0 };
}

export function balanceSheet(allEntries) {
  const m = balances(allEntries), pl = profitAndLoss(allEntries);
  const pick = (type, f) => Object.values(CHART).filter((a) => a.type === type).map((a) => ({ code: a.code, name: a.name, amount: f(m, a.code) })).filter((r) => r.amount);
  const assets = pick('ASSET', dr), liabilities = pick('LIABILITY', cr);
  const equity = [{ code: '3000', name: 'Owner’s capital & opening balances', amount: cr(m, '3000') }, ...['3100', '3200'].map((c) => ({ code: c, name: CHART[c].name, amount: cr(m, c) })), { code: '—', name: 'Retained profit', amount: pl.net }].filter((r) => r.amount);
  const sum = (a) => a.reduce((s, r) => s + r.amount, 0);
  const A = sum(assets), Lb = sum(liabilities), E = sum(equity);
  return { assets, liabilities, equity, totalAssets: A, totalLiabilities: Lb, totalEquity: E, balanced: Math.abs(A - Lb - E) < 1 };
}

export function trialBalance(entries) {
  const m = balances(entries);
  const rows = [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([code, b]) => ({ code, name: CHART[code]?.name || code, debit: Math.max(b.debit - b.credit, 0), credit: Math.max(b.credit - b.debit, 0) }));
  return { rows, debit: rows.reduce((s, r) => s + r.debit, 0), credit: rows.reduce((s, r) => s + r.credit, 0) };
}

const FLOW_LABEL = { SALE: 'Sales receipts', RETURN: 'Customer refunds', EXPENSE: 'Expenses paid', SUPPLIER_PAYMENT: 'Suppliers paid', LOAN_DRAW: 'Loans received', LOAN_PAYMENT: 'Loan repayments', SAVINGS_DEPOSIT: 'Moved to savings', SAVINGS_WITHDRAW: 'Withdrawn from savings', SHIFT_VARIANCE: 'Till over/short', MANUAL: 'Manual adjustments', RECEIPT: 'Stock bought', CUSTOMER_PAYMENT: 'Customer payments', DEBIT_NOTE: 'Debit note receipts', ASSET_BUY: 'Assets bought', ASSET_PAY: 'Paid for assets', ASSET_SALE: 'Assets sold', BILL_PAY: 'Bills paid', DRAWING: 'Taken by owner', CAPITAL: 'Put in by owner', CASH_CHECK: 'Money count difference' };
export const cashNet = (e) => e.lines.filter((l) => CASH_CODES.includes(l.account)).reduce((s, l) => s + l.debit - l.credit, 0);
export function cashFlow(allEntries, from) {
  let opening = 0, closing = 0; const by = new Map();
  for (const e of allEntries) { const n = cashNet(e); if (!n) continue; closing += n;
    const t = e.kind || e.eventType;
    if (e.createdAt < from) opening += n; else by.set(t, (by.get(t) || 0) + n); }
  const rows = [...by.entries()].map(([t, amount]) => ({ type: t, label: FLOW_LABEL[t] || 'Other', amount })).sort((a, b) => b.amount - a.amount);
  return { opening, closing, rows, inflow: rows.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0), outflow: rows.filter((r) => r.amount < 0).reduce((s, r) => s + r.amount, 0) };
}

/** Cash from trading: what came in from customers, less what went out for stock and expenses. Credit not yet paid either way is left out. */
export function tradingCash(entries) {
  const sum = (...types) => entries.filter((e) => types.includes(e.eventType)).reduce((s, e) => s + cashNet(e), 0);
  const ofKind = (k) => entries.filter((e) => e.kind === k).reduce((s, e) => s + cashNet(e), 0);
  const collected = sum('SALE', 'CUSTOMER_PAYMENT', 'DEBIT_NOTE', 'RETURN', 'SHIFT_VARIANCE') + ofKind('CASH_CHECK');
  const stock = 0 - sum('RECEIPT', 'SUPPLIER_PAYMENT'), expenses = 0 - sum('EXPENSE') - ofKind('BILL_PAY');
  const assets = 0 - ofKind('ASSET_BUY') - ofKind('ASSET_PAY') - ofKind('ASSET_SALE'), owner = ofKind('CAPITAL') + ofKind('DRAWING');
  return { collected, stock, expenses, assets, owner, left: collected - stock - expenses - assets + owner };
}

/** VAT return summary. Output VAT from sales less returns, minus input VAT claimed on expenses. Prices in this app are VAT-inclusive. */
export function vatReturn(entries, sales) {
  let output = 0, returns = 0, input = 0;
  for (const e of entries) for (const l of e.lines) if (l.account === '2100') {
    if (e.eventType === 'SALE' || e.eventType === 'DEBIT_NOTE') output += l.credit - l.debit; else if (e.eventType === 'RETURN') returns += l.debit - l.credit; else if (e.eventType === 'EXPENSE') input += l.debit - l.credit;
  }
  const cat = { standard: { gross: 0, net: 0, vat: 0 }, zero: { gross: 0, net: 0, vat: 0 }, exempt: { gross: 0, net: 0, vat: 0 } };
  for (const s of sales) for (const l of s.lines || []) { const c = cat[l.taxCategory] || cat.standard; c.gross += l.gross; c.net += l.net; c.vat += l.vat; }
  return { output, returns, input, payable: output - returns - input, cat };
}

// ── EFRIS / VAT eligibility ─────────────────────────────────────────────────
// Check these with URA: Parliament raised the VAT threshold from UGX 150M to 300M from 1 July 2026 (VAT (Amendment) Act 2026).
export const VAT_THRESHOLD = 300_000_000;
export function efrisEligibility({ turnover12m, vatRegistered, designatedSector }) {
  const pct = (turnover12m / VAT_THRESHOLD) * 100;
  if (vatRegistered) return { level: 'required', pct, why: 'VAT-registered businesses must issue EFRIS e-invoices.' };
  if (designatedSector) return { level: 'required', pct, why: 'Businesses in URA’s designated sectors must use EFRIS even when not VAT-registered (since 1 July 2025).' };
  if (turnover12m >= VAT_THRESHOLD) return { level: 'required', pct, why: `Your last 12 months of sales passed UGX ${VAT_THRESHOLD.toLocaleString()}. You must register for VAT, which brings EFRIS.` };
  if (pct >= 70) return { level: 'watch', pct, why: 'You are approaching the VAT threshold. Plan your VAT and EFRIS registration.' };
  return { level: 'none', pct, why: 'Based on turnover alone, EFRIS is not compulsory yet. You may still enable it voluntarily.' };
}

// ── Loans ───────────────────────────────────────────────────────────────────
// Instalment, total interest and the principal/interest split for every lending method live in ./loanTerms.js.
/** Monthly installment estimate for a reducing-balance loan (kept for older imports). */
export function installment(principal, ratePct, months) {
  return buildTerms({ interestMethod: 'reducing', principal, ratePct, ratePeriod: 'year', repayments: months, frequency: 'monthly' }).installment;
}
/** Reducing-balance loans: interest accrued daily on the outstanding balance since the last payment. Rate may be quoted per year, month or week. */
export const accruedInterest = (loan, now = Date.now()) => L.r0(loan.balance * (annualRatePct(loan) / 100) * Math.max((now - (loan.lastPaymentAt || loan.startAt)) / 864e5, 0) / 365);
export const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
export const monthRange = (key) => { const [y, m] = key.split('-').map(Number); return { from: new Date(y, m - 1, 1).getTime(), to: new Date(y, m, 1).getTime() - 1 }; };