import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, onSnapshot, query, setDoc, where } from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { useBusiness } from '../lib/business.js';
import { btn, inputCls } from '../components/ui.jsx';
import {
  BOOKING_MODES,
  NEXT,
  buildKitchenTickets,
  clash,
  folioSummary,
  overlay,
  queueOf,
} from '../features/bookings/bookingLogic.js';
import { canInBranch } from '../lib/branchPermissions.js';

const read = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k) || '[]');
  } catch {
    return [];
  }
};
const today = () => new Date().toLocaleDateString('en-CA');
const money = (n) => `UGX ${Number(n || 0).toLocaleString()}`;

const BLANK = {
  name: '',
  phone: '',
  resource: '',
  time: '',
  minutes: 60,
  mode: 'general',
  total: 0,
  depositPaid: 0,
  depositMethod: 'cash',
  note: '',
  insurer: '',
  policyNo: '',
  claimStatus: 'none',
  station: 'hot_line',
  kitchenStatus: 'queued',
};

export default function BookingsPage() {
  const biz = useBusiness();
  if (biz.loading || !biz.ownerUid) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  return <Board key={`${biz.ownerUid}_${biz.branchId}`} biz={biz} />;
}

function Board({ biz }) {
  const { ownerUid, branchId, role, uid } = biz;
  const [date, setDate] = useState(today);
  const [modeFilter, setModeFilter] = useState('all');
  const QKEY = `radi.bookingQueue.${ownerUid}.${branchId}`;
  const CKEY = `radi.bookings.${ownerUid}.${branchId}.${date}`;
  const [saved, setSaved] = useState([]);
  const [pending, setPending] = useState(() => read(QKEY));
  const [form, setForm] = useState(BLANK);
  const [chargeInput, setChargeInput] = useState({});
  const [error, setError] = useState('');
  const busy = useRef(false);

  const canDeposits = canInBranch({
    role,
    bizCan: biz.can,
    permission: 'manage_deposits',
    targetBranchId: branchId,
    assignedBranchId: biz.branchId,
    isOwner: role === 'owner',
  });
  const canKitchen = canInBranch({
    role,
    bizCan: biz.can,
    permission: 'manage_kitchen',
    targetBranchId: branchId,
    assignedBranchId: biz.branchId,
    isOwner: role === 'owner',
  });
  const canClaims = canInBranch({
    role,
    bizCan: biz.can,
    permission: 'manage_clinic_claims',
    targetBranchId: branchId,
    assignedBranchId: biz.branchId,
    isOwner: role === 'owner',
  });

  useEffect(() => {
    setSaved(read(CKEY));
    return onSnapshot(
      query(
        collection(db, 'bookings'),
        where('uid', '==', ownerUid),
        where('branchId', '==', branchId),
        where('date', '==', date)
      ),
      { includeMetadataChanges: true },
      (s) => {
        if (s.metadata.fromCache && s.empty) return;
        const list = s.docs.map((d) => d.data());
        setSaved(list);
        localStorage.setItem(CKEY, JSON.stringify(list));
      },
      (e) => setError(`Could not load bookings: ${e.message}`)
    );
  }, [ownerUid, branchId, date, CKEY]);

  const flush = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const tried = new Set();
    let item;
    while (navigator.onLine && (item = read(QKEY).find((x) => !tried.has(x.rev)))) {
      tried.add(item.rev);
      const { rev, ...record } = item;
      try {
        await setDoc(doc(db, 'bookings', record.id), record, { merge: true });
        const rest = read(QKEY).filter((x) => x.rev !== rev);
        localStorage.setItem(QKEY, JSON.stringify(rest));
        setPending(rest);
      } catch (e) {
        setError(`Not synced yet: ${e.message}`);
      }
    }
    busy.current = false;
  }, [QKEY]);

  useEffect(() => {
    flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [flush]);

  const rows = useMemo(() => {
    const merged = overlay(saved, pending);
    return modeFilter === 'all' ? merged : merged.filter((b) => (b.mode || 'general') === modeFilter);
  }, [saved, pending, modeFilter]);

  const waitingQueue = useMemo(() => queueOf(rows), [rows]);
  const kitchenTickets = useMemo(() => buildKitchenTickets(rows, branchId), [rows, branchId]);

  const enqueue = (record) => {
    const rev = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const next = [...read(QKEY).filter((x) => x.id !== record.id), { ...record, rev }];
    localStorage.setItem(QKEY, JSON.stringify(next));
    setPending(next);
    flush();
  };

  const createBooking = (e) => {
    e.preventDefault();
    setError('');
    if (!form.name.trim()) return setError('Enter guest or client name');
    const draft = {
      id: `bk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      uid: ownerUid,
      branchId,
      createdBy: uid,
      date,
      status: 'booked',
      createdAt: Date.now(),
      name: form.name.trim(),
      phone: form.phone.trim(),
      resource: form.resource.trim(),
      time: form.time,
      minutes: Number(form.minutes) || 60,
      mode: form.mode,
      total: Number(form.total) || 0,
      depositPaid: canDeposits ? Number(form.depositPaid) || 0 : 0,
      depositMethod: form.depositMethod,
      folioCharges: [],
      note: form.note.trim(),
      insurance: {
        insurer: form.insurer.trim(),
        policyNo: form.policyNo.trim(),
        status: form.claimStatus,
      },
      station: form.station,
      kitchenStatus: form.mode === 'restaurant' ? 'queued' : 'served',
    };
    if (clash(rows, draft)) return setError(`Resource "${draft.resource}" is already booked for that slot.`);
    enqueue(draft);
    setForm(BLANK);
  };

  const advance = (booking) => {
    const step = NEXT[booking.status];
    if (!step) return;
    const [nextStatus] = step;
    enqueue({
      ...booking,
      status: nextStatus,
      arrivedAt: nextStatus === 'waiting' ? Date.now() : booking.arrivedAt,
      updatedAt: Date.now(),
    });
  };

  const addDeposit = (booking, amount) => {
    if (!canDeposits) return setError('Your role cannot record deposits.');
    const add = Math.max(0, Number(amount) || 0);
    if (!add) return;
    const depId = `dep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const existingDeposits = Array.isArray(booking.depositLedger) ? booking.depositLedger : [];
    const nextDeposits = [...existingDeposits, { id: depId, amount: add, method: booking.depositMethod || 'cash', at: Date.now() }];
    const totalDeposits = nextDeposits.reduce((s, d) => s + (Number(d.amount) || 0), 0);
    enqueue({
      ...booking,
      depositLedger: nextDeposits,
      depositPaid: totalDeposits,
      updatedAt: Date.now(),
    });
  };

  const addFolioCharge = (booking) => {
    const draft = chargeInput[booking.id] || { label: '', amount: '' };
    const amt = Number(draft.amount) || 0;
    if (!draft.label.trim() || !amt) return;
    const charges = [...(booking.folioCharges || []), { id: `chg_${Date.now()}`, label: draft.label.trim(), amount: amt }];
    enqueue({ ...booking, folioCharges: charges, updatedAt: Date.now() });
    setChargeInput((prev) => ({ ...prev, [booking.id]: { label: '', amount: '' } }));
  };

  const setKitchenStatus = (booking, kitchenStatus) => {
    if (!canKitchen) return setError('Your role cannot route kitchen tickets.');
    enqueue({ ...booking, kitchenStatus, updatedAt: Date.now() });
  };

  const setClaimStatus = (booking, status) => {
    if (!canClaims) return setError('Your role cannot update clinic insurance claims.');
    enqueue({
      ...booking,
      insurance: { ...(booking.insurance || {}), status },
      updatedAt: Date.now(),
    });
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-black">Bookings & Folios</h1>
        <div className="flex items-center gap-2">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          <select value={modeFilter} onChange={(e) => setModeFilter(e.target.value)} className={inputCls}>
            <option value="all">All modes</option>
            {BOOKING_MODES.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p>}
      {pending.length > 0 && (
        <p className="rounded-xl bg-amber-50 p-2 text-xs font-bold text-amber-800">
          {pending.length} change(s) queued offline — will sync automatically.
        </p>
      )}

      <form onSubmit={createBooking} className="grid gap-2 rounded-2xl border border-orange-100 bg-white p-3 md:grid-cols-4">
        <input placeholder="Guest / client name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} />
        <input placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputCls} />
        <input placeholder="Room / table / stylist" value={form.resource} onChange={(e) => setForm({ ...form, resource: e.target.value })} className={inputCls} />
        <input type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} className={inputCls} />
        <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} className={inputCls}>
          {BOOKING_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <input type="number" placeholder="Base total (UGX)" value={form.total || ''} onChange={(e) => setForm({ ...form, total: e.target.value })} className={inputCls} />
        <input type="number" placeholder="Deposit paid (UGX)" disabled={!canDeposits} value={form.depositPaid || ''} onChange={(e) => setForm({ ...form, depositPaid: e.target.value })} className={inputCls} />
        <input placeholder="Salon / care notes" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={inputCls} />

        {form.mode === 'clinic' && (
          <>
            <input placeholder="Insurer" value={form.insurer} onChange={(e) => setForm({ ...form, insurer: e.target.value })} className={inputCls} />
            <input placeholder="Policy #" value={form.policyNo} onChange={(e) => setForm({ ...form, policyNo: e.target.value })} className={inputCls} />
            <select value={form.claimStatus} onChange={(e) => setForm({ ...form, claimStatus: e.target.value })} className={inputCls}>
              <option value="none">Self-pay</option>
              <option value="pending">Claim pending</option>
              <option value="approved">Claim approved</option>
              <option value="rejected">Claim rejected</option>
            </select>
          </>
        )}
        {form.mode === 'restaurant' && (
          <select value={form.station} onChange={(e) => setForm({ ...form, station: e.target.value })} className={inputCls}>
            <option value="hot_line">Hot line</option>
            <option value="grill">Grill</option>
            <option value="cold_prep">Cold prep</option>
            <option value="bar">Bar</option>
          </select>
        )}
        <button type="submit" className={btn}>Add booking</button>
      </form>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-2 rounded-2xl border border-orange-100 bg-white p-3">
          <h2 className="font-bold">Waiting Queue ({waitingQueue.length})</h2>
          {waitingQueue.map((b, idx) => (
            <div key={b.id} className="flex items-center justify-between rounded-xl bg-orange-50/60 px-3 py-2 text-sm">
              <span>#{idx + 1} <b>{b.name}</b> {b.resource ? `· ${b.resource}` : ''}</span>
              {NEXT[b.status] && (
                <button type="button" onClick={() => advance(b)} className={btn}>{NEXT[b.status][1]}</button>
              )}
            </div>
          ))}
        </section>

        <section className="space-y-2 rounded-2xl border border-orange-100 bg-white p-3">
          <h2 className="font-bold">Kitchen Routing ({kitchenTickets.length})</h2>
          {kitchenTickets.map((t) => (
            <div key={t.id} className="flex items-center justify-between rounded-xl bg-gray-50 px-3 py-2 text-sm">
              <span><b>{t.tableOrRef}</b> · {t.station} · <i>{t.status}</i></span>
              {canKitchen && (
                <div className="flex gap-1">
                  <button type="button" onClick={() => { const target = rows.find((r) => r.id === t.id); if (target) setKitchenStatus(target, 'prepping'); }} className="rounded-lg bg-amber-100 px-2 py-1 text-xs font-bold">Prep</button>
                  <button type="button" onClick={() => { const target = rows.find((r) => r.id === t.id); if (target) setKitchenStatus(target, 'served'); }} className="rounded-lg bg-emerald-100 px-2 py-1 text-xs font-bold">Served</button>
                </div>
              )}
            </div>
          ))}
        </section>
      </div>

      <div className="space-y-2">
        {rows.map((b) => {
          const folio = folioSummary(b);
          const chg = chargeInput[b.id] || { label: '', amount: '' };
          return (
            <div key={b.id} className="space-y-2 rounded-2xl border border-orange-100 bg-white p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <b>{b.name}</b> <span className="text-xs text-gray-500">({b.mode || 'general'} · {b.status})</span>
                  {b.resource && <span className="ml-2 text-xs font-bold text-radi-orange">{b.resource}</span>}
                  {b.note && <p className="text-xs text-gray-600">Notes: {b.note}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold">
                    Folio: {money(folio.gross)} · Deposit: {money(folio.depositPaid)} · Bal: {money(folio.balance)}
                  </span>
                  {NEXT[b.status] && (
                    <button type="button" onClick={() => advance(b)} className={btn}>{NEXT[b.status][1]}</button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {canDeposits && (
                  <button type="button" onClick={() => addDeposit(b, 50000)} className="rounded-lg bg-orange-100 px-2 py-1 font-bold">
                    +50k deposit
                  </button>
                )}
                <input
                  placeholder="Folio charge"
                  value={chg.label}
                  onChange={(e) => setChargeInput((p) => ({ ...p, [b.id]: { ...chg, label: e.target.value } }))}
                  className="rounded-lg border px-2 py-1"
                />
                <input
                  type="number"
                  placeholder="UGX"
                  value={chg.amount}
                  onChange={(e) => setChargeInput((p) => ({ ...p, [b.id]: { ...chg, amount: e.target.value } }))}
                  className="w-24 rounded-lg border px-2 py-1"
                />
                <button type="button" onClick={() => addFolioCharge(b)} className="rounded-lg bg-gray-900 px-2 py-1 font-bold text-white">
                  Add charge
                </button>
                {(b.mode === 'clinic' || b.insurance?.insurer) && (
                  <span className="ml-auto flex items-center gap-1">
                    <span>Claim: {b.insurance?.insurer || 'Insurer'} ({b.insurance?.status || 'none'})</span>
                    {canClaims && (
                      <button type="button" onClick={() => setClaimStatus(b, 'approved')} className="rounded bg-emerald-100 px-1.5 py-0.5 font-bold">
                        Approve
                      </button>
                    )}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
