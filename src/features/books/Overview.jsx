import { Bar, Card, Stat, ugx } from './booksUi.jsx';
import TradingCash from './TradingCash.jsx';
import ProfitCheck from './ProfitCheck.jsx';

/** Income flow: sales → cost of goods → expenses → interest → profit, plus where the money sits (cash, savings, loans, suppliers, VAT). */
export default function Overview({ books, biz }) {
  const { pl, bs, cf, vat, sales } = books;
  const bal = (list, code) => list.find((r) => r.code === code)?.amount || 0;
  const flow = [['Net sales', pl.netSales, 'bg-radi-orange'], ['Cost of goods', pl.cogs, 'bg-gray-400'], ['Operating expenses', pl.opexTotal, 'bg-amber-400'], ['Loan interest', pl.interest, 'bg-red-400'], ['Depreciation, bad debts & other', pl.otherTotal - pl.interest, 'bg-red-300'], [pl.net >= 0 ? 'Net profit' : 'Net loss', pl.net, pl.net >= 0 ? 'bg-green-500' : 'bg-red-600']];
  const pending = sales.filter((s) => ['PENDING', 'FISCAL_RETRYING', 'FISCAL_FAILED'].includes(s.fiscalStatus)).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat tone="dark" label="Net sales" value={ugx(pl.netSales)} sub={`${sales.length} sales`} />
        <Stat label="Gross profit" value={ugx(pl.grossProfit)} sub={`${pl.grossMargin.toFixed(1)}% margin`} />
        <Stat label="Expenses" value={ugx(pl.opexTotal + pl.otherTotal)} sub="operating, depreciation, interest, losses" />
        <Stat label={pl.net >= 0 ? 'Net profit' : 'Net loss'} value={ugx(pl.net)} sub={`${pl.netMargin.toFixed(1)}% of sales`} />
      </div>
      <ProfitCheck biz={biz} net={pl.net} />
      <TradingCash entries={books.period} label="this period" />
      <Card title="Income flow">
        <div className="space-y-2.5">{flow.map(([l, v, tone]) => (
          <div key={l}><div className="mb-1 flex justify-between text-sm"><span>{l}</span><b>{ugx(v)}</b></div><Bar value={Math.abs(v)} max={Math.abs(pl.netSales) || 1} tone={tone} /></div>))}</div>
        {pl.netSales === 0 && <p className="text-sm text-gray-500">No sales in this period yet. Everything fills in automatically as you sell, restock and record expenses.</p>}
      </Card>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label="Cash & mobile money" value={ugx(cf.closing)} sub={`${cf.inflow + cf.outflow >= 0 ? '+' : ''}${(cf.inflow + cf.outflow).toLocaleString()} this period`} />
        <Stat label="Savings" value={ugx(bal(bs.assets, '1050'))} sub="set aside in goals" />
        <Stat label="Loans owed" value={ugx(bal(bs.liabilities, '2200'))} sub="principal outstanding" />
        <Stat label="Owed to suppliers" value={ugx(bal(bs.liabilities, '2000'))} sub="goods received, not yet paid" />
        <Stat label="Stock on hand" value={ugx(bal(bs.assets, '1200'))} sub="at cost" />
        <Stat label="VAT payable (period)" value={ugx(vat.payable)} sub="output − returns − input" />
      </div>
      {pending > 0 && <p className="rounded-2xl bg-amber-50 p-3 text-sm font-bold text-amber-800">{pending} sale(s) in this period are not yet fiscalised with URA. See the Tax &amp; EFRIS tab.</p>}
      {books.truncated && <p className="rounded-2xl bg-amber-50 p-3 text-sm font-bold text-amber-800">Showing the latest 8,000 journal entries. Balances may be incomplete. Contact support to enable monthly closing.</p>}
    </div>);
}