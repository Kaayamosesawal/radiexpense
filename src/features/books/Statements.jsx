import { useMemo, useState } from 'react';
import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';
import { chipText, monthlyEquivalent } from '../../lib/loanTerms.js';
import { exportFinancialStatements } from '../../lib/statementsPdf.js';
import { Alert, btn, inputCls } from '../../components/ui.jsx';
import { SHead, SRow, f, ugx } from './booksUi.jsx';

// ── Financial statements: one printable report for lenders ──────────────────
// Period figures (P&L, balance sheet, cash flow) come from `books`, the same numbers as the other Reports tabs.
// The 12-month trend reads the journal directly so it does not depend on the period picker.

const C = { orange: '#ea580c', gray: '#6b7280', amber: '#d97706', green: '#16a34a', red: '#dc2626', blue: '#2563eb' };
const MONTHS = 12;
const LABEL = { 1100: 'Receivables (owed by customers)' };
const sum = (list, fn) => list.reduce((s, x) => s + fn(x), 0);
const short = (n) => {
  const a = Math.abs(n);
  const s = a >= 1e9 ? `${+(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${Math.round(a / 1e3)}K` : String(Math.round(a));
  return n < 0 ? `-${s}` : s;
};
const monthKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const asDate = (v) => {
  const d = typeof v === 'number' || v instanceof Date ? new Date(v) : v?.toDate?.();
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
};

// Last 12 months of net sales, costs and profit, worked out from journal lines (same accounts as the P&L)
function trend(entries) {
  const now = new Date(), rows = [];
  for (let i = MONTHS - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    rows.push({ key: monthKey(d), label: d.toLocaleString('en-GB', { month: 'short' }), sales: 0, costs: 0, interest: 0 });
  }
  const by = new Map(rows.map((r) => [r.key, r]));
  for (const e of entries) {
    const r = by.get(monthKey(e.createdAt));
    if (!r) continue;
    for (const l of e.lines || []) {
      const dr = Number(l.debit) || 0, cr = Number(l.credit) || 0;
      if (l.account === '4000') r.sales += cr - dr;
      else if (l.account === '4100') r.sales -= dr - cr;                       // returns reduce net sales
      else if (['5000', '5100', '5200', '6000', '6100'].includes(l.account)) { // COGS, write-offs, till short, expenses, interest & fees
        r.costs += dr - cr;
        if (l.account === '6100') r.interest += dr - cr;
      }
    }
  }
  return rows.map((r) => ({ ...r, profit: r.sales - r.costs }));
}

