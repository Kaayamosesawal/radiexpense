import { useState } from 'react';
import { Download, LogOut } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.jsx';
import { useBusiness } from '../lib/business.js';
import { printPdf } from '../lib/pdf.js';
import { saveEfrisSettings } from '../lib/store.js';
import { authMessage, changePassword, logoutEverywhere, updateProfile } from '../firebase/accounts.js';
import { BUSINESS_TYPES, TIERS } from '../../shared/tiers.js';
import Upgrade from '../features/billing/Upgrade.jsx';
import { PASSWORD_RULES, strongPassword } from './Authentication.jsx';
import { Alert, Chip, Field, btn, inputCls } from '../components/ui.jsx';

const LABELS = { fullName: 'Owner', businessName: 'Business', phone: 'Phone', address: 'Address', district: 'District', tin: 'URA TIN' };

function PasswordCard() {
  const [cur, setCur] = useState(''); const [next, setNext] = useState(''); const [note, setNote] = useState({ kind: 'success', text: '' });
  const save = async (e) => {
    e.preventDefault();
    if (!strongPassword(next)) return setNote({ kind: 'error', text: 'The new password is not strong enough.' });
    try { await changePassword(cur, next); setCur(''); setNext(''); setNote({ kind: 'success', text: 'Password changed.' }); }
    catch (x) { setNote({ kind: 'error', text: authMessage(x) }); }
  };
  return (
    <form onSubmit={save} className="space-y-3 rounded-3xl bg-white p-5 shadow-premium">
      <h3 className="font-black">Security</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Current password"><input className={inputCls} type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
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

function EfrisCard({ biz }) {
  const e = biz.owner?.efris || {}; const [f, setF] = useState({ tin: e.tin || biz.owner?.tin || '', deviceNo: e.deviceNo || '', enabled: !!e.enabled });
  const [note, setNote] = useState({ kind: 'success', text: '' });
  if (biz.role !== 'owner') return null;
  const save = async (ev) => { ev.preventDefault(); try { await saveEfrisSettings(biz, f); setNote({ kind: 'success', text: 'EFRIS settings saved.' }); } catch (x) { setNote({ kind: 'error', text: x.message }); } };
  return (
    <form onSubmit={save} className="space-y-3 rounded-3xl bg-white p-5 shadow-premium">
      <div className="flex items-center justify-between"><h3 className="font-black">URA EFRIS fiscalisation</h3><Chip tone={biz.isPro ? 'orange' : 'gray'}>{biz.isPro ? 'Pro' : 'Pro only'}</Chip></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="TIN"><input className={inputCls} inputMode="numeric" maxLength={10} disabled={!biz.isPro} value={f.tin} onChange={(x) => setF({ ...f, tin: x.target.value })} /></Field>
        <Field label="EFRIS device number"><input className={inputCls} disabled={!biz.isPro} value={f.deviceNo} onChange={(x) => setF({ ...f, deviceNo: x.target.value })} /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-orange-500" disabled={!biz.isPro} checked={f.enabled} onChange={(x) => setF({ ...f, enabled: x.target.checked })} />Fiscalise every sale automatically (runs in the background, never slows checkout)</label>
      <Alert kind={note.kind}>{note.text}</Alert>
      <button className={btn.primary} disabled={!biz.isPro}>Save EFRIS settings</button>
    </form>);
}

export default function AccountProfile() {
  const { user, profile, role } = useAuth(); const biz = useBusiness();
  const [form, setForm] = useState(null); const [busy, setBusy] = useState(false); const [note, setNote] = useState({ kind: 'success', text: '' });
  if (!profile) return <p className="p-6 text-sm text-gray-500">{role !== 'owner' ? 'Business profile is managed by your owner.' : 'Loading…'}</p>;

  const save = async (e) => {
    e.preventDefault();
    if (form.businessName.trim().length < 2 || form.fullName.trim().length < 3) return setNote({ kind: 'error', text: 'Name and business name are required.' });
    if (form.tin && !/^\d{10}$/.test(form.tin)) return setNote({ kind: 'error', text: 'A TIN has 10 digits.' });
    setBusy(true);
    try { await updateProfile(user.uid, form); setForm(null); setNote({ kind: 'success', text: 'Profile saved.' }); }
    catch (x) { setNote({ kind: 'error', text: authMessage(x) }); }
    setBusy(false);
  };

  const exportProfile = () => {
    const exp = biz.owner?.planExpiresAt?.toDate?.();
    printPdf({ title: `${profile.businessName || 'Account'} profile`, subtitle: 'Account details', details: true, headers: ['Detail', 'Value'], rows: [
      ...Object.entries(LABELS).map(([k, l]) => [l, profile[k]]),
      ['Email', profile.email], ['Business type', BUSINESS_TYPES[profile.businessType]?.label],
      ['Plan', biz.isPro ? `Pro · ${TIERS[biz.owner.tier]?.label || 'Pro'}` : 'Free'],
      ...(biz.isPro && exp ? [['Active until', exp.toLocaleDateString('en-UG', { dateStyle: 'long' })]] : []),
    ] });
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <div className="space-y-4 rounded-3xl bg-white p-5 shadow-premium">
        <div className="flex items-center justify-between"><h2 className="text-lg font-black">Account profile</h2>
          {!form && <div className="flex gap-2">
            <button className={`${btn.outline} inline-flex items-center gap-1.5`} disabled={biz.loading} onClick={exportProfile}><Download size={14} aria-hidden="true" />PDF</button>
            <button className={btn.outline} onClick={() => { setForm({ ...profile }); setNote({ text: '' }); }}>Edit</button></div>}</div>
        <Alert kind={note.kind}>{note.text}</Alert>
        {form ? (
          <form onSubmit={save} className="grid gap-3 sm:grid-cols-2" noValidate>
            {Object.keys(LABELS).map((k) => <Field key={k} label={LABELS[k]}><input className={inputCls} value={form[k] || ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>)}
            <Field label="Business type"><select className={inputCls} value={form.businessType} onChange={(e) => setForm({ ...form, businessType: e.target.value })}>
              {Object.entries(BUSINESS_TYPES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}</select></Field>
            <div className="flex gap-2 sm:col-span-2"><button type="button" className={btn.outline} disabled={busy} onClick={() => setForm(null)}>Cancel</button><button className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></div>
          </form>
        ) : (
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-xs text-gray-500">Email (login)</dt><dd className="break-all">{profile.email}</dd></div>
            <div><dt className="text-xs text-gray-500">Business type</dt><dd>{BUSINESS_TYPES[profile.businessType]?.label || '—'}</dd></div>
            {Object.entries(LABELS).filter(([k]) => profile[k]).map(([k, l]) => <div key={k}><dt className="text-xs text-gray-500">{l}</dt><dd className="break-words">{profile[k]}</dd></div>)}
          </dl>)}
      </div>
      <Upgrade biz={biz} email={profile.email} />
      <EfrisCard biz={biz} />
      <PasswordCard />
    </div>);
}