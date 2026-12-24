// One login may work for a business and also own one. The choice of which is open is kept per device.
const key = (uid) => `radi.workspace.${uid}`;
export const getWorkspace = (uid) => { try { return localStorage.getItem(key(uid)) || 'staff'; } catch { return 'staff'; } };
export const setWorkspace = (uid, ws) => { try { localStorage.setItem(key(uid), ws); } catch { /* private mode */ } };

/** Offline sales are queued per business, so switching can never post them into the wrong one. */
export function saleQueueKey(ownerUid) {
  const k = `radi.saleQueue.${ownerUid}`;
  try {
    const old = localStorage.getItem('radi.saleQueue');
    if (old && ownerUid) {
      localStorage.setItem(k, JSON.stringify([...JSON.parse(localStorage.getItem(k) || '[]'), ...JSON.parse(old)]));
      localStorage.removeItem('radi.saleQueue');
    }
  } catch { /* private mode */ }
  return k;
}
/** Full reload, so no data from the other business stays on screen. */
export function switchWorkspace(uid, ws, currentOwnerUid) {
  if (currentOwnerUid) saleQueueKey(currentOwnerUid);
  setWorkspace(uid, ws); window.location.assign('/');
}
