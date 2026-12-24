// ─── Event-driven double-entry ledger ───────────────────────────────────────
// Every business event (sale, receipt, return, adjustment, write-off) is turned
// into ONE immutable JournalEntry with balanced Debit/Credit lines. Entries are
// written with .create() (fails if the id exists) and the Firestore rules deny
// all client writes, so history can only be corrected by posting a reversal.
// Money is stored in whole UGX (integers) to avoid float drift.

export const ACCOUNTS = {
  CASH:            { code: '1010', name: 'Cash on Hand',            type: 'ASSET' },
  MOMO_CLEARING:   { code: '1020', name: 'Mobile Money Clearing',   type: 'ASSET' },
  CARD_CLEARING:   { code: '1030', name: 'Card Clearing',           type: 'ASSET' },
  BANK_CLEARING:   { code: '1040', name: 'Bank Transfer Clearing',  type: 'ASSET' },
  RECEIVABLE:      { code: '1100', name: 'Customer Credit / Wallet',type: 'ASSET' },
  INVENTORY:       { code: '1200', name: 'Inventory Asset',         type: 'ASSET' },
  EQUITY:          { code: '3000', name: 'Opening Balance Equity',  type: 'EQUITY' },
  PAYABLE:         { code: '2000', name: 'Accounts Payable',        type: 'LIABILITY' },
  VAT_PAYABLE:     { code: '2100', name: 'VAT Payable',             type: 'LIABILITY' },
  REVENUE:         { code: '4000', name: 'Sales Revenue',           type: 'REVENUE' },
  SALES_RETURNS:   { code: '4100', name: 'Sales Returns',           type: 'REVENUE' },
  COGS:            { code: '5000', name: 'Cost of Goods Sold',      type: 'EXPENSE' },
  SHRINKAGE:       { code: '5100', name: 'Shrinkage & Write-offs',  type: 'EXPENSE' },
  CASH_OVER_SHORT: { code: '5200', name: 'Cash Over/Short',         type: 'EXPENSE' },
  OPEX:            { code: '6000', name: 'Operating Expenses',      type: 'EXPENSE' },
  // Books module
  SAVINGS:         { code: '1050', name: 'Savings Account',         type: 'ASSET' },
  LOANS:           { code: '2200', name: 'Loans Payable',           type: 'LIABILITY' },
  INTEREST:        { code: '6100', name: 'Interest Expense',        type: 'EXPENSE' },
  // Long-term assets, owner's equity and year-end style adjustments
  LAND:             { code: '1500', name: 'Land',                          type: 'ASSET' },
  BUILDINGS:        { code: '1510', name: 'Buildings',                     type: 'ASSET' },
  MACHINERY:        { code: '1520', name: 'Machinery & Equipment',         type: 'ASSET' },
  VEHICLES:         { code: '1530', name: 'Vehicles',                      type: 'ASSET' },
  FURNITURE:        { code: '1540', name: 'Furniture & Computers',         type: 'ASSET' },
  ACC_DEPRECIATION: { code: '1590', name: 'Less: Accumulated Depreciation', type: 'ASSET' },
  ACCRUED:          { code: '2300', name: 'Unpaid Bills',                  type: 'LIABILITY' },
  ASSET_PAYABLE:    { code: '2400', name: 'Owed for Assets',               type: 'LIABILITY' },
  DRAWINGS:         { code: '3100', name: 'Owner Drawings',                type: 'EQUITY' },
  REVALUATION:      { code: '3200', name: 'Revaluation Surplus',           type: 'EQUITY' },
  ASSET_GAIN:       { code: '4200', name: 'Gain on Assets',                type: 'REVENUE' },
  DEPRECIATION:     { code: '6200', name: 'Depreciation',                  type: 'EXPENSE' },
  BAD_DEBT:         { code: '6300', name: 'Bad Debts',                     type: 'EXPENSE' },
  ASSET_LOSS:       { code: '6400', name: 'Loss on Assets',                type: 'EXPENSE' },
};

