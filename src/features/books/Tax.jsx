import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';
import { useExpenses, periodRange } from '../../hooks/useBooks.js';
import { requeueEfris } from '../../lib/store.js';
import { saveTaxProfile } from '../../lib/booksStore.js';
import { VAT_THRESHOLD, efrisEligibility } from '../../lib/booksLedger.js';
import { exportVat } from '../../lib/booksPdf.js';
import { Alert, Chip, btn } from '../../components/ui.jsx';
import { Bar, Card, Empty, f, ugx } from './booksUi.jsx';

const TONE = { DONE: 'green', PENDING: 'amber', FAILED: 'red', DEAD: 'red' };
const LEVEL = { required: ['red', 'EFRIS required'], watch: ['amber', 'Approaching the threshold'], none: ['green', 'Not compulsory yet'] };

export default function Tax({ biz, books, range }) {
  const o = biz.ownerUid; const [msg, setMsg] = useState({ kind: 'success', text: '' });
  const r12 = periodRange('r12');
  const turnoverSales = useLive(() => o && query(collection(db, 'sales'), where('uid', '==', o), where('createdAt', '>=', r12.from), orderBy('createdAt', 'desc'), limit(5000)), [o]); // eslint-disable-line
  const jobs = useLive(() => o && query(collection(db, 'efrisQueue'), where('uid', '==', o), orderBy('createdAt', 'desc'), limit(30)), [o]);
  const exps = useExpenses(biz, range);

  const turnover = turnoverSales.items.reduce((s, x) => s + (x.lines || []).filter((l) => l.taxCategory !== 'exempt').reduce((a, l) => a + l.net, 0), 0);
  const u = biz.owner || {}; const elig = efrisEligibility({ turnover12m: turnover, vatRegistered: !!u.vatRegistered, designatedSector: !!u.efrisSector });
  const [tone, label] = LEVEL[elig.level]; const v = books.vat;
  const fisc = { done: books.sales.filter((s) => s.fiscalStatus === 'FISCALISED').length, wait: books.sales.filter((s) => ['PENDING', 'FISCAL_RETRYING'].includes(s.fiscalStatus)).length, failed: books.sales.filter((s) => s.fiscalStatus === 'FISCAL_FAILED').length };
  const noInvoice = exps.items.filter((e) => !e.efrisInvoiceNo && e.category !== 'Salaries & wages');

  // Payments over UGX 1M that may need 6% WHT if URA has designated you a withholding agent.
  const wht = exps.items.filter((e) => e.amount > 1_000_000 && !['Salaries & wages', 'Licences & taxes'].includes(e.category));
  const whtTax = wht.reduce((s, e) => s + Math.round((e.amount - (e.vat || 0)) * 0.06), 0);

  const setFlag = async (k, val) => { try { await saveTaxProfile(biz, { vatRegistered: k === 'v' ? val : !!u.vatRegistered, designatedSector: k === 's' ? val : !!u.efrisSector }); } catch (e) { setMsg({ kind: 'error', text: e.message }); } };
  const retry = async (id) => { try { await requeueEfris(id); setMsg({ kind: 'success', text: 'Job re-queued.' }); } catch (e) { setMsg({ kind: 'error', text: e.message }); } };

  return (
    <div className="space-y-4">
      <Alert kind={msg.kind}>{msg.text}</Alert>
      <Card title="Does my business need EFRIS?" action={<Chip tone={tone}>{label}</Chip>}>
        <p className="text-sm">{elig.why}</p>
        <div><div className="mb-1 flex justify-between text-xs text-gray-500"><span>Last 12 months taxable sales: <b>{ugx(turnover)}</b></span><span>VAT threshold {ugx(VAT_THRESHOLD)}</span></div><Bar value={turnover} max={VAT_THRESHOLD} tone={elig.level === 'required' ? 'bg-red-500' : 'bg-radi-orange'} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-orange-500" disabled={biz.role !== 'owner'} checked={!!u.vatRegistered} onChange={(e) => setFlag('v', e.target.checked)} />My business is registered for VAT</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-orange-500" disabled={biz.role !== 'owner'} checked={!!u.efrisSector} onChange={(e) => setFlag('s', e.target.checked)} />My sector is on URA’s list of designated EFRIS sectors</label>
        <p className="text-xs text-gray-500">Guide only, based on URA’s published rules (VAT threshold raised to UGX 300M from 1 July 2026; sector rule since 1 July 2025). Confirm with URA (0800 117 000).</p>
        <Link to="/profile" className="text-sm font-bold text-radi-orange underline">{u.efris?.enabled ? 'EFRIS is on. Edit settings' : 'Add your TIN and device number to switch EFRIS on'}</Link>
      </Card>

      <Card title="VAT summary" action={<button className={btn.primary} onClick={() => exportVat(biz, range, v)}>Export PDF</button>}>
        <div className="overflow-x-auto"><table className="w-full min-w-[22rem] text-sm"><thead><tr className="text-left text-xs text-gray-500"><th>Tax type</th><th className="text-right">Gross sales</th><th className="text-right">Excl. VAT</th><th className="text-right">VAT</th></tr></thead><tbody>
          {[['Standard-rated 18%', v.cat.standard], ['Zero-rated', v.cat.zero], ['Exempt', v.cat.exempt]].map(([n, c]) => <tr key={n} className="border-t"><td className="py-1.5">{n}</td><td className="text-right">{f(c.gross)}</td><td className="text-right">{f(c.net)}</td><td className="text-right">{c.vat ? f(c.vat) : ''}</td></tr>)}
          <tr className="border-t"><td className="py-1.5" colSpan={3}>Output VAT on sales</td><td className="text-right">{f(v.output)}</td></tr>
          <tr><td className="py-1.5" colSpan={3}>Less: VAT on returns</td><td className="text-right">{f(-v.returns)}</td></tr>
          <tr><td className="py-1.5" colSpan={3}>Less: input VAT on expenses (with EFRIS invoice)</td><td className="text-right">{f(-v.input)}</td></tr>
          <tr className="border-t font-black"><td className="py-1.5" colSpan={3}>VAT payable to URA</td><td className="text-right">{f(v.payable)}</td></tr></tbody></table></div>
        <p className="text-xs text-gray-500">Only sales are taxed automatically; claim input VAT by entering it on the expense together with the supplier’s EFRIS invoice number.</p>
      </Card>

      <Card title="Withholding and income tax (estimates)">
        <p className="text-sm">{wht.length} payment(s) over UGX 1M this period. If you are a designated withholding agent and they are not exempt, 6% WHT is about <b>{ugx(whtTax)}</b>.</p>
        <p className="text-sm">If you trade as a company, 30% of this period’s book profit is <b>{ugx(Math.max(books.pl.net, 0) * 0.3)}</b>.</p>
        {turnover >= 10_000_000 && turnover <= 150_000_000 && <p className="text-sm">Your turnover is in the presumptive tax range (UGX 10M to 150M), so presumptive rates may apply instead.</p>}
        <p className="text-xs text-gray-500">Book profit is not taxable profit. Confirm with your accountant before filing.</p>
      </Card>

      <Card title="Fiscalisation status (this period)">
        <div className="grid grid-cols-3 gap-2 text-center text-sm"><div className="rounded-2xl bg-green-50 p-3"><b className="block text-lg">{fisc.done}</b>Fiscalised</div><div className="rounded-2xl bg-amber-50 p-3"><b className="block text-lg">{fisc.wait}</b>Waiting / retrying</div><div className="rounded-2xl bg-red-50 p-3"><b className="block text-lg">{fisc.failed}</b>Failed</div></div>
        {noInvoice.length > 0 && <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-800"><b>{noInvoice.length} expense(s)</b> have no supplier EFRIS invoice number. URA does not allow an income-tax deduction for expenses without an e-invoice when the supplier must use EFRIS. Ask the supplier for one.</p>}
      </Card>

      <Card title="EFRIS queue">
        {!jobs.items.length && <Empty>No jobs yet.</Empty>}
        {jobs.items.map((j) => (
          <div key={j.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm">
            <span><Chip tone={TONE[j.status]}>{j.status}</Chip> <span className="ml-2">{j.type} · {String(j.refId).slice(0, 8)}</span>{j.fiscal?.fdn && <span className="ml-2 text-xs text-gray-500">FDN {j.fiscal.fdn}</span>}</span>
            <span className="text-xs text-gray-500">{j.lastError && `${j.lastError} (try ${j.attempts})`}</span>
            {['FAILED', 'DEAD'].includes(j.status) && <button className={btn.outline} onClick={() => retry(j.id)}>Retry</button>}
          </div>))}
      </Card>
    </div>);
}