import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { useState } from 'react';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';
import { createLoan } from '../../lib/booksStore.js';
import { repayLoan } from '../../lib/queued.js';
import { TENDERS, accruedInterest } from '../../lib/booksLedger.js';
import { FREQS, METHODS, RATE_PERIODS, buildTerms, chipText, interestLabel, interestOwing, payoff, schedule, suggestSplit } from '../../lib/loanTerms.js';
import { Alert, Chip, Field, btn, inputCls } from '../../components/ui.jsx';
import { Bar, Card, Empty, fmt, f, today, ugx } from './booksUi.jsx';

const HINT = {
  reducing: 'Interest is charged on what you still owe, so the interest part of each payment gets smaller. Each repayment clears interest first, then the loan.',
  flat: 'Interest is charged on the original amount for the whole term, so it does not fall as you repay. Example: 10% per month flat on 1,000,000 is 100,000 interest every month.',
  interest_only: 'You pay only interest each period, and the full amount borrowed in the last payment.',
  fixed_total: 'The lender simply says how much you must pay back in total. There is no rate to work with.',
};
const BLANK = { lender: '', principal: '', interestMethod: 'reducing', ratePct: '', ratePeriod: 'year', totalRepay: '', repayments: '', frequency: 'monthly', fee: '', startDate: today(), method: 'bank' };