/** code → account, for reports (sorted by code). */
export const CHART = Object.fromEntries(Object.values(ACCOUNTS).sort((a, b) => a.code.localeCompare(b.code)).map((a) => [a.code, a]));
export const CASH_CODES = ['1010', '1020', '1030', '1040'];

export const TENDER_ACCOUNT = {
  cash: ACCOUNTS.CASH, mtn_momo: ACCOUNTS.MOMO_CLEARING, airtel_money: ACCOUNTS.MOMO_CLEARING,
  card: ACCOUNTS.CARD_CLEARING, bank: ACCOUNTS.BANK_CLEARING, credit: ACCOUNTS.RECEIVABLE,
};

export const VAT_RATES = { standard: 0.18, zero: 0, exempt: 0 };

export const r0 = (n) => Math.round(n);

/** Prices are VAT-inclusive (typical for Ugandan retail). Splits gross → net + VAT. */
export function splitVat(gross, category = 'standard') {
  const rate = VAT_RATES[category] ?? 0;
  const net = r0(gross / (1 + rate));
  return { net, vat: gross - net, rate };
}

export const line = (acct, debit = 0, credit = 0, memo = '') =>
  ({ account: acct.code, accountName: acct.name, debit: r0(debit), credit: r0(credit), memo });

export function assertBalanced(lines) {
  const d = lines.reduce((s, l) => s + l.debit, 0);
  const c = lines.reduce((s, l) => s + l.credit, 0);
  if (d !== c) throw new Error(`Unbalanced journal entry: debit ${d} ≠ credit ${c}`);
  if (lines.some((l) => l.debit < 0 || l.credit < 0 || (l.debit && l.credit))) {
    throw new Error('Invalid journal line (negative, or both debit and credit set)');
  }
  return { totalDebit: d, totalCredit: c };
}

export function finalize({ uid, branchId = 'main', eventType, sourceId, description, lines, actor }) {
  if (!uid || sourceId == null || sourceId === '') throw new Error('Journal entry needs uid and sourceId');
  // A NaN amount is falsy, so the filter below would silently DROP its line and could still balance. Reject it instead.
  if (lines.some((l) => !Number.isFinite(l.debit) || !Number.isFinite(l.credit))) throw new Error(`Journal entry ${eventType} ${sourceId} has a non-numeric amount`);
  const clean = lines.filter((l) => l.debit || l.credit);
  const totals = assertBalanced(clean);
  return {
    id: `je_${eventType}_${sourceId}`,          // deterministic → idempotent posting
    uid, branchId, eventType, sourceId, description, lines: clean, ...totals,
    postedBy: actor?.uid || 'system', immutable: true,
  };
}

/** SALE: Dr tenders / Cr revenue + VAT; Dr COGS / Cr Inventory.
 *  A tender with method 'credit' is the unpaid part of a credit sale: it debits receivables (see customerPaymentEntry to settle it). */
export function saleEntry({ uid, branchId, saleId, tenders, net, vat, cogs, actor }) {
  const lines = [
    ...tenders.map((t) => line(TENDER_ACCOUNT[t.method] || ACCOUNTS.CASH, t.amount, 0, t.method)),
    line(ACCOUNTS.REVENUE, 0, net), line(ACCOUNTS.VAT_PAYABLE, 0, vat),
    line(ACCOUNTS.COGS, cogs, 0), line(ACCOUNTS.INVENTORY, 0, cogs),
  ];
  return finalize({ uid, branchId, eventType: 'SALE', sourceId: saleId, description: `POS sale ${saleId}`, lines, actor });
}

/** RETURN: reverses revenue/VAT; restock → Dr Inventory/Cr COGS, damaged → Dr Shrinkage/Cr COGS(no restock).
 *  `creditPortion` = part of the refund that cancels what a customer still owes on a credit sale (Cr receivables, no cash out). */
