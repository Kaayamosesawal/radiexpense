import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';
import { issueDebitNote, registerGoods, requestFdnCheck } from '../../lib/store.js';
import { TENDERS } from '../../lib/booksLedger.js';
import { hasFeature } from '../../../shared/plans.js';
import { Alert, Chip, Field, btn, inputCls } from '../../components/ui.jsx';
import { Card, Empty, fmt, ugx } from './booksUi.jsx';

const STATUS = { FISCALISED: ['green', 'Fiscalised'], PENDING: ['amber', 'Waiting'], FISCAL_RETRYING: ['amber', 'Retrying'], FISCAL_FAILED: ['red', 'Failed'], TEST_ONLY: ['gray', 'Test only'] };
const JOB_TONE = { DONE: 'green', PENDING: 'amber', FAILED: 'red', DEAD: 'red' };
const blankNote = () => ({ noteId: `dn_${Date.now()}`, saleId: '', productId: '', amount: '', method: 'cash', reason: '' });
const cell = (v) => `"${String(v ?? '').replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;   // also stops spreadsheet formulas

function download(name, rows) {
  const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click(); URL.revokeObjectURL(url);
}

export default function Efris({ biz, books }) {
  if (!hasFeature(biz, 'efris')) return (
    <Card title="EFRIS e-invoicing"><p className="text-sm">E-invoices, e-receipts, credit and debit notes, stock sync and FDN checks come with the Gold and Platinum plans.</p>
      <Link to="/profile" className="text-sm font-bold text-radi-orange underline">See plans</Link></Card>);
  if (!biz.owner?.efris?.enabled) return (
    <Card title="EFRIS is off"><p className="text-sm">Add your TIN and device number to switch it on.</p>
      <Link to="/profile" className="text-sm font-bold text-radi-orange underline">Open Profile</Link></Card>);
  return <Panel biz={biz} books={books} />;
}

function Panel({ biz, books }) {
  const o = biz.ownerUid;
  const jobs = useLive(() => query(collection(db, 'efrisQueue'), where('uid', '==', o), orderBy('createdAt', 'desc'), limit(100)), [o]);
  const [msg, setMsg] = useState({ kind: 'success', text: '' }); const [busy, setBusy] = useState(false);
  const run = async (fn, ok) => {
    setBusy(true); setMsg({ kind: 'success', text: '' });
    try { await fn(); setMsg({ kind: 'success', text: ok }); return true; }
    catch (e) { setMsg({ kind: 'error', text: e.message }); return false; }
    finally { setBusy(false); }
  };

  const kind = biz.owner?.vatRegistered ? 'e-invoice' : 'e-receipt';
  const docs = books.sales.filter((s) => s.fiscalStatus && s.fiscalStatus !== 'NOT_ENABLED');
  const total = books.sales.reduce((s, x) => s + x.total, 0);
  const sent = books.sales.filter((s) => s.fiscalStatus === 'FISCALISED').reduce((s, x) => s + x.total, 0);
  const notes = jobs.items.filter((j) => ['CREDIT_NOTE', 'DEBIT_NOTE'].includes(j.type));

  return (
    <div className="space-y-4">
      <Alert kind={msg.kind}>{msg.text}</Alert>

      <Card title={`${kind === 'e-invoice' ? 'E-invoices' : 'E-receipts'} this period`} action={<button className={btn.outline} disabled={!docs.length} onClick={() => download('efris-documents.csv',
        [['Date', 'Sale', 'Total', 'Status', 'FDN', 'Verification code'], ...docs.map((s) => [new Date(s.createdAt).toISOString(), s.id, s.total, s.fiscalStatus, s.fdn, s.verificationCode])])}>Export CSV</button>}>
        <p className="text-sm">Sales recorded: <b>{ugx(total)}</b>. Fiscalised: <b>{ugx(sent)}</b>. Not fiscalised: <b>{ugx(total - sent)}</b>.</p>
        <p className="text-xs text-gray-500">This compares your own records only. It does not download what URA holds.</p>
        {!docs.length && <Empty>No documents in this period.</Empty>}
        <div className="max-h-80 overflow-y-auto">
          {docs.map((s) => { const [tone, label] = STATUS[s.fiscalStatus] || ['gray', s.fiscalStatus]; return (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm">
              <span>{fmt(s.createdAt)} · {s.id.slice(0, 8).toUpperCase()} <Chip tone={tone}>{label}</Chip></span><b>{ugx(s.total)}</b>
              {(s.fdn || s.fiscalError) && <span className="w-full text-xs text-gray-500">{s.fdn ? `FDN ${s.fdn}${s.verificationCode ? ` · code ${s.verificationCode}` : ''}` : s.fiscalError}</span>}
            </div>); })}
        </div>
      </Card>

      <Card title="Credit and debit notes">
        <p className="text-xs text-gray-500">A credit note is sent automatically when you record a return. Use the form below to charge more on an earlier invoice.</p>
        {biz.can('refund') && <DebitNote biz={biz} sales={docs} run={run} busy={busy} />}
        {notes.map((j) => <Job key={j.id} j={j} title={j.type === 'DEBIT_NOTE' ? 'Debit note' : 'Credit note'} />)}
      </Card>

      <Card title="Check a supplier's FDN">
        <FdnCheck biz={biz} run={run} busy={busy} />
        {jobs.items.filter((j) => j.type === 'FDN_CHECK').slice(0, 5).map((j) => (
          <Job key={j.id} j={j} title={`FDN ${j.payload?.fdn}`} note={j.fiscal && (j.fiscal.test ? 'Test mode: not checked with URA' : j.fiscal.raw?.found ? `Found${j.fiscal.raw.sellerName ? `: ${j.fiscal.raw.sellerName}` : ''}` : 'Not found')} />))}
      </Card>

      {biz.can('manage_inventory') && <Codes biz={biz} run={run} busy={busy} />}

      <Card title="Stock sync">
        {jobs.items.filter((j) => j.type.startsWith('STOCK') || j.type === 'GOODS').slice(0, 15).map((j) => <Job key={j.id} j={j} title={j.type.replace('_', ' ').toLowerCase()} />)}
        <p className="text-xs text-gray-500">Restocks, adjustments, write-offs and branch transfers are queued automatically while EFRIS is on.</p>
      </Card>
    </div>);
}

const Job = ({ j, title, note }) => (
  <div className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm">
    <span className="capitalize">{title}</span><Chip tone={JOB_TONE[j.status]}>{j.fiscal?.test ? 'TEST' : j.status}</Chip>
    <span className="w-full text-xs text-gray-500">{note || (!j.fiscal?.test && j.fiscal?.fdn ? `FDN ${j.fiscal.fdn}` : j.fiscal?.referenceNo ? `Awaiting approval, ref ${j.fiscal.referenceNo}` : j.lastError)}</span>
  </div>);

function DebitNote({ biz, sales, run, busy }) {
  const [f, setF] = useState(blankNote); const sale = sales.find((s) => s.id === f.saleId);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value, ...(k === 'saleId' && { productId: '' }) });
  const submit = async (e) => { e.preventDefault(); if (await run(() => issueDebitNote(biz, f), 'Debit note recorded and queued.')) setF(blankNote()); };
  return (
    <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2">
      <Field label="Invoice (from the selected period)"><select required className={inputCls} value={f.saleId} onChange={set('saleId')}><option value="">Choose…</option>{sales.map((s) => <option key={s.id} value={s.id}>{s.id.slice(0, 8).toUpperCase()} · {fmt(s.createdAt)} · {ugx(s.total)}</option>)}</select></Field>
      <Field label="Item"><select required className={inputCls} value={f.productId} onChange={set('productId')}><option value="">Choose…</option>{sale?.lines.map((l, i) => <option key={i} value={l.productId}>{l.name}</option>)}</select></Field>
      <Field label="Extra amount (UGX, VAT included)"><input required type="number" min="1" className={inputCls} value={f.amount} onChange={set('amount')} /></Field>
      <Field label="Paid now by"><select className={inputCls} value={f.method} onChange={set('method')}>{TENDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Reason" className="sm:col-span-2"><input required maxLength={200} className={inputCls} value={f.reason} onChange={set('reason')} /></Field>
      <button className={btn.primary} disabled={busy}>Issue debit note</button>
    </form>);
}

function FdnCheck({ biz, run, busy }) {
  const [fdn, setFdn] = useState('');
  return (
    <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (await run(() => requestFdnCheck(biz, fdn), 'Check queued. The answer appears below.')) setFdn(''); }}>
      <input className={inputCls} inputMode="numeric" maxLength={20} placeholder="Fiscal document number" aria-label="Fiscal document number" value={fdn} onChange={(e) => setFdn(e.target.value)} />
      <button className={btn.primary} disabled={busy || !fdn}>Check</button>
    </form>);
}

function Codes({ biz, run, busy }) {
  const o = biz.ownerUid;
  const products = useLive(() => query(collection(db, 'products'), where('uid', '==', o), limit(2000)), [o]);
  const [search, setSearch] = useState(''); const [codes, setCodes] = useState({});
  const missing = products.items.filter((p) => !p.efrisCode).length;
  const shown = products.items.filter((p) => (search ? p.name.toLowerCase().includes(search.toLowerCase()) : !p.efrisCode)).slice(0, 20);
  return (
    <Card title="Product codes" action={<Chip tone={missing ? 'amber' : 'green'}>{missing} without a code</Chip>}>
      <input className={inputCls} placeholder="Search all products" aria-label="Search products" value={search} onChange={(e) => setSearch(e.target.value)} />
      {shown.map((p) => (
        <div key={p.id} className="flex items-center gap-2 border-t py-2 text-sm">
          <span className="flex-1">{p.name}</span>
          <input className={`${inputCls} !w-40`} inputMode="numeric" placeholder="EFRIS code" aria-label={`EFRIS code for ${p.name}`} value={codes[p.id] ?? p.efrisCode ?? ''} onChange={(e) => setCodes({ ...codes, [p.id]: e.target.value })} />
          <button className={btn.outline} disabled={busy} onClick={() => run(() => registerGoods(biz, p, codes[p.id] ?? p.efrisCode), `${p.name} queued for registration.`)}>Save</button>
        </div>))}
    </Card>);
}
