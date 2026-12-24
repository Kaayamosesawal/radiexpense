// Cash basis: money actually collected, less money actually paid for stock and expenses.
import { tradingCash } from '../../lib/booksLedger.js';
import { ugx } from '../../hooks/useLive.js';

export default function TradingCash({ entries, label }) {
  const c = tradingCash(entries);
  const Row = ({ name, value }) => <div className="flex justify-between text-sm"><span className="text-gray-600">{name}</span><b>{ugx(value)}</b></div>;
  return (
    <div className="space-y-1 rounded-3xl bg-white p-4 shadow-premium">
      <h2 className="font-black">Cash left after restocking · {label}</h2>
      <Row name="Money collected from sales" value={c.collected} />
      <Row name="Less: paid for stock" value={c.stock} />
      <Row name="Less: expenses paid" value={c.expenses} />
      {c.assets !== 0 && <Row name={c.assets > 0 ? 'Less: paid for long-term assets' : 'Add: from assets sold'} value={Math.abs(c.assets)} />}
      {c.owner !== 0 && <Row name={c.owner > 0 ? 'Add: put in by owner' : 'Less: taken by owner'} value={Math.abs(c.owner)} />}
      <div className={`flex justify-between border-t pt-1 font-black ${c.left < 0 ? 'text-red-700' : 'text-green-700'}`}><span>Cash left</span><span>{ugx(c.left)}</span></div>
      <p className="text-xs text-gray-500">This is cash movement, not profit. Unsold stock is still yours, so profit only deducts the cost of what you have sold. Loans and savings are not included.</p>
    </div>);
}
