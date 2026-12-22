// PDF exports. Uses the branded RadiExpense PDF helper (logo header, tables, footer) and downloads the file.
// If your pdf.js lives in another folder (e.g. src/utils), change this one import.
import { printPdf } from './pdf.js';
import { CHART } from './booksLedger.js';
import { chipText } from './loanTerms.js';

const f = (n) => (n < 0 ? `(${Math.round(-n).toLocaleString()})` : Math.round(n || 0).toLocaleString());
const B = '\u00a0';                                             // blank cell (the helper prints "—" for empty values)
const sub = (biz, range) => `${biz.owner?.businessName || ''} · ${new Date(range.from).toLocaleDateString('en-UG', { dateStyle: 'medium' })} to ${new Date(range.to).toLocaleDateString('en-UG', { dateStyle: 'medium' })} · amounts in UGX`;
const asAt = (biz, range) => `${biz.owner?.businessName || ''} · as at ${new Date(range.to).toLocaleDateString('en-UG', { dateStyle: 'long' })} · amounts in UGX`;

export const exportPnl = (biz, range, p) => printPdf({ title: 'Profit & Loss', subtitle: sub(biz, range), headers: ['Item', 'UGX'], rows: [
  ['INCOME', B], ['Sales (excl. VAT)', f(p.sales)], ['Less: sales returns', f(-p.returns)], ['Net sales', f(p.netSales)],
  ['COST OF GOODS SOLD', B], ['Cost of goods sold', f(p.cogs)], ['GROSS PROFIT', `${f(p.grossProfit)}  (${p.grossMargin.toFixed(1)}%)`],
  ['OPERATING EXPENSES', B], ...p.opex.map((o) => [o.name, f(o.amount)]), ['Total operating expenses', f(p.opexTotal)],
  ['OTHER', B], ['Stock write-offs & damaged returns', f(p.shrinkage)], ['Till over/short', f(p.cashShort)], ['Loan interest', f(p.interest)],
  [p.net >= 0 ? 'NET PROFIT' : 'NET LOSS', `${f(p.net)}  (${p.netMargin.toFixed(1)}%)`]] });

export const exportBalanceSheet = (biz, range, b) => printPdf({ title: 'Balance Sheet', subtitle: asAt(biz, range), headers: ['Account', 'UGX'], rows: [
  ['ASSETS', B], ...b.assets.map((r) => [`${r.code} ${r.name}`, f(r.amount)]), ['Total assets', f(b.totalAssets)],
  ['LIABILITIES', B], ...b.liabilities.map((r) => [`${r.code} ${r.name}`, f(r.amount)]), ['Total liabilities', f(b.totalLiabilities)],
  ['EQUITY', B], ...b.equity.map((r) => [r.name, f(r.amount)]), ['Total equity', f(b.totalEquity)],
  ['Liabilities + equity', f(b.totalLiabilities + b.totalEquity)]] });

export const exportTrial = (biz, range, t) => printPdf({ title: 'Trial Balance', subtitle: asAt(biz, range), headers: ['Code', 'Account', 'Debit', 'Credit'],
  rows: [...t.rows.map((r) => [r.code, r.name, r.debit ? f(r.debit) : B, r.credit ? f(r.credit) : B]), ['', 'TOTAL', f(t.debit), f(t.credit)]] });

export const exportCashFlow = (biz, range, c) => printPdf({ title: 'Cash Flow', subtitle: sub(biz, range), headers: ['Item', 'UGX'], rows: [
  ['Opening cash & mobile money', f(c.opening)], ...c.rows.map((r) => [r.label, f(r.amount)]), ['Net movement', f(c.inflow + c.outflow)], ['Closing cash & mobile money', f(c.closing)]] });

export const exportVat = (biz, range, v) => printPdf({ title: 'VAT Summary', subtitle: sub(biz, range), headers: ['Item', 'Sales (gross)', 'Sales (excl. VAT)', 'VAT'], rows: [
  ['Standard-rated (18%)', f(v.cat.standard.gross), f(v.cat.standard.net), f(v.cat.standard.vat)], ['Zero-rated', f(v.cat.zero.gross), f(v.cat.zero.net), B], ['Exempt', f(v.cat.exempt.gross), f(v.cat.exempt.net), B],
  ['Output VAT on sales', B, B, f(v.output)], ['Less: VAT on returns', B, B, f(-v.returns)], ['Less: input VAT on expenses', B, B, f(-v.input)], ['VAT PAYABLE TO URA', B, B, f(v.payable)]] });

