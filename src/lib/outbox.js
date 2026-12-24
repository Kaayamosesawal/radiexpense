// A small queue of actions that need the server (Firestore transactions). Kept in localStorage, replayed in order.
// Every queued action carries an id, so replaying one that already reached the server never records it twice.
const TRANSIENT = ['unavailable', 'deadline-exceeded', 'aborted', 'cancelled', 'resource-exhausted', 'internal', 'unknown'];
export const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
export const isTransient = (e) => isOffline() || !!e?.network || TRANSIENT.includes(e?.code) || /offline/i.test(e?.message || '');

export function createOutbox(key, storage = globalThis.localStorage) {
  const list = () => { try { return JSON.parse(storage.getItem(key)) || []; } catch { return []; } };
  const save = (items) => storage.setItem(key, JSON.stringify(items));   // throws if storage is full: the caller must see that
  const remove = (id) => save(list().filter((x) => x.id !== id));
  let running = false;
  return {
    list, remove,
    /** `replaces` = a newer entry of the same kind (e.g. a re-count of one item) takes the older one's place. */
    add(item) { save([...list().filter((x) => x.id !== item.id && !(item.replaces && x.replaces === item.replaces)), { ...item, at: item.at || Date.now() }]); },
    retry(id) { save(list().map((x) => (x.id === id ? { ...x, error: '' } : x))); },
    /** Stops at the first network problem; an action the server refuses is kept, marked with the reason, for the user to see. */
    async flush(run) {
      if (running) return;
      running = true;
      try {
        for (;;) {
          if (isOffline()) break;
          const item = list().find((x) => !x.error);
          if (!item) break;
          try { await run(item); remove(item.id); }
          catch (e) {
            if (isTransient(e)) break;
            save(list().map((x) => (x.id === item.id ? { ...x, error: e.message || 'Rejected' } : x)));
          }
        }
      } finally { running = false; }
    },
  };
}
