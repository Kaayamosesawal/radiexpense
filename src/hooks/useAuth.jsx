import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../firebase/config.js';
import { isProActive, roleOfLink } from '../../shared/tiers.js';

import { getWorkspace, setWorkspace } from '../lib/workspace.js';

const Ctx = createContext({ loading: true });
export const useAuth = () => useContext(Ctx);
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
      const push = () => {
        if (!(ready.p && ready.l && ready.a)) return;
        const link = acc.link && !(acc.profile && getWorkspace(user.uid) === 'own') ? acc.link : null;   // the workspace that is open
        setState({
          loading: false, user, profile: link ? null : acc.profile, isStaff: !!link, role: roleOfLink(link),
          employed: !!acc.link, hasOwn: !!acc.profile,
          ownerUid: link?.ownerUid || user.uid, isAdmin: acc.isAdmin,
          verified: user.emailVerified || !!link,                             // staff are created by the owner
          isPro: !link && isProActive(acc.profile), suspended: !!acc.profile?.suspended,
        });
      };
      const watch = (ref, key, set) => onSnapshot(ref, (d) => { set(d); ready[key] = true; push(); },
        (e) => { console.error(`[RadiExpense] could not read ${ref.path}:`, e.code, e.message); ready[key] = true; push(); });
      // Never spin forever: after 8s carry on with whatever has loaded.
      const slow = setTimeout(() => { console.warn('[RadiExpense] profile load is slow, continuing', ready); ready = { p: true, l: true, a: true }; push(); }, 8000);
      subs.current = [
        () => clearTimeout(slow),
        watch(doc(db, 'users', user.uid), 'p', (d) => {
          acc.profile = d.exists() ? d.data() : null;
          // Own business deleted while it was open: fall back to the work account.
          if (!d.exists() && !d.metadata.fromCache && getWorkspace(user.uid) === 'own') { setWorkspace(user.uid, 'staff'); window.location.reload(); }
        }),
        watch(doc(db, 'staffLinks', user.uid), 'l', (d) => { acc.link = d.exists() ? d.data() : null; }),
        watch(doc(db, 'admins', user.uid), 'a', (d) => { acc.isAdmin = d.exists(); }),
      ];
    });
    return () => { stop(); subs.current.forEach((f) => f()); };
  }, []);

  // Auto sign-out after inactivity (shared counters/tills). Set VITE_IDLE_LOGOUT_MINUTES to change; 0 disables.
  useEffect(() => {
    if (!state.user || !IDLE_MS) return;
    // Never offline: the person could not log back in until the internet returned.
    let t; const reset = () => { clearTimeout(t); t = setTimeout(() => (navigator.onLine ? signOut(auth) : reset()), IDLE_MS); };
    const ev = ['pointerdown', 'keydown', 'touchstart'];
    ev.forEach((e) => window.addEventListener(e, reset, { passive: true })); reset();
    return () => { clearTimeout(t); ev.forEach((e) => window.removeEventListener(e, reset)); };
  }, [state.user]);

  // A suspended business is signed out immediately.
  useEffect(() => { if (state.suspended) signOut(auth); }, [state.suspended]);

  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}