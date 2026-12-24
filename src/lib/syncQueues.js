// Sends waiting sales and bookings. Used by the POS / Bookings screens and by the app-wide sync.
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { recordSale, recordPayment } from './store.js';
import { saleQueueKey } from './workspace.js';
import { commit, notify, queueChanged } from './offline.js';

export const readList = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
export const rejectedKey = (ownerUid) => `radi.rejectedSales.${ownerUid}`;

let sellingBusy = false;
/** Posts queued sales and payments in order. The sale/payment ids make a retry harmless. */
export async function flushSales(biz, onError = () => {}) {
  if (!biz.uid || biz.loading || sellingBusy) return;
  sellingBusy = true;
  const key = saleQueueKey(biz.ownerUid);
  // Removed by its id, not by position: a second tab sending the same item must never knock off the next one.
  const idOf = (x) => x.paymentId || x.saleId;
  const drop = (done) => { write(key, readList(key).filter((x) => idOf(x) !== idOf(done))); queueChanged(); };
  try {
    let item;
    while (navigator.onLine && (item = readList(key)[0])) {
      const what = item.type === 'payment' ? 'payment' : 'sale';
      try { await (item.type === 'payment' ? recordPayment(biz, item) : recordSale(biz, item)); }
      catch (e) {
        // Only one that can never succeed leaves the queue, and it is kept in a "rejected" list. Anything else waits.
        if (![400, 404, 409].includes(e.status)) { onError(`Sales not synced yet: ${e.message}`); break; }
        onError(`A ${what} was rejected: ${e.message}`);
        write(rejectedKey(biz.ownerUid), [...readList(rejectedKey(biz.ownerUid)), { ...item, error: e.message }].slice(-50));
        drop(item); continue;
      }
      if (item.bookingId) {   // only once the sale is really saved
        commit(setDoc(doc(db, 'bookings', item.bookingId), { uid: biz.ownerUid, branchId: item.branchId, saleId: item.saleId, status: 'done', checkedOut: true, billedAt: Date.now() }, { merge: true }), 'Marking the booking as billed')
          .catch((e) => notify(`Sale saved, but the booking could not be marked as billed: ${e.message}`, 'error'));
      }
      drop(item);
    }
  } finally { sellingBusy = false; }
}

const bookingBusy = new Set();
export async function flushBookings(key, onChange = () => {}, onError = () => {}) {
  if (bookingBusy.has(key)) return;
  bookingBusy.add(key);
  const tried = new Set();
  try {
    let item;
    while (navigator.onLine && (item = readList(key).find((x) => !tried.has(x.rev)))) {
      tried.add(item.rev);
      const { rev, ...record } = item;
      try {
        await setDoc(doc(db, 'bookings', record.id), record, { merge: true });
        const rest = readList(key).filter((x) => x.rev !== rev);
        write(key, rest); onChange(rest); queueChanged();
      } catch (e) { onError(`Not synced yet: ${e.message}`); }
    }
  } finally { bookingBusy.delete(key); }
}
