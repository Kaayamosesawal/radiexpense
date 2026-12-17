// ─── EFRIS_Fiscalization_Queue ──────────────────────────────────────────────
// Checkout NEVER calls URA. It only writes an `efrisQueue/{id}` job inside the
// same transaction as the sale. This worker drains the queue in the background,
// retrying with exponential backoff + jitter, so a slow/down URA API cannot slow
// a cashier. Job states: PENDING → DONE | FAILED (permanent) | DEAD (retries used up).

const MAX_ATTEMPTS = 12;
const LEASE_MS = 60_000;
const BASE_DELAY_MS = 30_000;
const MAX_DELAY_MS = 60 * 60_000;

export const backoffMs = (attempts) =>
  Math.min(BASE_DELAY_MS * 2 ** Math.max(attempts - 1, 0), MAX_DELAY_MS) * (0.8 + Math.random() * 0.4);

class PermanentError extends Error {}

// ── URA client adapter ──────────────────────────────────────────────────────
// EFRIS_MODE=mock (default) returns a fake FDN so you can test the whole flow.
// EFRIS_MODE=live must POST the signed/encrypted EFRIS envelope per URA's spec:
//   T109 = invoice upload, T110 = credit note, T131 = stock increase.
// Live use needs each business's TIN, device number and URA-issued key/cert, so
// finish `liveSubmit` once a business is registered with URA.
async function submitToURA(job, business) {
  if ((process.env.EFRIS_MODE || 'mock') === 'mock') {
    await new Promise((r) => setTimeout(r, 150));
    if (process.env.EFRIS_MOCK_FAIL_RATE && Math.random() < Number(process.env.EFRIS_MOCK_FAIL_RATE)) {
      throw new Error('URA gateway timeout (mock)');
    }
    const fdn = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
    return { fdn, verificationCode: fdn.slice(-8), qrCode: `https://efris.ura.go.ug/verify?fdn=${fdn}` };
  }
  return liveSubmit(job, business);
}

async function liveSubmit(job, business) {
  if (!business?.efris?.tin || !business?.efris?.deviceNo) {
    throw new PermanentError('Business has no EFRIS TIN / device number configured');
  }
  const interfaceCode = { INVOICE: 'T109', CREDIT_NOTE: 'T110', STOCK_IN: 'T131' }[job.type];
  const res = await fetch(process.env.EFRIS_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      data: { content: '/* TODO: AES-encrypt job.payload with the session key */', signature: '/* TODO: RSA sign */', dataDescription: { codeType: '1', encryptCode: '2', zipCode: '0' } },
      globalInfo: { interfaceCode, tin: business.efris.tin, deviceNo: business.efris.deviceNo, requestTime: new Date().toISOString().replace('T', ' ').slice(0, 19) },
    }),
  });
  if (res.status >= 400 && res.status < 500) throw new PermanentError(`URA rejected request (${res.status})`);
  if (!res.ok) throw new Error(`URA error ${res.status}`);
  const body = await res.json();
  // TODO: decrypt body.data.content → extract invoiceNo / antifakeCode / qrCode.
  return { fdn: body?.fdn, verificationCode: body?.verificationCode, qrCode: body?.qrCode };
}

// ── Worker ──────────────────────────────────────────────────────────────────
export function startEfrisWorker(db, { intervalMs = 15_000, batch = 10 } = {}) {
  let running = false;

  async function claim(doc) {
    // Lease the job so two server instances never submit the same invoice.
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(doc.ref);
      const j = snap.data();
      if (!j || j.status !== 'PENDING' || j.nextAttemptAt > Date.now()) return null;
      tx.update(doc.ref, { nextAttemptAt: Date.now() + LEASE_MS });
      return j;
    });
  }

  async function processOne(doc) {
    const job = await claim(doc);
    if (!job) return;
    try {
      const biz = (await db.collection('users').doc(job.uid).get()).data();
      const out = await submitToURA(job, biz);
      const b = db.batch();
      b.update(doc.ref, { status: 'DONE', attempts: job.attempts + 1, lastError: null, fdn: out.fdn, completedAt: Date.now() });
      if (job.type === 'INVOICE') {
        b.update(db.collection('sales').doc(job.refId), {
          fiscalStatus: 'FISCALISED', fdn: out.fdn, verificationCode: out.verificationCode, fiscalQr: out.qrCode,
        });
      }
      await b.commit();
    } catch (err) {
      const attempts = job.attempts + 1;
      const permanent = err instanceof PermanentError;
      const dead = permanent || attempts >= MAX_ATTEMPTS;
      await doc.ref.update({
        attempts, lastError: String(err.message).slice(0, 300),
        status: permanent ? 'FAILED' : dead ? 'DEAD' : 'PENDING',
        nextAttemptAt: dead ? 0 : Date.now() + backoffMs(attempts),
      });
      if (job.type === 'INVOICE') {
        await db.collection('sales').doc(job.refId).update({ fiscalStatus: dead ? 'FISCAL_FAILED' : 'FISCAL_RETRYING' }).catch(() => {});
      }
    }
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      const due = await db.collection('efrisQueue')
        .where('status', '==', 'PENDING').where('nextAttemptAt', '<=', Date.now())
        .orderBy('nextAttemptAt').limit(batch).get();
      await Promise.all(due.docs.map(processOne));
    } catch (e) { console.error('[EFRIS] tick failed:', e.message); }
    finally { running = false; }
  }

  const timer = setInterval(tick, intervalMs);
  tick();
  console.log(`[EFRIS] queue worker started (every ${intervalMs / 1000}s, mode=${process.env.EFRIS_MODE || 'mock'})`);
  return () => clearInterval(timer);
}
