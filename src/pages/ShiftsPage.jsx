import { useEffect, useState } from 'react';
import { addDoc, collection, getDocs, orderBy, query, where } from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { useBusiness } from '../lib/business.js';
import { listTeam } from '../firebase/teamApi.js';
import { inputCls } from '../components/ui.jsx';
import { buildHandoverRecord, earnings, expectedCash } from '../features/shifts/shiftLogic.js';
import { canInBranch } from '../lib/branchPermissions.js';

const toMs = (v) =>
  typeof v === 'number' ? v : v?.toMillis ? v.toMillis() : v?.toDate ? v.toDate().getTime() : Date.parse(v || 0) || 0;

const since = async (name, uid, from) => {
  const snap = await getDocs(query(collection(db, name), where('uid', '==', uid)));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((row) => toMs(row.createdAt) >= from)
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

  const field = (k, label, text) => (
    <label className="text-sm font-bold">
      {label}
      <input
        inputMode={text ? 'text' : 'numeric'}
        value={form[k]}
        className={inputCls}
        onChange={(e) =>
          setForm({ ...form, [k]: text ? e.target.value : e.target.value.replace(/\D/g, '') })
        }
      />
    </label>
  );

  async function close() {
    if (form.counted === '') return setMsg('Count the drawer and enter the amount');
    const saleQueue = JSON.parse(localStorage.getItem('radi.saleQueue') || '[]');
    if (!navigator.onLine || saleQueue.length) {
      return setMsg('Connect to the internet and let all sales sync first (open POS), then close the shift.');
    }
    setBusy(true);
    setMsg('');
    try {
      const mine = (x) => (x.cashierUid || x.staffUid) === biz.uid && (x.branchId || 'main') === biz.branchId;
      const prev = (
        await getDocs(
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
        since('bookings', biz.ownerUid, from),
      ]);

      const mySales = sales.filter(mine);
      const myPayments = payments.filter(mine);
      const myDeposits = bookings
        .filter((b) => (b.branchId || 'main') === biz.branchId && (b.depositPaid || 0) > 0)
        .map((b) => ({ amount: b.depositPaid, method: b.depositMethod || 'cash' }));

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

      await addDoc(collection(db, 'shifts'), record);
      setMsg(
        `Shift closed. Expected ${money(expected)}, counted ${money(record.counted)}, variance ${money(record.variance)}.`
      );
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
      <button type="button" disabled={busy} onClick={close} className="rounded-xl bg-radi-orange px-4 py-2 text-sm font-bold text-white">
        {busy ? 'Closing…' : 'Close shift'}
      </button>
      {msg && <p className="text-sm font-bold text-gray-800">{msg}</p>}
    </section>
  );
}

function Earnings({ biz }) {
  const [rows, setRows] = useState([]);
  const [rates, setRates] = useState({});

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
      setRates(rateMap);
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

  return (
    <section className="space-y-2 rounded-2xl border border-orange-100 bg-white p-4">
      <h2 className="font-bold">Commissions, Tips & Variances</h2>
      <div className="space-y-2 text-sm">
        {rows.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-orange-50/50 px-3 py-2">
            <b>{r.id}</b>
            <span>Sales: {money(r.sales)}</span>
            <span>Rate: {rates[r.id] || 0}%</span>
            <span>Commission: {money(r.commission)}</span>
            <span>Tips: {money(r.tips)}</span>
            <span>Variance: {money(r.variances)}</span>
            <b>Payout: {money(r.totalPayout)}</b>
          </div>
        ))}
        {rows.length === 0 && <p className="text-xs text-gray-500">No shift earnings recorded yet today.</p>}
      </div>
    </section>
  );
}