export const exportJournal = (biz, range, entries) => printPdf({ title: 'Journal', subtitle: sub(biz, range), landscape: true, headers: ['Date', 'Event', 'Description', 'Account', 'Debit', 'Credit'],
  rows: entries.flatMap((e) => e.lines.map((l, i) => [i ? B : new Date(e.createdAt).toLocaleDateString('en-UG'), i ? B : e.eventType, i ? B : e.description, `${l.account} ${CHART[l.account]?.name || l.accountName}`, l.debit ? f(l.debit) : B, l.credit ? f(l.credit) : B])) });

export const exportExpenses = (biz, range, rows) => printPdf({ title: 'Expenses', subtitle: sub(biz, range), landscape: true, headers: ['Date', 'Category', 'Supplier / note', 'Paid by', 'Amount', 'Input VAT', 'EFRIS invoice'],
  rows: rows.map((e) => [new Date(e.date).toLocaleDateString('en-UG'), e.category, [e.supplier, e.note].filter(Boolean).join(' · ') || B, e.method, f(e.amount), e.vat ? f(e.vat) : B, e.efrisInvoiceNo || 'none'])});

// ── Loans and the lender pack ───────────────────────────────────────────────
const loanRows = (loans) => loans.map((l) => [`${l.lender}${l.status === 'paid' ? ' (paid off)' : ''}`, chipText(l), f(l.principal), f(l.balance), l.status === 'paid' ? B : f(l.installment)]);

export const exportLoans = (biz, range, loans) => printPdf({ title: 'Loans', subtitle: asAt(biz, range), landscape: true, headers: ['Lender', 'Terms', 'Borrowed', 'Owing', 'Instalment'],
  rows: [...loanRows(loans), ['TOTAL', B, f(loans.reduce((s, l) => s + l.principal, 0)), f(loans.reduce((s, l) => s + l.balance, 0)), B]] });

// Tables-only version of the lender report (the Statements tab prints the version with charts).
// x: { lender, proposed, cover, debtMonthly, de }
export const exportStatementPack = (biz, range, { pl, bs, cf }, loans = [], x = {}) => printPdf({
  title: 'Financial Statements', subtitle: `${sub(biz, range)}${x.lender ? ` · prepared for ${x.lender}` : ''}`, headers: ['Item', 'UGX'], rows: [
    ['SUMMARY', B], ['Net sales', f(pl.netSales)], ['Gross profit', `${f(pl.grossProfit)}  (${pl.grossMargin.toFixed(1)}%)`], [pl.net >= 0 ? 'Net profit' : 'Net loss', `${f(pl.net)}  (${pl.netMargin.toFixed(1)}%)`],
    ['Closing cash & mobile money', f(cf.closing)], ['Total assets', f(bs.totalAssets)], ['Total liabilities', f(bs.totalLiabilities)],
    ['PROFIT & LOSS', B], ['Sales (excl. VAT)', f(pl.sales)], ['Less: sales returns', f(-pl.returns)], ['Cost of goods sold', f(pl.cogs)], ...pl.opex.map((o) => [o.name, f(o.amount)]),
    ['Stock write-offs & damaged returns', f(pl.shrinkage)], ['Till over/short', f(pl.cashShort)], ['Loan interest', f(pl.interest)], [pl.net >= 0 ? 'NET PROFIT' : 'NET LOSS', f(pl.net)],
    ['BALANCE SHEET', B], ...bs.assets.map((r) => [`${r.code} ${r.name}`, f(r.amount)]), ['Total assets', f(bs.totalAssets)], ...bs.liabilities.map((r) => [`${r.code} ${r.name}`, f(r.amount)]), ['Total liabilities', f(bs.totalLiabilities)],
    ...bs.equity.map((r) => [r.name, f(r.amount)]), ['Total equity', f(bs.totalEquity)],
    ['CASH FLOW', B], ['Opening cash & mobile money', f(cf.opening)], ...cf.rows.map((r) => [r.label, f(r.amount)]), ['Closing cash & mobile money', f(cf.closing)],
    ['LOANS', B], ...loans.map((l) => [`${l.lender}${l.status === 'paid' ? ' (paid off)' : ''} · ${chipText(l)}`, `owing ${f(l.balance)}`]),
    ...(x.debtMonthly ? [['Monthly loan payments' + (x.proposed ? ' (including the new loan)' : ''), f(x.debtMonthly)]] : []),
    ...(x.cover != null ? [['Repayment cover (times)', x.cover.toFixed(2)]] : []), ['Debt to equity', String(x.de ?? 'n/a')]] });