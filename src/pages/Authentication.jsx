import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { LogIn, LogOut } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.jsx';
import { authMessage, lockRemainingMs, login, logout, register, createProfile, resendVerification, resetPassword } from '../firebase/accounts.js';
import { switchWorkspace } from '../lib/workspace.js';
import { SECTORS } from '../../shared/tiers.js';
import BusinessPicker from '../components/BusinessPicker.jsx';
import { Alert, Field, btn, inputCls } from '../components/ui.jsx';
import TermsViewer from '../components/Terms.jsx';
import { TERMS_VERSION } from '../config/terms.js';

export const SUPPORT_EMAIL = 'radiexpense@slirus.com';
const REQUIRE_VERIFIED = import.meta.env.VITE_REQUIRE_VERIFIED_EMAIL !== 'false';

export const PASSWORD_RULES = [
  { label: 'At least 10 characters', test: (p) => p.length >= 10 },
  { label: 'An uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'A lowercase letter', test: (p) => /[a-z]/.test(p) },
  { label: 'A number', test: (p) => /\d/.test(p) },
  { label: 'A symbol (e.g. ! @ # $)', test: (p) => /[^A-Za-z0-9]/.test(p) },
];
export const strongPassword = (p) => PASSWORD_RULES.every((r) => r.test(p));
const phoneOk = (v) => /^(\+?256|0)7\d{8}$/.test(v.replace(/[\s-]/g, ''));
// URSB Business / Entity Registration Number: letters, digits, "/" and "-" only (kept lenient on purpose)
export const brnOk = (v) => /^[A-Za-z0-9/-]{5,20}$/.test(v);

function Logo({ title }) {
  return (
    <div className="text-center">
      <img src="/logo192.png" alt="" className="mx-auto h-16 w-16 rounded-2xl" />
      <p className="mt-2 text-2xl font-black tracking-tight text-radi-dark">Radi<span className="text-radi-orange">Expense</span></p>
      <h1 className="text-sm font-bold text-gray-500">{title}</h1>
    </div>);
}

function LoginForm() {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [note, setNote] = useState({ kind: 'error', text: '' }); const [busy, setBusy] = useState(false);
  const [lock, setLock] = useState(lockRemainingMs());
  useEffect(() => { if (!lock) return; const t = setInterval(() => setLock(lockRemainingMs()), 1000); return () => clearInterval(t); }, [lock]);

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setNote({ kind: 'error', text: '' });
    try { await login(email, password); }
    catch (err) { setNote({ kind: 'error', text: authMessage(err) }); setLock(lockRemainingMs()); setBusy(false); }
  };
  const forgot = async () => {
    if (!email) return setNote({ kind: 'error', text: 'Type your email first.' });
    try { await resetPassword(email); } catch { /* never reveal whether an email exists */ }
    setNote({ kind: 'success', text: 'If that email is registered, a reset link is on its way.' });
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label="Email" required><input className={inputCls} type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password" required><input className={inputCls} type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      <Alert kind={note.kind}>{note.text}</Alert>
      {lock > 0 && <Alert>Too many failed attempts. Try again in {Math.ceil(lock / 1000)}s.</Alert>}
      {!navigator.onLine && <Alert>Logging in needs internet. Connect, then try again.</Alert>}
      <button type="submit" className={btn.login} disabled={busy || lock > 0}><LogIn size={18} aria-hidden="true" />{busy ? 'Signing in…' : 'Log in'}</button>
      <button type="button" className="text-sm font-bold text-radi-orange underline" onClick={forgot}>Forgot password?</button>
    </form>);
}

const EMPTY = { fullName: '', businessName: '', phone: '', address: '', district: '', tin: '', brn: '' };

