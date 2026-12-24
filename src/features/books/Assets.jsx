// Long-term assets, plus the adjustments that keep profit and money in step with real life.
import { useState } from 'react';
import { collection, query, where } from 'firebase/firestore';
import { db } from '../../firebase/config.js';
import { useLive, ugx } from '../../hooks/useLive.js';
import { Alert, Field, btn, inputCls } from '../../components/ui.jsx';
import { TENDERS, EXPENSE_CATEGORIES } from '../../lib/booksLedger.js';
import { ASSET_CLASSES, assetRegister } from '../../lib/assets.js';
import { addAsset, addBill, adjustmentsQuery, bookBalances, cashCheck, MONEY_ACCOUNTS, ownerMoney, payAsset, payBill, revalueLand, sellAsset, writeOffDebt } from '../../lib/assetsStore.js';
import { readList } from '../../lib/syncQueues.js';
import { saleQueueKey } from '../../lib/workspace.js';
import { Card, Empty, today } from './booksUi.jsx';

const NEW_ASSET = { name: '', cls: 'machinery', cost: '', years: '5', residual: '', paidWith: 'cash', paid: '', supplier: '', efrisInvoiceNo: '', date: today() };
const Pay = ({ value, onChange, extra }) => (
  <select className={`${inputCls} !w-auto`} aria-label="Money from" value={value} onChange={(e) => onChange(e.target.value)}>
    {TENDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}{extra}</select>);

