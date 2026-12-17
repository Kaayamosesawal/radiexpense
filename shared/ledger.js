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
};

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

const line = (acct, debit = 0, credit = 0, memo = '') =>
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

function finalize({ uid, branchId, eventType, sourceId, description, lines, actor }) {
  const clean = lines.filter((l) => l.debit || l.credit);
  const totals = assertBalanced(clean);
  return {
    id: `je_${eventType}_${sourceId}`,          // deterministic → idempotent posting
    uid, branchId, eventType, sourceId, description, lines: clean, ...totals,
    postedBy: actor?.uid || 'system', immutable: true,
  };
}

/** SALE: Dr tenders / Cr revenue + VAT; Dr COGS / Cr Inventory. */
export function saleEntry({ uid, branchId, saleId, tenders, net, vat, cogs, actor }) {
  const lines = [
    ...tenders.map((t) => line(TENDER_ACCOUNT[t.method] || ACCOUNTS.CASH, t.amount, 0, t.method)),
    line(ACCOUNTS.REVENUE, 0, net), line(ACCOUNTS.VAT_PAYABLE, 0, vat),
    line(ACCOUNTS.COGS, cogs, 0), line(ACCOUNTS.INVENTORY, 0, cogs),
  ];
  return finalize({ uid, branchId, eventType: 'SALE', sourceId: saleId, description: `POS sale ${saleId}`, lines, actor });
}

/** RETURN: reverses revenue/VAT; restock → Dr Inventory/Cr COGS, damaged → Dr Shrinkage/Cr COGS(no restock). */
export function returnEntry({ uid, branchId, returnId, refundMethod, net, vat, cogs, restock, actor }) {
  const lines = [
    line(ACCOUNTS.SALES_RETURNS, net, 0), line(ACCOUNTS.VAT_PAYABLE, vat, 0),
    line(TENDER_ACCOUNT[refundMethod] || ACCOUNTS.CASH, 0, net + vat, 'refund'),
    restock ? line(ACCOUNTS.INVENTORY, cogs, 0) : line(ACCOUNTS.SHRINKAGE, cogs, 0),
    line(ACCOUNTS.COGS, 0, cogs),
  ];
  return finalize({ uid, branchId, eventType: 'RETURN', sourceId: returnId, description: `Return ${returnId}`, lines, actor });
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

/** EXPENSE / petty cash. */
export function expenseEntry({ uid, branchId, expId, amount, method = 'cash', actor }) {
  return finalize({ uid, branchId, eventType: 'EXPENSE', sourceId: expId, description: `Expense ${expId}`,
    lines: [line(ACCOUNTS.OPEX, amount, 0), line(TENDER_ACCOUNT[method] || ACCOUNTS.CASH, 0, amount)], actor });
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
