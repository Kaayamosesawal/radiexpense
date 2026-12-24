import { useEffect, useMemo, useState } from 'react';
import { useBusiness } from '../lib/business.js';
import { hasFeature } from '../../shared/plans.js';
import Efris from '../features/books/Efris.jsx';
import { PERIODS, periodRange, useBooks } from '../hooks/useBooks.js';
import ProGate from '../features/inventory/ProGate.jsx';
import Overview from '../features/books/Overview.jsx';
import Journal from '../features/books/Journal.jsx';
import Reports from '../features/books/Reports.jsx';
import Tax from '../features/books/Tax.jsx';
import Expenses from '../features/books/Expenses.jsx';
import Budget from '../features/books/Budget.jsx';
import Savings from '../features/books/Savings.jsx';
import Loans from '../features/books/Loans.jsx';
import Adjust from '../features/books/Adjust.jsx';
import Aging from '../features/books/Aging.jsx';
import Assets from '../features/books/Assets.jsx';
import { postDepreciation } from '../lib/assetsStore.js';
import { Alert, inputCls } from '../components/ui.jsx';

// Which tabs need the shared period + journal data (the rest load their own).
const TABS = [['overview', 'Overview', true], ['journal', 'Journal'], ['reports', 'Reports', true], ['tax', 'Tax & EFRIS', true], ['efris', 'EFRIS documents', true], ['expenses', 'Expenses', true], ['assets', 'Assets & adjustments'], ['budget', 'Budget'], ['savings', 'Savings'], ['loans', 'Loans'], ['aging', 'Who owes who'], ['adjust', 'Adjust & reconcile']];

export default function LedgerPage() {
  const biz = useBusiness(); const [tab, setTab] = useState('overview'); const [kind, setKind] = useState('month');
  const range = useMemo(() => periodRange(kind), [kind]);
  const books = useBooks(biz, range);
  // Depreciation for finished months posts itself when the books are opened.
  useEffect(() => { if (!biz.loading && biz.isPro && (biz.can('view_reports') || biz.can('expenses'))) postDepreciation(biz).catch((e) => console.error('depreciation', e)); }, [biz.loading, biz.ownerUid, biz.isPro]); // eslint-disable-line react-hooks/exhaustive-deps
  if (biz.loading) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (!biz.can('view_reports') && !biz.can('expenses')) return <p className="p-6 font-bold">Your role doesn’t have access to the books.</p>;
  if (!hasFeature(biz, 'accounting')) return (
    <div className="space-y-3 p-4"><h1 className="text-xl font-black">Books</h1>
      <ProGate title="Business books & accounting" points={['Automatic double-entry from every sale, restock and stock adjustment', 'Profit & Loss, balance sheet, trial balance and cash flow, exportable to PDF', 'VAT summary and EFRIS fiscalisation for businesses that qualify', 'Expenses, budgets, savings goals and loan tracking in one place']} />
      <p className="text-center text-xs text-gray-500">Your sales and stock are still being recorded in the books on the Free plan. Upgrading unlocks them instantly.</p></div>);

  const period = PERIODS.find(([k]) => k === kind)?.[1];   // label shown on the printed statements
  const shared = { biz, books, range, period };
  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-xl font-black">Books</h1>
        <select className={`${inputCls} !w-auto`} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Period">{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`shrink-0 rounded-2xl px-4 py-2 text-sm font-black ${tab === k ? 'bg-radi-orange text-white shadow-orange' : 'bg-white text-gray-600 shadow-premium'}`}>{l}</button>)}
      </div>
      <Alert>{books.error}</Alert>
      {books.loading && TABS.find((t) => t[0] === tab)[2] ? <p className="text-sm text-gray-500">Loading…</p> : (<>
        {tab === 'overview' && <Overview {...shared} />}{tab === 'journal' && <Journal {...shared} />}{tab === 'reports' && <Reports {...shared} />}
        {tab === 'tax' && <Tax {...shared} />}{tab === 'efris' && <Efris {...shared} />}{tab === 'expenses' && <Expenses {...shared} />}{tab === 'assets' && <Assets biz={biz} />}
        {tab === 'budget' && <Budget biz={biz} />}{tab === 'savings' && <Savings biz={biz} />}{tab === 'loans' && <Loans biz={biz} />}{tab === 'aging' && <Aging biz={biz} />}{tab === 'adjust' && <Adjust biz={biz} />}
      </>)}
    </div>);
}