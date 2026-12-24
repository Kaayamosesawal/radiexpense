import { collection, query, where } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, doc, onSnapshot } from 'firebase/firestore';
import { can, isProActive, limitsFor, roleOfLink, sectorOf, profileOf } from '../../shared/tiers.js';

import { getWorkspace } from './workspace.js';

export const API = import.meta.env.VITE_API_URL || 'http://localhost:4000';

// Used when the server's reply carries no message of its own (e.g. a hosting error page).
const explain = (status, path) => (
  status === 404 ? `The server at ${API} has no ${path}. Redeploy the latest server.js, server/ and shared/ folders, and check VITE_API_URL.`
    : status === 413 ? 'That is too large to send. Use a smaller image.'
      : status >= 502 && status <= 504 ? 'The server is starting up or down. Wait a minute and try again.'
        : `The server could not do that (error ${status}). Check the server logs.`);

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
  if (!res.ok) throw Object.assign(new Error(data.error || data.message || explain(res.status, path)), { status: res.status, upgrade: data.upgrade });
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
      let link = null, ownerDoc = null, error = '', ownerUnsub = null, branches = null, branchUnsub = null, assigns = null, assignUnsub = null;
      const push = () => {
        const multi = isProActive(ownerDoc) && ['gold', 'platinum'].includes(ownerDoc?.tier);
        const extra = ownerDoc?.extraBranchesUntil?.toDate?.() > new Date() ? ownerDoc.extraBranches || 0 : 0;
        const max = (ownerDoc?.tier === 'platinum' ? 4 : 2) + extra;
        const list = multi ? (branches || []).filter((b) => Number(b.id.split('_').pop()) < max) : [];
        const role = roleOfLink(link);
        let saved = null; try { saved = localStorage.getItem(`radi.branch.${u.uid}`); } catch { /* private mode */ }
        const wanted = role === 'owner' ? saved : assigns?.[u.uid];
        setS({
        userName: link?.name || link?.fullName || (!link && ownerDoc?.fullName) || u.displayName || u.email || '',
        loading: !ownerDoc || (multi && (branches === null || assigns === null)), branches: list, extraBranches: extra, assignments: assigns || {}, error, uid: u.uid, ownerUid: link?.ownerUid || u.uid, role: roleOfLink(link),            // 'owner', or the team member's access areas / role: never defaults a team member to owner
        owner: ownerDoc || {}, branchId: list.some((b) => b.id === wanted) ? wanted : 'main', type: profileOf(ownerDoc), sector: sectorOf(ownerDoc?.businessType), isPro: isProActive(ownerDoc), limits: limitsFor(ownerDoc),
        });
      };
      const watchOwner = (ownerUid) => {
        ownerUnsub?.(); branchUnsub?.(); assignUnsub?.();
        const failed = () => { assigns = {}; push(); };
        assignUnsub = ownerUid === u.uid
          ? onSnapshot(query(collection(db, 'branchStaff'), where('uid', '==', ownerUid)),
            (q) => { assigns = Object.fromEntries(q.docs.map((d) => [d.id, d.data().branchId])); push(); }, failed)
          : onSnapshot(doc(db, 'branchStaff', u.uid),
            (d) => { assigns = d.exists() ? { [u.uid]: d.data().branchId } : {}; push(); }, failed);
        branchUnsub = onSnapshot(query(collection(db, 'branches'), where('uid', '==', ownerUid)),
          (q) => { branches = q.docs.map((d) => ({ ...d.data(), id: d.id })); push(); },
          () => { branches = []; push(); });
        ownerUnsub = onSnapshot(doc(db, 'users', ownerUid),
          (d) => { ownerDoc = d.data() || {}; error = ''; push(); },
          () => { ownerDoc = {}; error = 'Could not load your business profile. Deploy the latest Firestore rules (firebase deploy --only firestore).'; push(); });
      };
      subs.push(() => { ownerUnsub?.(); branchUnsub?.(); assignUnsub?.(); });
      subs.push(onSnapshot(doc(db, 'staffLinks', u.uid),
        (d) => { link = d.exists() && getWorkspace(u.uid) !== 'own' ? d.data() : null; watchOwner(link?.ownerUid || u.uid); },
        () => { link = null; watchOwner(u.uid); }));          // denied/missing → treat as the owner
    });
    return () => { stop(); clear(); };
  }, []);
  return { ...s, can: (p) => can(s.role, p) };
}