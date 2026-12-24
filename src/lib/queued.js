// The server-only actions, made safe to use with no connection: run now if possible, otherwise keep on the device.
// Screens import these from here instead of store.js / booksStore.js.
import * as store from './store.js';
import * as books from './booksStore.js';
import { createOutbox, isOffline, isTransient } from './outbox.js';
import { notify, queueChanged } from './offline.js';

const OPS = {
  receiveGoods: store.receiveGoods, adjustStock: store.adjustStock, payPurchase: store.payPurchase, recordPayment: store.recordPayment,
  dispatchTransfer: (biz, a) => store.dispatchTransfer(biz, a.id, a.opId),
  receiveTransfer: (biz, a) => store.receiveTransfer(biz, a.id, a.qty, a.opId),
  moveSavings: books.moveSavings, repayLoan: books.repayLoan,
};

const boxes = new Map();
export function outboxFor(biz) {
  const key = `radi.outbox.${biz.uid}.${biz.ownerUid}`;   // one per person per business, so nothing is posted into the wrong one
  if (!boxes.has(key)) boxes.set(key, createOutbox(key));
  return boxes.get(key);
}
export const flushOutbox = async (biz) => { await outboxFor(biz).flush((item) => OPS[item.op](biz, item.args)); queueChanged(); };

async function run(op, biz, args, { id, label, replaces }) {
  const keep = () => {
    outboxFor(biz).add({ id, op, args, label, replaces });
    queueChanged();
    notify(`${label} saved on this device. It posts when you’re back online, and figures change only then. Don’t enter it again.`);
    return { queued: true, duplicate: false };
  };
  if (isOffline()) return keep();
  let timer;
  const attempt = OPS[op](biz, args);
  attempt.catch(() => {});
  try {
    return await Promise.race([attempt, new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('slow'), { code: 'deadline-exceeded' })), 10_000); })]);
  } catch (e) {
    if (isTransient(e)) return keep();   // safe even if the first try still lands: the id stops a second posting
    throw e;
  } finally { clearTimeout(timer); }
}

const opId = () => crypto.randomUUID();
const at = (biz, a) => ({ branchId: biz.branchId || 'main', ...a });   // remember WHERE it was done, not where the person is at sync time

export const receiveGoods = (biz, a) => run('receiveGoods', biz, at(biz, { receivedAt: Date.now(), ...a }), { id: a.grnId, label: 'Restock' });
export const adjustStock = (biz, a) => {
  const x = at(biz, a);
  return run('adjustStock', biz, x, { id: x.adjId, label: 'Stock change', ...(x.reason === 'Stock count' && { replaces: `count_${x.branchId}_${x.productId}` }) });
};
export const payPurchase = (biz, a) => run('payPurchase', biz, a, { id: a.payId, label: 'Supplier payment' });
export const recordPayment = (biz, a) => run('recordPayment', biz, { paidAt: Date.now(), ...a }, { id: a.paymentId, label: 'Customer payment' });
export const dispatchTransfer = (biz, id) => { const o = opId(); return run('dispatchTransfer', biz, { id, opId: o }, { id: `dispatch_${id}`, label: 'Transfer dispatch' }); };
export const receiveTransfer = (biz, id, qty) => { const o = opId(); return run('receiveTransfer', biz, { id, qty, opId: o }, { id: `receive_${id}`, label: 'Transfer receipt' }); };
export const moveSavings = (biz, a) => { const moveId = `sv_${opId()}`; return run('moveSavings', biz, { ...a, moveId }, { id: moveId, label: 'Savings movement' }); };
export const repayLoan = (biz, a) => { const payId = `lp_${opId()}`; return run('repayLoan', biz, { ...a, payId }, { id: payId, label: 'Loan repayment' }); };
