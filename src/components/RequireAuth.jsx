import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.jsx';
import { can } from '../../shared/tiers.js';

/** <RequireAuth><POS/></RequireAuth>   ·   <RequireAuth admin><Admin/></RequireAuth>   ·   <RequireAuth perm="view_reports">…</RequireAuth> */
export default function RequireAuth({ children, admin = false, perm }) {
  const a = useAuth(); const loc = useLocation();
  if (a.loading) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (!a.user) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  if (admin) return a.isAdmin ? children : <Navigate to="/" replace />;
  if (!a.profile && !a.isStaff) return <Navigate to="/login" replace />;           // unfinished registration
  if (!a.verified && import.meta.env.VITE_REQUIRE_VERIFIED_EMAIL !== 'false') return <Navigate to="/login" replace />;
  if (perm && !can(a.role, perm)) return <p className="p-6 font-bold">Your role ({a.role}) doesn’t have access to this page.</p>;
  return children;
}
