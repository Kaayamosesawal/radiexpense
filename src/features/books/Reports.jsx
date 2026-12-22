import { useState } from 'react';
import { exportBalanceSheet, exportCashFlow, exportPnl, exportTrial } from '../../lib/booksPdf.js';
import { btn } from '../../components/ui.jsx';
import { Card, SHead, SRow, f } from './booksUi.jsx';
import Statements from './Statements.jsx';

const TABS = [['fs', 'Financial statements'], ['pnl', 'Profit & Loss'], ['bs', 'Balance sheet'], ['tb', 'Trial balance'], ['cf', 'Cash flow']];

export default function Reports({ biz, books, range, period }) {
  const [tab, setTab] = useState('fs'); const { pl, bs, tb, cf } = books;
  const exp = { pnl: () => exportPnl(biz, range, pl), bs: () => exportBalanceSheet(biz, range, bs), tb: () => exportTrial(biz, range, tb), cf: () => exportCashFlow(biz, range, cf) }[tab];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">{TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={tab === k ? btn.primary : btn.outline}>{l}</button>)}</div>
      {tab === 'fs' ? <Statements biz={biz} books={books} range={range} period={period} /> : (
      <Card title={TABS.find((t) => t[0] === tab)[1]} action={<button className={btn.primary} onClick={exp}>Export PDF</button>}>
        <table className="w-full text-sm"><tbody>
          {tab === 'pnl' && (<>
            <SHead>Income</SHead><SRow label="Sales (excl. VAT)" amount={pl.sales} indent /><SRow label="Less: sales returns" amount={-pl.returns} indent /><SRow bold label="Net sales" amount={pl.netSales} />
            <SHead>Cost of goods sold</SHead><SRow label="Cost of goods sold" amount={pl.cogs} indent /><SRow bold label="Gross profit" amount={pl.grossProfit} note={`${pl.grossMargin.toFixed(1)}%`} />
            <SHead>Operating expenses</SHead>{pl.opex.map((o) => <SRow key={o.name} label={o.name} amount={o.amount} indent />)}<SRow bold label="Total operating expenses" amount={pl.opexTotal} />
            <SHead>Other</SHead><SRow label="Write-offs & damaged returns" amount={pl.shrinkage} indent /><SRow label="Till over/short" amount={pl.cashShort} indent /><SRow label="Loan interest & fees" amount={pl.interest} indent />
            <SRow bold label={pl.net >= 0 ? 'Net profit' : 'Net loss'} amount={pl.net} note={`${pl.netMargin.toFixed(1)}%`} /></>)}
          {tab === 'bs' && (<>
            <SHead>Assets</SHead>{bs.assets.map((r) => <SRow key={r.code} label={`${r.code} ${r.name}`} amount={r.amount} indent />)}<SRow bold label="Total assets" amount={bs.totalAssets} />
            <SHead>Liabilities</SHead>{bs.liabilities.map((r) => <SRow key={r.code} label={`${r.code} ${r.name}`} amount={r.amount} indent />)}<SRow bold label="Total liabilities" amount={bs.totalLiabilities} />
            <SHead>Equity</SHead>{bs.equity.map((r) => <SRow key={r.name} label={r.name} amount={r.amount} indent />)}<SRow bold label="Total equity" amount={bs.totalEquity} />
            <SRow bold label="Liabilities + equity" amount={bs.totalLiabilities + bs.totalEquity} note={bs.balanced ? '✓ balanced' : '⚠ out of balance'} /></>)}
          {tab === 'tb' && (<><tr className="text-xs text-gray-500"><td>Account</td><td className="text-right">Debit</td><td className="text-right">Credit</td></tr>
            {tb.rows.map((r) => <tr key={r.code}><td className="py-1">{r.code} {r.name}</td><td className="text-right">{r.debit ? f(r.debit) : ''}</td><td className="text-right">{r.credit ? f(r.credit) : ''}</td></tr>)}
            <tr className="border-t font-black"><td className="py-1.5">Total</td><td className="text-right">{f(tb.debit)}</td><td className="text-right">{f(tb.credit)}</td></tr></>)}
          {tab === 'cf' && (<><SRow label="Opening cash & mobile money" amount={cf.opening} bold />{cf.rows.map((r) => <SRow key={r.type} label={r.label} amount={r.amount} indent />)}
            <SRow label="Net movement" amount={cf.inflow + cf.outflow} bold /><SRow label="Closing cash & mobile money" amount={cf.closing} bold /></>)}
        </tbody></table>
        <p className="text-xs text-gray-500">Figures come straight from the journal, so they always agree with your sales, stock and expenses. Prices are VAT-inclusive; revenue is shown without VAT.</p>
      </Card>)}
    </div>);
}