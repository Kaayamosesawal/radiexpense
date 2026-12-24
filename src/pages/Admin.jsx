import { useEffect, useMemo, useState } from 'react';
import { collection, query, where } from 'firebase/firestore';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.jsx';
import { api } from '../lib/business.js';
import { db } from '../firebase/config.js';
import { useLive } from '../hooks/useLive.js';
import { printPdf } from '../lib/pdf.js';
import AdminNotify from '../features/announcements/AdminNotify.jsx';
import { METAL } from '../features/billing/Upgrade.jsx';
import { TIERS, typeLabels } from '../../shared/tiers.js';
import { Alert, Chip, Modal, btn, inputCls } from '../components/ui.jsx';

const fmt = (ms) => (ms ? new Date(ms).toLocaleDateString('en-UG', { dateStyle: 'medium' }) : '—');
const DAY = 864e5;
const toMs = (v) => (v?.toMillis ? v.toMillis() : v || null);   // Firestore Timestamp or number

// Only admins (a doc in the `admins` collection) mount the portal; the server re-checks every call.
export default function Admin() {
  const { user, isAdmin, loading } = useAuth();
  if (loading) return <p className="p-6 text-gray-500">Loading…</p>;
  if (!user || !isAdmin) return <Navigate to="/" replace />;
  return <Portal email={user.email} />;
}

