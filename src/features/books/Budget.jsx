import { collection, query, where } from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'react';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';
import { useExpenses } from '../../hooks/useBooks.js';
import { saveBudget } from '../../lib/booksStore.js';
import { EXPENSE_CATEGORIES, monthKey, monthRange } from '../../lib/booksLedger.js';
import { Alert, btn, inputCls } from '../../components/ui.jsx';
import { Bar, Card, f, ugx } from './booksUi.jsx';

const prevMonth = (k) => { const [y, m] = k.split('-').map(Number); return monthKey(new Date(y, m - 2, 1)); };

export default function Budget({ biz }) {
  const o = biz.ownerUid; const [month, setMonth] = useState(monthKey()); const [draft, setDraft] = useState({}); const [msg, setMsg] = useState({ kind: 'success', text: '' });
  const range = useMemo(() => monthRange(month), [month]);
  const doc = useLive(() => o && query(collection(db, 'budgets'), where('uid', '==', o), where('month', '==', month)), [o, month]);
  const prev = useLive(() => o && query(collection(db, 'budgets'), where('uid', '==', o), where('month', '==', prevMonth(month))), [o, month]);
  const exps = useExpenses(biz, range);
  useEffect(() => { setDraft(doc.items[0]?.items || {}); }, [doc.items]);

  const actual = useMemo(() => { const m = {}; exps.items.forEach((e) => { m[e.category] = (m[e.category] || 0) + e.amount; }); return m; }, [exps.items]);
  const planned = Object.values(draft).reduce((s, v) => s + (Number(v) || 0), 0), spent = Object.values(actual).reduce((s, v) => s + v, 0);
  const cats = [...new Set([...EXPENSE_CATEGORIES, ...Object.keys(actual)])];
  const save = async () => { try { await saveBudget(biz, month, draft); setMsg({ kind: 'success', text: 'Budget saved.' }); } catch (e) { setMsg({ kind: 'error', text: e.message }); } };

  return (
    <Card title="Monthly budget vs actual" action={<input className={`${inputCls} !w-auto`} type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />}>
      <Alert kind={msg.kind}>{msg.text}</Alert>
      <div className="grid grid-cols-3 gap-2 text-center text-sm"><div className="rounded-2xl bg-orange-50 p-3"><b className="block">{ugx(planned)}</b>Budgeted</div><div className="rounded-2xl bg-orange-50 p-3"><b className="block">{ugx(spent)}</b>Spent</div>
        <div className={`rounded-2xl p-3 ${planned - spent < 0 ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}><b className="block">{ugx(planned - spent)}</b>{planned - spent < 0 ? 'Over budget' : 'Left'}</div></div>
      <div className="space-y-3">
        {cats.map((c) => { const b = Number(draft[c]) || 0, a = actual[c] || 0, over = b > 0 && a > b; return (
          <div key={c}><div className="flex items-center justify-between gap-2 text-sm"><span className="font-bold">{c}</span>
            <span className={`text-xs ${over ? 'font-black text-red-600' : 'text-gray-500'}`}>{f(a)} spent{b > 0 && ` · ${Math.round((a / b) * 100)}%`}</span>
            <input className={`${inputCls} !w-32 !p-1.5`} type="number" min="0" placeholder="Budget" aria-label={`${c} budget`} value={draft[c] ?? ''} onChange={(e) => setDraft({ ...draft, [c]: e.target.value })} /></div>
            {(b > 0 || a > 0) && <div className="mt-1"><Bar value={a} max={b || a} tone={over ? 'bg-red-500' : a > b * 0.8 ? 'bg-amber-400' : 'bg-green-500'} /></div>}</div>); })}
      </div>
      <div className="flex flex-wrap gap-2"><button className={btn.primary} onClick={save}>Save budget</button>
        {prev.items[0] && <button className={btn.outline} onClick={() => setDraft(prev.items[0].items)}>Copy last month’s budget</button>}</div>
    </Card>);
}