function AssetRow({ a, biz, run }) {
  const [value, setValue] = useState(''); const [method, setMethod] = useState('cash'); const owner = biz.role === 'owner';
  return (
    <div className="space-y-1 border-t py-2 text-sm">
      <div className="flex justify-between gap-2"><b>{a.name}{a.sold ? ' (sold)' : ''}</b><b>{ugx(a.sold ? 0 : a.book)}</b></div>
      <p className="text-xs text-gray-500">{ASSET_CLASSES[a.cls].label} · cost {ugx(a.cost)} · {a.months ? `depreciated ${ugx(a.accumulated)} over ${a.months / 12} years` : 'not depreciated'}{a.surplus > 0 && ` · rise in value ${ugx(a.surplus)}`}{a.owed > 0 && ` · still owed ${ugx(a.owed)}`}</p>
      {!a.sold && (
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${inputCls} !w-36`} type="number" min="0" placeholder="Amount (UGX)" aria-label={`Amount for ${a.name}`} value={value} onChange={(e) => setValue(e.target.value)} />
          <Pay value={method} onChange={setMethod} />
          {a.owed > 0 && <button type="button" className={btn.outline} onClick={() => run(() => payAsset(biz, a, { amount: value, method }), 'Payment recorded.')}>Pay</button>}
          {owner && a.owed <= 0 && <button type="button" className={btn.outline} onClick={() => window.confirm(`Sell or scrap ${a.name} for ${ugx(Number(value) || 0)}?`) && run(() => sellAsset(biz, a, { proceeds: value, method }), 'Recorded. Any gain or loss is in your profit.')}>Sell / scrap</button>}
          {owner && a.cls === 'land' && <button type="button" className={btn.outline} onClick={() => run(() => revalueLand(biz, a, value), 'New value recorded.')}>Set new value</button>}
        </div>)}
    </div>);
}

export default function Assets({ biz }) {
  const o = biz.ownerUid, owner = biz.role === 'owner';
  const adj = useLive(() => o && adjustmentsQuery(o), [o]);
  const credit = useLive(() => o && query(collection(db, 'sales'), where('uid', '==', o), where('credit', '==', true)), [o]);
  const [form, setForm] = useState(NEW_ASSET); const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const [msg, setMsg] = useState({ kind: 'success', text: '' }); const [busy, setBusy] = useState(false);
  const [debt, setDebt] = useState({ saleId: '', reason: '' });
  const [bill, setBill] = useState({ name: '', category: EXPENSE_CATEGORIES[0], amount: '', date: today() }); const [billMethod, setBillMethod] = useState('cash');
  const [own, setOwn] = useState({ amount: '', method: 'cash' });
  const [count, setCount] = useState({ code: '1010', counted: '' }); const [books, setBooks] = useState(null);

  const run = async (work, ok, after) => {
    setBusy(true); setMsg({ text: '' });
    try { const r = await work(); setMsg({ kind: 'success', text: typeof ok === 'function' ? ok(r) : ok }); after?.(); } catch (e) { setMsg({ kind: 'error', text: e.message }); }
    setBusy(false);
  };
  const register = assetRegister(adj.items || []);
  const paidBills = new Set((adj.items || []).filter((e) => e.kind === 'BILL_PAY').map((e) => e.billId));
  const bills = (adj.items || []).filter((e) => e.kind === 'BILL' && !paidBills.has(e.billId));
  const owing = (credit.items || []).filter((s) => s.balance > 0).sort((a, b) => a.createdAt - b.createdAt);
  const cls = ASSET_CLASSES[form.cls];
  const unsynced = readList(saleQueueKey(o)).length;

  return (
    <div className="space-y-4">
      <Alert kind={msg.kind}>{msg.text}</Alert><Alert>{adj.error?.message || adj.error}</Alert>

      <Card title="Add a long-term asset">
        <p className="text-xs text-gray-500">Things you use for more than a year. Buying one isn’t an expense: its cost is spread over its life as depreciation. Land isn’t depreciated.</p>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(() => addAsset(biz, form), 'Asset added to the books.', () => setForm(NEW_ASSET)); }}>
          <Field label="Name" required><input className={inputCls} required value={form.name} onChange={set('name')} /></Field>
          <Field label="Kind"><select className={inputCls} value={form.cls} onChange={(e) => setForm({ ...form, cls: e.target.value, years: String(ASSET_CLASSES[e.target.value].years || '') })}>{Object.entries(ASSET_CLASSES).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}</select></Field>
          <Field label="Cost (UGX)" required><input className={inputCls} type="number" min="1" required value={form.cost} onChange={set('cost')} /></Field>
          <Field label="Date bought"><input className={inputCls} type="date" max={today()} value={form.date} onChange={set('date')} /></Field>
          {cls.years > 0 && <Field label="Years you expect to use it"><input className={inputCls} type="number" min="0.5" step="any" value={form.years} onChange={set('years')} /></Field>}
          {cls.years > 0 && <Field label="Resale value at the end (UGX)"><input className={inputCls} type="number" min="0" value={form.residual} onChange={set('residual')} /></Field>}
          <Field label="Paid with"><Pay value={form.paidWith} onChange={(v) => setForm({ ...form, paidWith: v })} extra={<option value="owned">Already owned (no money paid now)</option>} /></Field>
          {form.paidWith !== 'owned' && <Field label="Paid now (blank = all of it)"><input className={inputCls} type="number" min="0" value={form.paid} onChange={set('paid')} /></Field>}
          <Field label="Seller"><input className={inputCls} value={form.supplier} onChange={set('supplier')} /></Field>
          <Field label="EFRIS invoice no."><input className={inputCls} value={form.efrisInvoiceNo} onChange={set('efrisInvoiceNo')} /></Field>
          <div className="sm:col-span-2"><button className={btn.primary} disabled={busy}>Save asset</button></div>
        </form>
      </Card>

      <Card title="Asset register" action={<b>{ugx(register.filter((a) => !a.sold).reduce((s, a) => s + a.book, 0))}</b>}>
        {!register.length && <Empty>No assets yet.</Empty>}
        {register.map((a) => <AssetRow key={a.id} a={a} biz={biz} run={run} />)}
      </Card>

      <Card title="Bills you owe but haven’t paid">
        <p className="text-xs text-gray-500">For example last month’s rent or wages. It counts against profit now, and money moves when you pay. Don’t also enter it under Expenses.</p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(() => addBill(biz, bill), 'Bill recorded.', () => setBill({ ...bill, name: '', amount: '' })); }}>
          <Field label="For"><input className={`${inputCls} !w-40`} required value={bill.name} onChange={(e) => setBill({ ...bill, name: e.target.value })} /></Field>
          <Field label="Category"><select className={`${inputCls} !w-auto`} value={bill.category} onChange={(e) => setBill({ ...bill, category: e.target.value })}>{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Amount"><input className={`${inputCls} !w-32`} type="number" min="1" required value={bill.amount} onChange={(e) => setBill({ ...bill, amount: e.target.value })} /></Field>
          <button className={btn.primary} disabled={busy}>Add bill</button>
        </form>
        {bills.map((b) => (
          <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm"><span>{b.name} · <b>{ugx(b.amount)}</b></span>
            <span className="flex gap-2"><Pay value={billMethod} onChange={setBillMethod} /><button type="button" className={btn.outline} disabled={busy} onClick={() => run(() => payBill(biz, b, billMethod), 'Bill paid.')}>Pay</button></span></div>))}
      </Card>

      {owner && (<>
        <Card title="Write off a debt that won’t be paid">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Unpaid sale"><select className={`${inputCls} !w-auto`} value={debt.saleId} onChange={(e) => setDebt({ ...debt, saleId: e.target.value })}>
              <option value="">Choose…</option>{owing.map((s) => <option key={s.id} value={s.id}>{s.customer?.name} · {ugx(s.balance)} · {new Date(s.createdAt).toLocaleDateString('en-UG')}</option>)}</select></Field>
            <Field label="Why"><input className={`${inputCls} !w-48`} value={debt.reason} onChange={(e) => setDebt({ ...debt, reason: e.target.value })} /></Field>
            <button type="button" className={btn.outline} disabled={busy || !debt.saleId} onClick={() => window.confirm('Write it off? This lowers profit and cannot be undone.') && run(() => writeOffDebt(biz, debt.saleId, debt.reason), 'Written off.', () => setDebt({ saleId: '', reason: '' }))}>Write off</button>
          </div>
        </Card>

        <Card title="Owner’s money">
          <p className="text-xs text-gray-500">Money you take for yourself isn’t a business expense, and money you add isn’t income. Record both so the cash agrees.</p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Amount"><input className={`${inputCls} !w-32`} type="number" min="1" value={own.amount} onChange={(e) => setOwn({ ...own, amount: e.target.value })} /></Field>
            <Field label="Money"><Pay value={own.method} onChange={(method) => setOwn({ ...own, method })} /></Field>
            {[[true, 'I took money'], [false, 'I put money in']].map(([out, l]) => <button key={l} type="button" className={btn.outline} disabled={busy || !own.amount} onClick={() => run(() => ownerMoney(biz, { ...own, out }), 'Recorded.', () => setOwn({ ...own, amount: '' }))}>{l}</button>)}
          </div>
        </Card>

        <Card title="Count your money">
          <p className="text-xs text-gray-500">Compare what you really hold with the books. A difference is recorded as cash over or short. Enter anything missing first (expenses, money you took). First time? Record the money you started with using “I put money in”, or it will show as profit.</p>
          {unsynced > 0 && <Alert>{unsynced} sale(s) on this device haven’t synced. Wait for them before counting.</Alert>}
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Where"><select className={`${inputCls} !w-auto`} value={count.code} onChange={(e) => setCount({ code: e.target.value, counted: '' })}>{MONEY_ACCOUNTS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select></Field>
            <Field label="You counted (UGX)"><input className={`${inputCls} !w-36`} type="number" min="0" value={count.counted} onChange={(e) => setCount({ ...count, counted: e.target.value })} /></Field>
            <button type="button" className={btn.outline} disabled={busy} onClick={() => run(async () => setBooks(await bookBalances(o)), '')}>Show book amount</button>
            <button type="button" className={btn.primary} disabled={busy || unsynced > 0 || count.counted === ''} onClick={() => window.confirm('Record the difference? It cannot be undone.') && run(() => cashCheck(biz, count), (d) => (d ? `Difference of ${ugx(d)} recorded.` : 'It matches the books.'), () => { setBooks(null); setCount({ ...count, counted: '' }); })}>Record count</button>
          </div>
          {books && <p className="text-sm">Books show <b>{ugx(books[count.code])}</b>{count.counted !== '' && <> · difference <b>{ugx(Number(count.counted) - books[count.code])}</b></>}</p>}
        </Card>
      </>)}
    </div>);
}
