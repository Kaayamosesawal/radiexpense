import { useCallback, useEffect, useState } from 'react';
import { Crown, Download, KeyRound, Lock, LogOut, MapPin, Pencil, ScrollText, ShieldCheck, Trash2, UserPlus, UserRound, Users } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.jsx';
import { useBusiness } from '../lib/business.js';
import { printPdf } from '../lib/pdf.js';
import { printProfileWithTerms } from '../lib/profilePdf.js';
import { saveEfrisSettings } from '../lib/store.js';
import { authMessage, changePassword, logoutEverywhere, updateProfile } from '../firebase/accounts.js';
import { createMember, deleteMember, listActivity, listTeam, resetMemberPassword, updateMember } from '../firebase/teamApi.js';
import { SECTORS, TIERS, keysOf, sectorOf, typeLabels } from '../../shared/tiers.js';
import BusinessPicker from '../components/BusinessPicker.jsx';
import { MODULES } from '../../shared/teamAccess.js';
import { GROUPS } from '../lib/activity.js';
import { PLANS, hasFeature, planOf } from '../../shared/plans.js';
import Branches from '../features/branches/Branches.jsx';
import Upgrade from '../features/billing/Upgrade.jsx';
import { PASSWORD_RULES, brnOk, strongPassword } from './Authentication.jsx';
import { Alert, Chip, Field, btn, inputCls } from '../components/ui.jsx';

