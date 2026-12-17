import { useEffect, useState } from 'react';
import { onSnapshot } from 'firebase/firestore';

/** Live Firestore query → { items, loading, error }. `make` builds the query; it re-subscribes when `deps` change. */
export function useLive(make, deps) {
  const [s, setS] = useState({ items: [], loading: true, error: '' });
  useEffect(() => {
    const q = make(); if (!q) return setS({ items: [], loading: false, error: '' });
    return onSnapshot(q, (snap) => setS({ items: snap.docs.map((d) => ({ id: d.id, ...d.data() })), loading: false, error: '' }),
      (e) => setS({ items: [], loading: false, error: e.code === 'failed-precondition' ? 'A Firestore index is still building — try again in a minute (run: firebase deploy --only firestore).' : 'Could not load data.' }));
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return s;
}
export const ugx = (n) => `UGX ${Math.round(n || 0).toLocaleString()}`;
