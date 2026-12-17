import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../firebase/config.js';
import { isProActive } from '../../shared/tiers.js';

const Ctx = createContext({ loading: true });
export const useAuth = () => useContext(Ctx);
// What a team account may open. The owner has all three. Old staffLinks that only have a single `role` are mapped.
const ALL_ACCESS = ['pos', 'inventory', 'books'];
const LEGACY = { manager: ALL_ACCESS, accountant: ['books'], storekeeper: ['inventory'], cashier: ['pos'] };
const accessOf = (link) => (!link ? ALL_ACCESS : Array.isArray(link.roles) ? link.roles : LEGACY[String(link.role || '').toLowerCase()] || []);
const IDLE_MS = Number(import.meta.env.VITE_IDLE_LOGOUT_MINUTES || 30) * 60_000;

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: true, user: null });
  const subs = useRef([]);

  useEffect(() => {
    const stop = onAuthStateChanged(auth, (user) => {
      subs.current.forEach((f) => f()); subs.current = [];
      if (!user) return setState({ loading: false, user: null });
      const acc = { user, profile: null, link: null, isAdmin: false };
      let ready = { p: false, l: false, a: false };
      const push = () => ready.p && ready.l && ready.a && setState({
        loading: false, user, profile: acc.profile, isStaff: !!acc.link, role: String(acc.link?.role || 'owner').toLowerCase(),
        ownerUid: acc.link?.ownerUid || user.uid, isAdmin: acc.isAdmin,
        roles: accessOf(acc.link),                                          // e.g. ['pos','books'] — use roles.includes('pos') to show/hide screens
        verified: user.emailVerified || !!acc.link,                         // staff are created by the owner
        isPro: isProActive(acc.profile), suspended: !!acc.profile?.suspended,
      });
      const watch = (ref, key, set) => onSnapshot(ref, (d) => { set(d); ready[key] = true; push(); }, () => { ready[key] = true; push(); });
      subs.current = [
        watch(doc(db, 'users', user.uid), 'p', (d) => { acc.profile = d.exists() ? d.data() : null; }),
        watch(doc(db, 'staffLinks', user.uid), 'l', (d) => { acc.link = d.exists() ? d.data() : null; }),
        watch(doc(db, 'admins', user.uid), 'a', (d) => { acc.isAdmin = d.exists(); }),
      ];
    });
    return () => { stop(); subs.current.forEach((f) => f()); };
  }, []);

  // Auto sign-out after inactivity (shared counters/tills). Set VITE_IDLE_LOGOUT_MINUTES to change; 0 disables.
  useEffect(() => {
    if (!state.user || !IDLE_MS) return;
    let t; const reset = () => { clearTimeout(t); t = setTimeout(() => signOut(auth), IDLE_MS); };
    const ev = ['pointerdown', 'keydown', 'touchstart'];
    ev.forEach((e) => window.addEventListener(e, reset, { passive: true })); reset();
    return () => { clearTimeout(t); ev.forEach((e) => window.removeEventListener(e, reset)); };
  }, [state.user]);

  // A suspended business is signed out immediately.
  useEffect(() => { if (state.suspended) signOut(auth); }, [state.suspended]);

  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}
