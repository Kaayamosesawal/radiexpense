import { saleQueueKey } from '../lib/workspace.js';
import { useEffect, useState } from 'react';
import { addDoc, collection, query, where } from 'firebase/firestore';
import { commit, readQuery } from '../lib/offline.js';
import { readList } from '../lib/syncQueues.js';
import { overlay } from '../features/bookings/bookingLogic.js';
import { db } from '../firebase/config.js';
import { useBusiness } from '../lib/business.js';
import { listTeam } from '../firebase/teamApi.js';
import { inputCls } from '../components/ui.jsx';
import { buildHandoverRecord, depositsTaken, earnings, expectedCash } from '../features/shifts/shiftLogic.js';
import { canInBranch } from '../lib/branchPermissions.js';
import useStaffNames from '../hooks/useStaffNames.js';

const toMs = (v) =>
  typeof v === 'number' ? v : v?.toMillis ? v.toMillis() : v?.toDate ? v.toDate().getTime() : Date.parse(v || 0) || 0;

const since = async (name, uid, from) => {
  const snap = await readQuery(query(collection(db, name), where('uid', '==', uid)));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((row) => toMs(row.soldAt || row.paidAt || row.createdAt) >= from)   // when it happened, not when it synced
    .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
};

const money = (n) => `UGX ${Number(n || 0).toLocaleString()}`;

export default function ShiftsPage() {
  const biz = useBusiness();
  if (biz.loading || !biz.ownerUid) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  const allowed = canInBranch({
    role: biz.role,
    bizCan: biz.can,
    permission: 'close_shift',
    targetBranchId: biz.branchId,
    assignedBranchId: biz.branchId,
    isOwner: biz.role === 'owner',
  });
  if (!allowed) return <p className="p-6 font-bold">Your role can’t close shifts.</p>;
  const canViewEarnings = biz.role === 'owner' || biz.role === 'branch_manager' || biz.role === 'admin';
  return (
    <div className="space-y-4 p-4">
      <Handover biz={biz} />
      {canViewEarnings && <Earnings biz={biz} />}
    </div>
  );
}

