import { useBusiness } from '../lib/business.js';
import POS from '../features/pos/POS.jsx';

export default function PosPage() {
  const biz = useBusiness();
  if (biz.loading || !biz.ownerUid) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  return <div className="p-4"><POS biz={biz} /></div>;
}