const LABELS = { fullName: 'Owner', businessName: 'Business', phone: 'Phone', address: 'Address', district: 'District', tin: 'URA TIN', brn: 'BRN / ERN (URSB)' };
const card = 'rounded-3xl bg-white p-5 shadow-premium';
const when = (d) => (d ? d.toLocaleString('en-UG', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/* ───────────── Password (owners and team accounts) ───────────── */
function PasswordCard({ staff }) {
  const [cur, setCur] = useState(''); const [next, setNext] = useState(''); const [note, setNote] = useState({ kind: 'success', text: '' });
  const save = async (e) => {
    e.preventDefault();
    if (!strongPassword(next)) return setNote({ kind: 'error', text: 'The new password is not strong enough.' });
    try { await changePassword(cur, next); setCur(''); setNext(''); setNote({ kind: 'success', text: 'Password changed.' }); }
    catch (x) { setNote({ kind: 'error', text: authMessage(x) }); }
  };
  return (
    <form onSubmit={save} className={`space-y-3 ${card}`}>
      <h3 className="font-black">{staff ? 'Change your password' : 'Security'}</h3>
      {staff && <p className="text-sm text-gray-600">Your first password was generated for you and emailed. Choose your own one now.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={staff ? 'Password from your email' : 'Current password'}><input className={inputCls} type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
        <Field label="New password"><input className={inputCls} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
      </div>
      <ul className="flex flex-wrap gap-x-4 text-xs">{PASSWORD_RULES.map((r) => <li key={r.label} className={r.test(next) ? 'font-bold text-green-700' : 'text-gray-400'}>✓ {r.label}</li>)}</ul>
      <Alert kind={note.kind}>{note.text}</Alert>
      <div className="flex flex-wrap gap-2">
        <button className={btn.primary} disabled={!cur || !next}>Change password</button>
        <button type="button" className={btn.logout} onClick={() => window.confirm('Sign out on every device?') && logoutEverywhere()}><LogOut size={14} aria-hidden="true" />Log out everywhere</button>
      </div>
    </form>);
}

/* ───────────── EFRIS (owner, Pro) ───────────── */
function EfrisCard({ biz }) {
  const e = biz.owner?.efris || {}; const [f, setF] = useState({ tin: e.tin || biz.owner?.tin || '', deviceNo: e.deviceNo || '', enabled: !!e.enabled });
  const [note, setNote] = useState({ kind: 'success', text: '' });
  if (biz.role !== 'owner') return null;
  const save = async (ev) => { ev.preventDefault(); try { await saveEfrisSettings(biz, f); setNote({ kind: 'success', text: 'EFRIS settings saved.' }); } catch (x) { setNote({ kind: 'error', text: x.message }); } };
  return (
    <form onSubmit={save} className={`space-y-3 ${card}`}>
      <div className="flex items-center justify-between"><h3 className="font-black">URA EFRIS fiscalisation</h3><Chip tone={hasFeature(biz, 'efris') ? 'orange' : 'gray'}>{hasFeature(biz, 'efris') ? 'Pro' : 'Pro only'}</Chip></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="TIN"><input className={inputCls} inputMode="numeric" maxLength={10} disabled={!hasFeature(biz, 'efris')} value={f.tin} onChange={(x) => setF({ ...f, tin: x.target.value })} /></Field>
        <Field label="EFRIS device number"><input className={inputCls} disabled={!hasFeature(biz, 'efris')} value={f.deviceNo} onChange={(x) => setF({ ...f, deviceNo: x.target.value })} /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-orange-500" disabled={!hasFeature(biz, 'efris')} checked={f.enabled} onChange={(x) => setF({ ...f, enabled: x.target.checked })} />Fiscalise every sale automatically (runs in the background, never slows checkout)</label>
      <Alert kind={note.kind}>{note.text}</Alert>
      <button className={btn.primary} disabled={!hasFeature(biz, 'efris')}>Save EFRIS settings</button>
    </form>);
}

/* ───────────── Profile details: shared by Free and Pro, PDF export on both ───────────── */
function ProfileSection({ user, profile, biz, pro }) {
  const [form, setForm] = useState(null); const [busy, setBusy] = useState(false); const [note, setNote] = useState({ kind: 'success', text: '' });

  const save = async (e) => {
    e.preventDefault();
    if (form.businessName.trim().length < 2 || form.fullName.trim().length < 3) return setNote({ kind: 'error', text: 'Name and business name are required.' });
    if (form.tin && !/^\d{10}$/.test(form.tin)) return setNote({ kind: 'error', text: 'A TIN has 10 digits.' });
    if (form.brn && !brnOk(form.brn.trim())) return setNote({ kind: 'error', text: 'Enter the BRN/ERN exactly as on your URSB certificate, or leave it blank.' });
    if (!form.businessTypes.length) return setNote({ kind: 'error', text: 'Tick at least one kind of business.' });
    setBusy(true);
    try { await updateProfile(user.uid, { ...form, businessType: form.businessTypes[0], brn: (form.brn || '').trim().toUpperCase() }); setForm(null); setNote({ kind: 'success', text: 'Profile saved.' }); }
    catch (x) { setNote({ kind: 'error', text: authMessage(x) }); }
    setBusy(false);
  };

  // Profile details + the full Terms & Privacy Policy, ending with when this account accepted them.
  const exportProfile = () => {
    const exp = biz.owner?.planExpiresAt?.toDate?.();
    printProfileWithTerms({
      title: `${profile.businessName || 'Account'} profile`, subtitle: 'Account details',
      rows: [
        ...Object.entries(LABELS).map(([k, l]) => [l, profile[k]]),
        ['Email', profile.email], ['Registered as', SECTORS[sectorOf(profile.businessType)].label], ['Business types', typeLabels(profile)],
        ['Plan', pro ? `Pro · ${TIERS[biz.owner.tier]?.label || 'Pro'}` : 'Free'],
        ...(pro && exp ? [['Active until', exp.toLocaleDateString('en-UG', { dateStyle: 'long' })]] : []),
      ],
      acceptedAt: profile.termsAcceptedAt, acceptedVersion: profile.termsVersion,
    });
  };

  return (
    <div className={`space-y-4 ${card} ${pro ? 'ring-1 ring-orange-200' : ''}`}>
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-black">{pro ? 'Business profile' : 'Account profile'}</h2>
        {!form && <div className="flex gap-2">
          <button className={`${btn.outline} inline-flex items-center gap-1.5`} disabled={biz.loading} onClick={exportProfile}><Download size={14} aria-hidden="true" />PDF</button>
          <button className={btn.outline} onClick={() => { setForm({ ...profile, businessTypes: keysOf(profile) }); setNote({ text: '' }); }}>Edit</button></div>}
      </div>
      <Alert kind={note.kind}>{note.text}</Alert>
      {form ? (
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-2" noValidate>
          {Object.keys(LABELS).map((k) => <Field key={k} label={LABELS[k]}><input className={inputCls} value={form[k] || ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>)}
          <div className="sm:col-span-2"><BusinessPicker sector={sectorOf(profile.businessType)} value={form.businessTypes} onChange={(businessTypes) => setForm((f) => ({ ...f, businessTypes }))} /></div>
          <div className="flex gap-2 sm:col-span-2"><button type="button" className={btn.outline} disabled={busy} onClick={() => setForm(null)}>Cancel</button><button className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></div>
        </form>
      ) : (
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-gray-500">Email (login)</dt><dd className="break-all">{profile.email}</dd></div>
          <div><dt className="text-xs text-gray-500">Registered as</dt><dd>{SECTORS[sectorOf(profile.businessType)].label}</dd></div>
          <div><dt className="text-xs text-gray-500">Business types</dt><dd>{typeLabels(profile) || '—'}</dd></div>
          {Object.entries(LABELS).filter(([k]) => profile[k]).map(([k, l]) => <div key={k}><dt className="text-xs text-gray-500">{l}</dt><dd className="break-words">{profile[k]}</dd></div>)}
          {!profile.brn && <div className="sm:col-span-2"><dt className="text-xs text-gray-500">BRN / ERN (URSB)</dt><dd className="text-gray-400">Not added. Press Edit if your business is registered with URSB.</dd></div>}
        </dl>)}
    </div>);
}

/* ───────────── Pro: team accounts ───────────── */
function RoleChips({ roles }) {
  return <span className="flex flex-wrap gap-1">{(roles || []).map((r) => <Chip key={r} tone="orange">{MODULES[r]?.label || r}</Chip>)}</span>;
}

function TeamCard({ ownerUid, max }) {
  const [members, setMembers] = useState(null); const [form, setForm] = useState(null); const [busy, setBusy] = useState(false);
  const [note, setNote] = useState({ kind: 'success', text: '' });
  const fail = (text) => setNote({ kind: 'error', text });
  const load = useCallback(async () => {
    try { setMembers(await listTeam(ownerUid)); } catch { setMembers([]); setNote({ kind: 'error', text: 'Could not load your team. Reload and try again.' }); }
  }, [ownerUid]);
  useEffect(() => { load(); }, [load]);

  const count = members?.length || 0; const full = count >= max;
  const toggle = (r) => setForm((f) => ({ ...f, roles: f.roles.includes(r) ? f.roles.filter((x) => x !== r) : [...f.roles, r] }));

  const submit = async (e) => {
    e.preventDefault();
    if (form.fullName.trim().length < 3) return fail('Enter the person’s full name.');
    if (!form.uid && !/^\S+@\S+\.\S+$/.test(form.email.trim())) return fail('Enter a valid email. Their password is sent there.');
    if (!form.roles.length) return fail('Give this person at least one access: POS, Inventory or Books.');
    setBusy(true); setNote({ kind: 'success', text: '' });
    try {
      if (form.uid) { await updateMember(form.uid, { fullName: form.fullName.trim(), roles: form.roles }); setNote({ kind: 'success', text: 'Access updated.' }); }
      else { await createMember({ fullName: form.fullName.trim(), email: form.email.trim().toLowerCase(), roles: form.roles }); setNote({ kind: 'success', text: `Account created. A password was emailed to ${form.email.trim()}.` }); }
      setForm(null); await load();
    } catch (x) { fail(x.message); }
    setBusy(false);
  };
  const remove = async (m) => {
    if (!window.confirm(`Delete ${m.fullName}’s account? They are signed out and lose all access. Their past activity stays in the audit log.`)) return;
    try { await deleteMember(m.uid); setNote({ kind: 'success', text: 'Account deleted.' }); await load(); } catch (x) { fail(x.message); }
  };
  const reset = async (m) => {
    if (!window.confirm(`Generate a new password for ${m.fullName} and email it to ${m.email}?`)) return;
    try { await resetMemberPassword(m.uid); setNote({ kind: 'success', text: `A new password was emailed to ${m.email}.` }); } catch (x) { fail(x.message); }
  };

  return (
    <div className={`space-y-4 ${card}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-lg font-black">Team accounts</h2><p className="text-xs text-gray-500">{count} of {max} used</p></div>
        {!form && <button className={`${btn.primary} inline-flex items-center gap-1.5`} disabled={full || members === null} onClick={() => { setForm({ fullName: '', email: '', roles: [] }); setNote({ text: '' }); }}><UserPlus size={14} aria-hidden="true" />Add person</button>}
      </div>
      {full && !form && <Alert>You have reached the limit of {max} team accounts. Delete one to add another.</Alert>}
      <Alert kind={note.kind}>{note.text}</Alert>

      {form && (
        <form onSubmit={submit} className="space-y-3 rounded-2xl border border-orange-200 bg-orange-50/40 p-4" noValidate>
          <h3 className="font-black">{form.uid ? 'Edit access' : 'New team account'}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Full name" required><input className={inputCls} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></Field>
            <Field label="Email (login)" required><input className={inputCls} type="email" disabled={!!form.uid} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          </div>
          <fieldset>
            <legend className="mb-1 text-xs font-bold text-gray-600">Access (choose one or more)</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {Object.entries(MODULES).map(([k, m]) => (
                <label key={k} className={`flex cursor-pointer items-start gap-2 rounded-2xl border p-3 text-sm ${form.roles.includes(k) ? 'border-orange-400 bg-white' : 'border-gray-200 bg-white/60'}`}>
                  <input type="checkbox" className="mt-1 accent-orange-500" checked={form.roles.includes(k)} onChange={() => toggle(k)} />
                  <span><b className="block">{m.label}</b><span className="text-xs text-gray-500">{m.hint}</span></span></label>))}
            </div>
          </fieldset>
          {!form.uid && <p className="text-xs text-gray-500">We generate a strong password and email it to this person. They can only sign in, use the areas above and change their own password.</p>}
          <div className="flex gap-2"><button type="button" className={btn.outline} disabled={busy} onClick={() => setForm(null)}>Cancel</button><button className={btn.primary} disabled={busy}>{busy ? 'Saving…' : form.uid ? 'Save access' : 'Create account'}</button></div>
        </form>)}

      {members === null ? <p className="text-sm text-gray-500">Loading team…</p>
        : members.length === 0 ? <p className="rounded-2xl bg-gray-50 p-4 text-sm text-gray-600">No team accounts yet. Add a cashier for POS, a storekeeper for Inventory, or an accountant for Books.</p>
        : (
          <ul className="divide-y divide-gray-100">
            {members.map((m) => (
              <li key={m.uid} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0"><p className="font-bold">{m.fullName}</p><p className="break-all text-xs text-gray-500">{m.email}</p><div className="mt-1"><RoleChips roles={m.roles} /></div></div>
                <div className="flex gap-2">
                  <button className={`${btn.outline} inline-flex items-center gap-1`} aria-label={`Edit ${m.fullName}`} onClick={() => { setForm({ uid: m.uid, fullName: m.fullName, email: m.email, roles: m.roles || [] }); setNote({ text: '' }); }}><Pencil size={14} aria-hidden="true" />Edit</button>
                  <button className={`${btn.outline} inline-flex items-center gap-1`} aria-label={`New password for ${m.fullName}`} onClick={() => reset(m)}><KeyRound size={14} aria-hidden="true" />New password</button>
                  <button className={`${btn.danger} inline-flex items-center gap-1`} aria-label={`Delete ${m.fullName}`} onClick={() => remove(m)}><Trash2 size={14} aria-hidden="true" />Delete</button>
                </div>
              </li>))}
          </ul>)}
    </div>);
}

/* ───────────── Pro: audit log (team events + sales, stock and books activity) ───────────── */
function AuditCard({ ownerUid, businessName }) {
  const [logs, setLogs] = useState(null); const [team, setTeam] = useState([]); const [failed, setFailed] = useState([]);
  const [who, setWho] = useState(''); const [group, setGroup] = useState('all');
  const load = useCallback(async () => {
    setFailed([]);
    try { const [a, t] = await Promise.all([listActivity(ownerUid), listTeam(ownerUid)]); setLogs(a.items); setFailed(a.failed); setTeam(t); }
    catch { setLogs([]); setFailed(['all']); }
  }, [ownerUid]);
  useEffect(() => { load(); }, [load]);

  const name = (l) => l.actorName || (l.actor === ownerUid ? 'You (owner)' : team.find((m) => m.uid === l.actor)?.fullName) || (l.actor ? 'Removed team member' : 'Not recorded');
  const shown = (logs || []).filter((l) => (!who || l.actor === who) && (group === 'all' || l.group === group));
  const rows = shown.map((l) => [when(l.time), name(l), l.action, l.details]);

  return (
    <div className={`space-y-4 ${card}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-lg font-black">Audit log</h2><p className="text-xs text-gray-500">Latest activity by you and your team: sales, stock, books and team changes</p></div>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Filter by type" className={`${inputCls} !w-auto`} value={group} onChange={(e) => setGroup(e.target.value)}>
            {Object.entries(GROUPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <select aria-label="Filter by person" className={`${inputCls} !w-auto`} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Everyone</option><option value={ownerUid}>You (owner)</option>{team.map((m) => <option key={m.uid} value={m.uid}>{m.fullName}</option>)}</select>
          <button className={`${btn.outline} inline-flex items-center gap-1.5`} disabled={!shown.length} onClick={() => printPdf({ title: `${businessName} audit log`, subtitle: `${GROUPS[group]} · ${who ? name({ actor: who }) : 'all users'}`, headers: ['Time', 'User', 'Action', 'Details'], rows })}><Download size={14} aria-hidden="true" />PDF</button>
        </div>
      </div>
      <Alert>{failed.length ? `Some activity could not load (${failed.join(', ')}). Create the Firestore indexes: run "firebase deploy --only firestore:indexes", or open the link in the browser console.` : ''}</Alert>
      {logs === null ? <p className="text-sm text-gray-500">Loading…</p>
        : shown.length === 0 ? <p className="rounded-2xl bg-gray-50 p-4 text-sm text-gray-600">Nothing recorded yet.</p>
        : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-gray-500"><tr><th className="py-2 pr-3 font-bold">Time</th><th className="pr-3 font-bold">User</th><th className="pr-3 font-bold">Action</th><th className="font-bold">Details</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {shown.map((l, i) => <tr key={l.id}><td className="whitespace-nowrap py-2 pr-3 text-xs text-gray-500">{rows[i][0]}</td><td className="pr-3 font-bold">{rows[i][1]}</td><td className="pr-3">{l.action}</td><td className="break-words text-gray-600">{l.details}</td></tr>)}
              </tbody>
            </table>
          </div>)}
    </div>);
}

/* ───────────── Layouts ───────────── */
function ProHeader({ profile, biz }) {
  const exp = biz.owner?.planExpiresAt?.toDate?.();
  return (
    <div className="rounded-3xl bg-gradient-to-br from-orange-500 to-orange-600 p-5 text-white shadow-premium">
      <p className="inline-flex items-center gap-1.5 text-sm font-bold"><Crown size={16} aria-hidden="true" />Pro · {TIERS[biz.owner?.tier]?.label || 'Pro'}</p>
      <h1 className="mt-1 text-2xl font-black">{profile.businessName}</h1>
      <p className="text-sm text-orange-50">{profile.fullName}{exp ? ` · active until ${exp.toLocaleDateString('en-UG', { dateStyle: 'long' })}` : ''}</p>
      {profile.brn && <p className="mt-1 text-xs text-orange-100">BRN/ERN {profile.brn}</p>}
    </div>);
}

function ProTeaser() {
  const items = [`Up to ${PLANS.platinum.staff} team accounts, each with POS, Inventory and/or Books access`, 'Audit log of everything your team does', 'URA EFRIS fiscalisation on every sale (Gold and Platinum)'];
  return (
    <div className="space-y-2 rounded-3xl border-2 border-dashed border-orange-200 bg-orange-50/50 p-5">
      <h3 className="inline-flex items-center gap-1.5 font-black"><Lock size={16} aria-hidden="true" />Included in Pro</h3>
      <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">{items.map((t) => <li key={t}>{t}</li>)}</ul>
    </div>);
}

const TABS = [['profile', 'Profile', UserRound], ['team', 'Team', Users], ['branches', 'Locations', MapPin], ['audit', 'Audit log', ScrollText], ['security', 'Security', ShieldCheck]];

function FreeHeader({ profile, onSeePro }) {
  return (
    <div className="rounded-3xl bg-gradient-to-br from-gray-800 to-gray-700 p-5 text-white shadow-premium">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-gray-300">Free plan</p>
          <h1 className="mt-1 break-words text-2xl font-black">{profile.businessName}</h1>
          <p className="text-sm text-gray-300">{profile.fullName}</p>
          {profile.brn && <p className="mt-1 text-xs text-gray-400">BRN/ERN {profile.brn}</p>}
        </div>
        <button type="button" onClick={onSeePro} className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-r from-[#FF9800] to-[#FF6B2B] px-4 py-2 text-xs font-black text-white shadow-orange transition hover:brightness-105 active:scale-95"><Crown size={14} aria-hidden="true" />Go Pro</button>
      </div>
    </div>);
}

function TabBar({ tab, setTab, locked = [] }) {
  return (
    <div role="tablist" className="grid grid-cols-5 rounded-2xl bg-gray-100 p-1">
      {TABS.map(([k, l, Icon]) => (
        <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setTab(k)} className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-black sm:text-sm ${tab === k ? 'bg-white shadow' : 'text-gray-500'}`}>
          {locked.includes(k) ? <Lock size={12} aria-hidden="true" /> : <Icon size={14} aria-hidden="true" />}<span>{l}</span></button>))}
    </div>);
}

// Team and Audit log are visible on Free but locked: shows what Pro adds, then the upgrade card.
function LockedPanel({ title, text, biz, email }) {
  return (
    <>
      <div className={`space-y-2 ${card} text-center`}>
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-orange-100 text-radi-orange"><Lock size={22} aria-hidden="true" /></span>
        <h2 className="text-lg font-black">{title}</h2>
        <p className="mx-auto max-w-md text-sm text-gray-600">{text}</p>
      </div>
      <ProTeaser />
      <Upgrade biz={biz} email={email} />
    </>);
}

export default function AccountProfile() {
  const { user, profile, isStaff, loading } = useAuth(); const biz = useBusiness(); const [tab, setTab] = useState('profile');

  if (loading) return <p className="p-6 text-sm text-gray-500">Loading…</p>;

  // Team accounts: they may only change their own password
  if (isStaff) return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <div className={card}>
        <h2 className="text-lg font-black">My account</h2>
        <p className="break-all text-sm text-gray-600">{user?.email}</p>
        <p className="mt-2 text-sm text-gray-500">Your owner manages the business profile and your access. You can change your password below.</p>
      </div>
      <PasswordCard staff />
    </div>);

  if (!profile) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  const pro = !biz.loading && biz.isPro;

  if (!pro) return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <FreeHeader profile={profile} onSeePro={() => setTab('team')} />
      <TabBar tab={tab} setTab={setTab} locked={['team', 'audit']} />
      {tab === 'profile' && <><ProfileSection user={user} profile={profile} biz={biz} pro={false} /><EfrisCard biz={biz} /><Upgrade biz={biz} email={profile.email} /></>}
      {tab === 'team' && <LockedPanel title="Team accounts are a Pro feature" text={`Give your cashiers, storekeepers and accountants their own logins with POS, Inventory or Books access. Pro allows up to ${PLANS.platinum.staff} people.`} biz={biz} email={profile.email} />}
      {tab === 'branches' && <Branches biz={biz} />}
      {tab === 'audit' && <LockedPanel title="The audit log is a Pro feature" text="See who did what in your business, with time and details, and export it to PDF." biz={biz} email={profile.email} />}
      {tab === 'security' && <PasswordCard />}
    </div>);

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <ProHeader profile={profile} biz={biz} />
      <TabBar tab={tab} setTab={setTab} />
      {tab === 'profile' && <><ProfileSection user={user} profile={profile} biz={biz} pro /><EfrisCard biz={biz} /><Upgrade biz={biz} email={profile.email} /></>}
      {tab === 'team' && <TeamCard ownerUid={user.uid} max={PLANS[planOf(biz)].staff} />}
      {tab === 'branches' && <Branches biz={biz} />}
      {tab === 'audit' && <AuditCard ownerUid={user.uid} businessName={profile.businessName || 'Business'} />}
      {tab === 'security' && <PasswordCard />}
    </div>);
}