// Helpers so the app never freezes on a weak or missing connection.
import { getDoc, getDocFromCache, getDocs, getDocsFromCache } from 'firebase/firestore';
import { isOffline } from './outbox.js';

export { isOffline };
export const notify = (text, kind = 'info') => window.dispatchEvent(new CustomEvent('radi:notice', { detail: { text, kind, id: `${Date.now()}_${Math.random()}` } }));
export const queueChanged = () => window.dispatchEvent(new Event('radi:queue'));

const after = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Firestore saves to the device at once, but the promise only settles when the SERVER answers.
 * Wait a few seconds at most; after that the write is safe on the device and syncs by itself.
 */
export function commit(write, label = 'A change') {
  let late = false;
  write.catch((e) => { if (late) notify(`${label} was rejected by the server: ${e.message}`, 'error'); });
  if (isOffline()) { late = true; return Promise.resolve(); }
  return Promise.race([write, after(4000).then(() => { late = true; })]);
}

/** Server first; the saved copy when the server can't be reached quickly. */
const read = async (server, cache, q) => {
  if (isOffline()) return cache(q);
  const slow = Symbol('slow'), first = server(q);
  first.catch(() => {});
  try {
    const r = await Promise.race([first, after(5000).then(() => slow)]);
    return r === slow ? await cache(q).catch(() => first) : r;
  } catch (e) { return cache(q).catch(() => { throw e; }); }
};
export const readDoc = (ref) => read(getDoc, getDocFromCache, ref);
export const readQuery = (q) => read(getDocs, getDocsFromCache, q);