export function returnEntry({ uid, branchId, returnId, refundMethod, net, vat, cogs, restock, creditPortion = 0, actor }) {
  const lines = [
    line(ACCOUNTS.SALES_RETURNS, net, 0), line(ACCOUNTS.VAT_PAYABLE, vat, 0),
    line(TENDER_ACCOUNT[refundMethod] || ACCOUNTS.CASH, 0, net + vat - creditPortion, 'refund'),
    line(ACCOUNTS.RECEIVABLE, 0, creditPortion, 'credit note'),
    restock ? line(ACCOUNTS.INVENTORY, cogs, 0) : line(ACCOUNTS.SHRINKAGE, cogs, 0),
    line(ACCOUNTS.COGS, 0, cogs),
  ];
  return finalize({ uid, branchId, eventType: 'RETURN', sourceId: returnId, description: `Return ${returnId}`, lines, actor });
}

/** DEBIT NOTE: an extra charge on an earlier sale, paid now. Dr money account / Cr revenue + VAT. */
export function debitNoteEntry({ uid, branchId, noteId, amount, net, vat, method = 'cash', actor }) {
  return finalize({ uid, branchId, eventType: 'DEBIT_NOTE', sourceId: noteId, description: `Debit note ${noteId}`,
    lines: [line(TENDER_ACCOUNT[method] || ACCOUNTS.CASH, amount, 0, method), line(ACCOUNTS.REVENUE, 0, net), line(ACCOUNTS.VAT_PAYABLE, 0, vat)], actor });
}

/** RECEIPT (goods received): Dr Inventory (+ input VAT deferred) / Cr Accounts Payable. */
export function receiptEntry({ uid, branchId, grnId, total, actor }) {
  return finalize({ uid, branchId, eventType: 'RECEIPT', sourceId: grnId, description: `Goods received ${grnId}`,
    lines: [line(ACCOUNTS.INVENTORY, total, 0), line(ACCOUNTS.PAYABLE, 0, total)], actor });
}

/** ADJUSTMENT / WRITE_OFF: signed value. Loss → Dr Shrinkage/Cr Inventory, gain → reverse. */
export function adjustmentEntry({ uid, branchId, adjId, value, eventType = 'ADJUSTMENT', actor }) {
  const lines = value <= 0
    ? [line(ACCOUNTS.SHRINKAGE, -value, 0), line(ACCOUNTS.INVENTORY, 0, -value)]
    : [line(ACCOUNTS.INVENTORY, value, 0), line(ACCOUNTS.SHRINKAGE, 0, value)];
  return finalize({ uid, branchId, eventType, sourceId: adjId, description: `${eventType} ${adjId}`, lines, actor });
}

/** EXPENSE / petty cash. `category` is kept on the OPEX line so reports can group by it;
 *  `vat` = input VAT included in `amount` (claimable only with the supplier's EFRIS invoice) and reduces VAT Payable. */
export function expenseEntry({ uid, branchId, expId, amount, vat = 0, category = 'Other', method = 'cash', actor }) {
  return finalize({ uid, branchId, eventType: 'EXPENSE', sourceId: expId, description: `Expense: ${category}`,
    lines: [line(ACCOUNTS.OPEX, amount - vat, 0, category), line(ACCOUNTS.VAT_PAYABLE, vat, 0, 'input VAT'), line(TENDER_ACCOUNT[method] || ACCOUNTS.CASH, 0, amount, method)], actor });
}

/** Paying a supplier: Dr Accounts Payable / Cr cash, MoMo, bank… */
export function supplierPaymentEntry({ uid, branchId, payId, amount, method = 'cash', actor }) {
  return finalize({ uid, branchId, eventType: 'SUPPLIER_PAYMENT', sourceId: payId, description: 'Supplier payment',
    lines: [line(ACCOUNTS.PAYABLE, amount), line(TENDER_ACCOUNT[method] || ACCOUNTS.CASH, 0, amount, method)], actor });
}

/** A customer settles credit they were given at the POS: Dr cash / Cr Customer Credit. */
export function customerPaymentEntry({ uid, branchId, payId, amount, method = 'cash', actor }) {
  return finalize({ uid, branchId, eventType: 'CUSTOMER_PAYMENT', sourceId: payId, description: 'Customer payment received',
    lines: [line(TENDER_ACCOUNT[method] || ACCOUNTS.CASH, amount, 0, method), line(ACCOUNTS.RECEIVABLE, 0, amount)], actor });
}

