import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getAuth } from 'firebase/auth';
import { X } from 'lucide-react';
import { BUSINESS_TYPES, TIERS } from '../../../shared/tiers.js';
import { api } from '../../lib/business.js';
import { Alert, Field, btn, inputCls } from '../../components/ui.jsx';

const PAY_API = import.meta.env.VITE_PAY_API || 'https://sliruspay.onrender.com';
const ugx = (n) => `UGX ${Number(n).toLocaleString('en-US')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NETWORKS = [['mtn', 'MTN MoMo'], ['airtel', 'Airtel Money']];
const STEPS = ['Business', 'Plan', 'Review'];

async function payApi(path, body) {
  const token = await getAuth().currentUser.getIdToken();
  let res;
  try {
    res = await fetch(`${PAY_API}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
  } catch { throw new Error('Could not reach the payment server. Check your connection and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) throw new Error(data.message || data.error || `Payment server error (${res.status})`);
  return data;
}

/** 0772123456, +256772123456 or 772123456 -> 256772123456 */
const toMsisdn = (v) => {
  const d = String(v).replace(/\D/g, '').replace(/^(256|0)/, '');
  return /^7\d{8}$/.test(d) ? `256${d}` : null;
};

export default function SubscribeModal({ biz, onClose }) {
  const o = biz.owner || {};
  const [step, setStep] = useState(0);
  const [tier, setTier] = useState('silver');
  const [months, setMonths] = useState(1);
  const [network, setNetwork] = useState('mtn');
  const [phone, setPhone] = useState(o.phone || '');
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);   // { phase: 'waiting' | 'done' | 'failed' | 'slow', ... }
  const alive = useRef(true);
  const waiting = result?.phase === 'waiting';

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && !waiting && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [waiting, onClose]);

  // The server decides the price, so ask it whenever the plan or duration changes.
  useEffect(() => {
    let stale = false;
    setQuote(null); setError('');
    payApi('/api/radiexpense/quote', { service: 'RADIEXPENSE', tier, months })
      .then((d) => !stale && setQuote(d.quote))
      .catch((e) => !stale && setError(e.message));
    return () => { stale = true; };
  }, [tier, months]);

  const msisdn = toMsisdn(phone);
  const ready = quote && quote.tier === tier && msisdn && !quote.exceedsMobileMoneyLimit;

  async function watch(reference) {
    for (let i = 0; i < 60 && alive.current; i++) {
      await sleep(4000);
      try {
        const s = await payApi(`/api/payments/status/${reference}?service=RADIEXPENSE`);
        if (s.status === 'FAILED') return alive.current && setResult({ phase: 'failed', reference, message: s.message });
        if (s.status === 'SUCCESS') {
          const c = await api('/api/billing/confirm', { method: 'POST', body: { reference } });
          if (c.state === 'active') return alive.current && setResult({ phase: 'done', reference, expiresAt: c.expiresAt });
        }
      } catch { /* a dropped request is retried on the next round */ }
    }
    if (alive.current) setResult({ phase: 'slow', reference });
  }

  async function pay() {
    setBusy(true); setError('');
    try {
      const d = await payApi('/api/radiexpense/initiate', { service: 'RADIEXPENSE', tier, months: quote.months, network, phone: msisdn, expectedTotal: quote.total });
      setResult({ phase: 'waiting', reference: d.reference });
      watch(d.reference);
    } catch (e) { setError(e.message); }
    setBusy(false);
  }

  const details = [['Business', o.businessName], ['Business type', BUSINESS_TYPES[o.businessType]?.label], ['Owner', o.fullName], ['Email', o.email || getAuth().currentUser?.email],
    ['Phone', o.phone], ['Address', o.address], ['District', o.district], ['URA TIN', o.tin], ['BRN / ERN', o.brn]];

  const Lines = ({ rows }) => (
    <dl className="space-y-1.5 rounded-2xl bg-gray-50 p-4 text-sm">
      {rows.filter(Boolean).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-gray-500">{k}</dt><dd className="break-all text-right font-bold">{v || '—'}</dd></div>)}
    </dl>);

  const price = quote && [
    [`${ugx(quote.monthly)} × ${quote.months} month${quote.months > 1 ? 's' : ''}`, ugx(quote.subtotal)],
    quote.discount > 0 && ['7% discount', `− ${ugx(quote.discount)}`],
    quote.setupFee > 0 && ['One-time setup fee', ugx(quote.setupFee)],
    ['Total to pay', ugx(quote.total)],
  ];

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
      <div role="dialog" aria-modal="true" aria-label="Subscribe to RadiExpense Pro" className="max-h-[92vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-t-3xl bg-white p-5 shadow-premium sm:rounded-3xl">
        <div className="flex items-start justify-between">
          <div><h2 className="text-lg font-black">Subscribe to Pro</h2>{!result && <p className="text-xs text-gray-500">Step {step + 1} of 3: {STEPS[step]}</p>}</div>
          <button type="button" aria-label="Close" disabled={waiting} className="rounded-full p-1 disabled:opacity-30" onClick={onClose}><X size={20} /></button>
        </div>

        {!result && step === 0 && (<>
          <Lines rows={details} />
          <p className="text-xs text-gray-500">These appear on your receipt. To change them, close this and press Edit on your profile.</p>
          <button type="button" className={`${btn.primary} w-full`} onClick={() => setStep(1)}>Continue</button>
        </>)}

        {!result && step === 1 && (<>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Plan"><select className={inputCls} value={tier} onChange={(e) => { setTier(e.target.value); setMonths(1); }}>
              {Object.entries(TIERS).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}</select></Field>
            <Field label="Duration">
              <select className={inputCls} disabled={!quote || quote.firstTime} value={quote?.firstTime ? quote.months : months} onChange={(e) => setMonths(Number(e.target.value))}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m} month{m > 1 ? 's' : ''}{m >= 4 ? ' (7% off)' : ''}</option>)}
              </select>
            </Field>
          </div>
          {quote?.firstTime && <p className="text-xs text-gray-600">Your first {quote.label} subscription is 3 months plus a one-time setup fee. After that you can choose 1 to 12 months.</p>}
          {quote?.waived && <p className="text-xs font-bold text-green-700">No setup fee or 3-month minimum for you.</p>}
          <fieldset>
            <legend className="mb-1 text-xs font-bold text-gray-600">Pay with</legend>
            <div className="grid grid-cols-2 gap-2">
              {NETWORKS.map(([k, l]) => (
                <label key={k} className={`cursor-pointer rounded-2xl border p-3 text-center text-sm font-black ${network === k ? 'border-orange-400 bg-orange-50' : 'border-gray-200'}`}>
                  <input type="radio" name="network" className="sr-only" checked={network === k} onChange={() => setNetwork(k)} />{l}</label>))}
            </div>
          </fieldset>
          <Field label="Mobile Money number"><input className={inputCls} inputMode="tel" placeholder="07XXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          {quote ? <Lines rows={price} /> : !error && <p className="text-sm text-gray-500">Getting your price… this can take a minute if the server is waking up.</p>}
          {quote?.exceedsMobileMoneyLimit && <Alert kind="error">This is above the Mobile Money limit of {ugx(quote.mobileMoneyLimit)}. Choose fewer months.</Alert>}
          <Alert kind="error">{error}</Alert>
          <div className="flex gap-2"><button type="button" className={btn.outline} onClick={() => setStep(0)}>Back</button>
            <button type="button" className={`${btn.primary} flex-1`} disabled={!ready} onClick={() => setStep(2)}>Review</button></div>
        </>)}

        {!result && step === 2 && quote && (<>
          <Lines rows={[['Business', o.businessName], ['Plan', `${quote.label} (Pro)`], ['Duration', `${quote.months} month${quote.months > 1 ? 's' : ''}`],
            ['Pay with', NETWORKS.find(([k]) => k === network)[1]], ['Number', msisdn]]} />
          <Lines rows={price} />
          <p className="text-xs text-gray-500">Your PDF receipt is emailed after payment, and the amount is recorded as an expense in your books.</p>
          <Alert kind="error">{error}</Alert>
          <div className="flex gap-2"><button type="button" className={btn.outline} disabled={busy} onClick={() => setStep(1)}>Back</button>
            <button type="button" className={`${btn.primary} flex-1`} disabled={busy || !ready} onClick={pay}>{busy ? 'Sending prompt…' : `Pay ${ugx(quote.total)}`}</button></div>
        </>)}

        {result && (<div role="status" className="space-y-3 py-4 text-center">
          {waiting && <><p className="text-lg font-black">Check your phone</p><p className="text-sm text-gray-600">Enter your Mobile Money PIN to approve. Keep this window open.</p></>}
          {result.phase === 'done' && <><p className="text-lg font-black text-green-700">Payment received</p><p className="text-sm text-gray-600">Your plan is active until {new Date(result.expiresAt).toLocaleDateString('en-UG', { dateStyle: 'long' })}. Your receipt is on its way by email.</p></>}
          {result.phase === 'failed' && <><p className="text-lg font-black text-red-700">Payment not completed</p><p className="text-sm text-gray-600">{result.message || 'The payment was declined or cancelled.'}</p></>}
          {result.phase === 'slow' && <><p className="text-lg font-black">Still waiting for confirmation</p><p className="text-sm text-gray-600">If money left your account, do not pay again. Your plan activates automatically once it is confirmed.</p></>}
          <p className="break-all text-xs text-gray-400">Ref {result.reference}</p>
          {result.phase === 'failed' && <button type="button" className={btn.primary} onClick={() => setResult(null)}>Try again</button>}
          {!waiting && <button type="button" className={btn.outline} onClick={onClose}>Close</button>}
        </div>)}
      </div>
    </div>, document.body);
}