// existingUser: a login whose profile was never saved finishes registration here
function RegisterForm({ existingUser, onSubmitting, onCreated }) {
  const [form, setForm] = useState(EMPTY); const [email, setEmail] = useState('');
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [agree, setAgree] = useState(false); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const [sector, setSector] = useState('');
  const [types, setTypes] = useState([]);
  const chooseSector = (k) => { setSector(k); setTypes([]); };

  const submit = async (e) => {
    e.preventDefault();
    let problem = '';
    if (!sector) problem = 'Choose whether you deal in physical goods or provide services.';
    else if (!types.length) problem = 'Tick at least one kind of business you deal in.';
    else if (form.fullName.trim().length < 3) problem = 'Enter your full name.';
    else if (form.businessName.trim().length < 2) problem = 'Enter your business name.';
    else if (!phoneOk(form.phone)) problem = 'Enter a valid Ugandan phone number (e.g. 0772 123456).';
    else if (form.tin && !/^\d{10}$/.test(form.tin.trim())) problem = 'A TIN has 10 digits (or leave it blank for now).';
    else if (form.brn && !brnOk(form.brn.trim())) problem = 'Enter the BRN/ERN exactly as on your URSB certificate (or leave it blank).';
    else if (!existingUser && !/^\S+@\S+\.\S+$/.test(email)) problem = 'Enter a valid email address.';
    else if (!existingUser && !strongPassword(password)) problem = 'The password is not strong enough.';
    else if (!existingUser && password !== confirm) problem = 'The passwords do not match.';
    else if (!agree) problem = 'Accept the Terms to continue.';
    setError(problem); if (problem) return;

    setBusy(true); onSubmitting(true);
    const profile = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()]));
    profile.brn = profile.brn.toUpperCase();
    profile.businessType = types[0]; profile.businessTypes = types;
    profile.termsAcceptedAt = Date.now(); profile.termsVersion = TERMS_VERSION;
    try {
      if (!existingUser) await register(email, password, profile);
      else { const { mail } = await createProfile(existingUser, { ...profile, email: existingUser.email }); if (onCreated) { await mail; onCreated(); } }
    }
    catch (err) { setError(authMessage(err)); setBusy(false); onSubmitting(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <fieldset>
        <legend className="mb-1 text-xs font-black text-gray-600">Register as<span className="text-radi-orange"> *</span></legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {Object.entries(SECTORS).map(([k, s]) => (
            <label key={k} className={`cursor-pointer rounded-2xl border-2 p-3 text-sm ${sector === k ? 'border-radi-orange bg-orange-50' : 'border-gray-200'}`}>
              <input type="radio" name="sector" className="mr-2 accent-orange-500" checked={sector === k} onChange={() => chooseSector(k)} />
              <b>{s.label}</b><span className="mt-1 block text-xs text-gray-500">{s.hint}</span></label>))}
        </div>
      </fieldset>
      <BusinessPicker key={sector} sector={sector} value={types} onChange={setTypes} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Your full name" required><input className={inputCls} autoComplete="name" value={form.fullName} onChange={set('fullName')} /></Field>
        <Field label="Business name" required><input className={inputCls} autoComplete="organization" value={form.businessName} onChange={set('businessName')} /></Field>
        <Field label="Phone" required><input className={inputCls} type="tel" autoComplete="tel" placeholder="0772 123456" value={form.phone} onChange={set('phone')} /></Field>
        <Field label="Address / location"><input className={inputCls} value={form.address} onChange={set('address')} /></Field>
        <Field label="District"><input className={inputCls} value={form.district} onChange={set('district')} /></Field>
        <Field label="URA TIN (optional, needed for EFRIS)"><input className={inputCls} inputMode="numeric" maxLength={10} value={form.tin} onChange={set('tin')} /></Field>
        <Field label="BRN / ERN (optional, if registered with URSB)"><input className={inputCls} autoCapitalize="characters" maxLength={20} placeholder="From your URSB certificate" value={form.brn} onChange={set('brn')} /></Field>
        {!existingUser && (<>
          <Field label="Email" required className="sm:col-span-2"><input className={inputCls} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Password" required><input className={inputCls} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Field label="Confirm password" required><input className={inputCls} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
          <ul className="grid gap-1 text-xs sm:col-span-2 sm:grid-cols-2">
            {PASSWORD_RULES.map((r) => <li key={r.label} className={r.test(password) ? 'font-bold text-green-700' : 'text-gray-400'}>✓ {r.label}</li>)}</ul>
        </>)}
      </div>
      <TermsViewer />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1 accent-orange-500" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        <span>I have read and accept the RadiExpense Terms and Privacy Policy for the POS, Inventory and Finance features, and confirm the details above are correct. I understand I start on the Free plan and that I am responsible for any team accounts I create.</span></label>
      <Alert>{error}</Alert>
      <button type="submit" className={`${btn.primary} w-full`} disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
    </form>);
}

