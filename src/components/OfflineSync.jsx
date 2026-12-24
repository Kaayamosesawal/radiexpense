// Mounted once for every signed-in screen: keeps a copy of the working data on the device, sends waiting work, and says what's happening.
import { useCallback, useEffect, useState } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query, waitForPendingWrites, where } from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { flushSales, flushBookings, readList, rejectedKey } from '../lib/syncQueues.js';
import { flushOutbox, outboxFor } from '../lib/queued.js';
import { saleQueueKey } from '../lib/workspace.js';

const bookingKeys = (ownerUid) => Object.keys(localStorage).filter((k) => k.startsWith(`radi.bookingQueue.${ownerUid}.`));

export default function OfflineSync({ biz }) {
  const ready = !biz.loading && !!biz.uid && !!biz.ownerUid;
  const [online, setOnline] = useState(navigator.onLine);
  const [, setVersion] = useState(0);
  const [notices, setNotices] = useState([]);
  const [unsent, setUnsent] = useState(false);
  const refresh = () => setVersion((v) => v + 1);

  // Listening once keeps these on the device, so screens work offline even if they weren't opened in this visit.
  useEffect(() => {
    if (!ready) return undefined;
    const mine = (name, ...more) => query(collection(db, name), where('uid', '==', biz.ownerUid), ...more);
    const wanted = [mine('products'), mine('stock'), mine('customers'), mine('branches'), mine('sales', orderBy('createdAt', 'desc'), limit(300))];
    if (biz.can('sell')) wanted.push(mine('payments'), mine('bookings'), doc(db, 'users', biz.ownerUid));
    if (biz.can('close_shift')) wanted.push(biz.can('view_reports') ? mine('shifts') : mine('shifts', where('staffUid', '==', biz.uid)));
    if (biz.can('manage_inventory')) wanted.push(doc(db, 'counters', biz.ownerUid));
    const stops = wanted.map((q) => onSnapshot(q, () => {}, () => {}));   // no access to one: skip it
    return () => stops.forEach((f) => f());
  }, [ready, biz.ownerUid, biz.uid, biz.role]); // eslint-disable-line react-hooks/exhaustive-deps

  const sync = useCallback(async () => {
    if (!ready || !navigator.onLine) return;
    const work = async () => {
      await flushSales(biz);
      await flushOutbox(biz);
      for (const k of bookingKeys(biz.ownerUid)) await flushBookings(k);
    };
    // One open tab at a time does the sending.
    await (navigator.locks ? navigator.locks.request('radi-sync', { ifAvailable: true }, (lock) => lock && work()) : work());
    refresh();
  }, [ready, biz.uid, biz.ownerUid, biz.role, biz.isPro, biz.branchId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const up = () => { setOnline(true); sync(); }, down = () => setOnline(false);
    const notice = (e) => setNotices((n) => [...n.slice(-2), e.detail]);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    window.addEventListener('radi:queue', refresh); window.addEventListener('radi:notice', notice);
    sync(); const t = setInterval(sync, 30_000);   // a weak signal often never fires "online" again
    return () => {
      clearInterval(t);
      window.removeEventListener('online', up); window.removeEventListener('offline', down);
      window.removeEventListener('radi:queue', refresh); window.removeEventListener('radi:notice', notice);
    };
  }, [sync]);

  // Saves made directly to Firestore that the server hasn't confirmed yet.
  useEffect(() => {
    let live = true;
    const check = () => {
      const slow = setTimeout(() => live && setUnsent(true), 3000);
      waitForPendingWrites(db).then(() => live && setUnsent(false), () => {}).finally(() => clearTimeout(slow));
    };
    check(); const t = setInterval(check, 20_000);
    return () => { live = false; clearInterval(t); };
  }, [online]);

  if (!ready) return null;
  const box = outboxFor(biz), items = box.list();
  const rejected = readList(rejectedKey(biz.ownerUid));
  const failed = items.filter((x) => x.error);
  const waiting = items.length - failed.length + readList(saleQueueKey(biz.ownerUid)).length + bookingKeys(biz.ownerUid).reduce((n, k) => n + readList(k).length, 0);
  const small = 'ml-2 underline';

  return (
    <div aria-live="polite">
      {(!online || waiting > 0 || unsent) && (
        <p className="bg-amber-100 px-4 py-2 text-xs font-bold text-amber-900">
          {online ? 'Syncing…' : 'You’re offline. You can keep working.'}
          {waiting > 0 && ` ${waiting} waiting to send.`}{waiting === 0 && unsent && ' Some changes haven’t reached the server yet.'}
          {online && waiting > 0 && <button type="button" className={small} onClick={sync}>Try now</button>}
        </p>)}
      {failed.map((x) => (
        <p key={x.id} className="bg-red-100 px-4 py-2 text-xs font-bold text-red-800">{x.label} ({new Date(x.at).toLocaleString('en-UG')}) was not accepted: {x.error}
          <button type="button" className={small} onClick={() => { box.retry(x.id); refresh(); sync(); }}>Retry</button>
          <button type="button" className={small} onClick={() => { if (window.confirm('Discard it? It will not be recorded.')) { box.remove(x.id); refresh(); } }}>Discard</button></p>))}
      {rejected.length > 0 && (
        <p className="bg-red-100 px-4 py-2 text-xs font-bold text-red-800">{rejected.length} sale(s) or payment(s) were rejected. Latest: {rejected.at(-1).error}
          {rejected.at(-1).total != null && ` (UGX ${rejected.at(-1).total.toLocaleString()}, ${new Date(rejected.at(-1).soldAt).toLocaleString('en-UG')})`}
          <button type="button" className={small} onClick={() => { if (window.confirm('Put them back in the queue and try again?')) { const k = saleQueueKey(biz.ownerUid); localStorage.setItem(k, JSON.stringify([...readList(k), ...rejected.map(({ error, ...r }) => r)])); localStorage.removeItem(rejectedKey(biz.ownerUid)); refresh(); sync(); } }}>Retry</button>
          <button type="button" className={small} onClick={() => { if (window.confirm('Delete the rejected list? Write the details down first.')) { localStorage.removeItem(rejectedKey(biz.ownerUid)); refresh(); } }}>Clear</button></p>)}
      {notices.map((n) => (
        <p key={n.id} className={`px-4 py-2 text-xs font-bold ${n.kind === 'error' ? 'bg-red-100 text-red-800' : 'bg-blue-50 text-blue-900'}`}>{n.text}
          <button type="button" className={small} onClick={() => setNotices((l) => l.filter((x) => x.id !== n.id))}>OK</button></p>))}
    </div>);
}