/** Loan received: Dr cash / Cr Loans Payable (a liability, never income). */
export function loanDrawEntry({ uid, branchId, loanId, amount, method = 'bank', lender = '', actor }) {
  return finalize({ uid, branchId, eventType: 'LOAN_DRAW', sourceId: loanId, description: `Loan from ${lender}`,
    lines: [line(TENDER_ACCOUNT[method] || ACCOUNTS.BANK_CLEARING, amount, 0, method), line(ACCOUNTS.LOANS, 0, amount)], actor });
}

/** Repayment: principal reduces the loan, interest is an expense. */
export function loanPaymentEntry({ uid, branchId, payId, principal, interest = 0, method = 'bank', lender = '', actor }) {
  return finalize({ uid, branchId, eventType: 'LOAN_PAYMENT', sourceId: payId, description: `Loan repayment: ${lender}`,
    lines: [line(ACCOUNTS.LOANS, principal), line(ACCOUNTS.INTEREST, interest), line(TENDER_ACCOUNT[method] || ACCOUNTS.BANK_CLEARING, 0, principal + interest, method)], actor });
}

/** Savings are an asset: money moves between cash and the Savings Account, never through the P&L. */
export function savingsEntry({ uid, branchId, moveId, amount, deposit, method = 'cash', goal = '', actor }) {
  const t = TENDER_ACCOUNT[method] || ACCOUNTS.CASH;
  return finalize({ uid, branchId, eventType: deposit ? 'SAVINGS_DEPOSIT' : 'SAVINGS_WITHDRAW', sourceId: moveId, description: `${deposit ? 'Saved to' : 'Withdrawn from'} ${goal}`,
    lines: deposit ? [line(ACCOUNTS.SAVINGS, amount), line(t, 0, amount, method)] : [line(t, amount, 0, method), line(ACCOUNTS.SAVINGS, 0, amount)], actor });
}

/** Entries are immutable. Fix a mistake by posting its exact opposite, then the correct entry. */
export function reversalEntry(original, { reason = '', actor } = {}) {
  return { ...finalize({ uid: original.uid, branchId: original.branchId, eventType: 'REVERSAL', sourceId: original.id,
    description: `Reversal of ${original.description}${reason ? `: ${reason}` : ''}`,
    lines: original.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })), actor }), reverses: original.id };
}

/** Cashier shift close: moves variance to Cash Over/Short. */
export function shiftVarianceEntry({ uid, branchId, shiftId, variance, actor }) {
  if (!variance) return null;
  const lines = variance < 0
    ? [line(ACCOUNTS.CASH_OVER_SHORT, -variance, 0), line(ACCOUNTS.CASH, 0, -variance)]
    : [line(ACCOUNTS.CASH, variance, 0), line(ACCOUNTS.CASH_OVER_SHORT, 0, variance)];
  return finalize({ uid, branchId, eventType: 'SHIFT_VARIANCE', sourceId: shiftId, description: `Shift ${shiftId} variance`, lines, actor });
}

/** Opening stock loaded from an Excel import: Dr Inventory / Cr Opening Balance Equity. */
export function openingBalanceEntry({ uid, branchId, importId, total, actor }) {
  return finalize({ uid, branchId, eventType: 'OPENING_BALANCE', sourceId: importId, description: `Opening stock ${importId}`,
    lines: [line(ACCOUNTS.INVENTORY, total, 0), line(ACCOUNTS.EQUITY, 0, total)], actor });
}

/** Adjusting entry posted by hand (accruals, corrections). */
export function manualEntry({ uid, branchId, entryId, debit, credit, amount, description, actor }) {
  const memo = (c) => (c === ACCOUNTS.OPEX.code ? 'Adjustments' : '');
  return finalize({ uid, branchId, eventType: 'MANUAL', sourceId: entryId, description,
    lines: [line(CHART[debit], amount, 0, memo(debit)), line(CHART[credit], 0, amount, memo(credit))], actor });
}
