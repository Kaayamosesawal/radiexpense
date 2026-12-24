// Writes for assets and year-round adjustments. Each is one balanced, permanent journal entry (eventType MANUAL + a `kind`).
import { collection, doc, limit, orderBy, query, setDoc, where, writeBatch } from 'firebase/firestore';
import { db } from '../firebase/config.js';
import * as L from '../../shared/ledger.js';
import { commit, isOffline, readDoc, readQuery } from './offline.js';
import { ASSET_CLASSES, assetRegister, depreciationDue, disposalLines, revaluation } from './assets.js';

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const whole = (v, label = 'Amount') => { const n = Math.round(Number(v)); if (!(n > 0)) throw bad(`${label} must be more than zero.`); return n; };
const acct = (method) => L.TENDER_ACCOUNT[method] || L.ACCOUNTS.CASH;
const newId = () => crypto.randomUUID().replace(/-/g, '');
const ownerOnly = (biz) => { if (biz.role !== 'owner') throw bad('Only the owner can do this.'); };
const when = (biz, iso) => {
  const t = iso ? Math.min(new Date(`${iso}T12:00:00`).getTime(), Date.now()) : Date.now();
  if (t <= (biz.owner?.booksLockedTo || 0)) throw bad('That date is in a locked period.');
  return t;
};

function entry(biz, sourceId, description, lines, extra, at) {
  const je = L.finalize({ uid: biz.ownerUid, branchId: biz.branchId || 'main', eventType: 'MANUAL', sourceId, description, lines, actor: { uid: biz.uid } });
  return { ...je, ...extra, createdAt: at };
}
const save = (je, label) => commit(setDoc(doc(db, 'journalEntries', je.id), je), label);

export const adjustmentsQuery = (uid) => query(collection(db, 'journalEntries'), where('uid', '==', uid), where('eventType', '==', 'MANUAL'));

/** `paid` = money handed over now; `owned` = you already had it before using the app (no money moves). */
export async function addAsset(biz, f) {
  const cls = ASSET_CLASSES[f.cls]; if (!cls) throw bad('Choose the kind of asset.');
  const name = String(f.name || '').trim().slice(0, 80); if (!name) throw bad('Name the asset.');
  const cost = whole(f.cost, 'Cost'), residual = Math.max(Math.round(Number(f.residual) || 0), 0);
  const months = cls.years ? Math.round(Number(f.years) * 12) : 0;
  if (cls.years && !(months > 0)) throw bad('Enter how many years you expect to use it.');
  if (residual >= cost) throw bad('The resale value at the end must be less than the cost.');
  const owned = f.paidWith === 'owned';
  const paid = owned ? 0 : f.paid === '' || f.paid == null ? cost : Math.max(Math.round(Number(f.paid)), 0);
  if (paid > cost) throw bad('You cannot pay more than the cost.');
  const owed = owned ? 0 : cost - paid, id = newId();
  const lines = [L.line(cls.account, cost, 0), ...(owned ? [L.line(L.ACCOUNTS.EQUITY, 0, cost)] : [L.line(acct(f.paidWith), 0, paid), L.line(L.ACCOUNTS.ASSET_PAYABLE, 0, owed)])];
  await save(entry(biz, `ASSET_${id}`, `Asset: ${name}`, lines, { kind: 'ASSET_BUY', assetId: id,
    asset: { id, name, cls: f.cls, cost, residual, months, owed, supplier: String(f.supplier || '').trim().slice(0, 80), efrisInvoiceNo: String(f.efrisInvoiceNo || '').trim().slice(0, 60) } }, when(biz, f.date)), 'The asset');
}

export async function payAsset(biz, a, { amount, method }) {
  const v = whole(amount); if (v > a.owed) throw bad('That is more than you still owe.');
  await save(entry(biz, `ASSETPAY_${newId()}`, `Paid for asset: ${a.name}`, [L.line(L.ACCOUNTS.ASSET_PAYABLE, v, 0), L.line(acct(method), 0, v)], { kind: 'ASSET_PAY', assetId: a.id, amount: v }, Date.now()), 'The asset payment');
}

/** Posts every depreciation month that has ended and isn't in the books yet. The id per asset+month stops a double charge. */
export async function postDepreciation(biz) {
  if (isOffline()) return 0;
  const snap = await readQuery(adjustmentsQuery(biz.ownerUid));
  const due = depreciationDue(assetRegister(snap.docs.map((d) => d.data())));
  const lock = biz.owner?.booksLockedTo || 0;
  for (const d of due) {
    const lines = [L.line(L.ACCOUNTS.DEPRECIATION, d.amount, 0), L.line(L.ACCOUNTS.ACC_DEPRECIATION, 0, d.amount)];
    await save(entry(biz, `DEP_${d.asset.id}_${d.month}`, `Depreciation: ${d.asset.name}`, lines, { kind: 'DEPRECIATION', assetId: d.asset.id, month: d.month, amount: d.amount }, Math.max(d.at, lock + 1)), 'Depreciation');
  }
  return due.length;
}

export async function sellAsset(biz, a, { proceeds, method }) {
  ownerOnly(biz);
  if (isOffline()) throw bad('Selling an asset needs internet, so depreciation is up to date first.');
  await postDepreciation(biz);
  const fresh = assetRegister((await readQuery(adjustmentsQuery(biz.ownerUid))).docs.map((d) => d.data())).find((x) => x.id === a.id);
  if (!fresh || fresh.sold) throw bad('That asset is already sold.');
  if (fresh.owed > 0) throw bad('Pay what you still owe on it first.');
  const p = Math.max(Math.round(Number(proceeds) || 0), 0);
  await save(entry(biz, `ASSETSALE_${a.id}`, `${p ? 'Sold' : 'Scrapped'}: ${a.name}`, disposalLines(fresh, p, acct(method)), { kind: 'ASSET_SALE', assetId: a.id, amount: p }, Date.now()), 'The asset sale');
}

