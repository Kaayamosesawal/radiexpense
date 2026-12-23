// EFRIS Fiscalization Queue Worker
// Checkout writes an `efrisQueue/{id}` job inside the same transaction as the sale.
// This worker drains due jobs in the background with lease locking and exponential backoff.

import { FieldValue } from 'firebase-admin/firestore';
import { EFRIS_STATUS, EFRIS_TYPES, FISCAL } from '../shared/efrisJob.js';
import { limitsFor } from '../shared/tiers.js';

const MAX_ATTEMPTS = 12;
const LEASE_MS = 60_000;
const POLL_MS = 10_000;
const BATCH_SIZE = 10;
const BASE_DELAY_MS = 30_000;
const MAX_DELAY_MS = 60 * 60_000;

export const backoffMs = (attempts) => {
  const exp = Math.min(BASE_DELAY_MS * 2 ** Math.max(attempts - 1, 0), MAX_DELAY_MS);
  return Math.round(exp * (0.8 + Math.random() * 0.4));
};

class PermanentError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PermanentError';
  }
}

const toMillis = (v) => {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v?.toMillis === 'function') return v.toMillis();
  if (typeof v?.toDate === 'function') return v.toDate().getTime();
  const parsed = Date.parse(v);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const isLive = () => (process.env.EFRIS_MODE || 'mock').toLowerCase() === 'live';
const ADJUSTMENTS = [EFRIS_TYPES.CREDIT_NOTE, EFRIS_TYPES.DEBIT_NOTE];

async function liveSubmit(job, business) {
  if (!business?.efris?.tin || !business?.efris?.deviceNo) {
    throw new PermanentError('Business has no EFRIS TIN / device number configured');
  }
  if (!process.env.EFRIS_URL) {
    throw new Error('EFRIS_URL is not configured');
  }

  // URA interface codes. Confirm them against the current specification or your integrator's documentation.
  const interfaceCode = {
    [EFRIS_TYPES.INVOICE]: 'T109',
    [EFRIS_TYPES.DEBIT_NOTE]: 'T109',
    [EFRIS_TYPES.CREDIT_NOTE]: 'T110',
    [EFRIS_TYPES.FDN_CHECK]: 'T108',
    [EFRIS_TYPES.GOODS]: 'T130',
    [EFRIS_TYPES.STOCK_IN]: 'T131',
    [EFRIS_TYPES.STOCK_ADJUST]: 'T131',
    [EFRIS_TYPES.STOCK_TRANSFER]: 'T139',
  }[job.type];

  if (!interfaceCode) {
    throw new PermanentError(`Unsupported EFRIS job type: ${job.type}`);
  }

  const res = await fetch(process.env.EFRIS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      interfaceCode,
      jobType: job.type,
      tin: business.efris.tin,
      deviceNo: business.efris.deviceNo,
      jobId: job.id,
      refId: job.refId,
      payload: job.payload ?? null,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status >= 400 && res.status < 500 && res.status !== 429) {
      throw new PermanentError(`URA rejected ${interfaceCode} (${res.status}): ${text.slice(0, 300)}`);
    }
    throw new Error(`URA gateway error ${res.status}: ${text.slice(0, 300)}`);
  }

  const data = await res.json().catch(() => ({}));
  if (data.error) throw new PermanentError(`${interfaceCode}: ${String(data.error).slice(0, 300)}`);
  const fdn = data.fdn || data.fiscalDocumentNumber || '';
  const referenceNo = data.referenceNo || '';
  // Never invent a fiscal number. Permanent, so nobody resends a document URA may already hold without checking.
  if ([EFRIS_TYPES.INVOICE, EFRIS_TYPES.DEBIT_NOTE].includes(job.type) && !fdn) throw new PermanentError('No FDN in the reply. Check EFRIS before retrying.');
  if (job.type === EFRIS_TYPES.CREDIT_NOTE && !fdn && !referenceNo) throw new PermanentError('No FDN or reference in the reply. Check EFRIS before retrying.');
  if (job.type === EFRIS_TYPES.FDN_CHECK && typeof data.found !== 'boolean') throw new PermanentError('The reply did not say whether the FDN exists.');
  return { fdn, referenceNo, verificationCode: data.verificationCode || '', qrCode: data.qrCode || '', raw: data };
}

async function submitToURA(job, business) {
  if (!isLive()) {
    await new Promise((r) => setTimeout(r, 150));
    const failRate = Number(process.env.EFRIS_MOCK_FAIL_RATE || 0);
    if (failRate > 0 && Math.random() < failRate) throw new Error('URA gateway timeout (mock)');
    // Test mode is clearly marked and never looks like a URA document.
    return { test: true, fdn: `TEST-${Date.now()}`, referenceNo: '', verificationCode: '', qrCode: '' };
  }
  return liveSubmit(job, business);
}

