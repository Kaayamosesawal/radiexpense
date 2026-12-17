/** Build an EFRIS queue job (written with the sale by the app, drained by the server worker). */
export function efrisJob({ uid, type, refId, payload }) {
  return {
    id: `${type}_${refId}`, uid, type, refId, payload, status: 'PENDING', attempts: 0,
    nextAttemptAt: Date.now(), createdAt: Date.now(), lastError: null,
  };
}