/** A team member opens their own business on the same login, and keeps their job. */
export function NewBusiness() {
  const { user, employed, hasOwn, ownerUid, loading } = useAuth(); const [submitting, setSubmitting] = useState(false);
  if (loading) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (!submitting && (!employed || hasOwn)) return <Navigate to="/" replace />;
  return (
    <div className="mx-auto max-w-xl space-y-3 p-4">
      <a href="/" className="text-sm font-bold text-radi-orange underline">← Back</a>
      <h1 className="text-xl font-black">Create your own business</h1>
      <p className="text-sm text-gray-500">You keep your work account. Use the switch button at the top to move between the two.</p>
      <div className="rounded-3xl bg-white p-5 shadow-premium">
        <RegisterForm existingUser={user} onSubmitting={setSubmitting} onCreated={() => switchWorkspace(user.uid, 'own', ownerUid)} />
      </div>
    </div>);
}

function VerifyEmail({ user, onBack }) {
  const [msg, setMsg] = useState('');
  return (
    <div className="space-y-3 text-center">
      <p className="text-sm text-gray-600">We sent a verification link to <b className="break-all">{user.email}</b>. Open it, then come back here.</p>
      <Alert kind="success">{msg}</Alert>
      <button className={`${btn.primary} w-full`} onClick={async () => { await user.reload(); await user.getIdToken(true); window.location.reload(); }}>I’ve verified — continue</button>
      <button className={`${btn.outline} w-full`} onClick={() => { resendVerification(user); setMsg('Verification email sent again. Check spam too.'); }}>Resend email</button>
      {onBack && <button className={`${btn.outline} w-full`} onClick={onBack}>Back to my work account</button>}
      <button className={btn.logout} onClick={logout}><LogOut size={14} aria-hidden="true" />Log out and use another account</button>
    </div>);
}

export default function Authentication() {
  const { user, profile, isStaff, employed, isAdmin, verified, suspended, loading } = useAuth();
  const location = useLocation(); const [mode, setMode] = useState('login'); const [submitting, setSubmitting] = useState(false);

  if (!loading && user && isAdmin) return <Navigate to="/admin" replace />;
  if (!loading && user && (profile || isStaff) && !suspended && (verified || !REQUIRE_VERIFIED)) return <Navigate to={location.state?.from || '/'} replace />;

  const orphan = !submitting && !loading && user && !profile && !isStaff;       // login exists, profile missing
  const needsVerify = !loading && user && (profile || isStaff) && !verified && REQUIRE_VERIFIED;

  return (
    <div className="mx-auto max-w-xl p-4">
      <div className="space-y-4 rounded-3xl bg-white p-5 shadow-premium">
        <Logo title={needsVerify ? 'Verify your email' : orphan ? 'Finish setting up' : 'POS and Inventory SaaS'} />
        {needsVerify && <VerifyEmail user={user} onBack={employed && !isStaff ? () => switchWorkspace(user.uid, 'staff') : null} />}
        {orphan && <RegisterForm existingUser={user} onSubmitting={setSubmitting} />}
        {!needsVerify && !orphan && (<>
          <div className="grid grid-cols-2 rounded-2xl bg-gray-100 p-1">
            {[['login', 'Log in'], ['register', 'Register']].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setMode(k)} className={`rounded-xl py-2 text-sm font-black ${mode === k ? 'bg-white shadow' : 'text-gray-500'}`}>{l}</button>))}
          </div>
          {mode === 'login' ? <LoginForm /> : <RegisterForm onSubmitting={setSubmitting} />}
          <p className="text-center text-xs text-gray-400">Staff: use the login your owner emailed you (you can change the password in Account). Help: {SUPPORT_EMAIL}</p>
        </>)}
      </div>
    </div>);
}