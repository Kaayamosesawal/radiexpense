import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { useState } from 'react';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';
import { createSavingsGoal } from '../../lib/booksStore.js';
import { moveSavings } from '../../lib/queued.js';
import { TENDERS } from '../../lib/booksLedger.js';
import { Alert, Field, btn, inputCls } from '../../components/ui.jsx';
import { Bar, Card, Empty, fmt, f, ugx } from './booksUi.jsx';

function Goal({ g, biz, onMsg }) {
  const [amt, setAmt] = useState(''); const [method, setMethod] = useState('cash'); const [busy, setBusy] = useState(false);
  const go = async (deposit) => { setBusy(true); try { const r = await moveSavings(biz, { goalId: g.id, amount: amt, deposit, method }); setAmt(''); onMsg({ kind: 'success', text: r.queued ? 'Saved on this device. The balance updates after it syncs.' : deposit ? 'Saved. Cash moved to your savings account.' : 'Withdrawn back to cash.' }); } catch (e) { onMsg({ kind: 'error', text: e.message }); } setBusy(false); };
  return (
    <div className="space-y-2 rounded-2xl border p-3">
      <div className="flex items-center justify-between"><b>{g.name}</b><b>{ugx(g.balance)}</b></div>
      {g.target > 0 && <><Bar value={g.balance} max={g.target} tone="bg-green-500" /><p className="text-xs text-gray-500">{Math.min(Math.round((g.balance / g.target) * 100), 100)}% of {ugx(g.target)}{g.balance >= g.target && ' 🎉 goal reached'}</p></>}
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${inputCls} !w-32`} type="number" min="1" placeholder="Amount" value={amt} onChange={(e) => setAmt(e.target.value)} />
        <select className={`${inputCls} !w-auto`} value={method} onChange={(e) => setMethod(e.target.value)}>{TENDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <button className={btn.primary} disabled={busy || !amt} onClick={() => go(true)}>Save</button><button className={btn.outline} disabled={busy || !amt} onClick={() => go(false)}>Withdraw</button>
      </div>
      {(g.history || []).slice(0, 3).map((h, i) => <p key={i} className="text-xs text-gray-500">{fmt(h.at)} · {h.amount > 0 ? '+' : ''}{f(h.amount)}</p>)}
    </div>);
}

export default function Savings({ biz }) {
  const o = biz.ownerUid; const [form, setForm] = useState({ name: '', target: '' }); const [msg, setMsg] = useState({ kind: 'success', text: '' });
  const goals = useLive(() => o && query(collection(db, 'savings'), where('uid', '==', o), orderBy('createdAt', 'desc'), limit(50)), [o]);
  const total = goals.items.reduce((s, g) => s + g.balance, 0);
  const add = async (e) => { e.preventDefault(); try { await createSavingsGoal(biz, form); setForm({ name: '', target: '' }); } catch (x) { setMsg({ kind: 'error', text: x.message }); } };
  return (
    <div className="space-y-4">
      <Alert kind={msg.kind}>{msg.text}</Alert><Alert>{goals.error}</Alert>
      <Card title="Savings goals" action={<b>{ugx(total)}</b>}>
        <p className="text-xs text-gray-500">Money you set aside stays in the books as your Savings Account (an asset), so it is not counted as spendable cash or as an expense.</p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={add}>
          <Field label="Goal"><input className={`${inputCls} !w-48`} placeholder="e.g. New fridge, tax fund" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Target (UGX, optional)"><input className={`${inputCls} !w-40`} type="number" min="0" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} /></Field>
          <button className={btn.primary} disabled={!form.name.trim()}>Add goal</button>
        </form>
      </Card>
      {!goals.items.length ? <Card><Empty>{goals.loading ? 'Loading…' : 'No goals yet. Add one above.'}</Empty></Card> : goals.items.map((g) => <Goal key={g.id} g={g} biz={biz} onMsg={setMsg} />)}
    </div>);
}