// Plain SVG bar chart (no chart library needed, and it prints cleanly).
function BarChart({ data, series, label }) {
  const W = 640, H = 230, L = 48, R = 8, T = 14, B = 26;
  const all = data.flatMap((d) => d.values);
  const max = Math.max(0, ...all), min = Math.min(0, ...all), span = max - min || 1;
  const y = (v) => T + ((max - v) / span) * (H - T - B);
  const slot = (W - L - R) / data.length, gap = slot * 0.24, bw = (slot - gap) / series.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={label}>
      {[0, 1, 2, 3, 4].map((i) => { const t = min + (span * i) / 4; return (
        <g key={i}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#e5e7eb" /><text x={L - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="#6b7280">{short(t)}</text></g>); })}
      <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="#9ca3af" />
      {data.map((d, i) => (
        <g key={d.label + i}>
          {d.values.map((v, j) => {
            const x = L + i * slot + gap / 2 + j * bw, top = Math.min(y(0), y(v));
            return (<g key={j}>
              <rect x={x} y={top} width={Math.max(bw - 1, 1)} height={Math.max(Math.abs(y(0) - y(v)), 1)} rx="2" fill={d.color || (v < 0 ? C.red : series[j].color)} />
              {data.length <= 6 && <text x={x + bw / 2} y={v >= 0 ? top - 4 : top + Math.abs(y(0) - y(v)) + 11} textAnchor="middle" fontSize="10" fontWeight="bold" fill="#374151">{short(v)}</text>}
            </g>);
          })}
          <text x={L + i * slot + slot / 2} y={H - 8} textAnchor="middle" fontSize="10" fill="#6b7280">{d.label}</text>
        </g>))}
    </svg>);
}

const Legend = ({ items }) => (
  <div className="mb-1 flex flex-wrap gap-3 text-xs text-gray-600">{items.map(([name, color]) => <span key={name} className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color }} />{name}</span>)}</div>);

const Stat = ({ label, value, note, tone }) => (
  <div className="rounded-2xl border p-3" style={{ breakInside: 'avoid' }}>
    <p className="text-xs font-bold text-gray-500">{label}</p>
    <p className="text-lg font-black" style={tone ? { color: tone } : undefined}>{value}</p>
    {note && <p className="text-xs text-gray-500">{note}</p>}
  </div>);

export default function Statements({ biz, books, range, period }) {
  const { pl, bs, cf } = books; const o = biz.ownerUid;
  const [lender, setLender] = useState(''); const [proposed, setProposed] = useState(''); const [busy, setBusy] = useState(false); const [pdfErr, setPdfErr] = useState('');
  const start = useMemo(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth() - (MONTHS - 1), 1).getTime(); }, []);
  const journal = useLive(() => o && query(collection(db, 'journalEntries'), where('uid', '==', o), where('createdAt', '>=', start)), [o, start]);
  const loans = useLive(() => o && query(collection(db, 'loans'), where('uid', '==', o), orderBy('date', 'desc'), limit(50)), [o]);

  const months = useMemo(() => trend(journal.items || []), [journal.items]);
  const first = months.findIndex((m) => m.sales || m.costs);
  const active = first < 0 ? [] : months.slice(first);
  const done = active.length > 1 ? active.slice(0, -1) : active;        // leave out the current, part-finished month
  const avgSales = done.length ? sum(done, (m) => m.sales) / done.length : 0;
  const avgProfit = done.length ? sum(done, (m) => m.profit) / done.length : 0;
  const avgBefore = done.length ? sum(done, (m) => m.profit + m.interest) / done.length : 0;   // profit before loan interest and fees

  const open = (loans.items || []).filter((l) => l.status !== 'paid');
  const existingMonthly = sum(open, monthlyEquivalent);                  // weekly and monthly loans put on the same footing
  const debtMonthly = existingMonthly + Number(proposed || 0);
  const cover = debtMonthly > 0 && done.length ? avgBefore / debtMonthly : null;
  const surplus = done.length ? avgBefore - debtMonthly : null;
  const de = bs.totalEquity > 0 ? (bs.totalLiabilities / bs.totalEquity).toFixed(2) : 'n/a';

  const name = biz.owner?.businessName || biz.owner?.name || 'Business';
  const when = [asDate(range?.from ?? range?.start), asDate(range?.to ?? range?.end)].filter(Boolean).join(' to ');
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  const flow = [
    { label: 'Net sales', values: [pl.netSales], color: C.orange },
    { label: 'Cost of goods', values: [pl.cogs], color: C.gray },
    { label: 'Expenses & other', values: [pl.opexTotal + pl.shrinkage + pl.cashShort + pl.interest], color: C.amber },
    { label: pl.net >= 0 ? 'Net profit' : 'Net loss', values: [pl.net], color: pl.net >= 0 ? C.green : C.red },
  ];
  const cash = [
    { label: 'Opening cash', values: [cf.opening], color: C.blue }, { label: 'Money in', values: [cf.inflow], color: C.green },
    { label: 'Money out', values: [cf.outflow], color: C.red }, { label: 'Closing cash', values: [cf.closing], color: C.blue },
  ];
  const spend = [...pl.opex.map((x) => ({ name: x.name, amount: x.amount })), { name: 'Loan interest & fees', amount: pl.interest }, { name: 'Write-offs & damaged returns', amount: pl.shrinkage }, { name: 'Till over/short', amount: pl.cashShort }]
    .filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 8);
  const spendMax = Math.max(1, ...spend.map((x) => x.amount));
  const downloadPdf = async () => {
    setBusy(true); setPdfErr('');
    try {
      await exportFinancialStatements({
        businessName: name, tin: biz.owner?.efris?.tin, brn: biz.owner?.brn, lender, period, when, pl, bs, cf, loans: loans.items || [], months, done, spend,
        proposed: Number(proposed) || 0, stats: { avgSales, avgProfit, avgBefore, debtMonthly, cover, surplus, de, mixedFreq: open.some((l) => l.frequency && l.frequency !== 'monthly') },
      });
    } catch (e) { setPdfErr(e?.message || 'Could not create the PDF.'); } finally { setBusy(false); }
  };

  const avoid = { breakInside: 'avoid' };
  const freqWord = (l) => (l.frequency === 'weekly' ? 'week' : l.frequency === 'biweekly' ? '2 weeks' : 'month');

  return (
    <div className="space-y-3">
      <style>{`@media print{body *{visibility:hidden}#fs-report,#fs-report *{visibility:visible}#fs-report{position:absolute;left:0;top:0;width:100%}.fs-hide{display:none!important}@page{margin:12mm}}`}</style>

      <div className="fs-hide space-y-2 rounded-3xl bg-white p-4 shadow-premium">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-sm font-bold">Prepared for (optional)<input className={inputCls} placeholder="Bank, SACCO or lender name" value={lender} onChange={(e) => setLender(e.target.value)} /></label>
          <label className="block text-sm font-bold">Monthly instalment you are applying for (UGX, optional)<input className={inputCls} type="number" min="0" value={proposed} onChange={(e) => setProposed(e.target.value)} /></label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button className={btn.primary} disabled={busy} onClick={downloadPdf}>{busy ? 'Preparing PDF…' : 'Download PDF'}</button>
          <button className={btn.outline} onClick={() => window.print()}>Print</button>
          <span className="text-xs text-gray-500">Pick the period at the top of Books first. Lenders may also ask for bank statements and tax returns.</span>
        </div>
        <Alert>{journal.error?.message || journal.error || pdfErr}</Alert>
      </div>

      <div id="fs-report" className="space-y-4 rounded-3xl bg-white p-4 shadow-premium">
        <div className="border-b pb-3">
          <h2 className="text-xl font-black">{name}</h2>
          <p className="font-bold">Financial statements: {period || 'selected period'}{when && ` (${when})`}</p>
          <p className="text-xs text-gray-500">Prepared {today}{lender && ` for ${lender}`}{biz.owner?.efris?.tin && `. TIN ${biz.owner.efris.tin}`}{biz.owner?.brn && `. BRN ${biz.owner.brn}`}. All amounts in UGX.</p>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat label="Net sales" value={ugx(pl.netSales)} />
          <Stat label="Gross profit" value={ugx(pl.grossProfit)} note={`${pl.grossMargin.toFixed(1)}% margin`} />
          <Stat label={pl.net >= 0 ? 'Net profit' : 'Net loss'} value={ugx(pl.net)} note={`${pl.netMargin.toFixed(1)}% margin`} tone={pl.net >= 0 ? C.green : C.red} />
          <Stat label="Closing cash & mobile money" value={ugx(cf.closing)} />
          <Stat label="Total assets" value={ugx(bs.totalAssets)} />
          <Stat label="Total liabilities" value={ugx(bs.totalLiabilities)} note={`Debt to equity: ${de}`} />
        </div>

        <section style={avoid}><h3 className="font-black">Income flow: where the money went</h3>
          <Legend items={[['Income', C.orange], ['Costs', C.gray], ['Other expenses', C.amber], ['Profit', C.green], ['Loss', C.red]]} />
          <BarChart data={flow} series={[{ name: 'Amount', color: C.orange }]} label="Net sales, costs and profit for the period" /></section>

        <section style={avoid}><h3 className="font-black">Last 12 months: income, profit and loss</h3>
          <Legend items={[['Net sales', C.orange], ['Profit', C.green], ['Loss', C.red]]} />
          {journal.loading ? <p className="text-sm text-gray-500">Loading…</p>
            : <BarChart data={months.map((m) => ({ label: m.label, values: [m.sales, m.profit] }))} series={[{ name: 'Net sales', color: C.orange }, { name: 'Profit', color: C.green }]} label="Monthly net sales and profit for the last 12 months" />}
          {done.length > 0 && <p className="text-xs text-gray-600">Completed months: average net sales {ugx(avgSales)}, average profit {ugx(avgProfit)}, profitable in {done.filter((m) => m.profit > 0).length} of {done.length}.</p>}</section>

        <section style={avoid}><h3 className="font-black">Cash flow</h3>
          <Legend items={[['Cash balance', C.blue], ['Money in', C.green], ['Money out', C.red]]} />
          <BarChart data={cash} series={[{ name: 'Amount', color: C.blue }]} label="Opening cash, money in, money out and closing cash" /></section>

        {spend.length > 0 && <section style={avoid}><h3 className="font-black">Biggest expenses</h3>
          <ul className="space-y-1 text-sm">{spend.map((x) => (
            <li key={x.name}><div className="flex justify-between gap-2"><span>{x.name}</span><b>{ugx(x.amount)}</b></div>
              <div className="h-2 rounded bg-gray-100"><div className="h-2 rounded" style={{ width: `${(x.amount / spendMax) * 100}%`, background: C.amber }} /></div></li>))}</ul></section>}

        <section style={avoid}><h3 className="font-black">Profit and loss</h3>
          <table className="w-full text-sm"><tbody>
            <SHead>Income</SHead><SRow label="Sales (excl. VAT)" amount={pl.sales} indent /><SRow label="Less: sales returns" amount={-pl.returns} indent /><SRow bold label="Net sales" amount={pl.netSales} />
            <SHead>Cost of goods sold</SHead><SRow label="Cost of goods sold" amount={pl.cogs} indent /><SRow bold label="Gross profit" amount={pl.grossProfit} note={`${pl.grossMargin.toFixed(1)}%`} />
            <SHead>Operating expenses</SHead>{pl.opex.map((x) => <SRow key={x.name} label={x.name} amount={x.amount} indent />)}<SRow bold label="Total operating expenses" amount={pl.opexTotal} />
            <SHead>Other</SHead><SRow label="Write-offs & damaged returns" amount={pl.shrinkage} indent /><SRow label="Till over/short" amount={pl.cashShort} indent /><SRow label="Loan interest & fees" amount={pl.interest} indent />
            <SRow bold label={pl.net >= 0 ? 'Net profit' : 'Net loss'} amount={pl.net} note={`${pl.netMargin.toFixed(1)}%`} />
          </tbody></table></section>

        <section style={avoid}><h3 className="font-black">Balance sheet</h3>
          <table className="w-full text-sm"><tbody>
            <SHead>Assets</SHead>{bs.assets.map((r) => <SRow key={r.code} label={LABEL[r.code] || `${r.code} ${r.name}`} amount={r.amount} indent />)}<SRow bold label="Total assets" amount={bs.totalAssets} />
            <SHead>Liabilities</SHead>{bs.liabilities.map((r) => <SRow key={r.code} label={`${r.code} ${r.name}`} amount={r.amount} indent />)}<SRow bold label="Total liabilities" amount={bs.totalLiabilities} />
            <SHead>Equity</SHead>{bs.equity.map((r) => <SRow key={r.name} label={r.name} amount={r.amount} indent />)}<SRow bold label="Total equity" amount={bs.totalEquity} />
            <SRow bold label="Liabilities + equity" amount={bs.totalLiabilities + bs.totalEquity} note={bs.balanced ? '✓ balanced' : '⚠ out of balance'} />
          </tbody></table></section>

        <section style={avoid}><h3 className="font-black">Cash flow statement</h3>
          <table className="w-full text-sm"><tbody>
            <SRow label="Opening cash & mobile money" amount={cf.opening} bold />{cf.rows.map((r) => <SRow key={r.type} label={r.label} amount={r.amount} indent />)}
            <SRow label="Net movement" amount={cf.inflow + cf.outflow} bold /><SRow label="Closing cash & mobile money" amount={cf.closing} bold />
          </tbody></table></section>

        <section style={avoid}><h3 className="font-black">Loans and repayment capacity</h3>
          {(loans.items || []).length > 0 && (
            <table className="mb-2 w-full text-sm"><thead><tr className="text-left text-xs text-gray-500"><th>Lender</th><th>Terms</th><th className="text-right">Borrowed</th><th className="text-right">Owing</th><th className="text-right">Instalment</th></tr></thead>
              <tbody>{loans.items.map((l) => <tr key={l.id}><td className="py-0.5">{l.lender}{l.status === 'paid' && ' (paid off)'}</td><td className="text-xs">{chipText(l)}</td><td className="text-right">{f(l.principal)}</td><td className="text-right">{f(l.balance)}</td><td className="text-right">{l.status === 'paid' ? '' : `${f(l.installment)} / ${freqWord(l)}`}</td></tr>)}</tbody></table>)}
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            <li>Debt to equity: <b>{de}</b></li>
            {done.length > 0 && <li>Average profit before loan interest and fees: <b>{ugx(avgBefore)}</b> a month</li>}
            {debtMonthly > 0 && <li>Monthly loan payments{Number(proposed) > 0 ? ' including the new loan' : ''}: <b>{ugx(debtMonthly)}</b>{open.some((l) => l.frequency && l.frequency !== 'monthly') && ' (weekly payments converted to a monthly figure)'}</li>}
            {cover !== null && <li>Repayment cover: <b>{cover.toFixed(2)} times</b> (profit before interest divided by monthly payments; lenders often look for 1.25 or more)</li>}
            {surplus !== null && debtMonthly > 0 && <li>Left over each month after loan payments: <b style={{ color: surplus >= 0 ? C.green : C.red }}>{ugx(surplus)}</b></li>}
          </ul>
          {!done.length && <p className="text-xs text-gray-500">Not enough completed months of sales to work out averages yet.</p>}</section>

        <section className="space-y-1 text-xs text-gray-600" style={avoid}>
          <p><b>Basis of preparation.</b> Prepared from the business’s own sales, stock and ledger records. These statements have not been audited. Sales are recorded when made, including sales on credit; money customers still owe appears as receivables. Prices include VAT; revenue is shown without VAT.</p>
          <div className="grid grid-cols-2 gap-6 pt-6"><p className="border-t pt-1">Owner or director’s signature</p><p className="border-t pt-1">Date</p></div>
        </section>
      </div>
    </div>);
}