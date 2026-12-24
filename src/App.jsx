import { lazy, Suspense, useEffect, useState } from 'react';
import { LogOut, MoreHorizontal } from 'lucide-react';
import { btn } from './components/ui.jsx';
import { NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './hooks/useAuth.jsx';
import { logout } from './firebase/accounts.js';
import OfflineSync from './components/OfflineSync.jsx';
import RequireAuth from './components/RequireAuth.jsx';
import { can } from '../shared/tiers.js';
import { switchWorkspace } from './lib/workspace.js';
import { useBusiness } from './lib/business.js';

const Authentication = lazy(() => import('./pages/Authentication.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const PosPage = lazy(() => import('./pages/PosPage.jsx'));
const BookingsPage = lazy(() => import('./pages/BookingsPage.jsx'));
const ShiftsPage = lazy(() => import('./pages/ShiftsPage.jsx'));
const InventoryPage = lazy(() => import('./pages/InventoryPage.jsx'));
const LedgerPage = lazy(() => import('./pages/LedgerPage.jsx'));
const AccountProfile = lazy(() => import('./pages/AccountProfile.jsx'));
const NewBusiness = lazy(() => import('./pages/Authentication.jsx').then((m) => ({ default: m.NewBusiness })));
const Admin = lazy(() => import('./pages/Admin.jsx'));

const NAV = [
  { to: '/', label: 'Home', icon: '🏠', end: true },
  { to: '/pos', label: 'POS', icon: '🛒', perm: 'sell' },
  { to: '/bookings', label: 'Bookings', icon: '📅', perm: 'sell', sector: 'service' },
  { to: '/shifts', label: 'Shifts', icon: '🧾', perm: 'close_shift' },
  { to: '/inventory', label: 'Stock', serviceLabel: 'Services', icon: '📦', perm: 'manage_inventory' },
  { to: '/ledger', label: 'Books', icon: '📒', perm: 'view_reports' },
  { to: '/profile', label: 'Profile', icon: '👤', owner: true },
];

// Small screens show only these in the bottom bar; every other module sits in the centred "More" (⋯) menu.
const MAIN = ['/', '/pos', '/inventory', '/ledger'];
const tab = 'flex flex-col items-center gap-0.5 rounded-2xl px-1.5 py-1.5 text-xs font-bold sm:px-3';

function MobileNav({ items, link }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  const main = items.filter((n) => MAIN.includes(n.to));
  const more = items.filter((n) => !MAIN.includes(n.to));
  // Equal-width halves keep the ⋯ button in the exact middle, whatever this person's role allows.
  const half = more.length ? Math.ceil(main.length / 2) : main.length;
  const item = (n) => <NavLink key={n.to} to={n.to} end={n.end} className={link} onClick={() => setOpen(false)}><span className="text-lg">{n.icon}</span>{n.label}</NavLink>;
  const inMore = more.some((n) => pathname.startsWith(n.to));

  return (
    <>
      {open && <div className="fixed inset-0 z-30 bg-black/30 md:hidden" aria-hidden="true" onClick={() => setOpen(false)} />}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex items-center border-t border-orange-100 bg-white/95 px-1 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
        <div className="flex min-w-0 flex-1 basis-0 justify-around">{main.slice(0, half).map(item)}</div>
        {more.length > 0 && (
          <div className="relative flex justify-center">
            {open && <div id="more-menu" className="absolute bottom-full left-1/2 mb-4 flex w-48 -translate-x-1/2 flex-col gap-1 rounded-3xl bg-white p-2 shadow-premium">
              {more.map((n) => <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)}
                className={({ isActive }) => `flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-bold ${isActive ? 'bg-radi-orange text-white' : 'text-gray-600 hover:bg-orange-50'}`}>
                <span className="text-lg">{n.icon}</span>{n.label}</NavLink>)}
            </div>}
            <button type="button" aria-expanded={open} aria-controls="more-menu" onClick={() => setOpen(!open)}
              className={`${tab} ${inMore || open ? 'bg-radi-orange text-white shadow-orange' : 'text-gray-500 hover:bg-orange-50'}`}>
              <MoreHorizontal size={28} aria-hidden="true" />More</button>
          </div>)}
        <div className="flex min-w-0 flex-1 basis-0 justify-around">{main.slice(half).map(item)}</div>
      </nav>
    </>);
}

function Shell() {
  const { user, role, profile, isAdmin, isPro, isStaff, employed, hasOwn, ownerUid } = useAuth(); const { pathname } = useLocation();
  const biz = useBusiness();
  const sector = biz.loading ? null : biz.sector;          // unknown while loading: sector-only modules stay hidden
  // Admin accounts get the Admin portal only: one menu button, and every other page leads back to it.
  if (isAdmin && pathname !== '/admin') return <Navigate to="/admin" replace />;
  const items = isAdmin ? [{ to: '/admin', label: 'Admin', icon: '🛡️' }]
    : NAV.filter((n) => (!n.perm || can(role, n.perm)) && (!n.owner || role === 'owner') && (!n.sector || n.sector === sector))
      .map((n) => (sector === 'service' && n.serviceLabel ? { ...n, label: n.serviceLabel } : n));
  const link = ({ isActive }) => `flex flex-col items-center gap-0.5 rounded-2xl px-1.5 py-1.5 text-xs font-bold sm:px-3 md:flex-row md:gap-2 md:text-sm ${isActive ? 'bg-radi-orange text-white shadow-orange' : 'text-gray-500 hover:bg-orange-50'}`;
  return (
    <div className="min-h-screen pb-24 md:pb-0">
      <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-orange-100 bg-app-bg/90 px-4 py-2 backdrop-blur">
        <p className="text-lg font-black tracking-tight">Radi<span className="text-radi-orange">Expense</span>
          {isPro && !isAdmin && <span className="ml-2 rounded-full bg-radi-orange px-2 py-0.5 align-middle text-xxs font-black text-white">PRO</span>}</p>
        <nav className="hidden gap-1 md:flex">{items.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={link}><span>{n.icon}</span>{n.label}</NavLink>)}</nav>
        <div className="flex items-center gap-3"><span className="hidden max-w-[10rem] truncate text-xs text-gray-500 sm:block">{profile?.businessName}</span>
          {employed && hasOwn && <button type="button" onClick={() => switchWorkspace(user.uid, isStaff ? 'own' : 'staff', ownerUid)} className="rounded-full border-2 border-orange-200 bg-white px-3 py-1.5 text-xs font-black text-radi-orange">⇄ {isStaff ? 'My business' : 'Work account'}</button>}
          <button onClick={logout} className={btn.logout}><LogOut size={14} aria-hidden="true" />Log out</button></div>
      </header>
      {!isAdmin && <OfflineSync biz={biz} />}
      <main className="mx-auto max-w-5xl"><Suspense fallback={<p className="p-6 text-sm text-gray-500">Loading…</p>}><Outlet /></Suspense></main>
      <MobileNav items={items} link={link} />
    </div>);
}

export default function App() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-gray-500">Loading…</p>}>
      <Routes>
        <Route path="/login" element={<Authentication />} />
        <Route path="/new-business" element={<NewBusiness />} />
        <Route path="/admin" element={<RequireAuth admin><Shell /></RequireAuth>}><Route index element={<Admin />} /></Route>
        <Route element={<RequireAuth><Shell /></RequireAuth>}>
          <Route index element={<Dashboard />} />
          <Route path="pos" element={<RequireAuth perm="sell"><PosPage /></RequireAuth>} />
          <Route path="bookings" element={<RequireAuth perm="sell" sector="service"><BookingsPage /></RequireAuth>} />
          <Route path="shifts" element={<RequireAuth perm="close_shift"><ShiftsPage /></RequireAuth>} />
          <Route path="inventory" element={<RequireAuth perm="manage_inventory"><InventoryPage /></RequireAuth>} />
          <Route path="ledger" element={<RequireAuth perm="view_reports"><LedgerPage /></RequireAuth>} />
          <Route path="profile" element={<AccountProfile />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>);
}
