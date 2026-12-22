// Turns a confirmed Mobile Money payment (taken by sliruspay) into an active plan,
// an expense + journal entry in the business's books, and an emailed PDF receipt.
// Safe to run any number of times for the same payment.
import cron from 'node-cron';
import { FieldValue } from 'firebase-admin/firestore';
import { TIERS } from '../shared/tiers.js';
import * as L from '../shared/ledger.js';
import { buildReceiptPdf } from './receiptPdf.js';

const CATEGORY = 'Software subscriptions';   // its own line under operating expenses in the P&L
const METHOD = { mtn: 'mtn_momo', airtel: 'airtel_money' };

const addMonths = (d, m) => { const x = new Date(d); x.setMonth(x.getMonth() + m); return x; };
const toDate = (v) => (v?.toDate ? v.toDate() : v ? new Date(v) : null);
const cycle = (m) => ({ 1: 'monthly', 3: 'quarterly', 12: 'yearly' })[m] || `${m}-month`;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Activates the plan and writes the books in one transaction. */
async function fulfil(db, reference) {
  const orderRef = db.collection('subscriptionOrders').doc(reference);
  const payRef = db.collection('payments').doc(reference);

  return db.runTransaction(async (tx) => {
    const [orderSnap, paySnap] = await Promise.all([tx.get(orderRef), tx.get(payRef)]);
    if (!orderSnap.exists || !paySnap.exists) return { state: 'failed' };
    const order = orderSnap.data(), pay = paySnap.data();
    if (order.fulfilled) return { state: 'active', expiresAt: toDate(order.expiresAt) };

    const status = String(pay.status || '').toUpperCase();
    if (status.startsWith('FAILED') || status === 'EXPIRED') return { state: 'failed' };
    if (status !== 'SUCCESS') return { state: 'pending' };
    if (pay.userId !== order.uid || pay.grandTotal !== order.amount) {
      console.error('[Billing] ❌ payment does not match order', reference);
      return { state: 'pending' };
    }

    const stateRef = db.collection('billingState').doc(order.uid);
    const state = (await tx.get(stateRef)).data() || {};
    const userRef = db.collection('users').doc(order.uid);

    // Remaining paid time is kept. Built from server-only values, so it cannot be counted twice.
    const base = new Date(Math.max(Date.now(), toDate(order.baseExpiry)?.getTime() || 0, toDate(state.expiresAt)?.getTime() || 0));
    const expiresAt = addMonths(base, order.months);
    const paidAt = toDate(pay.paidAt) || new Date();
    const now = Date.now();
    const label = TIERS[order.tier].label;
    const method = METHOD[order.network];
    const description = `RadiExpense ${label} subscription, ${order.months} month(s). Ref ${reference}`;
    // Same builder the app uses for expenses, so it appears in the Journal, P&L and cash flow like any other.
    const je = L.expenseEntry({ uid: order.uid, branchId: 'main', expId: `sub_${reference}`, amount: order.amount, category: CATEGORY, method, actor: { uid: order.uid } });
    tx.set(userRef, { plan: 'pro', planStatus: 'active', tier: order.tier, billingCycle: cycle(order.months),
      planExpiresAt: expiresAt, paidAt: FieldValue.serverTimestamp(), downgradedAt: FieldValue.delete() }, { merge: true });
    tx.set(stateRef, { expiresAt, everPremium: !!state.everPremium || order.tier !== 'silver' }, { merge: true });
    tx.set(db.collection('subscriptionPayments').doc(reference), { uid: order.uid, tier: order.tier, months: order.months,
      reference, amount: order.amount, provider: 'sliruspay', expiresAt, createdAt: FieldValue.serverTimestamp() });
    tx.set(db.collection('expenses').doc(`sub_${reference}`), { uid: order.uid, branchId: 'main', date: paidAt.getTime(),
      category: CATEGORY, amount: order.amount, vat: 0, method, supplier: 'Slirus Limited', note: description,
      efrisInvoiceNo: '', journalId: je.id, createdAt: now });
    tx.set(db.collection('journalEntries').doc(je.id), { ...je, description, createdAt: now });
    tx.update(orderRef, { fulfilled: true, expiresAt, paidAt, emailAttempts: 0 });
    return { state: 'active', expiresAt };
  });
}

/** Opens paid extra branches and records the expense. Safe to repeat. */
async function fulfilBranches(db, reference) {
  const orderRef = db.collection('branchOrders').doc(reference);
  return db.runTransaction(async (tx) => {
    const [o, p] = await Promise.all([tx.get(orderRef), tx.get(db.collection('payments').doc(reference))]);
    if (!o.exists || !p.exists) return { state: 'failed' };
    const order = o.data(), pay = p.data();
    if (order.fulfilled) return { state: 'active', expiresAt: toDate(order.expiresAt) };
    const status = String(pay.status || '').toUpperCase();
    if (status.startsWith('FAILED') || status === 'EXPIRED') return { state: 'failed' };
    if (status !== 'SUCCESS' || pay.userId !== order.uid || pay.grandTotal !== order.amount) return { state: 'pending' };
    const userRef = db.collection('users').doc(order.uid);
    const user = (await tx.get(userRef)).data() || {};
    const until = user.extraBranches === order.slots ? toDate(user.extraBranchesUntil)?.getTime() || 0 : 0;
    const expiresAt = addMonths(new Date(Math.max(Date.now(), until)), order.months);
    const method = METHOD[order.network], now = Date.now();
    const description = `RadiExpense ${order.slots} extra branch(es), ${order.months} month(s). Ref ${reference}`;
    const je = L.expenseEntry({ uid: order.uid, branchId: 'main', expId: `sub_${reference}`, amount: order.amount, category: CATEGORY, method, actor: { uid: order.uid } });
    tx.set(userRef, { extraBranches: order.slots, extraBranchesUntil: expiresAt }, { merge: true });
    tx.set(db.collection('expenses').doc(`sub_${reference}`), { uid: order.uid, branchId: 'main', date: now, category: CATEGORY,
      amount: order.amount, vat: 0, method, supplier: 'Slirus Limited', note: description, efrisInvoiceNo: '', journalId: je.id, createdAt: now });
    tx.set(db.collection('journalEntries').doc(je.id), { ...je, description, createdAt: now });
    tx.update(orderRef, { fulfilled: true, done: true, expiresAt });
    return { state: 'active', expiresAt };
  });
}

