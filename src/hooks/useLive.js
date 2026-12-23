import { useEffect, useState } from 'react';
import { onSnapshot } from 'firebase/firestore';

/** Live Firestore query → { items, loading, error }. `make` builds the query; it re-subscribes when `deps` change. */
export function useLive(make, deps) {
  const [s, setS] = useState({ items: [], loading: true, error: '', deps: null });
  useEffect(() => {
    const q = make(); if (!q) return setS({ items: [], loading: false, error: '', deps });
    return onSnapshot(q, (snap) => setS({ items: snap.docs.map((d) => ({ id: d.id, ...d.data() })), loading: false, error: '', deps }),
      (e) => setS({ items: [], loading: false, error: e.code === 'failed-precondition' ? 'A Firestore index is still building — try again in a minute (run: firebase deploy --only firestore).' : 'Could not load data.', deps }));
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  // Until the query for the CURRENT inputs has answered, an empty list means "not loaded", not "nothing there".
  const stale = !s.deps || deps.some((d, i) => !Object.is(d, s.deps[i]));
  return stale ? { items: s.items, loading: true, error: '' } : s;
}
export const ugx = (n) => `UGX ${Math.round(n || 0).toLocaleString()}`;
