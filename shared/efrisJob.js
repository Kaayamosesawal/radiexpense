// EFRIS queue jobs. The app writes a job together with the sale (one atomic commit); the server worker drains the queue.
export const EFRIS_TYPES = {
  INVOICE: 'INVOICE', CREDIT_NOTE: 'CREDIT_NOTE', DEBIT_NOTE: 'DEBIT_NOTE', GOODS: 'GOODS',
  STOCK_IN: 'STOCK_IN', STOCK_ADJUST: 'STOCK_ADJUST', STOCK_TRANSFER: 'STOCK_TRANSFER', FDN_CHECK: 'FDN_CHECK',
};
export const EFRIS_STATUS = { PENDING: 'PENDING', DONE: 'DONE', FAILED: 'FAILED', DEAD: 'DEAD' };
export const FISCAL = { OFF: 'NOT_ENABLED', PENDING: 'PENDING', RETRYING: 'FISCAL_RETRYING', DONE: 'FISCALISED', TEST: 'TEST_ONLY', FAILED: 'FISCAL_FAILED' };

/** Only what URA needs, instead of copying the whole sale document into the queue (smaller writes, cheaper reads). */
export function invoicePayload(sale) {
  return {
    saleId: sale.id, issuedAt: sale.createdAt ?? Date.now(), currency: 'UGX', branchId: sale.branchId || 'main',
    lines: (sale.lines || []).map((l) => ({ productId: l.productId ?? null, name: l.name ?? '', qty: l.qty ?? 0, unitPrice: l.unitPrice ?? 0, gross: l.gross ?? 0, net: l.net ?? 0, vat: l.vat ?? 0, taxCategory: l.taxCategory || 'standard' })),
    totals: { gross: sale.total ?? 0, net: sale.net ?? 0, vat: sale.vat ?? 0 },
    payments: (sale.tenders || []).map((t) => ({ method: t.method, amount: t.amount })),
  };
}

/** Build an EFRIS queue job. Accepts the old `payload: { sale }` shape and slims it automatically. */
export function efrisJob({ uid, type, refId, payload }) {
  if (!uid || !refId) throw new Error('EFRIS job needs uid and refId');
  if (!Object.hasOwn(EFRIS_TYPES, type)) throw new Error(`Unknown EFRIS job type "${type}"`);
  const body = type === EFRIS_TYPES.INVOICE && payload?.sale ? invoicePayload({ id: refId, ...payload.sale }) : payload;
  return {
    id: `${type}_${refId}`, uid, type, refId, payload: body ?? null, status: EFRIS_STATUS.PENDING, attempts: 0,
    nextAttemptAt: Date.now(), createdAt: Date.now(), lastError: null,
  };
}

/** A job the owner can usefully retry by hand. */
export const needsAttention = (job) => job.status === EFRIS_STATUS.FAILED || job.status === EFRIS_STATUS.DEAD;