import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, doc, onSnapshot } from 'firebase/firestore';
import { can, isProActive, limitsFor, roleOfLink } from '../../shared/tiers.js';

export const API = import.meta.env.VITE_API_URL || 'http://localhost:4000';

export async function api(path, { method = 'GET', body } = {}) {
  const token = await getAuth().currentUser?.getIdToken();
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {   // network down or server unreachable: the browser's raw message is just "Failed to fetch"
    throw Object.assign(new Error('Can’t reach the server. Check your internet connection, or try again in a minute.'), { network: true });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status, upgrade: data.upgrade });
  return data;
}

/** { ownerUid, role, owner, isPro, limits, error, can(perm) } — live, so a paid upgrade unlocks instantly.
 *  Never hangs: if a Firestore read is denied, it falls back to "owner of own business, Free plan" and reports `error`. */
export function useBusiness() {
  const [s, setS] = useState({ loading: true });
  useEffect(() => {
    const db = getFirestore(); let subs = [];
    const clear = () => { subs.forEach((f) => f()); subs = []; };
    const stop = onAuthStateChanged(getAuth(), (u) => {
      clear();
      if (!u) return setS({ loading: false });
      let link = null, ownerDoc = null, error = '', ownerUnsub = null;
      const push = () => setS({
        loading: false, error, uid: u.uid, ownerUid: link?.ownerUid || u.uid, role: roleOfLink(link),            // 'owner', or the team member's access areas / role: never defaults a team member to owner
        owner: ownerDoc || {}, isPro: isProActive(ownerDoc), limits: limitsFor(ownerDoc),
      });
      const watchOwner = (ownerUid) => {
        ownerUnsub?.();
        ownerUnsub = onSnapshot(doc(db, 'users', ownerUid),
          (d) => { ownerDoc = d.data() || {}; error = ''; push(); },
          () => { ownerDoc = {}; error = 'Could not load your business profile. Deploy the latest Firestore rules (firebase deploy --only firestore).'; push(); });
      };
      subs.push(() => ownerUnsub?.());
      subs.push(onSnapshot(doc(db, 'staffLinks', u.uid),
        (d) => { link = d.exists() ? d.data() : null; watchOwner(link?.ownerUid || u.uid); },
        () => { link = null; watchOwner(u.uid); }));          // denied/missing → treat as the owner
    });
    return () => { stop(); clear(); };
  }, []);
  return { ...s, can: (p) => can(s.role, p) };
}