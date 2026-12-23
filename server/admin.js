// Admin-only endpoints. Admins = documents in the `admins` collection (same check
// your /api/delete-account already uses). Clients never read other users directly.
import { FieldValue } from 'firebase-admin/firestore';
import { activateTier } from './subscriptions.js';
import { TIERS } from '../shared/tiers.js';

export function registerAdminRoutes(app, { db, authAdmin, onActivated }) {
  async function admin(req, res, next) {
    try {
      const t = (req.headers.authorization || '').replace(/^Bearer /, '');
      const dec = await authAdmin.verifyIdToken(t, true);           // true = reject revoked sessions
      if (!(await db.collection('admins').doc(dec.uid).get()).exists) return res.status(403).json({ error: 'Admins only' });
      req.adminUid = dec.uid; next();
    } catch { res.status(401).json({ error: 'Sign in required' }); }
  }
  const wrap = (fn) => async (req, res) => { try { res.json(await fn(req)); } catch (e) { console.error('[Admin]', e.message); res.status(400).json({ error: e.message }); } };
  const audit = (req, action, extra) => db.collection('auditLogs').add({ actor: req.adminUid, action, ...extra, at: Date.now(), scope: 'admin' });
  const ms = (v) => (v?.toMillis ? v.toMillis() : v?.toDate ? v.toDate().getTime() : v || null);

  app.get('/api/admin/users', admin, wrap(async () => {
    const snap = await db.collection('users').orderBy('createdAt', 'desc').limit(1000).get();
    return { users: snap.docs.map((d) => { const u = d.data(); return {
      id: d.id, fullName: u.fullName, businessName: u.businessName, email: u.email, phone: u.phone, address: u.address,
      businessType: u.businessType, businessTypes: u.businessTypes, tin: u.tin, plan: u.plan || 'free', tier: u.tier || null, planStatus: u.planStatus,
      planExpiresAt: ms(u.planExpiresAt), suspended: !!u.suspended, createdAt: ms(u.createdAt) }; }) };
  }));

  app.post('/api/admin/activate-tier', admin, wrap(async (req) => {
    const { uid, tier } = req.body || {};
    if (!TIERS[tier]) throw new Error('Unknown tier');
    const out = await activateTier(db, { uid, tier, reference: `manual_${uid}_${Date.now()}`, provider: `admin:${req.adminUid}` });
    onActivated({ uid, tier, reference: 'manual activation', expiresAt: out.expiresAt });
    await audit(req, 'ACTIVATE_TIER', { uid, tier }); return { ok: true, expiresAt: out.expiresAt };
  }));

  // ── Payment claims: check the money arrived at your provider BEFORE approving ──
  app.get('/api/admin/claims', admin, wrap(async () => {
    const snap = await db.collection('subscriptionClaims').where('status', '==', 'pending').get();
    return { claims: snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.createdAt - b.createdAt) };
  }));

  app.post('/api/admin/claim', admin, wrap(async (req) => {
    const { id, approve } = req.body || {};
    const ref = db.collection('subscriptionClaims').doc(String(id));
    const claim = (await ref.get()).data();
    if (!claim || claim.status !== 'pending') throw new Error('This claim was already handled');
    if (approve) {
      const out = await activateTier(db, { uid: claim.uid, tier: claim.tier, reference: claim.reference, provider: `claim:${req.adminUid}` });
      if (out.duplicate && out.uid !== claim.uid) throw new Error('That transaction ID was already used by another business');
      if (!out.duplicate) onActivated({ ...claim, expiresAt: out.expiresAt });
    }
    await ref.update({ status: approve ? 'approved' : 'rejected', reviewedBy: req.adminUid, reviewedAt: Date.now() });
    await audit(req, approve ? 'APPROVE_PAYMENT' : 'REJECT_PAYMENT', { uid: claim.uid, reference: claim.reference });
    return { ok: true };
  }));

  app.post('/api/admin/revoke-pro', admin, wrap(async (req) => {
    const { uid } = req.body || {};
    await db.collection('users').doc(uid).set({ plan: 'free', planStatus: 'expired', tier: FieldValue.delete(), downgradedAt: FieldValue.serverTimestamp() }, { merge: true });
    await audit(req, 'REVOKE_PRO', { uid }); return { ok: true };
  }));

  // Suspension disables the Firebase login AND kills live sessions; business.js also rejects suspended owners.
  app.post('/api/admin/suspend', admin, wrap(async (req) => {
    const { uid, suspended } = req.body || {};
    await db.collection('users').doc(uid).set({ suspended: !!suspended }, { merge: true });
    await authAdmin.updateUser(uid, { disabled: !!suspended });
    if (suspended) await authAdmin.revokeRefreshTokens(uid);
    await audit(req, suspended ? 'SUSPEND' : 'REACTIVATE', { uid }); return { ok: true };
  }));
}
