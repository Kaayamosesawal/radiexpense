import { saleQueueKey } from '../lib/workspace.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { collection, doc, onSnapshot, query, setDoc, where } from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { useBusiness } from '../lib/business.js';
import { Alert, Chip, Field, btn, inputCls } from '../components/ui.jsx';
import { useLive, ugx } from '../hooks/useLive.js';
import { capacityOf, holdsStock, onHandByProduct } from '../lib/intelligence.js';
import {
  NEXT,
  addDays,
  bookingAlerts,
  buildKitchenTickets,
  clash,
  folioSummary,
  freeResources,
  onDate,
  overlay,
  queueOf,
  resourcesOf,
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
const newId = (p) => `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const METHODS = [['cash', 'Cash'], ['mtn_momo', 'MTN MoMo'], ['airtel_money', 'Airtel Money'], ['card', 'Card'], ['bank', 'Bank']];

const BLANK = { name: '', phone: '', resource: '', time: '', minutes: 60, nights: 1, productId: '', deposit: '', depositMethod: 'cash', note: '', insurer: '', policyNo: '', claimStatus: 'none', station: 'hot_line' };

export default function BookingsPage() {
  const biz = useBusiness();
  const [mode, setMode] = useState('');
  if (biz.loading || !biz.ownerUid) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (!biz.type.booking) return <p className="p-6 font-bold">Bookings are for service businesses.</p>;
  const list = biz.type.bookings;
  const cfg = list.find((c) => c.mode === mode) || list[0];
  return (
    <>
      {list.length > 1 && <div className="flex flex-wrap gap-2 px-4 pt-4">{list.map((c) => (
        <button key={c.mode} type="button" aria-pressed={c === cfg} onClick={() => setMode(c.mode)} className={`rounded-full px-3 py-1.5 text-xs font-black ${c === cfg ? 'bg-radi-orange text-white' : 'bg-white text-gray-600 shadow-premium'}`}>{c.title}</button>))}</div>}
      <Board key={`${biz.ownerUid}_${biz.branchId}_${cfg.mode}`} biz={biz} cfg={cfg} />
    </>);
}

function Board({ biz, cfg }) {
  const { ownerUid, branchId, role, uid } = biz;
  const navigate = useNavigate();
  const [date, setDate] = useState(today);
  const QKEY = `radi.bookingQueue.${ownerUid}.${branchId}`;
  const CKEY = `radi.bookings.${ownerUid}.${branchId}`;
  const [saved, setSaved] = useState(() => read(CKEY));
  const [pending, setPending] = useState(() => read(QKEY));
  const [form, setForm] = useState(BLANK);
  const [charge, setCharge] = useState({});
  const [dep, setDep] = useState({});
  const [error, setError] = useState('');
  const busy = useRef(false);

  const products = useLive(() => query(collection(db, 'products'), where('uid', '==', ownerUid)), [ownerUid]);
  const stock = useLive(() => query(collection(db, 'stock'), where('uid', '==', ownerUid)), [ownerUid]);
  const services = products.items.filter((p) => p.isService).sort((a, b) => a.name.localeCompare(b.name));
  const onHand = useMemo(() => onHandByProduct(stock.items, branchId), [stock.items, branchId]);

  const allowed = (permission) => canInBranch({ role, bizCan: biz.can, permission, targetBranchId: branchId, assignedBranchId: branchId, isOwner: role === 'owner' });
  const canDeposits = allowed('manage_deposits') || biz.can('sell');
  const canKitchen = allowed('manage_kitchen') || biz.can('sell');
  const canClaims = allowed('manage_clinic_claims');

  // All of this branch's bookings: stays span several days, and repeat-client reminders need history.
  useEffect(() => onSnapshot(
    query(collection(db, 'bookings'), where('uid', '==', ownerUid), where('branchId', '==', branchId)),
    { includeMetadataChanges: true },
    (s) => {
      if (s.metadata.fromCache && s.empty) return;
      const list = s.docs.map((d) => d.data());
      setSaved(list);
      try { localStorage.setItem(CKEY, JSON.stringify(list.slice(-500))); } catch { /* storage full */ }
    },
    (e) => setError(`Could not load bookings: ${e.message}`)
  ), [ownerUid, branchId, CKEY]);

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

  // Each tab shows its own bookings. One saved under a type no longer ticked falls into the first tab.
  const all = useMemo(() => {
    const modes = biz.type.bookings.map((c) => c.mode);
    return overlay(saved, pending).filter((b) => (modes.includes(b.mode) ? b.mode : modes[0]) === cfg.mode);
  }, [saved, pending, cfg.mode, biz.type]);
  const rows = useMemo(() => onDate(all, date), [all, date]);
  const waiting = useMemo(() => queueOf(rows), [rows]);
  const tickets = useMemo(() => (cfg.kitchen ? buildKitchenTickets(rows, branchId) : []), [rows, branchId, cfg.kitchen]);
  const now = new Date();
  const alerts = bookingAlerts(all, { today: today(), nowMinutes: now.getHours() * 60 + now.getMinutes(), rebook: cfg.rebook });
  // Sales made from a booking but still waiting to sync: don't let them be billed twice.
  const billing = new Set(read(saleQueueKey(ownerUid)).map((s) => s.bookingId).filter(Boolean));

  const service = services.find((p) => p.id === form.productId);
  const nights = cfg.nights ? Math.min(Math.max(Math.round(Number(form.nights) || 1), 1), 90) : 0;
  const minutes = Number(service?.minutes) || Number(form.minutes) || 60;
  const quote = (service?.price || 0) * (nights || 1);
  const draftSlot = { id: '', date, time: form.time, minutes, ...(nights && { nights }) };
  const free = cfg.nights || form.time ? freeResources(all, draftSlot) : [];
  const clients = [...new Map(all.map((b) => [b.name.toLowerCase(), b])).values()];
  const lowService = service && capacityOf(service, onHand) === 0;

  const enqueue = (record) => {
    const rev = newId('rev');
    const next = [...read(QKEY).filter((x) => x.id !== record.id), { ...record, rev }];
    localStorage.setItem(QKEY, JSON.stringify(next));
    setPending(next);
    flush();
  };
  const update = (b, patch) => enqueue({ ...b, ...patch, updatedAt: Date.now() });

  const createBooking = (e) => {
    e.preventDefault();
    setError('');
    if (!form.name.trim()) return setError('Enter guest or client name');
    if (cfg.needsService && !service) return setError(`Choose a ${cfg.service.toLowerCase()} (add it under Services first).`);
    if (cfg.nights && !form.resource.trim()) return setError(`Enter the ${cfg.resource.toLowerCase()}.`);
    const paid = canDeposits ? Math.max(0, Math.round(Number(form.deposit) || 0)) : 0;
    const at = Date.now();
    const draft = {
      id: newId('bk'),
      uid: ownerUid,
      branchId,
      createdBy: uid,
      date,
      status: 'booked',
      createdAt: at,
      name: form.name.trim(),
      phone: form.phone.trim(),
      resource: form.resource.trim(),
      time: form.time,
      minutes,
      ...(nights && { nights }),
      mode: cfg.mode,
      productId: service?.id || '',
      serviceName: service?.name || '',
      total: quote,
      depositPaid: paid,
      depositMethod: form.depositMethod,
      depositLedger: paid ? [{ id: newId('dep'), amount: paid, method: form.depositMethod, at, by: uid }] : [],
      folioCharges: [],
      note: form.note.trim(),
      ...(cfg.claims && { insurance: { insurer: form.insurer.trim(), policyNo: form.policyNo.trim(), status: form.claimStatus } }),
      ...(cfg.kitchen && { station: form.station, kitchenStatus: 'queued' }),
    };
    const taken = clash(all, draft);
    if (taken) return setError(`${draft.resource} is already booked for ${taken.name}.`);
    enqueue(draft);
    setForm(BLANK);
  };

  const addDeposit = (b) => {
    const amount = Math.max(0, Math.round(Number(dep[b.id]?.amount) || 0));
    if (!amount) return;
    const method = dep[b.id]?.method || 'cash';
    const old = b.depositLedger?.length ? b.depositLedger : b.depositPaid ? [{ id: 'first', amount: b.depositPaid, method: b.depositMethod || 'cash', at: b.createdAt, by: b.createdBy }] : [];
    const depositLedger = [...old, { id: newId('dep'), amount, method, at: Date.now(), by: uid }];
    update(b, { depositLedger, depositPaid: depositLedger.reduce((s, d) => s + d.amount, 0) });
    setDep((p) => ({ ...p, [b.id]: undefined }));
  };

  const addCharge = (b) => {
    const p = products.items.find((x) => x.id === charge[b.id]?.productId);
    const qty = Math.max(1, Math.round(Number(charge[b.id]?.qty) || 1));
    if (!p) return;
    update(b, { folioCharges: [...(b.folioCharges || []), { id: newId('chg'), productId: p.id, qty, label: p.name, amount: p.price * qty }], ...(cfg.kitchen && { kitchenStatus: 'queued' }) });
    setCharge((c) => ({ ...c, [b.id]: undefined }));
  };
  const removeCharge = (b, id) => update(b, { folioCharges: b.folioCharges.filter((c) => c.id !== id) });
  const cancel = (b) => {
    if (window.confirm(`Cancel ${b.name}’s booking?${b.depositPaid ? ` Settle the ${ugx(b.depositPaid)} deposit with them.` : ''}`)) update(b, { status: 'cancelled' });
  };

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const pickName = (e) => {
    const name = e.target.value, seen = clients.find((c) => c.name.toLowerCase() === name.toLowerCase());
    setForm({ ...form, name, phone: form.phone || seen?.phone || '' });
  };
  const card = 'rounded-3xl bg-white p-4 shadow-premium';
  const names = (list) => list.slice(0, 4).map((b) => b.name).join(', ') + (list.length > 4 ? ` +${list.length - 4}` : '');

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-black">{cfg.title}</h1>
        <input aria-label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value || today())} className={`${inputCls} !w-auto`} />
      </div>

      <Alert>{error || products.error}</Alert>
      {pending.length > 0 && <p className="rounded-2xl bg-amber-50 p-2 text-xs font-bold text-amber-800">{pending.length} change(s) queued offline. They sync automatically.</p>}

      {alerts.late.length + alerts.overstay.length + alerts.unbilled.length + alerts.due.length > 0 && (
        <div className={`${card} space-y-1 text-sm`}>
          <h2 className="font-black">💡 Needs attention</h2>
          {alerts.overstay.length > 0 && <p><b>Due to check out:</b> {names(alerts.overstay)}</p>}
          {alerts.late.length > 0 && <p><b>Running late:</b> {names(alerts.late)}</p>}
          {alerts.unbilled.length > 0 && <p><b>Finished but not billed:</b> {alerts.unbilled.slice(0, 4).map((b) => <button key={b.id} type="button" className="mr-2 underline" onClick={() => setDate(b.date)}>{b.name}</button>)}</p>}
          {alerts.due.length > 0 && <p><b>Due for another visit:</b> {alerts.due.slice(0, 4).map((c) => `${c.name}${c.phone ? ` (${c.phone})` : ''}`).join(', ')}</p>}
        </div>)}

      {!products.loading && cfg.needsService && !services.length && (
        <Link to="/inventory" className="block rounded-3xl border-2 border-dashed border-orange-300 p-4 text-center text-sm font-black text-radi-orange">First add your {cfg.nights ? 'room types and rates' : 'services and prices'} under Services →</Link>)}

      <form onSubmit={createBooking} className={`grid gap-3 ${card} sm:grid-cols-3`}>
        <Field label={cfg.nights ? 'Guest name' : 'Client name'} required><input list="bk-clients" value={form.name} onChange={pickName} className={inputCls} /></Field>
        <datalist id="bk-clients">{clients.map((c) => <option key={c.name} value={c.name} />)}</datalist>
        <Field label="Phone"><input type="tel" value={form.phone} onChange={set('phone')} className={inputCls} /></Field>
        <Field label={cfg.service} required={cfg.needsService}>
          <select value={form.productId} onChange={set('productId')} className={inputCls}><option value="">Choose…</option>
            {services.map((p) => <option key={p.id} value={p.id}>{p.name} · {ugx(p.price)}</option>)}</select></Field>
        <Field label={cfg.resource} required={cfg.nights}><input list="bk-res" value={form.resource} onChange={set('resource')} className={inputCls} /></Field>
        <datalist id="bk-res">{resourcesOf(all).map((r) => <option key={r} value={r} />)}</datalist>
        {cfg.nights ? <Field label="Nights"><input type="number" min="1" max="90" value={form.nights} onChange={set('nights')} className={inputCls} /></Field>
          : <Field label="Time"><input type="time" value={form.time} onChange={set('time')} className={inputCls} /></Field>}
        <Field label="Deposit (UGX)"><div className="flex gap-2"><input type="number" min="0" disabled={!canDeposits} value={form.deposit} onChange={set('deposit')} className={inputCls} />
          <select aria-label="Deposit method" value={form.depositMethod} onChange={set('depositMethod')} className={`${inputCls} !w-auto`}>{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div></Field>
        {cfg.claims && (<>
          <Field label="Insurer"><input value={form.insurer} onChange={set('insurer')} className={inputCls} /></Field>
          <Field label="Policy #"><input value={form.policyNo} onChange={set('policyNo')} className={inputCls} /></Field>
          <Field label="Claim"><select value={form.claimStatus} onChange={set('claimStatus')} className={inputCls}>
            <option value="none">Self-pay</option><option value="pending">Claim pending</option><option value="approved">Claim approved</option><option value="rejected">Claim rejected</option></select></Field>
        </>)}
        {cfg.kitchen && <Field label="Kitchen station"><select value={form.station} onChange={set('station')} className={inputCls}>
          <option value="hot_line">Hot line</option><option value="grill">Grill</option><option value="cold_prep">Cold prep</option><option value="bar">Bar</option></select></Field>}
        <Field label="Notes" className="sm:col-span-3"><input value={form.note} onChange={set('note')} className={inputCls} /></Field>
        <div className="flex flex-wrap items-center gap-2 text-sm sm:col-span-3">
          {service && <b>Total {ugx(quote)}{nights > 1 ? ` (${nights} nights, out ${addDays(date, nights)})` : ''}</b>}
          {free.length > 0 && <span className="flex flex-wrap items-center gap-1 text-xs text-gray-500">Free: {free.slice(0, 12).map((r) => <button key={r} type="button" onClick={() => setForm({ ...form, resource: r })} className="rounded-full bg-green-100 px-2 py-1 font-bold text-green-700">{r}</button>)}</span>}
          {lowService && <span className="text-xs font-bold text-red-600">A supply for this service has run out.</span>}
          <button type="submit" className={`${btn.primary} ml-auto`}>Add booking</button>
        </div>
      </form>

      <div className="grid gap-4 md:grid-cols-2">
        <section className={`space-y-2 ${card}`}>
          <h2 className="font-black">Waiting ({waiting.length})</h2>
          {waiting.map((b, idx) => (
            <div key={b.id} className="flex items-center justify-between rounded-xl bg-orange-50 px-3 py-2 text-sm">
              <span>#{idx + 1} <b>{b.name}</b> {b.resource ? `· ${b.resource}` : ''}</span>
              <button type="button" onClick={() => update(b, { status: NEXT[b.status][0] })} className={btn.outline}>{NEXT[b.status][1]}</button>
            </div>))}
          {!waiting.length && <p className="text-sm text-gray-500">No one is waiting.</p>}
        </section>
        {cfg.kitchen ? (
          <section className={`space-y-2 ${card}`}>
            <h2 className="font-black">Kitchen orders ({tickets.length})</h2>
            {tickets.map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-2 rounded-xl bg-gray-50 px-3 py-2 text-sm">
                <span><b>{t.tableOrRef}</b> · {t.station} · <i>{t.status}</i><span className="block text-xs text-gray-600">{t.items.map((i) => `${i.qty} × ${i.name}`).join(', ')}</span></span>
                {canKitchen && <span className="flex gap-1">
                  <button type="button" onClick={() => update(rows.find((r) => r.id === t.id), { kitchenStatus: 'prepping' })} className="rounded-lg bg-amber-100 px-2 py-1 text-xs font-bold">Prep</button>
                  <button type="button" onClick={() => update(rows.find((r) => r.id === t.id), { kitchenStatus: 'served' })} className="rounded-lg bg-emerald-100 px-2 py-1 text-xs font-bold">Served</button></span>}
              </div>))}
          </section>
        ) : (
          <section className={`space-y-2 ${card}`}>
            <h2 className="font-black">{cfg.nights ? 'Rooms' : cfg.resource} on {date}</h2>
            <div className="flex flex-wrap gap-2">{resourcesOf(all).map((r) => {
              const used = rows.filter((b) => b.status !== 'cancelled' && !b.checkedOut && String(b.resource).toLowerCase() === r.toLowerCase());
              return <Chip key={r} tone={used.length ? 'orange' : 'green'}>{r}: {used.length ? (cfg.nights ? used[0].name : `${used.length} booked`) : 'free'}</Chip>;
            })}</div>
            {!resourcesOf(all).length && <p className="text-sm text-gray-500">These appear after your first booking.</p>}
          </section>)}
      </div>

      <div className="space-y-2">
        {!rows.length && <p className={`${card} text-center text-sm text-gray-500`}>No bookings on this date.</p>}
        {rows.map((b) => {
          const folio = folioSummary(b);
          const chg = charge[b.id] || { productId: '', qty: 1 };
          const d = dep[b.id] || { amount: '', method: 'cash' };
          const billed = b.saleId || billing.has(b.id);
          const live = b.status !== 'cancelled' && !billed;
          return (
            <div key={b.id} className={`space-y-2 text-sm ${card}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <b>{b.name}</b> <span className="text-xs text-gray-500">{[b.time, b.serviceName, b.nights && `${b.nights} night(s) from ${b.date}`].filter(Boolean).join(' · ')}</span>
                  {b.resource && <span className="ml-2 text-xs font-bold text-radi-orange">{b.resource}</span>}
                  {b.note && <p className="text-xs text-gray-600">Notes: {b.note}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Chip tone={billed ? 'green' : b.status === 'cancelled' ? 'red' : 'gray'}>{billed ? (b.saleId ? 'billed' : 'billing, waiting to sync') : b.status}</Chip>
                  <span className="text-xs font-bold">{ugx(folio.gross)} · paid {ugx(folio.depositPaid)}{!billed && ` · due ${ugx(folio.balance)}`}</span>
                  {b.status !== 'cancelled' && NEXT[b.status] && <button type="button" onClick={() => update(b, { status: NEXT[b.status][0], ...(NEXT[b.status][0] === 'waiting' && { arrivedAt: Date.now() }) })} className={btn.outline}>{NEXT[b.status][1]}</button>}
                  {live && biz.can('sell') && folio.gross > 0 && <button type="button" disabled={pending.some((x) => x.id === b.id) && navigator.onLine} onClick={() => navigate('/pos', { state: { booking: b } })} className={btn.primary}>{b.nights ? 'Check out & bill' : 'Bill'}</button>}
                </div>
              </div>
              {(b.folioCharges || []).length > 0 && <ul className="rounded-2xl bg-gray-50 p-2 text-xs">{b.folioCharges.map((c) => (
                <li key={c.id} className="flex justify-between gap-2"><span>{c.qty || 1} × {c.label}</span><span>{ugx(c.amount)}{live && <button type="button" aria-label={`Remove ${c.label}`} className="ml-2 font-black" onClick={() => removeCharge(b, c.id)}>×</button>}</span></li>))}</ul>}
              {live && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select aria-label={cfg.charge} value={chg.productId} onChange={(e) => setCharge((c) => ({ ...c, [b.id]: { ...chg, productId: e.target.value } }))} className="max-w-[12rem] rounded-lg border px-2 py-1">
                    <option value="">{cfg.charge}…</option>{products.items.map((p) => <option key={p.id} value={p.id}>{p.name} · {ugx(p.price)}{holdsStock(p) ? ` (${onHand.get(p.id) || 0} left)` : ''}</option>)}</select>
                  <input aria-label="Quantity" type="number" min="1" value={chg.qty} onChange={(e) => setCharge((c) => ({ ...c, [b.id]: { ...chg, qty: e.target.value } }))} className="w-16 rounded-lg border px-2 py-1" />
                  <button type="button" onClick={() => addCharge(b)} className="rounded-lg bg-gray-900 px-2 py-1 font-bold text-white">Add</button>
                  {canDeposits && (<>
                    <input aria-label="Deposit amount" type="number" min="0" placeholder="Deposit" value={d.amount} onChange={(e) => setDep((p) => ({ ...p, [b.id]: { ...d, amount: e.target.value } }))} className="ml-2 w-24 rounded-lg border px-2 py-1" />
                    <select aria-label="Method" value={d.method} onChange={(e) => setDep((p) => ({ ...p, [b.id]: { ...d, method: e.target.value } }))} className="rounded-lg border px-2 py-1">{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                    <button type="button" onClick={() => addDeposit(b)} className="rounded-lg bg-orange-100 px-2 py-1 font-bold">Take deposit</button>
                  </>)}
                  {b.status === 'booked' && <button type="button" onClick={() => cancel(b)} className="ml-auto font-bold text-red-600 underline">Cancel / no-show</button>}
                </div>)}
              {cfg.claims && b.insurance?.insurer && (
                <p className="flex items-center gap-2 text-xs">Claim: {b.insurance.insurer} ({b.insurance.status})
                  {canClaims && b.insurance.status !== 'approved' && <button type="button" onClick={() => update(b, { insurance: { ...b.insurance, status: 'approved' } })} className="rounded bg-emerald-100 px-1.5 py-0.5 font-bold">Approve</button>}</p>)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
