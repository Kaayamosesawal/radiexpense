import { collection, doc, query, setDoc, where } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '../../firebase/config.js';
import { listTeam } from '../../firebase/teamApi.js';
import { useLive } from '../../hooks/useLive.js';
import { requestTransfer } from '../../lib/store.js';
import { dispatchTransfer, receiveTransfer } from '../../lib/queued.js';
import { commit } from '../../lib/offline.js';
import { planOf, PLANS } from '../../../shared/plans.js';
import ExtraBranches from './ExtraBranches.jsx';
import { Alert, btn, inputCls } from '../../components/ui.jsx';

const card = 'space-y-3 rounded-3xl bg-white p-4 shadow-premium';
const placesOf = (biz) => [{ id: 'main', name: 'Head office' }, ...(biz.branches || [])];

/** Shows where you are working. Only the owner can switch. */
export function BranchPicker({ biz }) {
  if (!biz.branches?.length) return null;
  const pick = (e) => { try { localStorage.setItem(`radi.branch.${biz.uid}`, e.target.value); } catch { return; } window.location.reload(); };
  if (biz.role !== 'owner') return <p className="mb-2 text-sm font-bold">{placesOf(biz).find((b) => b.id === biz.branchId)?.name}</p>;
  return <select aria-label="Location" className={`${inputCls} mb-2 !w-auto`} value={biz.branchId} onChange={pick}>{placesOf(biz).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>;
}

export default function Branches({ biz }) {
  const o = biz.ownerUid, limit = PLANS[planOf(biz)].branches + (biz.extraBranches || 0), owner = biz.role === 'owner';
  const places = placesOf(biz), nameOf = (id) => places.find((b) => b.id === id)?.name || id;
  const products = useLive(() => o && query(collection(db, 'products'), where('uid', '==', o)), [o]);
  const transfers = useLive(() => o && query(collection(db, 'stockTransfers'), where('uid', '==', o)), [o]);
  const [team, setTeam] = useState([]); const [form, setForm] = useState({ name: '', location: '' });
  const [t, setT] = useState({ from: 'main', to: '', productId: '', qty: '' }); const [got, setGot] = useState({});
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => { if (owner && limit > 1) listTeam(o).then(setTeam).catch(() => setError('Could not load your team.')); }, [o, owner, limit]);
  if (limit < 2) return <p className={card}>Multiple locations are available on Gold (2) and Platinum (4).</p>;

  const run = async (work) => { setBusy(true); setError(''); try { await work(); } catch (e) { setError(e.message); } setBusy(false); };
  // Fixed ids (owner_1 to owner_3) are how the Firestore rules enforce the plan limit
  const slot = Array.from({ length: limit - 1 }, (_, i) => `${o}_${i + 1}`).find((id) => !biz.branches.some((x) => x.id === id));
  const add = () => form.name.trim() && slot && run(async () => { await commit(setDoc(doc(db, 'branches', slot), { uid: o, name: form.name.trim(), location: form.location.trim(), createdAt: Date.now() }), 'The new location'); setForm({ name: '', location: '' }); });
  const assign = (staffUid, branchId) => run(() => commit(setDoc(doc(db, 'branchStaff', staffUid), { uid: o, branchId }), 'The staff location'));
  const choose = (key, options, first) => <select aria-label={key} className={inputCls} value={t[key]} onChange={(e) => setT({ ...t, [key]: e.target.value })}>{first && <option value="">{first}</option>}{options.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>;

  return (
    <div className="space-y-3">
      <Alert>{error || transfers.error}</Alert>
      <div className={card}>
        <b>Locations: {places.length} of {limit}</b>
        {places.map((b) => <p key={b.id} className="text-sm">{b.name} <span className="text-gray-500">{b.location}</span></p>)}
        {owner && slot && <div className="grid gap-2 sm:grid-cols-3">
          <input className={inputCls} placeholder="Branch name or number" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className={inputCls} placeholder="Where it is" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
          <button type="button" className={btn.primary} disabled={busy} onClick={add}>Add location</button></div>}
      </div>
      {owner && <ExtraBranches biz={biz} />}
      {owner && team.length > 0 && places.length > 1 && <div className={card}><b>Who works where</b>
        {team.map((m) => <label key={m.uid} className="flex justify-between gap-2 text-sm">{m.fullName}
          <select className={`${inputCls} !w-auto`} disabled={busy} value={biz.assignments[m.uid] || 'main'} onChange={(e) => assign(m.uid, e.target.value)}>{places.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>)}
      </div>}
      {places.length > 1 && <div className={card}><b>Stock transfers</b>
        <div className="grid gap-2 sm:grid-cols-2">
          {choose('from', places)}{choose('to', places, 'Send to…')}
          {choose('productId', products.items.filter((p) => !p.isService && !p.components?.length), 'Item…')}
          <input className={inputCls} type="number" min="0" step="any" placeholder="Quantity" value={t.qty} onChange={(e) => setT({ ...t, qty: e.target.value })} />
          <button type="button" className={`${btn.primary} sm:col-span-2`} disabled={busy} onClick={() => run(async () => { await requestTransfer(biz, { ...t, qty: Number(t.qty), name: products.items.find((p) => p.id === t.productId)?.name || '' }); setT({ ...t, productId: '', qty: '' }); })}>Request transfer</button>
        </div>
        {[...transfers.items].sort((a, b) => b.createdAt - a.createdAt).map((x) => <div key={x.id} className="flex flex-wrap items-center gap-2 border-t pt-2 text-sm">
          <span className="flex-1">{x.qty} × {x.name}: {nameOf(x.from)} to {nameOf(x.to)} ({x.status.replace('_', ' ')}{x.receivedQty > 0 && `, ${x.receivedQty} received`})</span>
          {x.status === 'requested' && <button type="button" className={btn.outline} disabled={busy} onClick={() => run(() => dispatchTransfer(biz, x.id))}>Dispatch</button>}
          {x.status === 'in_transit' && <><input aria-label="Quantity received" type="number" className="w-20 rounded border p-1" value={got[x.id] ?? x.qty - x.receivedQty} onChange={(e) => setGot({ ...got, [x.id]: e.target.value })} />
            <button type="button" className={btn.outline} disabled={busy} onClick={() => run(async () => { await receiveTransfer(biz, x.id, Number(got[x.id] ?? x.qty - x.receivedQty)); setGot({}); })}>Receive</button></>}
        </div>)}
      </div>}
    </div>);
}
