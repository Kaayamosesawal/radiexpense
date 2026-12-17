// Subscription payments made at https://slirus.com/pay.
//  1. Automatic: slirus.com/pay calls the signed webhook.
//  2. Manual: the customer submits their transaction ID; an admin checks the money arrived and approves it.
import crypto from 'crypto';
import express from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { TIERS } from '../shared/tiers.js';

const addMonths = (d, m) => { const x = new Date(d); x.setMonth(x.getMonth() + m); return x; };
const cleanRef = (v) => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9_.-]/g, '').slice(0, 64);

/** Idempotently activates Pro for a paid tier. Renewals stack onto remaining time. */
export async function activateTier(db, { uid, tier, reference, amount, provider = 'slirus-pay' }) {
  const t = TIERS[tier];
  if (!t) throw new Error(`Unknown tier "${tier}"`);
  if (!uid || !reference) throw new Error('uid and reference are required');
  const userRef = db.collection('users').doc(uid);
  const payRef = db.collection('subscriptionPayments').doc(cleanRef(reference));

  return db.runTransaction(async (tx) => {
    const [pay, user] = await Promise.all([tx.get(payRef), tx.get(userRef)]);
    if (pay.exists) return { duplicate: true, uid: pay.data().uid, expiresAt: pay.data().expiresAt.toDate() };
    if (!user.exists) throw new Error('User not found');
    const u = user.data();
    const cur = u.planExpiresAt?.toDate ? u.planExpiresAt.toDate() : null;
    const base = u.plan === 'pro' && u.planStatus === 'active' && cur && cur > new Date() ? cur : new Date();
    const expiresAt = addMonths(base, t.months);
    tx.set(payRef, { uid, tier, reference, amount: amount ?? null, provider, expiresAt, createdAt: FieldValue.serverTimestamp() });
    tx.set(userRef, {
      plan: 'pro', planStatus: 'active', tier, billingCycle: t.billingCycle,
      planExpiresAt: expiresAt, paidAt: FieldValue.serverTimestamp(), downgradedAt: FieldValue.delete(),
    }, { merge: true });
    return { duplicate: false, uid, expiresAt };
  });
}

/** MUST be registered BEFORE express.json() — the HMAC needs the raw body. */
export function registerSubscriptionWebhook(app, db, { onActivated }) {
  app.post('/api/subscription/webhook', express.raw({ type: '*/*', limit: '32kb' }), async (req, res) => {
    const secret = process.env.SLIRUS_PAY_SECRET;
    if (!secret) return res.status(503).json({ error: 'Webhook not configured' });
    const sig = Buffer.from(String(req.headers['x-slirus-signature'] || ''));
    const expected = Buffer.from(crypto.createHmac('sha256', secret).update(req.body).digest('hex'));
    if (sig.length !== expected.length || !crypto.timingSafeEqual(sig, expected)) return res.status(401).json({ error: 'Bad signature' });
    try {
      const { uid, tier: rawTier, reference, amount, status } = JSON.parse(req.body.toString('utf8'));
      if (status !== 'paid' && status !== 'success') return res.json({ ignored: true });
      const tier = String(rawTier).toLowerCase();
      // Set SUB_PRICE_SILVER / _GOLD / _PLATINUM so a cheaper payment can't buy a longer plan.
      const price = Number(process.env[`SUB_PRICE_${tier.toUpperCase()}`] || 0);
      if (price && !(Number(amount) >= price)) throw new Error(`Amount ${amount} is below the ${tier} price ${price}`);
      const out = await activateTier(db, { uid, tier, reference, amount });
      console.log(`[Sub] ✅ ${tier} → ${uid} (ref ${reference})${out.duplicate ? ' duplicate' : ''}`);
      if (!out.duplicate) onActivated({ uid, tier, reference, amount, expiresAt: out.expiresAt });
      res.json({ success: true, ...out });
    } catch (e) {
      console.error('[Sub] webhook failed:', e.message);
      res.status(400).json({ error: e.message });
    }
  });
}

/** Customer: "I have paid". Register AFTER express.json(). */
export function registerClaimRoutes(app, { db, authAdmin, onClaim }) {
  app.post('/api/subscription/claim', async (req, res) => {
    let user;
    try { user = await authAdmin.verifyIdToken((req.headers.authorization || '').replace(/^Bearer /, ''), true); }
    catch { return res.status(401).json({ error: 'Sign in required' }); }
    try {
      const tier = String(req.body?.tier || '').toLowerCase(), reference = cleanRef(req.body?.reference);
      if (!TIERS[tier]) return res.status(400).json({ error: 'Choose Silver, Gold or Platinum.' });
      if (reference.length < 5) return res.status(400).json({ error: 'Enter the transaction ID from your payment message.' });
      const profile = (await db.collection('users').doc(user.uid).get()).data();
      if (!profile) return res.status(403).json({ error: 'Only the business owner can submit a payment.' });
      if ((await db.collection('subscriptionPayments').doc(reference).get()).exists) return res.status(409).json({ error: 'That transaction ID has already been used.' });
      const claim = { uid: user.uid, tier, reference, status: 'pending', email: user.email || '', businessName: profile.businessName || '' };
      await db.collection('subscriptionClaims').doc(`${user.uid}_${reference}`).create({ ...claim, createdAt: Date.now() });
      onClaim(claim);
      res.json({ success: true });
    } catch (e) {
      if (e.code === 6) return res.status(409).json({ error: 'You already submitted that transaction ID.' });
      console.error('[Sub] claim failed:', e.message);
      res.status(500).json({ error: 'Could not submit your payment. Try again.' });
    }
  });
}
