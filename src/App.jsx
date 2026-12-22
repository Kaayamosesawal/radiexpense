import { lazy, Suspense } from 'react';
import { LogOut } from 'lucide-react';
import { btn } from './components/ui.jsx';
import { NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './hooks/useAuth.jsx';
import { logout } from './firebase/accounts.js';
import RequireAuth from './components/RequireAuth.jsx';
import { can } from '../shared/tiers.js';

const Authentication = lazy(() => import('./pages/Authentication.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const PosPage = lazy(() => import('./pages/PosPage.jsx'));
const BookingsPage = lazy(() => import('./pages/BookingsPage.jsx'));
const ShiftsPage = lazy(() => import('./pages/ShiftsPage.jsx'));
const InventoryPage = lazy(() => import('./pages/InventoryPage.jsx'));
const LedgerPage = lazy(() => import('./pages/LedgerPage.jsx'));
const AccountProfile = lazy(() => import('./pages/AccountProfile.jsx'));
const Admin = lazy(() => import('./pages/Admin.jsx'));

const NAV = [
  { to: '/', label: 'Home', icon: '🏠', end: true },
  { to: '/pos', label: 'POS', icon: '🛒', perm: 'sell' },
  { to: '/bookings', label: 'Bookings', icon: '📅', perm: 'sell' },
  { to: '/shifts', label: 'Shifts', icon: '🧾', perm: 'close_shift' },
  { to: '/inventory', label: 'Stock', icon: '📦', perm: 'manage_inventory' },
  { to: '/ledger', label: 'Books', icon: '📒', perm: 'view_reports' },
  { to: '/profile', label: 'Profile', icon: '👤', owner: true },
];

function Shell() {
  const { role, profile, isAdmin, isPro } = useAuth(); const { pathname } = useLocation();
  // Admin accounts get the Admin portal only: one menu button, and every other page leads back to it.
  if (isAdmin && pathname !== '/admin') return <Navigate to="/admin" replace />;
  const items = isAdmin ? [{ to: '/admin', label: 'Admin', icon: '🛡️' }]
    : NAV.filter((n) => (!n.perm || can(role, n.perm)) && (!n.owner || role === 'owner'));
  const link = ({ isActive }) => `flex flex-col items-center gap-0.5 rounded-2xl px-3 py-1.5 text-xs font-bold md:flex-row md:gap-2 md:text-sm ${isActive ? 'bg-radi-orange text-white shadow-orange' : 'text-gray-500 hover:bg-orange-50'}`;
  return (
    <div className="min-h-screen pb-24 md:pb-0">
      <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-orange-100 bg-app-bg/90 px-4 py-2 backdrop-blur">
        <p className="text-lg font-black tracking-tight">Radi<span className="text-radi-orange">Expense</span>
          {isPro && !isAdmin && <span className="ml-2 rounded-full bg-radi-orange px-2 py-0.5 align-middle text-xxs font-black text-white">PRO</span>}</p>
        <nav className="hidden gap-1 md:flex">{items.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={link}><span>{n.icon}</span>{n.label}</NavLink>)}</nav>
        <div className="flex items-center gap-3"><span className="hidden max-w-[10rem] truncate text-xs text-gray-500 sm:block">{profile?.businessName}</span>
          <button onClick={logout} className={btn.logout}><LogOut size={14} aria-hidden="true" />Log out</button></div>
      </header>
      <main className="mx-auto max-w-5xl"><Suspense fallback={<p className="p-6 text-sm text-gray-500">Loading…</p>}><Outlet /></Suspense></main>
      <nav className="fixed inset-x-0 bottom-0 z-40 flex justify-around border-t border-orange-100 bg-white/95 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
        {items.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={link}><span className="text-lg">{n.icon}</span>{n.label}</NavLink>)}
      </nav>
    </div>);
}

export default function App() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-gray-500">Loading…</p>}>
      <Routes>
        <Route path="/login" element={<Authentication />} />
        <Route path="/admin" element={<RequireAuth admin><Shell /></RequireAuth>}><Route index element={<Admin />} /></Route>
        <Route element={<RequireAuth><Shell /></RequireAuth>}>
          <Route index element={<Dashboard />} />
          <Route path="pos" element={<RequireAuth perm="sell"><PosPage /></RequireAuth>} />
          <Route path="bookings" element={<RequireAuth perm="sell"><BookingsPage /></RequireAuth>} />
          <Route path="shifts" element={<RequireAuth perm="close_shift"><ShiftsPage /></RequireAuth>} />
          <Route path="inventory" element={<RequireAuth perm="manage_inventory"><InventoryPage /></RequireAuth>} />
          <Route path="ledger" element={<RequireAuth perm="view_reports"><LedgerPage /></RequireAuth>} />
          <Route path="profile" element={<AccountProfile />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>);
}