function Loan({ l, biz, onMsg }) {
  const [amt, setAmt] = useState(''); const [tender, setTender] = useState('bank'); const [intOv, setIntOv] = useState(''); const [busy, setBusy] = useState(false);
  const accrued = accruedInterest(l), a = Number(amt) || 0;
  const sug = suggestSplit(l, a, accrued);
  const interest = intOv !== '' ? Math.min(Math.max(0, Number(intOv) || 0), a) : sug.interest, principal = a - interest;
  const over = a > 0 && principal > l.balance;
  const freqLabel = (FREQS.find((x) => x[0] === l.frequency) || FREQS[0])[1].toLowerCase();
  const pay = async () => {
    setBusy(true);
    try { const r = await repayLoan(biz, { loanId: l.id, amount: a, method: tender, principal, interest }); setAmt(''); setIntOv(''); onMsg({ kind: 'success', text: r.queued ? 'Repayment saved on this device. The balance updates after it syncs.' : `Repayment recorded: ${f(r.principal)} principal + ${f(r.interest)} interest.` }); }
    catch (e) { onMsg({ kind: 'error', text: e.message }); }
    setBusy(false);
  };
  return (
    <div className="space-y-2 rounded-2xl border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><b>{l.lender}</b>{l.status === 'paid' ? <Chip tone="green">Paid off</Chip> : <Chip tone="amber">{chipText(l)}</Chip>}</div>
      <Bar value={l.principalPaid} max={l.principal} tone="bg-green-500" />
      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <span>Borrowed<b className="block text-sm">{f(l.principal)}</b></span><span>Owing<b className="block text-sm">{f(l.balance)}</b></span>
        <span>{interestLabel(l)}<b className="block text-sm">{f(interestOwing(l, accrued))}</b></span><span>Instalment ({freqLabel})<b className="block text-sm">{f(l.installment)}</b></span>
      </div>
      {l.status !== 'paid' && <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${inputCls} !w-36`} type="number" min="1" placeholder="Pay (UGX)" value={amt} onChange={(e) => { setAmt(e.target.value); setIntOv(''); }} />
          <select className={`${inputCls} !w-auto`} value={tender} onChange={(e) => setTender(e.target.value)}>{TENDERS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
          <button className={btn.outline} onClick={() => { setAmt(String(payoff(l, accrued))); setIntOv(''); }}>Pay in full</button>
        </div>
        {a > 0 && <div className="space-y-1 rounded-xl bg-gray-50 p-2">
          <p className="text-xs text-gray-600">Split suggested from the loan terms. Change it to match your lender’s statement.</p>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="font-bold">Interest<input className={`${inputCls} !w-32`} type="number" min="0" max={a} value={intOv !== '' ? intOv : sug.interest} onChange={(e) => setIntOv(e.target.value)} /></label>
            <label className="font-bold">Principal<input className={`${inputCls} !w-32`} type="number" min="0" max={a} value={principal} onChange={(e) => setIntOv(String(Math.max(0, a - (Number(e.target.value) || 0))))} /></label>
            {intOv !== '' && <button type="button" className="underline" onClick={() => setIntOv('')}>Reset to suggestion</button>}
          </div>
          {over && <p className="text-xs font-bold text-red-600">Principal is more than the {f(l.balance)} you owe.</p>}
        </div>}
        <button className={btn.primary} disabled={busy || !a || over} onClick={pay}>{busy ? 'Saving…' : 'Record repayment'}</button>
      </div>}
      {(l.payments || []).slice(0, 3).map((p, i) => <p key={i} className="text-xs text-gray-500">{fmt(p.at)} · paid {f(p.amount)} ({f(p.principal)} principal, {f(p.interest)} interest)</p>)}
    </div>);
}

export default function Loans({ biz }) {
  const o = biz.ownerUid;
  const [form, setForm] = useState(BLANK); const [msg, setMsg] = useState({ kind: 'success', text: '' }); const [busy, setBusy] = useState(false);
  const loans = useLive(() => o && query(collection(db, 'loans'), where('uid', '==', o), orderBy('date', 'desc'), limit(50)), [o]);
  const owing = loans.items.reduce((s, l) => s + l.balance, 0), interest = loans.items.reduce((s, l) => s + l.interestPaid, 0);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const fixed = form.interestMethod === 'fixed_total';
  const terms = buildTerms(form), rows = schedule(form), fee = Number(form.fee) || 0;
  const add = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      const n = Math.floor(Number(form.repayments));
      if (fixed && !(Number(form.totalRepay) > Number(form.principal))) throw new Error('The total to repay must be more than the amount received.');
      if (!(n >= 1)) throw new Error('Enter how many repayments you will make.');
      const freq = (FREQS.find((x) => x[0] === form.frequency) || FREQS[0])[2];
      await createLoan(biz, { ...form, principal: Number(form.principal), ratePct: fixed ? 0 : Number(form.ratePct || 0), repayments: n, months: Math.max(1, Math.ceil((n * 12) / freq)), fee,
        installment: terms.installment, totalInterest: terms.totalInterest, totalRepay: terms.totalRepay, periodicInterest: terms.periodicInterest });
      setForm(BLANK); setMsg({ kind: 'success', text: 'Loan recorded. The money was added to your cash and the debt to your books.' });
    } catch (x) { setMsg({ kind: 'error', text: x.message }); }
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      <Alert kind={msg.kind}>{msg.text}</Alert><Alert>{loans.error}</Alert>
      <div className="grid grid-cols-2 gap-3"><div className="rounded-3xl bg-white p-4 shadow-premium"><p className="text-xs font-bold text-gray-500">Total owing</p><p className="text-lg font-black">{ugx(owing)}</p></div><div className="rounded-3xl bg-white p-4 shadow-premium"><p className="text-xs font-bold text-gray-500">Interest paid so far</p><p className="text-lg font-black">{ugx(interest)}</p></div></div>
      <Card title="Record a loan you took">
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={add}>
          <Field label="Lender (bank, SACCO, person)" required><input className={inputCls} value={form.lender} onChange={set('lender')} required /></Field>
          <Field label="Amount received (UGX)" required><input className={inputCls} type="number" min="1" value={form.principal} onChange={set('principal')} required /></Field>
          <Field label="How is interest charged?"><select className={inputCls} value={form.interestMethod} onChange={set('interestMethod')}>{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          {fixed
            ? <Field label="Total you must repay (UGX)" required><input className={inputCls} type="number" min="1" value={form.totalRepay} onChange={set('totalRepay')} required /></Field>
            : <Field label="Interest rate (%)"><div className="flex gap-2"><input className={inputCls} type="number" min="0" step="0.01" value={form.ratePct} onChange={set('ratePct')} /><select className={`${inputCls} !w-auto`} value={form.ratePeriod} onChange={set('ratePeriod')}>{RATE_PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div></Field>}
          <Field label="Number of repayments" required><input className={inputCls} type="number" min="1" step="1" value={form.repayments} onChange={set('repayments')} required /></Field>
          <Field label="How often do you pay?"><select className={inputCls} value={form.frequency} onChange={set('frequency')}>{FREQS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Upfront fee, if any (UGX)"><input className={inputCls} type="number" min="0" value={form.fee} onChange={set('fee')} /></Field>
          <Field label="Date received"><input className={inputCls} type="date" max={today()} value={form.startDate} onChange={set('startDate')} /></Field>
          <Field label="Received into"><select className={inputCls} value={form.method} onChange={set('method')}>{TENDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <p className="text-xs text-gray-500 sm:col-span-2">{HINT[form.interestMethod]}</p>
          {terms.installment > 0 && <div className="grid grid-cols-3 gap-2 rounded-2xl bg-gray-50 p-3 text-xs sm:col-span-2">
            <span>{form.interestMethod === 'interest_only' ? 'Each payment' : 'Instalment'}<b className="block text-sm">{ugx(terms.installment)}</b></span>
            <span>Total interest<b className="block text-sm">{ugx(terms.totalInterest)}</b></span>
            <span>Total cost{fee > 0 ? ' with fee' : ''}<b className="block text-sm">{ugx(terms.totalInterest + fee)}</b></span>
          </div>}
          {rows.length > 0 && <details className="text-xs sm:col-span-2"><summary className="cursor-pointer font-bold">See the repayment plan</summary>
            <div className="mt-1 max-h-48 overflow-auto"><table className="w-full"><thead><tr className="text-left text-gray-500"><th>#</th><th className="text-right">Pay</th><th className="text-right">Interest</th><th className="text-right">Principal</th><th className="text-right">Left</th></tr></thead>
              <tbody>{rows.map((r) => <tr key={r.no}><td>{r.no}</td><td className="text-right">{f(r.pay)}</td><td className="text-right">{f(r.interest)}</td><td className="text-right">{f(r.principal)}</td><td className="text-right">{f(r.balance)}</td></tr>)}</tbody></table></div></details>}
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2"><button className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Save loan'}</button></div>
        </form>
        <p className="text-xs text-gray-500">Figures above are estimates from the terms you enter; your lender’s statement is the final word, and you can overwrite the interest and principal split on every repayment. Interest and fees appear as an expense; the loan is a liability, not income.</p>
      </Card>
      {!loans.items.length ? <Card><Empty>{loans.loading ? 'Loading…' : 'No loans recorded.'}</Empty></Card> : loans.items.map((l) => <Loan key={l.id} l={l} biz={biz} onMsg={setMsg} />)}
    </div>);
}