export async function revalueLand(biz, a, value) {
  ownerOnly(biz);
  if (a.cls !== 'land') throw bad('Only land can be revalued here.');
  const r = revaluation(a, whole(value, 'New value'));
  if (!r.delta) throw bad('That is the same value.');
  await save(entry(biz, `REVAL_${newId()}`, `Revalued: ${a.name}`, r.lines, { kind: 'REVALUE', assetId: a.id, delta: r.delta, surplusDelta: r.surplusDelta, lossDelta: r.lossDelta }, Date.now()), 'The revaluation');
}

/** A customer who will never pay: the debt stops being an asset and becomes a cost. */
export async function writeOffDebt(biz, saleId, reason) {
  ownerOnly(biz);
  if (isOffline()) throw bad('Writing off a debt needs internet, so the latest balance is used.');
  const why = String(reason || '').trim().slice(0, 120); if (!why) throw bad('Say why it will not be paid.');
  const snap = await readDoc(doc(db, 'sales', saleId)), s = snap.data();
  if (!s || !(s.balance > 0)) throw bad('Nothing is owed on that sale.');
  const owed = s.balance, w = writeBatch(db);
  const je = entry(biz, `BADDEBT_${saleId}`, `Bad debt: ${s.customer?.name || 'customer'} (${why})`, [L.line(L.ACCOUNTS.BAD_DEBT, owed, 0), L.line(L.ACCOUNTS.RECEIVABLE, 0, owed)], { kind: 'BAD_DEBT', saleId, amount: owed }, Date.now());
  w.update(doc(db, 'sales', saleId), { balance: 0, credited: (s.credited || 0) + owed, writtenOff: owed, status: 'PAID', updatedAt: Date.now() });
  w.set(doc(db, 'journalEntries', je.id), je);
  await commit(w.commit(), 'The write-off');
}

export async function addBill(biz, f) {
  const amount = whole(f.amount), name = String(f.name || '').trim().slice(0, 80); if (!name) throw bad('What is the bill for?');
  const id = newId(), line = { ...L.line(L.ACCOUNTS.OPEX, amount, 0), memo: f.category };
  await save(entry(biz, `BILL_${id}`, `Unpaid bill: ${name}`, [line, L.line(L.ACCOUNTS.ACCRUED, 0, amount)], { kind: 'BILL', billId: id, name, category: f.category, amount }, when(biz, f.date)), 'The bill');
}
export async function payBill(biz, bill, method) {
  await save(entry(biz, `BILLPAY_${bill.billId}`, `Paid bill: ${bill.name}`, [L.line(L.ACCOUNTS.ACCRUED, bill.amount, 0), L.line(acct(method), 0, bill.amount)], { kind: 'BILL_PAY', billId: bill.billId, amount: bill.amount }, Date.now()), 'The bill payment');
}

/** Money the owner puts in or takes out. Neither is income or an expense. */
export async function ownerMoney(biz, { amount, method, out }) {
  ownerOnly(biz);
  const v = whole(amount);
  const lines = out ? [L.line(L.ACCOUNTS.DRAWINGS, v, 0), L.line(acct(method), 0, v)] : [L.line(acct(method), v, 0), L.line(L.ACCOUNTS.EQUITY, 0, v)];
  await save(entry(biz, `OWNER_${newId()}`, out ? 'Owner took money' : 'Owner put money in', lines, { kind: out ? 'DRAWING' : 'CAPITAL', amount: v }, Date.now()), 'The owner’s money');
}

export const MONEY_ACCOUNTS = [['1010', 'Cash (till and in hand)'], ['1020', 'Mobile money (MTN + Airtel together)'], ['1030', 'Card'], ['1040', 'Bank']];
/** What the books say you hold in each place, from every entry. */
export async function bookBalances(uid) {
  const snap = await readQuery(query(collection(db, 'journalEntries'), where('uid', '==', uid), orderBy('createdAt', 'desc'), limit(8000)));
  if (snap.docs.length >= 8000) throw bad('There are too many entries to total here. Contact support.');
  const out = Object.fromEntries(MONEY_ACCOUNTS.map(([c]) => [c, 0]));
  snap.docs.forEach((d) => d.data().lines.forEach((l) => { if (l.account in out) out[l.account] += l.debit - l.credit; }));
  return out;
}
/** Money actually counted differs from the books: record the difference so both agree, and profit shows it. */
export async function cashCheck(biz, { code, counted }) {
  ownerOnly(biz);
  if (isOffline()) throw bad('A money count needs internet, so every entry is included.');
  const n = Math.round(Number(counted)); if (counted === '' || !(n >= 0)) throw bad('Enter what you counted.');
  const diff = n - (await bookBalances(biz.ownerUid))[code];
  if (!diff) return 0;
  const money = L.CHART[code], lines = diff > 0 ? [L.line(money, diff, 0), L.line(L.ACCOUNTS.CASH_OVER_SHORT, 0, diff)] : [L.line(L.ACCOUNTS.CASH_OVER_SHORT, -diff, 0), L.line(money, 0, -diff)];
  await save(entry(biz, `COUNT_${newId()}`, `Money count: ${money.name}`, lines, { kind: 'CASH_CHECK', amount: diff }, Date.now()), 'The money count');
  return diff;
}