function Portal({ email }) {
  // Live from Firestore (admins may read these, see firestore.rules).
  const profiles = useLive(() => collection(db, 'users'), []);
  const links = useLive(() => collection(db, 'staffLinks'), []);
  const staff = useLive(() => collection(db, 'staff'), []);
  const admins = useLive(() => collection(db, 'admins'), []);
  const pending = useLive(() => query(collection(db, 'subscriptionClaims'), where('status', '==', 'pending')), []);
  const [unfinished, setUnfinished] = useState([]);
  const [tab, setTab] = useState('all'); const [search, setSearch] = useState('');
  const [viewing, setViewing] = useState(null); const [notify, setNotify] = useState(false); const [busy, setBusy] = useState('');
  const [note, setNote] = useState({ kind: 'success', text: '' }); const [tier, setTier] = useState({});

  // Sign-ups with no profile exist only in Firebase Auth, so they come from the server. Optional.
  useEffect(() => { api('/api/admin/users').then((r) => setUnfinished(r.users.filter((u) => u.kind === 'incomplete'))).catch(() => {}); }, []);

  const users = useMemo(() => {
    const own = new Map(profiles.items.map((u) => [u.id, u])), linked = new Map(links.items.map((l) => [l.id, l]));
    const emails = new Map(staff.items.map((x) => [x.authUid, x.email])), skip = new Set(admins.items.map((x) => x.id));
    const ids = new Set([...own.keys(), ...linked.keys(), ...unfinished.map((u) => u.id)]);
    // Someone who both works for a business and owns one gets a row for each.
    return [...ids].filter((id) => !skip.has(id)).flatMap((id) => [...(own.has(id) ? [null] : []), ...(linked.has(id) ? [linked.get(id)] : []), ...(own.has(id) || linked.has(id) ? [] : [undefined])].map((link) => {
      const u = own.get(id);
      if (link === undefined) return unfinished.find((x) => x.id === id);
      const business = (link ? own.get(link.ownerUid) : u) || {};     // staff share the owner's plan
      return {
        id, kind: link ? 'staff' : 'owner', role: link?.role || 'owner',
        fullName: u?.fullName || link?.name, email: u?.email || emails.get(id), phone: u?.phone, address: u?.address, district: u?.district, tin: u?.tin,
        businessName: business.businessName, businessType: business.businessType, businessTypes: business.businessTypes, plan: business.plan || 'free', tier: business.tier || null,
        planStatus: business.planStatus, planExpiresAt: toMs(business.planExpiresAt), suspended: !!business.suspended, createdAt: toMs(u?.createdAt || link?.createdAt),
      };
    })).sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0));
  }, [profiles.items, links.items, staff.items, admins.items, unfinished]);
  const claims = [...pending.items].sort((x, y) => x.createdAt - y.createdAt);
  const loading = profiles.loading;

  const now = Date.now();
  const isPro = (u) => u.plan === 'pro' && u.planStatus === 'active' && u.planExpiresAt > now;
  const expiring = (u) => isPro(u) && u.planExpiresAt - now < 7 * DAY;
  const stats = useMemo(() => ({ total: users.length, pro: users.filter(isPro).length, expiring: users.filter(expiring).length, suspended: users.filter((u) => u.suspended).length }), [users]); // eslint-disable-line
  const planName = (u) => (isPro(u) ? TIERS[u.tier]?.label || 'Pro' : 'Free');
  const Plan = ({ u }) => <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-black ${isPro(u) && METAL[u.tier] ? METAL[u.tier] : 'border-gray-200 bg-gray-100 text-gray-600'}`}>{planName(u)}</span>;
  const rows = users.filter((u) => ({ all: true, pro: isPro(u), free: !isPro(u), expiring: expiring(u), suspended: u.suspended })[tab]
    && [u.businessName, u.fullName, u.email, u.phone, u.tin, planName(u)].join(' ').toLowerCase().includes(search.toLowerCase()));

  const run = async (id, work, done) => {
    setBusy(id);
    try { await work(); setViewing(null); setNote({ kind: 'success', text: done }); } catch (e) { setViewing(null); setNote({ kind: 'error', text: e.message }); }
    setBusy('');
  };
  const activate = (u) => { const t = tier[u.id] || 'silver'; return run(u.id, () => api('/api/admin/activate-tier', { method: 'POST', body: { uid: u.id, tier: t } }), `${TIERS[t].label} activated for ${u.businessName || u.email}.`); };
  const remove = (u) => {
    if (window.prompt(`Permanently deletes ${u.businessName || u.email} and ALL its data.\nType DELETE to confirm.`) !== 'DELETE') return;
    run(u.id, () => api('/api/delete-account', { method: 'POST', body: { uid: u.id } }), `${u.businessName || u.email} deleted.`);
  };

  const suspend = (u) => {
    if (!u.suspended && !window.confirm(`Suspend ${u.businessName || u.email}? The owner and staff lose access until you reactivate.`)) return;
    run(u.id, () => api('/api/admin/suspend', { method: 'POST', body: { uid: u.id, suspended: !u.suspended } }), u.suspended ? 'Account reactivated.' : 'Account suspended and signed out.');
  };

  const exportList = () => printPdf({
    title: 'Registered users', subtitle: `${users.length} accounts · ${stats.pro} on Pro`, landscape: true,
    headers: ['Name', 'Business', 'Email', 'Phone', 'Role', 'Plan', 'Expires', 'Status'],
    rows: users.map((u) => [u.fullName, u.businessName, u.email, u.phone, u.kind === 'incomplete' ? 'Setup unfinished' : u.role,
      planName(u), isPro(u) ? fmt(u.planExpiresAt) : '', u.suspended ? 'Suspended' : 'Active']),
  });

  const review = (c, approve) => {
    if (!window.confirm(approve ? `Have you confirmed the money for ${c.reference} arrived? This activates ${TIERS[c.tier].label}.` : `Reject ${c.reference}?`)) return;
    run(c.id, () => api('/api/admin/claim', { method: 'POST', body: { id: c.id, approve } }), approve ? 'Payment approved.' : 'Payment rejected.');
  };

  const TABS = [['all', 'All', stats.total], ['pro', 'Pro', stats.pro], ['free', 'Free', stats.total - stats.pro], ['expiring', 'Expiring ≤7d', stats.expiring], ['suspended', 'Suspended', stats.suspended]];
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h1 className="text-xl font-black">Admin portal</h1><p className="break-all text-sm text-gray-500">{email}</p></div>
        <div className="flex flex-wrap gap-2">
          <button className={btn.primary} onClick={() => setNotify(true)}>📣 Send notification</button>
          <button className={btn.outline} disabled={loading || !users.length} onClick={exportList}>Export PDF ({users.length})</button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {TABS.map(([k, l, n]) => <button key={k} onClick={() => setTab(k)} className={tab === k ? btn.primary : btn.outline}>{l} ({n})</button>)}
      </div>
      <input className={`${inputCls} max-w-sm`} type="search" aria-label="Search users" placeholder="Search name, email, business, plan" value={search} onChange={(e) => setSearch(e.target.value)} />
      <Alert kind={note.kind}>{note.text}</Alert>
      <Alert>{profiles.error && 'Could not load users. Deploy the latest rules and check that admins/{your user ID} exists in Firestore.'}</Alert>
      {claims.length > 0 && (
        <div className="space-y-2 rounded-3xl border-2 border-amber-300 bg-amber-50 p-4">
          <h2 className="font-black">Payments to verify ({claims.length})</h2>
          {claims.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 pt-2 text-sm">
              <span><b>{c.businessName}</b> · {TIERS[c.tier]?.label} · <code>{c.reference}</code><br /><span className="text-xs text-gray-500">{c.email} · {fmt(c.createdAt)}</span></span>
              <span className="flex gap-2"><button className={btn.primary} disabled={busy === c.id} onClick={() => review(c, true)}>Approve</button>
                <button className={btn.outline} disabled={busy === c.id} onClick={() => review(c, false)}>Reject</button></span>
            </div>))}
        </div>)}
      {loading && <p className="text-gray-500">Loading…</p>}
      {!loading && !rows.length && <p className="rounded-3xl bg-white p-5 text-gray-500">No users here.</p>}

      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-3xl bg-white shadow-premium">
          <table className="w-full min-w-[58rem] text-left text-sm">
            <thead className="text-xs uppercase text-gray-400"><tr>{['User', 'Business', 'Role', 'Plan', 'Expires', 'Registered', 'Actions'].map((h) => <th key={h} className="p-3">{h}</th>)}</tr></thead>
            <tbody>{rows.map((u) => (
              <tr key={`${u.id}_${u.kind}`} onClick={() => setViewing(u)} className="cursor-pointer border-t hover:bg-orange-50">
                <td className="p-3"><button className="text-left font-bold">{u.fullName || u.email}</button><span className="block text-xs text-gray-500">{u.email}</span></td>
                <td className="p-3">{u.businessName || '—'}{u.suspended && <span className="ml-1"><Chip tone="red">Suspended</Chip></span>}</td>
                <td className="p-3 capitalize">{u.kind === 'incomplete' ? 'Setup unfinished' : u.role}</td>
                <td className="p-3"><Plan u={u} /></td>
                <td className={`p-3 ${expiring(u) ? 'font-bold text-amber-700' : ''}`}>{isPro(u) ? fmt(u.planExpiresAt) : '—'}</td>
                <td className="p-3">{fmt(u.createdAt)}</td>
                <td className="p-3" onClick={(e) => e.stopPropagation()}>
                  <div className="flex gap-2">
                    <button className={`${btn.outline} !px-3 !py-1.5 !text-xs`} onClick={() => setViewing(u)}>View</button>
                    {u.kind === 'owner' && <>
                      <button className={`${btn.outline} !px-3 !py-1.5 !text-xs`} disabled={busy === u.id} onClick={() => suspend(u)}>{u.suspended ? 'Reactivate' : 'Suspend'}</button>
                      <button className={`${btn.danger} !px-3 !py-1.5 !text-xs`} disabled={busy === u.id} onClick={() => remove(u)}>Delete</button></>}
                  </div>
                </td>
              </tr>))}</tbody>
          </table>
        </div>)}

      {notify && <AdminNotify onClose={() => setNotify(false)} />}

      {viewing && (
        <Modal title={viewing.businessName || viewing.fullName || viewing.email} onClose={() => setViewing(null)}>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {[['Name', viewing.fullName], ['Email', viewing.email], ['Phone', viewing.phone], ['Business types', typeLabels(viewing)],
              ['Address', viewing.address], ['District', viewing.district], ['TIN', viewing.tin],
              ['Plan', planName(viewing)], ['Expires', isPro(viewing) ? fmt(viewing.planExpiresAt) : ''], ['Registered', fmt(viewing.createdAt)], ['Status', viewing.suspended ? 'Suspended' : 'Active']].map(([l, v]) => (
              <div key={l}><dt className="text-xs text-gray-500">{l}</dt><dd className="break-words">{v || '—'}</dd></div>))}
          </dl>
          {viewing.kind === 'owner' && (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
              <select className={`${inputCls} !w-auto`} aria-label="Tier" value={tier[viewing.id] || 'silver'} onChange={(e) => setTier({ ...tier, [viewing.id]: e.target.value })}>
                {Object.entries(TIERS).map(([k, t]) => <option key={k} value={k}>{t.label} · {t.months === 12 ? '1 year' : `${t.months} mo`}</option>)}</select>
              <button className={btn.primary} disabled={busy === viewing.id} onClick={() => activate(viewing)}>{isPro(viewing) ? 'Extend' : 'Activate Pro'}</button>
              {isPro(viewing) && <button className={btn.outline} disabled={busy === viewing.id} onClick={() => window.confirm('Remove Pro immediately?') && run(viewing.id, () => api('/api/admin/revoke-pro', { method: 'POST', body: { uid: viewing.id } }), 'Pro removed.')}>Revoke Pro</button>}
              <button className={btn.outline} disabled={busy === viewing.id} onClick={() => suspend(viewing)}>{viewing.suspended ? 'Reactivate' : 'Suspend'}</button>
              <button className={btn.danger} disabled={busy === viewing.id} onClick={() => remove(viewing)}>Delete</button>
            </div>)}
        </Modal>)}
    </div>);
}