function Handover({ biz }) {
  const [form, setForm] = useState({ float: '', counted: '', paidOut: '', tips: '', to: '', note: '' });
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState(null);
  const names = useStaffNames(biz);

  const field = (k, label, text) => (
    <label className="text-sm font-bold">
      {label}
      <input
        inputMode={text ? 'text' : 'numeric'}
        value={form[k]}
        list={k === 'to' ? 'staff-names' : undefined}
        className={inputCls}
        onChange={(e) =>
          setForm({ ...form, [k]: text ? e.target.value : e.target.value.replace(/\D/g, '') })
        }
      />
    </label>
  );

  async function close() {
    if (form.counted === '') return setMsg('Count the drawer and enter the amount');
    setBusy(true);
    setMsg('');
    setClosed(null);
    try {
      const mine = (x) => (x.cashierUid || x.staffUid) === biz.uid && (x.branchId || 'main') === biz.branchId;
      const prev = (
        await readQuery(
          query(
            collection(db, 'shifts'),
            where('uid', '==', biz.ownerUid),
            where('staffUid', '==', biz.uid)
          )
        )
      ).docs
        .map((d) => d.data())
        .filter((s) => (s.branchId || 'main') === biz.branchId);

      const from = Math.max(new Date().setHours(0, 0, 0, 0), ...prev.map((s) => toMs(s.createdAt)));
      const [sales, payments, bookings] = await Promise.all([
        since('sales', biz.ownerUid, from),
        since('payments', biz.ownerUid, from),
        since('bookings', biz.ownerUid, 0),   // deposits can arrive on older bookings
      ]);

      // Sales, payments and booking deposits still waiting on this device count too (each only once).
      const waiting = readList(saleQueueKey(biz.ownerUid))
        .filter((x) => (x.cashierUid || biz.uid) === biz.uid && (x.soldAt || x.paidAt || Date.now()) >= from);
      const synced = new Set([...sales, ...payments].map((x) => x.id));
      const mySales = [...sales.filter(mine), ...waiting.filter((x) => !x.type && x.branchId === biz.branchId && !synced.has(x.saleId))];
      const myPayments = [...payments.filter(mine), ...waiting.filter((x) => x.type === 'payment' && !synced.has(x.paymentId))];
      const allBookings = overlay(bookings, readList(`radi.bookingQueue.${biz.ownerUid}.${biz.branchId}`));
      const myDeposits = depositsTaken(allBookings.filter((b) => (b.branchId || 'main') === biz.branchId), biz.uid, from);

      const expected = expectedCash({
        float: Number(form.float) || 0,
        paidOut: Number(form.paidOut) || 0,
        sales: mySales,
        payments: myPayments,
        deposits: myDeposits,
      });

      const record = buildHandoverRecord({
        uid: biz.ownerUid,
        branchId: biz.branchId || 'main',
        staffUid: biz.uid,
        handedTo: form.to,
        float: form.float,
        counted: form.counted,
        paidOut: form.paidOut,
        tips: form.tips,
        expected,
        note: form.note,
      });

      await commit(addDoc(collection(db, 'shifts'), record), 'A shift handover');
      setClosed(record);
      setForm({ float: '', counted: '', paidOut: '', tips: '', to: '', note: '' });
    } catch (e) {
      setMsg(`Could not close shift: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-orange-100 bg-white p-4">
      <h1 className="text-xl font-black">Shift Handover</h1>
      <div className="grid gap-3 sm:grid-cols-3">
        {field('float', 'Opening float (UGX)')}
        {field('counted', 'Counted cash (UGX)')}
        {field('paidOut', 'Paid out (UGX)')}
        {field('tips', 'Tips declared (UGX)')}
        {field('to', 'Handed over to', true)}
        {field('note', 'Handover note', true)}
      </div>
      <datalist id="staff-names">
        {Object.entries(names).filter(([id]) => id !== biz.uid).map(([id, n]) => <option key={id} value={n} />)}
      </datalist>
      <button type="button" disabled={busy} onClick={close} className="rounded-xl bg-radi-orange px-4 py-2 text-sm font-bold text-white">
        {busy ? 'Closing…' : 'Close shift'}
      </button>
      {msg && <p role="alert" className="text-sm font-bold text-red-700">{msg}</p>}
      {closed && (
        <div role="status" className="space-y-2 rounded-xl bg-orange-50 p-3">
          <p className="font-black">Shift closed{closed.handedTo && `, handed to ${closed.handedTo}`}</p>
          <dl className="grid grid-cols-3 gap-2 text-sm">
            {[['Expected cash', money(closed.expectedCash)], ['Counted cash', money(closed.counted)]].map(([l, v]) => (
              <div key={l}><dt className="text-xs text-gray-500">{l}</dt><dd className="font-bold">{v}</dd></div>
            ))}
            <div><dt className="text-xs text-gray-500">Difference</dt><dd><Difference value={closed.variance} /></dd></div>
          </dl>
        </div>
      )}
    </section>
  );
}

function Difference({ value }) {
  if (!value) return <b className="text-green-700">Balanced</b>;
  return <b className={value < 0 ? 'text-red-600' : 'text-amber-700'}>{value < 0 ? 'Short' : 'Over'} {money(Math.abs(value))}</b>;
}

function Earnings({ biz }) {
  const [rows, setRows] = useState([]);
  const [saleNames, setSaleNames] = useState({});
  const names = useStaffNames(biz);

  useEffect(() => {
    let active = true;
    (async () => {
      const from = new Date().setHours(0, 0, 0, 0);
      const [sales, shifts, team] = await Promise.all([
        since('sales', biz.ownerUid, from),
        since('shifts', biz.ownerUid, from),
        listTeam(biz.ownerUid).catch(() => []),
      ]);
      if (!active) return;
      const rateMap = {};
      for (const m of team || []) {
        if (m.uid) rateMap[m.uid] = m.commissionRate || 0;
      }
      setSaleNames(Object.fromEntries(sales.filter((s) => s.cashierName).map((s) => [s.cashierUid, s.cashierName])));
      const filteredSales =
        biz.role === 'branch_manager'
          ? sales.filter((s) => (s.branchId || 'main') === biz.branchId)
          : sales;
      const filteredShifts =
        biz.role === 'branch_manager'
          ? shifts.filter((s) => (s.branchId || 'main') === biz.branchId)
          : shifts;
      setRows(earnings(filteredSales, filteredShifts, rateMap));
    })();
    return () => {
      active = false;
    };
  }, [biz.ownerUid, biz.branchId, biz.role]);

  const nameOf = (id, i) => names[id] || saleNames[id] || (id === 'unassigned' ? 'Not recorded' : `Staff member ${i + 1}`);

  return (
    <section className="space-y-2 rounded-2xl border border-orange-100 bg-white p-4">
      <h2 className="font-bold">Today’s staff summary</h2>
      {rows.length === 0 ? <p className="text-xs text-gray-500">No sales or closed shifts yet today.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="text-xs text-gray-500">
              <tr>
                <th className="py-2 pr-3">Staff</th>
                {['Sales', 'Commission', 'Tips', 'Payout', 'Cash difference'].map((h) => <th key={h} className="pl-3 text-right">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r, i) => (
                <tr key={r.id}>
                  <th scope="row" className="py-2 pr-3 font-bold">{nameOf(r.id, i)}</th>
                  <td className="pl-3 text-right">{money(r.sales)}</td>
                  <td className="pl-3 text-right">{money(r.commission)} <span className="text-xs text-gray-500">({r.rate}%)</span></td>
                  <td className="pl-3 text-right">{money(r.tips)}</td>
                  <td className="pl-3 text-right font-bold">{money(r.totalPayout)}</td>
                  <td className="pl-3 text-right"><Difference value={r.variances} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-gray-500">Payout is commission plus tips.</p>
    </section>
  );
}
