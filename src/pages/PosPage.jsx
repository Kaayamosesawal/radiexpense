import { useBusiness } from '../lib/business.js';
import { BranchPicker } from '../features/branches/Branches.jsx';
import POS from '../features/pos/POS.jsx';

export default function PosPage() {
  const biz = useBusiness();
  if (biz.loading || !biz.ownerUid) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  return <div className="p-4"><BranchPicker biz={biz} /><POS key={biz.branchId} biz={biz} /></div>;
}
