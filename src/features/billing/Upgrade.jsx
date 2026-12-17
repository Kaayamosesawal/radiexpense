import { useState } from 'react';
import { PAY_URL, TIERS } from '../../../shared/tiers.js';
import { api } from '../../lib/business.js';
import { Alert, Field, btn, inputCls } from '../../components/ui.jsx';

// Metallic finish per plan. Dark text on all three keeps them readable.
export const METAL = {
  silver:   'border-[#8e969f] bg-gradient-to-br from-[#f4f6f8] via-[#c0c6cd] to-[#9aa2ab] text-[#1f2933]',
  gold:     'border-[#b8860b] bg-gradient-to-br from-[#fff1b8] via-[#f2c94c] to-[#c99a1c] text-[#3d2c00]',
  platinum: 'border-[#8f9bd0] bg-gradient-to-br from-[#ffffff] via-[#e3e8f8] to-[#b9c3ea] text-[#1e2350]',
};

function PaidForm() {
  const [tier, setTier] = useState('silver'); const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false); const [note, setNote] = useState({ kind: 'success', text: '' });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setNote({ text: '' });
    try {
      await api('/api/subscription/claim', { method: 'POST', body: { tier, reference } });
      setReference(''); setNote({ kind: 'success', text: 'Received. Your plan activates once we confirm the payment, and we will email you.' });
    } catch (x) { setNote({ kind: 'error', text: x.message }); }
    setBusy(false);
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-3xl bg-white p-5 shadow-premium">
      <h3 className="font-black">Already paid?</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Plan you paid for"><select className={inputCls} value={tier} onChange={(e) => setTier(e.target.value)}>
          {Object.entries(TIERS).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}</select></Field>
        <Field label="Transaction ID"><input className={inputCls} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="From your payment message" /></Field>
      </div>
      <Alert kind={note.kind}>{note.text}</Alert>
      <button className={btn.primary} disabled={busy || reference.trim().length < 5}>{busy ? 'Sending…' : 'Submit payment'}</button>
    </form>);
}

export default function Upgrade({ biz }) {
  const exp = biz.owner?.planExpiresAt?.toDate?.();
  const current = biz.isPro ? biz.owner.tier : null;
  return (
    <div className="space-y-4">
      <div className={`rounded-3xl p-5 shadow-premium ${current && METAL[current] ? `border-2 ${METAL[current]}` : 'bg-white'}`}>
        <p className="text-xs font-black uppercase tracking-wider opacity-60">Current plan</p>
        <p className="text-2xl font-black">{biz.isPro ? `Pro · ${TIERS[current]?.label || 'Pro'}` : 'Free'}</p>
        {biz.isPro && exp && <p className="text-sm opacity-80">Active until {exp.toLocaleDateString('en-UG', { dateStyle: 'long' })}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {Object.entries(TIERS).map(([key, t]) => (
          <div key={key} className={`flex flex-col items-center rounded-3xl border-2 p-5 text-center shadow-premium ${METAL[key]}`}>
            <p className="text-lg font-black">{t.label}</p>
            <p className="text-sm opacity-80">{t.months === 12 ? '1 year' : `${t.months} month${t.months > 1 ? 's' : ''}`}</p>
            <a href={PAY_URL} target="_blank" rel="noreferrer" aria-label={`Subscribe to ${t.label}`}
               className="mt-4 w-full rounded-full bg-[#111111] px-4 py-2.5 text-sm font-black text-white transition hover:bg-[#333333] active:scale-95">
              Subscribe
            </a>
          </div>))}
      </div>
      {biz.role === 'owner' && <PaidForm />}
      <p className="text-xs text-gray-500">Pro unlocks unlimited items, Excel import, EFRIS fiscalisation, multi-branch and the full ledger.</p>
    </div>);
}