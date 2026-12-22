// EFRIS Fiscalization Queue Worker
// Checkout writes an `efrisQueue/{id}` job inside the same transaction as the sale.
// This worker drains due jobs in the background with lease locking and exponential backoff.

import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { EFRIS_STATUS, EFRIS_TYPES, FISCAL } from '../shared/efrisJob.js';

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

async function liveSubmit(job, business) {
  if (!business?.efris?.tin || !business?.efris?.deviceNo) {
    throw new PermanentError('Business has no EFRIS TIN / device number configured');
  }
  if (!process.env.EFRIS_URL) {
    throw new Error('EFRIS_URL is not configured');
  }

  const interfaceCode = {
    [EFRIS_TYPES.INVOICE]: 'T109',
    [EFRIS_TYPES.CREDIT_NOTE]: 'T110',
    [EFRIS_TYPES.STOCK_IN]: 'T131',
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
  return {
    fdn: data.fdn || data.fiscalDocumentNumber || `${Date.now()}`,
    verificationCode: data.verificationCode || '',
    qrCode: data.qrCode || '',
    raw: data,
  };
}

async function submitToURA(job, business) {
  if ((process.env.EFRIS_MODE || 'mock').toLowerCase() !== 'live') {
    await new Promise((r) => setTimeout(r, 150));
    const failRate = Number(process.env.EFRIS_MOCK_FAIL_RATE || 0);
    if (failRate > 0 && Math.random() < failRate) {
      throw new Error('URA gateway timeout (mock)');
    }
    const fdn = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
    return {
      fdn,
      verificationCode: fdn.slice(-8),
      qrCode: `https://efris.ura.go.ug/verify?fdn=${fdn}`,
    };
  }
  return liveSubmit(job, business);
}

function targetDocRef(db, job) {
  if (!job.uid || !job.refId) return null;
  if (job.type === EFRIS_TYPES.INVOICE) {
    return db.collection('users').doc(job.uid).collection('sales').doc(job.refId);
  }
  if (job.type === EFRIS_TYPES.CREDIT_NOTE) {
    return db.collection('users').doc(job.uid).collection('creditNotes').doc(job.refId);
  }
  return null;
}

async function claimJob(db, docRef, workerId, nowMs) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (!snap.exists) return null;
    const job = snap.data();

    if (job.status === EFRIS_STATUS.DONE || job.status === EFRIS_STATUS.DEAD) {
      return null;
    }

    const nextAttemptAt = toMillis(job.nextAttemptAt);
    if (nextAttemptAt > nowMs) return null;

    const leaseUntil = toMillis(job.leaseUntil);
    if (leaseUntil > nowMs && job.lockedBy !== workerId) return null;

    const attempts = (job.attempts || 0) + 1;
    tx.update(docRef, {
      attempts,
      lockedBy: workerId,
      leaseUntil: Timestamp.fromMillis(nowMs + LEASE_MS),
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

    const fiscal = await submitToURA(job, business);

    await docRef.update({
      status: EFRIS_STATUS.DONE,
      fiscal,
      lockedBy: FieldValue.delete(),
      leaseUntil: FieldValue.delete(),
      lastError: null,
      completedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (docTarget) {
      await docTarget.set(
        {
          efrisStatus: FISCAL.DONE,
          efris: fiscal,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }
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
      nextAttemptAt: Timestamp.fromMillis(Date.now() + delay),
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (docTarget) {
      await docTarget.set(
        {
          efrisStatus: nextStatus === EFRIS_STATUS.PENDING ? FISCAL.RETRYING : FISCAL.FAILED,
          efrisError: message.slice(0, 500),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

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
      const nowTs = Timestamp.now();
      const snap = await db
        .collection('efrisQueue')
        .where('status', 'in', [EFRIS_STATUS.PENDING, EFRIS_STATUS.FAILED])
        .where('nextAttemptAt', '<=', nowTs)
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