/** Adds what only the server should trust: product codes and the original invoice's FDN. */
async function prepare(db, job) {
  const code = async (productId) => {
    if (!productId) return '';
    const p = (await db.collection('products').doc(productId).get()).data();
    return p?.uid === job.uid ? p.efrisCode || '' : '';
  };
  const payload = { ...(job.payload || {}) };
  if (payload.productId) payload.goodsCode = await code(payload.productId);
  if (payload.lines) payload.lines = await Promise.all(payload.lines.map(async (l) => ({ ...l, goodsCode: await code(l.productId) })));
  if (ADJUSTMENTS.includes(job.type)) {
    const sale = (await db.collection('sales').doc(String(payload.saleId)).get()).data();
    if (!sale || sale.uid !== job.uid) throw new PermanentError('Original sale not found');
    const ready = sale.fiscalStatus === FISCAL.DONE || (!isLive() && sale.fiscalStatus === FISCAL.TEST);
    if (!ready) throw new Error('Waiting for the original invoice to be fiscalised');
    payload.originalFdn = sale.fdn || '';
  }
  return { ...job, payload };
}

/** Where the app reads the result from. Other job types keep it on the queue job only. */
function targetDocRef(db, job) {
  if (!job.uid || !job.refId) return null;
  if (job.type === EFRIS_TYPES.INVOICE) return db.collection('sales').doc(job.refId);
  if (job.type === EFRIS_TYPES.CREDIT_NOTE) return db.collection('returns').doc(job.refId);
  return null;
}

async function writeTarget(ref, job, fields) {
  if (!ref) return;
  const snap = await ref.get();
  if (snap.exists && snap.data().uid === job.uid) await ref.set({ ...fields, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

async function claimJob(db, docRef, workerId, nowMs) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (!snap.exists) return null;
    const job = snap.data();

    // FAILED and DEAD wait for the owner to press Retry, which sets them back to PENDING.
    if (job.status !== EFRIS_STATUS.PENDING) return null;

    const nextAttemptAt = toMillis(job.nextAttemptAt);
    if (nextAttemptAt > nowMs) return null;

    const leaseUntil = toMillis(job.leaseUntil);
    if (leaseUntil > nowMs && job.lockedBy !== workerId) return null;

    const attempts = (job.attempts || 0) + 1;
    tx.update(docRef, {
      attempts,
      lockedBy: workerId,
      leaseUntil: nowMs + LEASE_MS,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return { id: snap.id, ...job, attempts };
  });
}

async function processJob(db, docRef, workerId) {
  const nowMs = Date.now();
  const job = await claimJob(db, docRef, workerId, nowMs);
  if (!job) return;

  const docTarget = targetDocRef(db, job);

  try {
    let business = null;
    if (job.uid) {
      const userSnap = await db.collection('users').doc(job.uid).get();
      if (userSnap.exists) business = userSnap.data();
    }

    // Real plan enforcement: the screen lock alone can be bypassed.
    if (!business || !limitsFor(business).efris || !business.efris?.enabled) throw new PermanentError('EFRIS needs an active Gold or Platinum plan with EFRIS switched on');

    const fiscal = await submitToURA(await prepare(db, job), business);

    await docRef.update({
      status: EFRIS_STATUS.DONE,
      fiscal,
      lockedBy: FieldValue.delete(),
      leaseUntil: FieldValue.delete(),
      lastError: null,
      completedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    await writeTarget(docTarget, job, fiscal.test
      ? { fiscalStatus: FISCAL.TEST }
      : { fiscalStatus: fiscal.fdn ? FISCAL.DONE : FISCAL.PENDING, fdn: fiscal.fdn, verificationCode: fiscal.verificationCode, fiscalQr: fiscal.qrCode, fiscalReference: fiscal.referenceNo });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const permanent = err instanceof PermanentError;
    const exhausted = (job.attempts || 0) >= MAX_ATTEMPTS;
    const nextStatus = permanent
      ? EFRIS_STATUS.FAILED
      : exhausted
        ? EFRIS_STATUS.DEAD
        : EFRIS_STATUS.PENDING;

    const delay = backoffMs(job.attempts || 1);

    await docRef.update({
      status: nextStatus,
      lastError: message.slice(0, 500),
      lockedBy: FieldValue.delete(),
      leaseUntil: FieldValue.delete(),
      nextAttemptAt: Date.now() + delay,
      updatedAt: FieldValue.serverTimestamp(),
    });

    await writeTarget(docTarget, job, { fiscalStatus: nextStatus === EFRIS_STATUS.PENDING ? FISCAL.RETRYING : FISCAL.FAILED, fiscalError: message.slice(0, 500) });

    console.error(`[EFRIS] Job ${job.id} -> ${nextStatus}: ${message}`);
  }
}

export function startEfrisWorker(db, { pollMs = POLL_MS, batchSize = BATCH_SIZE } = {}) {
  if (!db || typeof db.collection !== 'function') {
    console.warn('[EFRIS] Worker skipped: Firestore db instance not provided');
    return () => {};
  }

  const workerId = `efris-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  let stopped = false;
  let running = false;

  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const snap = await db
        .collection('efrisQueue')
        .where('status', '==', EFRIS_STATUS.PENDING)
        .where('nextAttemptAt', '<=', Date.now())   // a number, like the app writes: Firestore never matches a number against a Timestamp
        .limit(batchSize)
        .get();

      for (const docSnap of snap.docs) {
        if (stopped) break;
        await processJob(db, docSnap.ref, workerId);
      }
    } catch (err) {
      console.error('[EFRIS] Queue poll error:', err?.message || err);
    } finally {
      running = false;
    }
  };

  const initialTimer = setTimeout(tick, 1500);
  const interval = setInterval(tick, pollMs);

  return () => {
    stopped = true;
    clearTimeout(initialTimer);
    clearInterval(interval);
  };
}