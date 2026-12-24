import { useState } from 'react';
import { useExpenses } from '../../hooks/useBooks.js';
import { paySupplier, recordExpense } from '../../lib/booksStore.js';
import { EXPENSE_CATEGORIES, TENDERS } from '../../lib/booksLedger.js';
import { exportExpenses } from '../../lib/booksPdf.js';
import { Alert, Chip, Field, btn, inputCls } from '../../components/ui.jsx';
import { Card, Empty, fmt, f, today, ugx } from './booksUi.jsx';
import StockPurchases from './StockPurchases.jsx';

const BLANK = { date: today(), category: 'Rent', amount: '', method: 'cash', supplier: '', note: '', vat: '', efrisInvoiceNo: '' };

export default function Expenses({ biz, books, range }) {
  const all = useExpenses(biz, range);
  const exps = biz.role === 'owner' ? all : { ...all, items: all.items.filter((e) => (e.branchId || 'main') === biz.branchId) }; const [form, setForm] = useState(BLANK); const [busy, setBusy] = useState(false);
  const [note, setNote] = useState({ kind: 'success', text: '' }); const [pay, setPay] = useState({ amount: '', method: 'cash' });
  const owed = books.bs.liabilities.find((r) => r.code === '2000')?.amount || 0;
  const total = exps.items.reduce((s, e) => s + e.amount, 0);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const run = async (work, ok, reset) => { setBusy(true); setNote({ text: '' }); try { await work(); setNote({ kind: 'success', text: ok }); reset(); } catch (e) { setNote({ kind: 'error', text: e.message }); } setBusy(false); };

  return (
    <div className="space-y-4">
      <Alert kind={note.kind}>{note.text}</Alert><Alert>{exps.error}</Alert>
      <Card title="Record an expense">
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(() => recordExpense(biz, form), 'Expense recorded and posted to the books.', () => setForm(BLANK)); }}>
          <Field label="Date"><input className={inputCls} type="date" max={today()} value={form.date} onChange={set('date')} /></Field>
          <Field label="Category"><select className={inputCls} value={form.category} onChange={set('category')}>{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Amount paid (UGX)" required><input className={inputCls} type="number" min="1" required value={form.amount} onChange={set('amount')} /></Field>
          <Field label="Paid with"><select className={inputCls} value={form.method} onChange={set('method')}>{TENDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Supplier"><input className={inputCls} value={form.supplier} onChange={set('supplier')} /></Field>
          <Field label="Note"><input className={inputCls} value={form.note} onChange={set('note')} /></Field>
          <Field label="Supplier EFRIS invoice no. (needed for tax deduction)"><input className={inputCls} value={form.efrisInvoiceNo} onChange={set('efrisInvoiceNo')} /></Field>
          <Field label="Input VAT in the amount (optional)"><input className={inputCls} type="number" min="0" value={form.vat} onChange={set('vat')} /></Field>
          <div className="sm:col-span-2"><button className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Save expense'}</button></div>
        </form>
      </Card>

      <Card title="Owed to suppliers" action={<b>{ugx(owed)}</b>}>
        <p className="text-xs text-gray-500">Goods you received on credit stay here until you pay. Paying moves money out of cash and clears the debt.</p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(() => paySupplier(biz, pay), 'Supplier payment recorded.', () => setPay({ amount: '', method: 'cash' })); }}>
          <Field label="Amount (UGX)"><input className={`${inputCls} !w-40`} type="number" min="1" max={owed || undefined} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
          <Field label="Paid with"><select className={`${inputCls} !w-auto`} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{TENDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <button className={btn.primary} disabled={busy || !owed || !pay.amount}>Pay supplier</button>
        </form>
      </Card>

      <StockPurchases biz={biz} range={range} />

      <Card title={`Expenses this period · ${ugx(total)}`} action={<button className={btn.outline} disabled={!exps.items.length} onClick={() => exportExpenses(biz, range, exps.items)}>Export PDF</button>}>
        {!exps.items.length && <Empty>{exps.loading ? 'Loading…' : 'No expenses in this period.'}</Empty>}
        {exps.items.map((e) => (
          <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm">
            <span><b>{e.category}</b> {biz.branches?.length > 0 && <span className="text-xs">{biz.branches.find((b) => b.id === e.branchId)?.name || 'Head office'} </span>}<span className="text-xs text-gray-500">{fmt(e.date)}{(e.supplier || e.note) && ` · ${[e.supplier, e.note].filter(Boolean).join(' · ')}`}</span></span>
            <span className="flex items-center gap-2">{e.efrisInvoiceNo ? <Chip tone="green">EFRIS ✓</Chip> : <Chip tone="amber">No EFRIS invoice</Chip>}<b>{f(e.amount)}</b></span>
          </div>))}
      </Card>
    </div>);
}