import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.jsx';
import { can } from '../../shared/tiers.js';
import { PLANS, hasFeature, planOf } from '../../shared/plans.js';
import { useBusiness } from '../lib/business.js';

// Plan comes from the owner's profile, so staff follow what the owner has paid for.
function PlanGate({ children, feature, sector, isStaff }) {
  const biz = useBusiness();
  if (biz.loading) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (sector && biz.sector !== sector) return <Navigate to="/" replace />;   // module belongs to the other sector
  if (isStaff && planOf(biz) === 'free') return <p className="p-6 font-bold">Team access is off because this business is on the Free plan. Ask the owner to renew. <a href="/new-business" className="underline">Have your own business? Create your account.</a></p>;
  if (feature && !hasFeature(biz, feature)) {
    const need = Object.values(PLANS).find((p) => p.features.includes(feature))?.label;
    return <p className="p-6 font-bold">This page needs the {need} plan or higher. The owner can upgrade on the Profile page.</p>;
  }
  return children;
}

/** <RequireAuth><POS/></RequireAuth>   ·   <RequireAuth admin><Admin/></RequireAuth>   ·   <RequireAuth perm="view_reports">…</RequireAuth> */
export default function RequireAuth({ children, admin = false, perm, feature, sector }) {
  const a = useAuth(); const loc = useLocation();
  if (a.loading) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (!a.user) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  if (admin) return a.isAdmin ? children : <Navigate to="/" replace />;
  if (!a.profile && !a.isStaff) return <Navigate to="/login" replace />;           // unfinished registration
  if (!a.verified && import.meta.env.VITE_REQUIRE_VERIFIED_EMAIL !== 'false') return <Navigate to="/login" replace />;
  if (perm && !can(a.role, perm)) return <p className="p-6 font-bold">Your role ({a.role}) doesn’t have access to this page.</p>;
  return <PlanGate feature={feature} sector={sector} isStaff={a.isStaff}>{children}</PlanGate>;
}