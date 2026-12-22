import { useState } from 'react';
import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';
import { MANUAL_ACCOUNTS, CASH_CODES, CHART } from '../../lib/booksLedger.js';
import { postManualJournal, setPeriodLock } from '../../lib/booksStore.js';
import { matchStatement, parseStatement } from '../../lib/booksExtras.js';
import { Alert, Field, btn, inputCls } from '../../components/ui.jsx';
import { Card, f, fmt, today } from './booksUi.jsx';

const BLANK = { date: today(), debit: '', credit: '', amount: '', description: '' };

export default function Adjust({ biz }) {
  const o = biz.ownerUid; const [form, setForm] = useState(BLANK); const [lock, setLock] = useState(''); const [msg, setMsg] = useState({ kind: 'success', text: '' });
  const [wallet, setWallet] = useState(CASH_CODES[0]); const [rows, setRows] = useState([]); const [busy, setBusy] = useState(false);
  const live = useLive(() => o && query(collection(db, 'journalEntries'), where('uid', '==', o), orderBy('createdAt', 'desc'), limit(3000)), [o]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const run = async (work, ok) => { setBusy(true); try { await work(); setMsg({ kind: 'success', text: ok }); } catch (e) { setMsg({ kind: 'error', text: e.message }); } setBusy(false); };
  const upload = (e) => { const file = e.target.files[0]; if (file) run(async () => setRows(parseStatement(await file.text())), 'Statement loaded.'); e.target.value = ''; };
  const results = matchStatement(rows, live.items || [], wallet);
  const account = (k, label) => <Field label={label}><select className={inputCls} required value={form[k]} onChange={set(k)}><option value="">Choose account</option>{MANUAL_ACCOUNTS.map((c) => <option key={c} value={c}>{c} {CHART[c].name}</option>)}</select></Field>;

  return (
    <div className="space-y-4">
      <Alert kind={msg.kind}>{msg.text}</Alert><Alert>{live.error?.message || live.error}</Alert>
      <Card title="Adjusting journal entry">
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(async () => { await postManualJournal(biz, form); setForm(BLANK); }, 'Entry posted.'); }}>
          <Field label="Date"><input className={inputCls} type="date" max={today()} value={form.date} onChange={set('date')} /></Field>
          <Field label="Amount (UGX)"><input className={inputCls} type="number" min="1" required value={form.amount} onChange={set('amount')} /></Field>
          {account('debit', 'Debit')}{account('credit', 'Credit')}
          <Field label="Reason"><input className={inputCls} required value={form.description} onChange={set('description')} /></Field>
          <div className="self-end"><button className={btn.primary} disabled={busy}>Post entry</button></div>
        </form>
      </Card>
      <Card title="Lock a closed period" action={<span className="text-sm">{biz.owner?.booksLockedTo ? `Locked to ${fmt(biz.owner.booksLockedTo)}` : 'Not locked'}</span>}>
        <p className="text-xs text-gray-500">Nothing can be back-dated on or before the lock date. Only the owner can change it; leave the date empty to unlock.</p>
        <div className="flex gap-2"><input className={`${inputCls} !w-auto`} type="date" max={today()} value={lock} onChange={(e) => setLock(e.target.value)} aria-label="Lock date" />
          <button className={btn.outline} disabled={busy || biz.role !== 'owner'} onClick={() => run(() => setPeriodLock(biz, lock), lock ? 'Period locked.' : 'Period unlocked.')}>Save lock</button></div>
      </Card>
      <Card title="Match a bank or mobile money statement">
        <div className="flex flex-wrap gap-2"><select className={`${inputCls} !w-auto`} value={wallet} onChange={(e) => setWallet(e.target.value)} aria-label="Account">{CASH_CODES.map((c) => <option key={c} value={c}>{CHART[c]?.name || c}</option>)}</select>
          <input type="file" accept=".csv" onChange={upload} aria-label="Statement CSV" /></div>
        {rows.length > 0 && <p className="text-sm font-bold">{results.filter((r) => r.match).length} of {results.length} rows matched</p>}
        {results.map((r, i) => <div key={i} className="flex justify-between gap-2 border-t py-1.5 text-sm"><span>{fmt(r.at)} · <span className="text-xs text-gray-500">{r.match ? r.match.description || r.match.eventType : `Not in the books: ${r.text}`}</span></span><b className={r.match ? 'text-green-700' : 'text-red-600'}>{f(r.amount)}</b></div>)}
      </Card>
    </div>);
}