async function sendReceipt({ db, resend, from, adminEmail }, reference) {
  const orderRef = db.collection('subscriptionOrders').doc(reference);
  // Claim the send first, so the sweep and the browser cannot both email it.
  const order = await db.runTransaction(async (tx) => {
    const o = (await tx.get(orderRef)).data();
    if (!o?.fulfilled || o.done || (o.emailClaimedAt && Date.now() - o.emailClaimedAt < 5 * 60 * 1000)) return null;
    tx.update(orderRef, { emailClaimedAt: Date.now(), emailAttempts: (o.emailAttempts || 0) + 1 });
    return o;
  });
  if (!order) return;

  const user = (await db.collection('users').doc(order.uid).get()).data() || {};
  const label = TIERS[order.tier].label;
  const expiresAt = toDate(order.expiresAt);
  const until = expiresAt.toLocaleDateString('en-GB', { timeZone: 'Africa/Kampala', day: 'numeric', month: 'long', year: 'numeric' });
  const pdf = await buildReceiptPdf({ order, user, planLabel: label, paidAt: toDate(order.paidAt), expiresAt });

  if (user.email) {
    const { error } = await resend.emails.send({
      from, to: [user.email], replyTo: 'radiexpense@slirus.com',
      subject: `Your RadiExpense ${label} receipt`,
      html: `<p>Hi ${esc((user.fullName || '').split(' ')[0] || 'there')},</p>
<p>Thank you. We received <strong>UGX ${order.amount.toLocaleString('en-US')}</strong> and <strong>${esc(user.businessName)}</strong> is now on <strong>${label}</strong> (Pro).</p>
<ul><li>Plan: ${label}, ${order.months} month(s)</li><li>Active until: ${until}</li><li>Reference: ${reference}</li></ul>
<p>Your PDF receipt is attached, and the payment is recorded as an expense in your books. We will remind you 3 days before the plan expires.</p>`,
      attachments: [{ filename: `RadiExpense-receipt-${reference}.pdf`, content: pdf }],
    });
    if (error) throw new Error(error.message);
  }
  await orderRef.update({ done: true });
  await resend.emails.send({ from, to: [adminEmail], subject: `Subscription paid: ${user.businessName || order.uid} (${label})`,
    html: `<p>${esc(user.businessName)} paid UGX ${order.amount.toLocaleString('en-US')} for ${label}, ${order.months} month(s). Ref ${reference}.</p>` })
    .catch((e) => console.warn('[Billing] admin email failed:', e.message));
}

export function registerBillingRoutes(app, deps) {
  const { db, authAdmin } = deps;
  app.post('/api/billing/confirm', async (req, res) => {
    let user;
    try { user = await authAdmin.verifyIdToken((req.headers.authorization || '').replace(/^Bearer /, ''), true); }
    catch { return res.status(401).json({ error: 'Sign in required' }); }
    try {
      const reference = String(req.body?.reference || '');
      if (!/^RADIEXPENSE-\d+-[0-9A-F]+$/.test(reference)) return res.status(400).json({ error: 'Invalid reference.' });
      const order = (await db.collection('subscriptionOrders').doc(reference).get()).data();
      if (!order) {
        const extra = (await db.collection('branchOrders').doc(reference).get()).data();
        if (extra?.uid === user.uid) return res.json({ success: true, ...(await fulfilBranches(db, reference)) });
      }
      if (!order || order.uid !== user.uid) return res.status(404).json({ error: 'Payment not found.' });
      const out = await fulfil(db, reference);
      if (out.state === 'active') sendReceipt(deps, reference).catch((e) => console.error('[Billing] ❌ receipt:', e.message));
      res.json({ success: true, ...out });
    } catch (e) {
      console.error('[Billing] ❌ confirm failed:', e.message);
      res.status(500).json({ error: 'Your payment is safe. Activation will be retried automatically.' });
    }
  });
}

/** Catches payments where the customer closed the page, and receipts that failed to send. */
export function startBillingWorker(deps) {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const open = await deps.db.collection('subscriptionOrders').where('done', '==', false).get();
      for (const d of open.docs) {
        const o = d.data();
        try {
          if ((o.emailAttempts || 0) >= 10) { await d.ref.update({ done: true }); console.error('[Billing] gave up emailing receipt', o.reference); continue; }
          const { state } = await fulfil(deps.db, o.reference);
          if (state === 'active') await sendReceipt(deps, o.reference);
          else if (Date.now() - o.createdAt > 7 * 864e5) await d.ref.update({ done: true });
        } catch (e) { console.error(`[Billing] ⚠️ ${o.reference}:`, e.message); }
      }
      const extras = await deps.db.collection('branchOrders').where('done', '==', false).get();
      for (const d of extras.docs) {
        const { state } = await fulfilBranches(deps.db, d.id);
        if (state !== 'active' && Date.now() - d.data().createdAt > 7 * 864e5) await d.ref.update({ done: true });
      }
    } catch (e) { console.error('[Billing] ❌ sweep failed:', e.message); }
    running = false;
  };
  cron.schedule('*/2 * * * *', sweep);
  sweep();
}
