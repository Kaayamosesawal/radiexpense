// Books writes: expenses, supplier payments, budgets, savings, loans. Every money movement writes its
// document AND its balanced journal entry in ONE atomic commit, so the books can never drift from the records.
import { collection, doc, runTransaction, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { commit } from './offline.js';
import { can } from '../../shared/tiers.js';
import * as L from '../../shared/ledger.js';
import * as B from './booksLedger.js';
import { FREQS, METHODS, RATE_PERIODS, annualRatePct, buildTerms, perYearOf, suggestSplit } from './loanTerms.js';

const err = (status, message) => Object.assign(new Error(message), { status });
const need = (biz, perm = 'expenses') => { if (!can(biz.role, perm)) throw err(403, `Your role (${biz.role}) cannot do this.`); };
const ref = (name, id) => (id ? doc(db, name, id) : doc(collection(db, name)));
const money = (v, label = 'Amount') => { const n = Math.round(Number(v)); if (!(n > 0)) throw err(400, `${label} must be more than zero.`); return n; };
const dateMs = (iso) => { if (!iso) return Date.now(); const t = new Date(`${iso}T12:00:00`).getTime(); if (isNaN(t)) throw err(400, 'Enter a valid date.'); if (t > Date.now() + 864e5) throw err(400, 'The date cannot be in the future.'); return t; };
const post = (w, je, at = Date.now()) => w.set(ref('journalEntries', je.id), { ...je, createdAt: at });
const actor = (biz) => ({ uid: biz.uid });
const open = (biz, at) => { if (at <= (biz.owner?.booksLockedTo || 0)) throw err(400, 'That date is in a locked period.'); return at; };

/** Expense. `vat` = input VAT included in `amount`. `efrisInvoiceNo` = supplier's e-invoice number (URA disallows the income-tax deduction without one when the supplier must use EFRIS). */
export async function recordExpense(biz, f) {
  need(biz); const uid = biz.ownerUid, amount = money(f.amount), vat = Math.round(Number(f.vat || 0));
  if (vat < 0 || vat >= amount) throw err(400, 'VAT must be less than the amount.');
  if (vat > 0 && !String(f.efrisInvoiceNo || '').trim()) throw err(400, 'Input VAT can only be claimed with the supplier’s EFRIS invoice number.');
  const category = B.EXPENSE_CATEGORIES.includes(f.category) ? f.category : 'Other', at = open(biz, dateMs(f.date)), e = ref('expenses'), w = writeBatch(db);
  const je = B.expenseJournal({ uid, expId: e.id, amount, vat, category, method: f.method, actor: actor(biz) });
  w.set(e, { uid, branchId: biz.branchId || 'main', date: at, amount, vat, category, note: String(f.note || '').trim().slice(0, 200), supplier: String(f.supplier || '').trim().slice(0, 80), method: f.method || 'cash',
    efrisInvoiceNo: String(f.efrisInvoiceNo || '').trim().slice(0, 40), journalId: je.id, createdBy: biz.uid, createdAt: Date.now() });
  post(w, je, at); await commit(w.commit(), 'An expense'); return { id: e.id };
}

/** Pays down what you owe suppliers (goods received on credit sit in Accounts Payable until paid). */
export async function paySupplier(biz, { amount, method = 'cash', date }) {
  need(biz); const a = money(amount), at = open(biz, dateMs(date)), id = `pay_${Date.now()}`, w = writeBatch(db);
  post(w, B.supplierPaymentJournal({ uid: biz.ownerUid, payId: id, amount: a, method, actor: actor(biz) }), at); await commit(w.commit(), 'A supplier payment'); return { id };
}

export const saveBudget = (biz, month, items) => {
  need(biz); const clean = Object.fromEntries(Object.entries(items).map(([k, v]) => [k, Math.max(Math.round(Number(v) || 0), 0)]).filter(([, v]) => v > 0));
  return commit(setDoc(ref('budgets', `${biz.ownerUid}_${month}`), { uid: biz.ownerUid, month, items: clean, updatedAt: Date.now() }), 'The budget');
};

// ── Savings goals ───────────────────────────────────────────────────────────
export async function createSavingsGoal(biz, { name, target }) {
  need(biz); const n = String(name || '').trim(); if (n.length < 2) throw err(400, 'Name the goal.');
  const d = ref('savings'); await commit(setDoc(d, { uid: biz.ownerUid, name: n, target: Math.max(Math.round(Number(target) || 0), 0), balance: 0, history: [], createdAt: Date.now() }), 'The savings goal'); return { id: d.id };
}
export async function moveSavings(biz, { goalId, amount, deposit, method = 'cash', moveId = `sv_${Date.now()}` }) {
  need(biz); const a = money(amount), uid = biz.ownerUid;
  await runTransaction(db, async (tx) => {
    const g = ref('savings', goalId), s = await tx.get(g);
    if (!s.exists() || s.data().uid !== uid) throw err(404, 'Savings goal not found.');
    const d = s.data(); if (d.history?.some((h) => h.id === moveId)) return;   // already posted
    if (!deposit && a > d.balance) throw err(400, `Only UGX ${d.balance.toLocaleString()} is saved in this goal.`);
    tx.update(g, { balance: d.balance + (deposit ? a : -a), history: [{ id: moveId, at: Date.now(), amount: deposit ? a : -a, method, by: biz.uid }, ...(d.history || [])].slice(0, 200) });
    post(tx, B.savingsJournal({ uid, moveId, amount: a, deposit, method, goal: d.name, actor: actor(biz) }));
  });
}

// ── Loans (money the business borrowed) ─────────────────────────────────────
/**
 * Records a loan. The terms (method, rate and its period, number and frequency of repayments, fee) are checked here and the
 * instalment and total interest are worked out again on this side, so the stored figures never depend on the browser.
 * An upfront fee is posted as an operating expense called "Loan fees", paid from the same account the loan went into
 * (if the lender deducts it from the proceeds, the cash effect is the same). Interest is posted when each repayment is made.
 */
export async function createLoan(biz, f) {
  need(biz); const uid = biz.ownerUid, principal = money(f.principal, 'Loan amount');
  const interestMethod = METHODS.some(([k]) => k === f.interestMethod) ? f.interestMethod : 'reducing';
  const ratePeriod = RATE_PERIODS.some(([k]) => k === f.ratePeriod) ? f.ratePeriod : 'year';
  const frequency = FREQS.some(([k]) => k === f.frequency) ? f.frequency : 'monthly';
  const repayments = Math.floor(Number(f.repayments || f.months || 0));
  if (!(repayments >= 1 && repayments <= 520)) throw err(400, 'Enter how many repayments you will make (1 to 520).');
  const fixed = interestMethod === 'fixed_total', ratePct = fixed ? 0 : Number(f.ratePct || 0);
  if (!(ratePct >= 0) || annualRatePct({ ratePct, ratePeriod }) > 1200) throw err(400, 'Enter the interest rate and say whether it is per year, month or week (up to 1,200% a year).');
  const totalRepay = fixed ? Math.round(Number(f.totalRepay || 0)) : 0;
  if (fixed && !(totalRepay > principal)) throw err(400, 'The total you repay must be more than the amount you borrowed.');
  const fee = Math.round(Number(f.fee || 0)); if (!(fee >= 0 && fee < principal)) throw err(400, 'The upfront fee must be less than the loan amount.');
  const lender = String(f.lender || '').trim(); if (lender.length < 2) throw err(400, 'Who lent you the money?');
  const terms = buildTerms({ interestMethod, principal, ratePct, ratePeriod, repayments, frequency, totalRepay });
  const months = Math.max(1, Math.ceil((repayments * 12) / perYearOf(frequency)));
  const startAt = open(biz, dateMs(f.startDate)), method = f.method || 'bank', l = ref('loans'), w = writeBatch(db);
  w.set(l, { uid, lender, principal, interestMethod, ratePct, ratePeriod, repayments, frequency, months, fee, totalRepay: terms.totalRepay, totalInterest: terms.totalInterest, periodicInterest: terms.periodicInterest,
    installment: terms.installment, startAt, date: startAt, balance: principal, lastPaymentAt: startAt, interestPaid: 0, principalPaid: 0, status: 'active', payments: [], createdAt: Date.now() });
  post(w, B.loanDrawJournal({ uid, loanId: l.id, amount: principal, method, lender, actor: actor(biz) }), startAt);
  if (fee > 0) {
    const e = ref('expenses'), je = B.expenseJournal({ uid, expId: e.id, amount: fee, vat: 0, category: B.LOAN_FEE_CATEGORY, method, actor: actor(biz) });
    w.set(e, { uid, date: startAt, amount: fee, vat: 0, category: B.LOAN_FEE_CATEGORY, note: `Upfront fee for loan from ${lender}`.slice(0, 200), supplier: lender.slice(0, 80), method, efrisInvoiceNo: '', journalId: je.id, createdBy: biz.uid, createdAt: Date.now() });
    post(w, je, startAt);
  }
  await commit(w.commit(), 'A loan'); return { id: l.id };
}

/**
 * Records a repayment. Pass `principal` and `interest` (they must add up to `amount`) to use the lender's own split;
 * leave them out and the split is suggested from the loan's terms (see suggestSplit in loanTerms.js).
 */
export async function repayLoan(biz, { loanId, amount, method = 'bank', principal: p, interest: i, payId = `lp_${Date.now()}` }) {
  need(biz); const a = money(amount), uid = biz.ownerUid;
  return runTransaction(db, async (tx) => {
    const r = ref('loans', loanId), s = await tx.get(r);
    if (!s.exists() || s.data().uid !== uid) throw err(404, 'Loan not found.');
    const l = s.data(), done = l.payments?.find((x) => x.id === payId);
    if (done) return { principal: done.principal, interest: done.interest, balance: l.balance };   // already posted
    const accrued = B.accruedInterest(l); let principal, interest;
    if (p != null && i != null) {
      principal = Math.round(Number(p)); interest = Math.round(Number(i));
      if (!(principal >= 0 && interest >= 0) || principal + interest !== a) throw err(400, 'Principal and interest must add up to the amount paid.');
    } else ({ principal, interest } = suggestSplit(l, a, accrued));
    if (principal > l.balance) throw err(400, `That is more than you owe. Balance UGX ${l.balance.toLocaleString()}.`);
    const balance = l.balance - principal;
    tx.update(r, { balance, lastPaymentAt: Date.now(), interestPaid: l.interestPaid + interest, principalPaid: l.principalPaid + principal, status: balance === 0 ? 'paid' : 'active',
      payments: [{ id: payId, at: Date.now(), amount: a, principal, interest, method, by: biz.uid }, ...(l.payments || [])].slice(0, 500) });
    post(tx, B.loanPaymentJournal({ uid, payId, principal, interest, method, lender: l.lender, actor: actor(biz) }));
    return { principal, interest, balance };
  });
}

/** Self-declared tax profile (VAT-registered? designated EFRIS sector?). Drives the EFRIS eligibility check. */
export const saveTaxProfile = (biz, { vatRegistered, designatedSector }) => { if (biz.role !== 'owner') throw err(403, 'Only the owner can change tax settings.'); return commit(updateDoc(ref('users', biz.ownerUid), { vatRegistered: !!vatRegistered, efrisSector: !!designatedSector }), 'The tax settings'); };

// ── Adjustments and period lock ─────────────────────────────────────────────
export async function postManualJournal(biz, f) {
  need(biz); const amount = money(f.amount), at = open(biz, dateMs(f.date)), description = String(f.description || '').trim().slice(0, 200);
  if (!B.MANUAL_ACCOUNTS.includes(f.debit) || !B.MANUAL_ACCOUNTS.includes(f.credit) || f.debit === f.credit) throw err(400, 'Choose two different accounts.');
  if (!description) throw err(400, 'Say why you are making this entry.');
  const w = writeBatch(db);
  post(w, L.manualEntry({ uid: biz.ownerUid, entryId: ref('journalEntries').id, debit: f.debit, credit: f.credit, amount, description, actor: actor(biz) }), at); await commit(w.commit(), 'A journal entry');
}
export const setPeriodLock = (biz, iso) => { if (biz.role !== 'owner') throw err(403, 'Only the owner can lock periods.'); return commit(updateDoc(ref('users', biz.ownerUid), { booksLockedTo: iso ? new Date(`${iso}T23:59:59`).getTime() : 0 }), 'The period lock'); };
