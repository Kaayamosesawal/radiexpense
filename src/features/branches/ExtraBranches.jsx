import { getAuth } from 'firebase/auth';
import { useState } from 'react';
import { api } from '../../lib/business.js';
import { btn, inputCls } from '../../components/ui.jsx';

const PAY_API = import.meta.env.VITE_PAY_API || 'https://sliruspay.onrender.com';

async function pay(path, body) {
  const token = await getAuth().currentUser.getIdToken();
  const res = await fetch(`${PAY_API}${path}`, { method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) throw new Error(data.message || 'Payment server error');
  return data;
}

export default function ExtraBranches({ biz }) {
  const [f, setF] = useState({ slots: biz.extraBranches || 1, months: 1, network: 'mtn', phone: biz.owner?.phone || '' });
  const [quote, setQuote] = useState(null); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k, num) => (e) => { setF({ ...f, [k]: num ? Number(e.target.value) : e.target.value }); setQuote(null); };
  const phone = `256${f.phone.replace(/\D/g, '').replace(/^(256|0)/, '')}`;
  const run = async (work) => { setBusy(true); try { await work(); } catch (e) { setMsg(e.message); } setBusy(false); };
  const getPrice = () => run(async () => { setMsg(''); setQuote((await pay('/api/radiexpense/branches/quote', f)).quote); });
  const buy = () => run(async () => {
    const { reference } = await pay('/api/radiexpense/branches/initiate', { ...f, phone, expectedTotal: quote.total });
    setQuote(null); setMsg('Check your phone and enter your PIN.');
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 4000));
      const s = await pay(`/api/payments/status/${reference}?service=RADIEXPENSE`).catch(() => ({}));
      if (s.status === 'FAILED') return setMsg(s.message || 'Payment not completed.');
      if (s.status === 'SUCCESS') { await api('/api/billing/confirm', { method: 'POST', body: { reference } }); return setMsg('Paid. Your extra location is open.'); }
    }
    setMsg('Still waiting. If money left your account, do not pay again.');
  });
  return (
    <div className="space-y-2 rounded-3xl bg-white p-4 shadow-premium">
      <b>Buy extra locations</b>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs font-bold">How many<input className={inputCls} type="number" min="1" max="3" value={f.slots} onChange={set('slots', true)} /></label>
        <label className="text-xs font-bold">Months<input className={inputCls} type="number" min="1" max="12" value={f.months} onChange={set('months', true)} /></label>
        <select aria-label="Network" className={inputCls} value={f.network} onChange={set('network')}><option value="mtn">MTN MoMo</option><option value="airtel">Airtel Money</option></select>
        <input aria-label="Mobile Money number" className={inputCls} inputMode="tel" placeholder="07XXXXXXXX" value={f.phone} onChange={set('phone')} />
      </div>
      {quote
        ? <button type="button" className={btn.primary} disabled={busy} onClick={buy}>Pay UGX {quote.total.toLocaleString()}</button>
        : <button type="button" className={btn.outline} disabled={busy} onClick={getPrice}>Show price</button>}
      {msg && <p className="text-sm font-bold">{msg}</p>}
    </div>);
}
