// Interest that has built up on loans but isn't paid yet: it isn't in the books until paid, so show it beside the profit.
import { collection, query, where } from 'firebase/firestore';
import { db } from '../../firebase/config.js';
import { useLive, ugx } from '../../hooks/useLive.js';
import { accruedInterest } from '../../lib/booksLedger.js';

export default function ProfitCheck({ biz, net }) {
  const o = biz.ownerUid;
  const loans = useLive(() => o && query(collection(db, 'loans'), where('uid', '==', o)), [o]);
  const due = (loans.items || []).filter((l) => l.status === 'active').reduce((s, l) => s + (accruedInterest(l) || 0), 0);
  if (!(due > 0)) return null;
  return <p className="rounded-2xl bg-amber-50 p-3 text-sm font-bold text-amber-800">About {ugx(due)} of loan interest has built up but isn’t paid yet. Profit after it would be about {ugx(net - due)}.</p>;
}
