import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import { Resend } from 'resend';
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import cron from 'node-cron';
import { registerSubscriptionWebhook, registerClaimRoutes } from './server/subscriptions.js';
import { startEfrisWorker } from './server/efris.js';
import { registerAdminRoutes } from './server/admin.js';
import { securityHeaders, rateLimit } from './server/security.js';
import { TIERS, limitsFor } from './shared/tiers.js';

// ─── Validate required environment variables on startup ───────────────────
// FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY come from
// a Firebase service account JSON (Project Settings → Service Accounts →
// Generate new private key). These are required because staff-account
// creation/removal (Firebase Auth) and the subscription-expiry sweep
// (Firestore) can only be done with the Admin SDK — never client-side.
const REQUIRED_ENV = ['RESEND_API_KEY', 'FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY'];
const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`[Server] ❌ Missing required environment variable(s): ${missing.join(', ')}`);
  console.error('[Server] Add them to your .env file (or Render dashboard) before starting.');
  process.exit(1);
}

const resend = new Resend(process.env.RESEND_API_KEY);

// ─── Firebase Admin SDK ──────────────────────────────────────────────────────
// Powers: staff login creation/reset/removal (Firebase Auth) and the
// subscription-expiry sweep below (Firestore). FIREBASE_PRIVATE_KEY is stored
// with literal "\n" sequences in most dashboards (Render, Vercel, etc.), so
// it has to be un-escaped before use.
//
// NOTE: uses the modular `firebase-admin/app`, `/auth`, `/firestore` entry
// points rather than `import admin from 'firebase-admin'` — the old
// namespace-style default import doesn't reliably expose `.credential`,
// `.firestore()`, `.auth()` under Node ESM (`"type": "module"`), which is
// what throws "Cannot read properties of undefined (reading 'cert')" at
// startup. The modular imports are firebase-admin's own recommended way to
// use the SDK from ESM and avoid that interop issue entirely.
const firebaseApp = initializeApp({
  credential: cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
  }),
});
const db = getFirestore(firebaseApp);
const authAdmin = getAuth(firebaseApp);

const FROM_EMAIL   = process.env.RESEND_FROM_EMAIL || 'RadiExpense <radiexpense@slirus.com>';
// ↑ radiexpense@slirus.com is the sending address for every email this
// server sends (welcome, verification, upgrade, staff, admin alerts).
// It's a Slirus Limited domain address that forwards to/is monitored via
// slirushub@gmail.com — do not point this at a firebaseapp.com or other
// unverified sending domain, since that's what causes emails to land in Spam.
const ADMIN_EMAIL  = process.env.ADMIN_EMAIL        || 'slirushub@gmail.com';
const PORT         = process.env.PORT               || 4000;
const NODE_ENV     = process.env.NODE_ENV           || 'development';

// ─── Allowed origins (CORS) ─────────────────────────────────────────────────
// Supports multiple known frontends plus whatever is set in CLIENT_ORIGIN.
const ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:3000',
  'https://radiexpense.slirus.com',
  'https://radiexpense.app',
  'https://www.radiexpense.app',
  process.env.CLIENT_ORIGIN,
].filter(Boolean);

const app = express();

// Allow preflight OPTIONS requests for all routes
app.options('*', cors());

app.use(cors({
  origin: (origin, callback) => {
    // Allow server-to-server requests (no origin header) and whitelisted origins
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    console.warn(`[CORS] Blocked request from: ${origin}`);
    callback(new Error(`CORS: origin "${origin}" is not allowed`));
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

app.set('trust proxy', 1); // behind Render's proxy, so req.ip is the real client
app.use(securityHeaders);
app.use('/api', rateLimit({ windowMs: 60_000, max: 120 }));
// Public email endpoints can be abused to spam strangers: keep them tight.
app.use(['/api/send-verification-email', '/api/send-welcome-email', '/api/subscription/claim'], rateLimit({ windowMs: 10 * 60_000, max: 5, message: 'Too many emails requested. Try again later.' }));
// Pay webhook needs the RAW body for its HMAC check, so it must come before express.json().
registerSubscriptionWebhook(app, db, { onActivated: notifyActivated });
app.use(express.json({ limit: '32kb' }));
// This server does emails, subscription payments and account admin only.
// Products, stock, sales and books are written by the app straight to Firestore (see firestore.rules).
registerClaimRoutes(app, { db, authAdmin, onClaim: notifyClaim });
registerAdminRoutes(app, { db, authAdmin, onActivated: notifyActivated });
startEfrisWorker(db);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Rejects callers without a valid Firebase ID token. */
async function requireUser(req, res, next) {
  try {
    req.user = await authAdmin.verifyIdToken((req.headers.authorization || '').replace(/^Bearer /, ''), true);
    next();
  } catch { res.status(401).json({ success: false, error: 'Sign in required' }); }
}

/**
 * Builds the HTML body for the welcome / onboarding-appreciation email.
 */
function buildWelcomeEmailHtml({ fullName, email, businessName, plan }) {
  const firstName = (fullName || '').trim().split(' ')[0] || 'there';
  const planLabel = plan === 'pro' ? 'Pro' : 'Free';

  return `
    <!DOCTYPE html>
    <html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <meta http-equiv="X-UA-Compatible" content="IE=edge">
      <meta name="x-apple-disable-message-reformatting">
      <meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">
      <title>Welcome to RadiExpense</title>
    </head>
    <body style="margin:0;padding:0;background-color:#F3F4F6;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F3F4F6;padding:32px 16px;">
      <tr><td align="center">
    <div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
      <div style="background:linear-gradient(135deg,#FF6B2B 0%,#FF8C42 100%);padding:40px 32px;text-align:center;">
        <!-- Logo block -->
        <div style="margin-bottom:20px;">
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto;">
            <tr>
              <td style="background:#ffffff;border-radius:16px;padding:10px 18px;display:inline-block;">
                <table role="presentation" cellpadding="0" cellspacing="0">
                  <tr>
                    <td style="vertical-align:middle;padding-right:10px;">
                      <img src="https://raw.githubusercontent.com/Kaayamosesawal/images/main/RadiExpense.png"
                           alt="RadiExpense"
                           width="40" height="40"
                           style="display:block;border-radius:10px;object-fit:cover;border:0;" />
                    </td>
                    <td style="vertical-align:middle;">
                      <span style="font-size:20px;font-weight:900;color:#1F2937;letter-spacing:-0.5px;font-family:'Helvetica Neue',Arial,sans-serif;">
                        Radi<span style="color:#FF6B2B;">Expense</span>
                      </span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </div>
        <h1 style="color:#ffffff;font-size:26px;font-weight:900;margin:0 0 8px;letter-spacing:-0.5px;">
          Welcome aboard, ${firstName}!
        </h1>
        <p style="color:rgba(255,255,255,0.85);font-size:15px;margin:0;">
          Your RadiExpense ${planLabel} account has been created successfully.
        </p>
      </div>

      <div style="padding:40px 32px;">
        <p style="font-size:16px;color:#374151;line-height:1.7;margin:0 0 20px;">
          Dear <strong>${fullName}</strong>,
        </p>
        <p style="font-size:15px;color:#6B7280;line-height:1.7;margin:0 0 20px;">
          Thank you for choosing RadiExpense and for completing the onboarding process for
          <strong style="color:#1F2937;">${businessName}</strong>. We're truly grateful for the trust
          you've placed in our platform to help manage and grow your business finances.
        </p>
        <p style="font-size:15px;color:#6B7280;line-height:1.7;margin:0 0 28px;">
          Our team is committed to supporting you every step of the way. Should you have any
          questions or need assistance getting started, please don't hesitate to reach out, we're here to help you succeed.
        </p>

        <div style="background:#FFF7F3;border-radius:12px;padding:20px 24px;margin-bottom:28px;">
          <p style="font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:1.5px;color:#9CA3AF;margin:0 0 10px;">
            Account summary
          </p>
          <p style="font-size:14px;color:#374151;margin:4px 0;"><strong>Name:</strong> ${fullName}</p>
          <p style="font-size:14px;color:#374151;margin:4px 0;"><strong>Email:</strong> ${email}</p>
          <p style="font-size:14px;color:#374151;margin:4px 0;"><strong>Business:</strong> ${businessName}</p>
          <p style="font-size:14px;color:#374151;margin:4px 0;"><strong>Plan:</strong> RadiExpense ${planLabel}</p>
        </div>

        <div style="text-align:center;margin-top:8px;">
          <a href="https://radiexpense.slirus.com/login"
             style="display:inline-block;background:linear-gradient(135deg,#FF6B2B,#FF8C42);color:#ffffff;font-size:15px;font-weight:900;padding:16px 40px;border-radius:50px;text-decoration:none;letter-spacing:0.3px;box-shadow:0 4px 20px rgba(255,107,43,0.35);">
            Go to My Dashboard →
          </a>
        </div>

        <p style="font-size:13px;color:#9CA3AF;text-align:center;margin-top:28px;line-height:1.6;">
          Need help? <a href="mailto:radiexpense@slirus.com" style="color:#FF6B2B;font-weight:700;text-decoration:none;">radiexpense@slirus.com</a>
        </p>
      </div>

      <div style="background:#F9FAFB;padding:24px 32px;text-align:center;border-top:1px solid #F3F4F6;">
        <p style="font-size:12px;color:#9CA3AF;margin:0 0 8px;">
          © ${new Date().getFullYear()} RadiExpense &mdash; A product of Slirus Limited
        </p>
        <p style="font-size:11px;color:#9CA3AF;margin:0 0 6px;">
          P.O Box 331921, Juba Road, Lira, Uganda
        </p>
        <p style="font-size:11px;color:#9CA3AF;margin:0 0 8px;">
          You're receiving this because you created an account at
          <a href="https://radiexpense.slirus.com" style="color:#FF6B2B;text-decoration:none;">radiexpense.slirus.com</a>.
        </p>
        <p style="font-size:11px;color:#9CA3AF;margin:0;">
          If you didn't sign up, you can safely ignore this email &mdash; your address will not be used again.
         
      </div>
    </div>
    </td></tr>
    </table>
    </body>
    </html>
  `;
}

/**
 * POST /api/send-welcome-email
 * Body: { fullName, email, businessName, plan }
 */
app.post('/api/send-welcome-email', requireUser, async (req, res) => {
  const email = req.user.email;                    // only ever email the signed-in person
  const fullName = String(req.body?.fullName || '').slice(0, 80);
  const businessName = String(req.body?.businessName || '').slice(0, 80);
  const plan = 'free';

  if (!fullName || !email || !businessName) {
    return res.status(400).json({
      success: false,
      message: 'fullName, email, and businessName are required.',
    });
  }

  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailPattern.test(email)) {
    return res.status(400).json({ success: false, message: 'A valid email address is required.' });
  }

  try {
    const html = buildWelcomeEmailHtml({ fullName: esc(fullName), email: esc(email), businessName: esc(businessName), plan });

    // Plain-text fallback — greatly reduces spam score
    const text = [
      `Welcome to RadiExpense, ${fullName.split(' ')[0]}!`,
      '',
      `Dear ${fullName},`,
      '',
      `Thank you for choosing RadiExpense and for completing the onboarding process for ${businessName}.`,
      'We\'re grateful for the trust you\'ve placed in our platform.',
      '',
      'Account Summary:',
      `  Name:     ${fullName}`,
      `  Email:    ${email}`,
      `  Business: ${businessName}`,
      `  Plan:     RadiExpense ${plan === 'pro' ? 'Pro' : 'Free'}`,
      '',
      'Get started → https://radiexpense.slirus.com/login',
      '',
      'Need help? Reply to this email or contact us at radiexpense@slirus.com',
      '',
      '---',
      `© ${new Date().getFullYear()} RadiExpense · P.O Box 331921, Juba Road, Lira, Uganda`,
      'You received this because you created an account at radiexpense.slirus.com.',
      
    ].join('\n');

    const { data, error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: [email],
      reply_to: 'radiexpense@slirus.com',
      subject: `Welcome to RadiExpense, ${fullName.split(' ')[0]}!`,
      html,
      text,
      headers: {
        // NOTE: deliberately NOT setting "Precedence: bulk" — that header is
        // what causes Gmail/Outlook to (a) show an auto "Unsubscribe" link
        // next to the sender and (b) nudge spam filters toward treating this
        // as bulk/newsletter mail. This is a 1:1 transactional email, so we
        // omit it entirely to keep it out of Spam and unsubscribe-link-free.
        'X-Entity-Ref-ID': `welcome-${Date.now()}`,
      },
    });

    if (error) {
      throw new Error(error.message || 'Resend API error');
    }

    console.log(`[Email] ✅ welcome email → ${email} | messageId: ${data?.id}`);
    return res.status(200).json({ success: true, id: data?.id });
  } catch (err) {
    console.error(`[Email] ❌ Failed to send welcome email → ${email}:`, err.message);
    return res.status(500).json({
      success: false,
      message: NODE_ENV === 'production'
        ? 'Failed to send welcome email. Please try again later.'
        : err.message,
    });
  }
});

/**
 * Builds the HTML body for the branded email-verification message.
 * This REPLACES Firebase Auth's own built-in verification email (sent from
 * noreply@<project>.firebaseapp.com), which is what was landing in Spam —
 * see buildWelcomeEmailHtml above for why: an unrecognized firebaseapp.com
 * sending domain has no reputation with Gmail, so it gets flagged. Sending
 * the verification link ourselves through Resend, from the same
 * radiexpense@slirus.com address the welcome/upgrade emails already use
 * successfully, keeps it out of Spam and on-brand.
 */
function buildVerifyEmailHtml({ fullName, verifyUrl }) {
  const firstName = (fullName || '').trim().split(' ')[0] || 'there';
  return `
    <!DOCTYPE html>
    <html lang="en">
    <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Verify your RadiExpense email</title></head>
    <body style="margin:0;padding:0;background-color:#F3F4F6;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F3F4F6;padding:32px 16px;">
      <tr><td align="center">
    <div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
      <div style="background:linear-gradient(135deg,#FF6B2B 0%,#FF8C42 100%);padding:40px 32px;text-align:center;">
        <h1 style="color:#ffffff;font-size:24px;font-weight:900;margin:0 0 8px;letter-spacing:-0.5px;">Verify your email, ${firstName}</h1>
        <p style="color:rgba(255,255,255,0.85);font-size:14px;margin:0;">One click and you're all set.</p>
      </div>
      <div style="padding:40px 32px;">
        <p style="font-size:15px;color:#374151;line-height:1.7;margin:0 0 20px;">Hi <strong>${fullName || 'there'}</strong>,</p>
        <p style="font-size:14px;color:#6B7280;line-height:1.7;margin:0 0 28px;">
          Please confirm this is your email address to finish setting up your RadiExpense account.
        </p>
        <div style="text-align:center;margin-bottom:20px;">
          <a href="${verifyUrl}" style="display:inline-block;background:linear-gradient(135deg,#FF6B2B,#FF8C42);color:#ffffff;font-size:15px;font-weight:900;padding:16px 40px;border-radius:50px;text-decoration:none;">Verify Email →</a>
        </div>
        <p style="font-size:12px;color:#9CA3AF;text-align:center;">If you didn't ask to verify this address, you can ignore this email.</p>
      </div>
      <div style="background:#F9FAFB;padding:24px 32px;text-align:center;border-top:1px solid #F3F4F6;">
        <p style="font-size:11px;color:#9CA3AF;margin:0;">© ${new Date().getFullYear()} RadiExpense — A product of Slirus Limited</p>
      </div>
    </div>
    </td></tr></table></body></html>`;
}

/**
 * POST /api/send-verification-email
 * Body: { email, fullName }
 * Generates the verification link via Firebase Admin (so no Firebase Auth
 * email is ever sent) and delivers it ourselves through Resend instead —
 * this is the fix for the "post-registration email lands in Spam" issue,
 * since the built-in Firebase Auth verify email was the one Gmail flagged.
 * Call this from the sign-up flow INSTEAD OF the client-side
 * `sendEmailVerification()` Firebase Auth call.
 */
app.post('/api/send-verification-email', requireUser, async (req, res) => {
  const email = req.user.email;
  const fullName = String(req.body?.fullName || '').slice(0, 80);
  if (!email || !emailPattern.test(email)) {
    return res.status(400).json({ success: false, message: 'A valid email address is required.' });
  }

  try {
    const verifyUrl = await authAdmin.generateEmailVerificationLink(email, {
      url: 'https://radiexpense.slirus.com/login',
    });
    const html = buildVerifyEmailHtml({ fullName: esc(fullName), verifyUrl });

    const { data, error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: [email],
      reply_to: 'radiexpense@slirus.com',
      subject: 'Verify your email for RadiExpense',
      html,
      headers: { 'X-Entity-Ref-ID': `verify-${Date.now()}` },
    });
    if (error) throw new Error(error.message || 'Resend API error');

    console.log(`[Email] ✅ verification email → ${email} | messageId: ${data?.id}`);
    return res.status(200).json({ success: true, id: data?.id });
  } catch (err) {
    console.error(`[Email] ❌ Failed to send verification email → ${email}:`, err.message);
    return res.status(500).json({
      success: false,
      message: NODE_ENV === 'production' ? 'Failed to send verification email.' : err.message,
    });
  }
});

// ─── Shared small helpers ───────────────────────────────────────────────────
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Auto-generates a readable-but-strong one-time password for new staff logins. */
function generatePassword() {
  const words = ['Radi', 'Lira', 'Kampala', 'Slirus', 'Nile', 'Pearl', 'Savanna', 'Orbit'];
  const word = words[crypto.randomInt(0, words.length)];
  const digits = crypto.randomInt(1000, 9999);
  const symbol = ['!', '#', '$', '%', '@'][crypto.randomInt(0, 5)];
  return `${word}${digits}${symbol}`;
}

const CYCLE = { monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };

const formatExpiryEAT = (date) =>
  new Date(date).toLocaleString('en-GB', {
    timeZone: 'Africa/Kampala',
    weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }) + ' EAT';

// ─── Admin request verification ────────────────────────────────────────────
// Verifies the caller is BOTH a valid signed-in Firebase user AND listed in
// the `admins` collection. Client sends `Authorization: Bearer <idToken>`
// (PaymentManager.jsx gets this from `currentUser.getIdToken()`). None of
// the other endpoints in this file check this today (they rely on CORS +
// Firestore Security Rules downstream), but permanently deleting a whole
// business account — its Firebase Auth login, every team member's login,
// and every Firestore record it owns — is destructive and irreversible
// enough to warrant an explicit server-side admin check before running.
async function verifyAdminRequest(req, res, next) {
  const header = req.headers.authorization || '';
  const idToken = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!idToken) return res.status(401).json({ success: false, error: 'Missing Authorization bearer token.' });

  try {
    const decoded = await authAdmin.verifyIdToken(idToken);
    const adminDoc = await db.collection('admins').doc(decoded.uid).get();
    if (!adminDoc.exists) {
      return res.status(403).json({ success: false, error: 'This account is not authorized to perform admin actions.' });
    }
    req.adminUid = decoded.uid;
    req.adminEmail = decoded.email || null;
    next();
  } catch (err) {
    console.error('[Auth] ❌ verifyAdminRequest failed:', err.message);
    return res.status(401).json({ success: false, error: 'Invalid or expired session — please sign in again.' });
  }
}

/**
 * Deletes every doc in `collectionName` whose `uid` field matches `uid`,
 * chunked at 450 deletes per batch (Firestore's hard cap is 500 writes per
 * batch — 450 leaves headroom). Used by /api/delete-account to cascade a
 * full account deletion across every per-business collection.
 */
async function deleteWhereUid(collectionName, uid) {
  const snap = await db.collection(collectionName).where('uid', '==', uid).get();
  const docs = snap.docs;
  for (let i = 0; i < docs.length; i += 450) {
    const chunk = docs.slice(i, i + 450);
    const batch = db.batch();
    chunk.forEach(d => batch.delete(d.ref));
    await batch.commit();
  }
  return docs.length;
}

/**
 * Builds the HTML body for a new team member's login-credentials email.
 */
function buildStaffWelcomeEmailHtml({ name, email, password, role, businessName, loginUrl }) {
  const firstName = (name || '').trim().split(' ')[0] || 'there';
  return `
    <!DOCTYPE html>
    <html lang="en">
    <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Your RadiExpense login</title></head>
    <body style="margin:0;padding:0;background-color:#F3F4F6;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F3F4F6;padding:32px 16px;">
      <tr><td align="center">
    <div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
      <div style="background:linear-gradient(135deg,#FF6B2B 0%,#FF8C42 100%);padding:40px 32px;text-align:center;">
        <h1 style="color:#ffffff;font-size:24px;font-weight:900;margin:0 0 8px;letter-spacing:-0.5px;">Welcome to the team, ${firstName}!</h1>
        <p style="color:rgba(255,255,255,0.85);font-size:14px;margin:0;">${businessName} added you to their RadiExpense workspace.</p>
      </div>
      <div style="padding:36px 32px;">
        <p style="font-size:15px;color:#374151;line-height:1.7;margin:0 0 20px;">Dear <strong>${name}</strong>,</p>
        <p style="font-size:14px;color:#6B7280;line-height:1.7;margin:0 0 24px;">
          You've been added as <strong style="color:#1F2937;">${role}</strong> for <strong style="color:#1F2937;">${businessName}</strong> on RadiExpense.
          Use the credentials below to sign in on the same login page as everyone else.
        </p>
        <div style="background:#FFF7F3;border-radius:12px;padding:20px 24px;margin-bottom:28px;">
          <p style="font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:1.5px;color:#9CA3AF;margin:0 0 10px;">Your login</p>
          <p style="font-size:14px;color:#374151;margin:4px 0;"><strong>Email:</strong> ${email}</p>
          <p style="font-size:14px;color:#374151;margin:4px 0;"><strong>Password:</strong> <span style="font-family:monospace;background:#FDECE3;padding:2px 8px;border-radius:6px;">${password}</span></p>
          <p style="font-size:12px;color:#9CA3AF;margin:10px 0 0;">For your security, please change this password after your first sign-in.</p>
        </div>
        <div style="text-align:center;">
          <a href="${loginUrl}" style="display:inline-block;background:linear-gradient(135deg,#FF6B2B,#FF8C42);color:#ffffff;font-size:15px;font-weight:900;padding:16px 40px;border-radius:50px;text-decoration:none;">Sign In →</a>
        </div>
        <p style="font-size:12px;color:#9CA3AF;text-align:center;margin-top:24px;">If you weren't expecting this, contact ${businessName} directly.</p>
      </div>
    </div>
    </td></tr></table></body></html>`;
}

/** Builds the HTML body for a "your password was reset" email. */
function buildStaffPasswordResetEmailHtml({ name, email, password, role, businessName, loginUrl }) {
  const firstName = (name || '').trim().split(' ')[0] || 'there';
  return `
    <!DOCTYPE html>
    <html lang="en">
    <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Your password was reset</title></head>
    <body style="margin:0;padding:0;background-color:#F3F4F6;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F3F4F6;padding:32px 16px;">
      <tr><td align="center">
    <div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
      <div style="background:linear-gradient(135deg,#FF6B2B 0%,#FF8C42 100%);padding:36px 32px;text-align:center;">
        <h1 style="color:#ffffff;font-size:22px;font-weight:900;margin:0;">Your password was reset, ${firstName}</h1>
      </div>
      <div style="padding:36px 32px;">
        <p style="font-size:14px;color:#6B7280;line-height:1.7;margin:0 0 24px;">
          ${businessName} reset your RadiExpense login (${role}). Here's your new password:
        </p>
        <div style="background:#FFF7F3;border-radius:12px;padding:20px 24px;margin-bottom:28px;">
          <p style="font-size:14px;color:#374151;margin:4px 0;"><strong>Email:</strong> ${email}</p>
          <p style="font-size:14px;color:#374151;margin:4px 0;"><strong>New password:</strong> <span style="font-family:monospace;background:#FDECE3;padding:2px 8px;border-radius:6px;">${password}</span></p>
        </div>
        <div style="text-align:center;">
          <a href="${loginUrl}" style="display:inline-block;background:linear-gradient(135deg,#FF6B2B,#FF8C42);color:#ffffff;font-size:15px;font-weight:900;padding:16px 40px;border-radius:50px;text-decoration:none;">Sign In →</a>
        </div>
      </div>
    </div>
    </td></tr></table></body></html>`;
}

/** Builds the HTML body for the "you were removed" notice. */
function buildStaffRemovedEmailHtml({ name, businessName }) {
  const firstName = (name || '').trim().split(' ')[0] || 'there';
  return `
    <!DOCTYPE html>
    <html lang="en">
    <head><meta charset="utf-8"></head>
    <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Helvetica Neue',Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F3F4F6;padding:32px 16px;">
      <tr><td align="center">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;padding:32px;">
      <p style="font-size:15px;color:#374151;">Hi ${firstName},</p>
      <p style="font-size:14px;color:#6B7280;line-height:1.7;">Your RadiExpense access for <strong>${businessName}</strong> has been removed and your login is no longer active. If this seems wrong, please contact ${businessName} directly.</p>
    </div>
    </td></tr></table></body></html>`;
}

/**
 * Builds the HTML body for the "Pro is now active" confirmation email, sent
 * once an admin approves payment in Payment Manager — NOT at upgrade-intent
 * time. Includes business details and the exact billing-cycle expiry so the
 * business knows precisely when they'll need to renew.
 */
function buildProActivatedEmailHtml({ fullName, email, businessName, phone, address, district, planLabel, expiresAtLabel }) {
  const firstName = (fullName || '').trim().split(' ')[0] || 'there';
  const location = [address, district].filter(Boolean).join(', ') || '—';

  return `
    <!DOCTYPE html>
    <html lang="en">
    <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Your RadiExpense Pro is active</title></head>
    <body style="margin:0;padding:0;background-color:#F3F4F6;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F3F4F6;padding:32px 16px;">
      <tr><td align="center">
    <div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
      <div style="background:linear-gradient(135deg,#FF6B2B 0%,#FF8C42 100%);padding:40px 32px;text-align:center;">
        <h1 style="color:#ffffff;font-size:26px;font-weight:900;margin:0 0 8px;letter-spacing:-0.5px;">You're live on Pro, ${firstName}! 🚀</h1>
        <p style="color:rgba(255,255,255,0.85);font-size:15px;margin:0;">Your payment has been verified and Pro is now active.</p>
      </div>
      <div style="padding:40px 32px;">
        <p style="font-size:16px;color:#374151;line-height:1.7;margin:0 0 20px;">Dear <strong>${fullName}</strong>,</p>
        <p style="font-size:15px;color:#6B7280;line-height:1.7;margin:0 0 24px;">
          Thank you for upgrading <strong style="color:#1F2937;">${businessName}</strong> to RadiExpense <strong style="color:#FF6B2B;">Pro</strong>.
          We truly appreciate your trust in growing your business with us.
        </p>
        <div style="background:#FFF7F3;border-radius:12px;padding:20px 24px;margin-bottom:20px;">
          <p style="font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:1.5px;color:#9CA3AF;margin:0 0 10px;">Business details</p>
          <p style="font-size:14px;color:#374151;margin:4px 0;"><strong>Business:</strong> ${businessName}</p>
          <p style="font-size:14px;color:#374151;margin:4px 0;"><strong>Location:</strong> ${location}</p>
          <p style="font-size:14px;color:#374151;margin:4px 0;"><strong>Contact:</strong> ${phone || '—'} · ${email}</p>
        </div>
        <div style="background:#1F2937;border-radius:12px;padding:20px 24px;margin-bottom:28px;">
          <p style="font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:1.5px;color:#9CA3AF;margin:0 0 10px;">Subscription</p>
          <p style="font-size:14px;color:#F3F4F6;margin:4px 0;"><strong>Plan:</strong> Pro — ${planLabel}</p>
          <p style="font-size:14px;color:#F3F4F6;margin:4px 0;"><strong>Expires:</strong> ${expiresAtLabel}</p>
          <p style="font-size:12px;color:#9CA3AF;margin:10px 0 0;">We'll remind you by email 3 days before this date.</p>
        </div>
        <div style="text-align:center;margin-top:8px;">
          <a href="https://radiexpense.slirus.com/login" style="display:inline-block;background:linear-gradient(135deg,#FF6B2B,#FF8C42);color:#ffffff;font-size:15px;font-weight:900;padding:16px 40px;border-radius:50px;text-decoration:none;">Go to My Dashboard →</a>
        </div>
      </div>
    </div>
    </td></tr></table></body></html>`;
}

/** Builds the HTML body for the "expiring in 3 days" reminder email. */
function buildExpiryReminderEmailHtml({ fullName, businessName, billingCycle, expiresAtLabel }) {
  const firstName = (fullName || '').trim().split(' ')[0] || 'there';
  return `
    <!DOCTYPE html>
    <html lang="en">
    <head><meta charset="utf-8"></head>
    <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Helvetica Neue',Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F3F4F6;padding:32px 16px;">
      <tr><td align="center">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
      <div style="background:#fffbeb;border-bottom:1px solid #fcd34d;padding:24px 32px;text-align:center;">
        <p style="margin:0;font-size:13px;font-weight:900;color:#92400e;">⏳ Your RadiExpense Pro plan expires in 3 days</p>
      </div>
      <div style="padding:32px;">
        <p style="font-size:15px;color:#374151;">Hi ${firstName},</p>
        <p style="font-size:14px;color:#6B7280;line-height:1.7;">
          <strong>${businessName}</strong>'s Pro (${CYCLE[billingCycle] || 'Monthly'}) plan expires on
          <strong style="color:#1F2937;">${expiresAtLabel}</strong>. Renew before then to avoid any interruption —
          if it lapses, Pro stays usable for a further 3-day grace period, after which the account automatically
          falls back to the Free tier (your data is always kept safe either way).
        </p>
        <div style="text-align:center;margin-top:20px;">
          <a href="https://radiexpense.slirus.com/login" style="display:inline-block;background:linear-gradient(135deg,#FF6B2B,#FF8C42);color:#ffffff;font-size:15px;font-weight:900;padding:14px 36px;border-radius:50px;text-decoration:none;">Renew Now →</a>
        </div>
      </div>
    </div>
    </td></tr></table></body></html>`;
}

/** Builds the HTML body for the "you've fallen back to Free" email. */
function buildDowngradedEmailHtml({ fullName, businessName }) {
  const firstName = (fullName || '').trim().split(' ')[0] || 'there';
  return `
    <!DOCTYPE html>
    <html lang="en">
    <head><meta charset="utf-8"></head>
    <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Helvetica Neue',Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F3F4F6;padding:32px 16px;">
      <tr><td align="center">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;padding:32px;">
      <p style="font-size:15px;color:#374151;">Hi ${firstName},</p>
      <p style="font-size:14px;color:#6B7280;line-height:1.7;">
        <strong>${businessName}</strong>'s Pro plan expired and the 3-day grace period has now ended, so the account
        has moved back to the Free tier. All your data is safe and untouched.
        You can upgrade back to Pro any time from your dashboard.
      </p>
      <div style="text-align:center;margin-top:20px;">
        <a href="https://radiexpense.slirus.com/login" style="display:inline-block;background:linear-gradient(135deg,#FF6B2B,#FF8C42);color:#ffffff;font-size:15px;font-weight:900;padding:14px 36px;border-radius:50px;text-decoration:none;">Renew Pro →</a>
      </div>
    </div>
    </td></tr></table></body></html>`;
}

/**
 * Builds the HTML body for the "your account has been permanently deleted"
 * farewell email — sent by /api/delete-account right after the cascade
 * delete completes.
 */
function buildAccountDeletedEmailHtml({ fullName, businessName }) {
  const firstName = (fullName || '').trim().split(' ')[0] || 'there';
  return `
    <!DOCTYPE html>
    <html lang="en">
    <head><meta charset="utf-8"></head>
    <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Helvetica Neue',Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F3F4F6;padding:32px 16px;">
      <tr><td align="center">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;padding:32px;">
      <p style="font-size:15px;color:#374151;">Hi ${firstName},</p>
      <p style="font-size:14px;color:#6B7280;line-height:1.7;">
        This confirms that <strong>${businessName || 'your RadiExpense account'}</strong> and all of its data —
        expenses, products, savings, loans, customers, and team access — has been permanently deleted from
        RadiExpense. This action cannot be undone.
      </p>
      <p style="font-size:14px;color:#6B7280;line-height:1.7;">
        If you didn't request this, or believe it was done in error, please contact us right away at
        <a href="mailto:radiexpense@slirus.com" style="color:#FF6B2B;font-weight:700;text-decoration:none;">radiexpense@slirus.com</a>.
      </p>
    </div>
    </td></tr></table></body></html>`;
}

// ─── Subscription payment emails ────────────────────────────────────────────
async function sendMail(to, subject, html) {
  const { error } = await resend.emails.send({ from: FROM_EMAIL, to: [to], reply_to: 'radiexpense@slirus.com', subject, html });
  if (error) throw new Error(error.message);
}
const logMail = (e) => console.error('[Email] ❌ payment email failed:', e.message);
const rows = (o) => Object.entries(o).map(([k, v]) => `<p><strong>${k}:</strong> ${esc(v)}</p>`).join('');

/** Runs after a payment is confirmed: receipt to the business, notice to you. Never blocks activation. */
async function notifyActivated({ uid, tier, reference, amount, expiresAt }) {
  try {
    const u = (await db.collection('users').doc(uid).get()).data() || {};
    const planLabel = TIERS[tier].label;
    if (u.email) {
      await sendMail(u.email, `Your RadiExpense ${planLabel} plan is active`, buildProActivatedEmailHtml({
        fullName: esc(u.fullName), email: esc(u.email), businessName: esc(u.businessName), phone: esc(u.phone),
        address: esc(u.address), district: esc(u.district), planLabel, expiresAtLabel: formatExpiryEAT(expiresAt),
      }));
    }
    await sendMail(ADMIN_EMAIL, `Subscription activated: ${u.businessName || uid} (${planLabel})`,
      rows({ Business: u.businessName, Email: u.email, Plan: planLabel, Reference: reference, Amount: amount ?? 'not reported', Expires: formatExpiryEAT(expiresAt) }));
  } catch (e) { logMail(e); }
}

/** A customer says they paid: ask the admin to check and approve. */
function notifyClaim({ businessName, email, tier, reference }) {
  sendMail(ADMIN_EMAIL, `Payment to verify: ${businessName} (${TIERS[tier].label})`,
    rows({ Business: businessName, Email: email, Plan: TIERS[tier].label, 'Transaction ID': reference })
    + '<p>Check that the money arrived, then approve it in the <a href="https://radiexpense.slirus.com/admin">Admin portal</a>.</p>').catch(logMail);
}

// ─── POST /api/create-staff-account ────────────────────────────────────────
// Body: { ownerUid, ownerBusinessName, name, role, email, phone, startDate, loginUrl }
// Creates a real Firebase Auth login for a new team member (auto-generated
// password), writes their roster doc to Firestore `staff` (scoped to
// ownerUid — the business owner keeps admin rights over this record: they
// can edit/delete it, the team member cannot), and emails the credentials.
app.post('/api/create-staff-account', requireUser, async (req, res) => {
  const { name, role, email, phone, startDate } = req.body || {};
  const ownerUid = req.user.uid;
  const owner = (await db.collection('users').doc(ownerUid).get().catch(() => null))?.data();
  if (!owner) return res.status(403).json({ error: 'Only the business owner can manage staff.' });
  const ownerBusinessName = owner.businessName;
  const loginUrl = 'https://radiexpense.slirus.com/login';
  if (!['manager', 'accountant', 'storekeeper', 'cashier'].includes(String(role).toLowerCase())) {
    return res.status(400).json({ error: 'Role must be manager, accountant, storekeeper or cashier.' });
  }
  const limit = limitsFor(owner).staff;
  if (limit !== Infinity && (await db.collection('staffLinks').where('ownerUid', '==', ownerUid).get()).size >= limit) {
    return res.status(402).json({ error: `The Free plan allows ${limit} staff logins.` });
  }
  const missingFields = ['name', 'role', 'email'].filter(k => !req.body?.[k]);
  if (missingFields.length) {
    return res.status(400).json({ error: `Missing fields: ${missingFields.join(', ')}` });
  }
  if (!emailPattern.test(email)) {
    return res.status(400).json({ error: 'A valid email address is required.' });
  }

  const password = generatePassword();

  try {
    const userRecord = await authAdmin.createUser({
      email, password, displayName: name, emailVerified: false,
    });

    const batch = db.batch();
    const staffRef = db.collection('staff').doc();
    batch.set(staffRef, {
      uid: ownerUid,            // owner scope — used by the `where('uid', '==', ...)` query
      createdBy: ownerUid,      // creator keeps admin rights over this record
      authUid: userRecord.uid,
      name, role, email, phone: phone || '', startDate: startDate || '',
      createdAt: Date.now(),
      attendance: [],
    });
    // Lookup doc firestore.rules reads via get() to resolve "which business
    // does this signed-in uid belong to" — see myBusinessUid() there. Doc ID
    // IS the team member's own Auth uid so rules can fetch it directly
    // without needing a where() query (which rules can't run).
    batch.set(db.collection('staffLinks').doc(userRecord.uid), {
      ownerUid, staffId: staffRef.id, role, name, createdAt: Date.now(),
    });
    await batch.commit();

    const html = buildStaffWelcomeEmailHtml({ name: esc(name), email: esc(email), password, role: esc(role), businessName: esc(ownerBusinessName || 'your team'), loginUrl });
    const { error } = await resend.emails.send({
      from: FROM_EMAIL, to: [email], reply_to: 'radiexpense@slirus.com',
      subject: `Your RadiExpense login — ${ownerBusinessName || 'Team invite'}`,
      html,
    });
    if (error) console.error('[Staff] ⚠️ account created but email failed:', error.message);

    console.log(`[Staff] ✅ created ${email} (${role}) under owner ${ownerUid}`);
    return res.status(200).json({ success: true, authUid: userRecord.uid, staffId: staffRef.id });
  } catch (err) {
    console.error('[Staff] ❌ create-staff-account failed:', err.message);
    const message = err.code === 'auth/email-already-exists'
      ? 'This email already has an account on RadiExpense.'
      : (NODE_ENV === 'production' ? 'Could not create staff login.' : err.message);
    return res.status(500).json({ error: message });
  }
});

// The signed-in caller must be the employer of the staff login named in the request.
async function requireMyStaff(req, res, next) {
  const authUid = String(req.body?.authUid || '');
  const link = authUid && (await db.collection('staffLinks').doc(authUid).get().catch(() => null))?.data();
  if (!link || link.ownerUid !== req.user.uid) return res.status(403).json({ error: 'That is not one of your staff accounts.' });
  req.staff = { authUid, ...link };
  req.businessName = (await db.collection('users').doc(req.user.uid).get()).data()?.businessName || 'your team';
  next();
}

// ─── POST /api/reset-staff-password ────────────────────────────────────────
// Body: { authUid }
app.post('/api/reset-staff-password', requireUser, requireMyStaff, async (req, res) => {
  const { authUid, name, role } = req.staff;
  const password = generatePassword();
  try {
    const { email } = await authAdmin.updateUser(authUid, { password });
    await authAdmin.revokeRefreshTokens(authUid);
    await sendMail(email, 'Your RadiExpense password was reset', buildStaffPasswordResetEmailHtml({
      name: esc(name), email: esc(email), password, role: esc(role), businessName: esc(req.businessName), loginUrl: 'https://radiexpense.slirus.com/login' }));
    console.log(`[Staff] ✅ password reset for ${email}`);
    res.json({ success: true });
  } catch (err) {
    console.error('[Staff] ❌ reset-staff-password failed:', err.message);
    res.status(500).json({ error: 'Reset failed.' });
  }
});

// ─── POST /api/delete-staff-account ────────────────────────────────────────
// Body: { authUid }
app.post('/api/delete-staff-account', requireUser, requireMyStaff, async (req, res) => {
  const { authUid, name, staffId } = req.staff;
  try {
    const email = (await authAdmin.getUser(authUid).catch(() => null))?.email;
    await authAdmin.deleteUser(authUid).catch((e) => { if (e.code !== 'auth/user-not-found') throw e; });
    await db.collection('staffLinks').doc(authUid).delete();
    if (staffId) await db.collection('staff').doc(staffId).delete();
    if (email) await sendMail(email, 'Your RadiExpense access was removed', buildStaffRemovedEmailHtml({ name: esc(name), businessName: esc(req.businessName) })).catch(logMail);
    res.json({ success: true });
  } catch (err) {
    console.error('[Staff] ❌ delete-staff-account failed:', err.message);
    res.status(500).json({ error: 'Could not remove this login.' });
  }
});

// ─── POST /api/send-pro-activated-email ────────────────────────────────────
// Body: { fullName, email, businessName, phone, address, district, billingCycle, expiresAt }
// Signs this user out on every device ("Log out everywhere" on the Profile page).
app.post('/api/auth/revoke-sessions', requireUser, async (req, res) => {
  try { await authAdmin.revokeRefreshTokens(req.user.uid); res.json({ success: true }); }
  catch { res.status(500).json({ error: 'Could not sign out other devices.' }); }
});

// ─── POST /api/delete-account ──────────────────────────────────────────────
// Body: { uid }. Header: Authorization: Bearer <admin idToken> (see
// verifyAdminRequest above). Permanently deletes a business account: its
// Firebase Auth login, every team member's Firebase Auth login + staffLinks
// doc, and every Firestore record scoped to that business (expenses,
// products, savings, loans, customers, customerLedger, staff, suppliers,
// purchaseOrders, budgets, auditLogs, aiInsights, personalTransactions,
// personalBudget, upgradeRequests) before removing users/{uid} itself.
//
// `payments/{id}` docs are deliberately left untouched — firestore.rules
// denies deleting them even for admins (they're the audit trail behind
// every approval/rejection: "No one deletes payment history — admins
// included"), so they stay in place as an orphaned-but-preserved record
// after the account is gone. This mirrors the same reasoning PaymentManager
// already follows for reject/cut-off.
//
// This can only be reached with a valid admin idToken (verifyAdminRequest) —
// unlike every other endpoint in this file, which trusts the client (see the
// note on verifyAdminRequest itself for why this one endpoint is different.
app.post('/api/delete-account', verifyAdminRequest, async (req, res) => {
  const { uid } = req.body || {};
  if (!uid) return res.status(400).json({ success: false, error: 'uid is required.' });

  try {
    const userSnap = await db.collection('users').doc(uid).get();
    if (!userSnap.exists) {
      return res.status(404).json({ success: false, error: 'No account found for that uid.' });
    }
    const userData = userSnap.data();

    // 1. Offboard every team member first — same mechanics as
    //    /api/delete-staff-account, just looped across the whole roster.
    const staffSnap = await db.collection('staff').where('uid', '==', uid).get();
    for (const staffDoc of staffSnap.docs) {
      const staff = staffDoc.data();
      if (staff.authUid) {
        await authAdmin.deleteUser(staff.authUid).catch(err => {
          if (err.code !== 'auth/user-not-found') console.warn(`[Delete] staff auth delete failed (${staff.authUid}):`, err.message);
        });
        await db.collection('staffLinks').doc(staff.authUid).delete().catch(() => {});
      }
    }
    if (!staffSnap.empty) await deleteWhereUid('staff', uid);

    // 2. Every other per-business collection.
    const businessCollections = [
      'expenses', 'products', 'savings', 'loans', 'customers', 'customerLedger',
      'suppliers', 'purchaseOrders', 'budgets', 'auditLogs', 'aiInsights',
      'stock', 'sales', 'returns', 'journalEntries', 'stockMovements', 'efrisQueue', 'subscriptionClaims',
    ];
    for (const col of businessCollections) {
      await deleteWhereUid(col, uid);
    }

    // 3. Owner-only docs.
    await deleteWhereUid('personalTransactions', uid);
    await db.collection('personalBudget').doc(uid).delete().catch(() => {});
    await db.collection('upgradeRequests').doc(uid).delete().catch(() => {});
    await db.collection('counters').doc(uid).delete().catch(() => {});

    // 4. The account doc itself.
    await db.collection('users').doc(uid).delete();

    // 5. The owner's own Firebase Auth login.
    await authAdmin.deleteUser(uid).catch(err => {
      if (err.code !== 'auth/user-not-found') throw err;
    });

    // 6. Best-effort farewell email — fire-and-forget, never blocks the delete.
    if (userData?.email && emailPattern.test(userData.email)) {
      const html = buildAccountDeletedEmailHtml({ fullName: userData.fullName, businessName: userData.businessName });
      resend.emails.send({
        from: FROM_EMAIL, to: [userData.email], subject: 'Your RadiExpense account has been deleted', html,
      }).catch(e => console.warn('[Delete] farewell email failed:', e.message));
    }

    console.log(`[Delete] ✅ account ${uid} permanently deleted by admin ${req.adminEmail || req.adminUid}`);
    return res.status(200).json({ success: true });
  } catch (err) {
    console.error(`[Delete] ❌ delete-account failed for ${uid}:`, err.message);
    return res.status(500).json({
      success: false,
      error: NODE_ENV === 'production' ? 'Could not delete this account.' : err.message,
    });
  }
});

// ─── GET /api/health ─────────────────────────────────────────────────────
app.get('/api/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'RadiExpense Email & Payments API',
    env: NODE_ENV,
    timestamp: new Date().toISOString(),
  });
});
// Backwards-compatible alias
app.get('/health', (_req, res) => res.redirect(307, '/api/health'));

// ─── 404 handler ─────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'Route not found.' });
});

// ─── Global error handler ─────────────────────────────────────────────────
app.use((err, _req, res, _next) => {
  console.error('[Server] Unhandled error:', err.message);
  res.status(500).json({
    success: false,
    message: NODE_ENV === 'production' ? 'Internal server error.' : err.message,
  });
});

// ─── Start server ──────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log('─────────────────────────────────────────');
  console.log(`  RadiExpense Email & Payments API`);
  console.log(`  Environment : ${NODE_ENV}`);
  console.log(`  Port        : ${PORT}`);
  console.log(`  Email via   : Resend`);
  console.log(`  From        : ${FROM_EMAIL}`);
  console.log('─────────────────────────────────────────');
});

// ─── Subscription sweep — expiry reminders + grace fallback-to-free ────────
// Mirrors the lifecycle constants in src/utils/subscription.js (client-side
// display only). This job is the one place that actually ENFORCES it:
//   - 3 days before planExpiresAt  → reminder email (sent once per period)
//   - > 3 days past planExpiresAt  → downgrade to Free + notify
// Firestore fields written: expiryReminderSentFor (guards duplicate sends),
// plan/planStatus (on downgrade), downgradedAt.
const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_DAYS = 3;
const REMINDER_DAYS_BEFORE = 3;

async function runSubscriptionSweep() {
  const now = Date.now();
  let reminders = 0, downgrades = 0, checked = 0;
  try {
    const snap = await db.collection('users')
      .where('plan', '==', 'pro')
      .where('planStatus', '==', 'active')
      .get();

    for (const docSnap of snap.docs) {
      const u = docSnap.data();
      checked++;
      if (!u.planExpiresAt) continue;
      const expiresAt = u.planExpiresAt.toDate ? u.planExpiresAt.toDate() : new Date(u.planExpiresAt);
      const expiresAtKey = expiresAt.toISOString();
      const daysUntilExpiry = Math.ceil((expiresAt.getTime() - now) / DAY_MS);
      const daysPastExpiry = Math.floor((now - expiresAt.getTime()) / DAY_MS);

      // 3-day-out reminder — guarded so it only fires once per billing period.
      if (daysUntilExpiry <= REMINDER_DAYS_BEFORE && daysUntilExpiry >= 0 && u.expiryReminderSentFor !== expiresAtKey && u.email) {
        try {
          const html = buildExpiryReminderEmailHtml({
            fullName: u.fullName, businessName: u.businessName,
            billingCycle: u.billingCycle, expiresAtLabel: formatExpiryEAT(expiresAt),
          });
          await resend.emails.send({
            from: FROM_EMAIL, to: [u.email], reply_to: 'radiexpense@slirus.com',
            subject: `⏳ Your RadiExpense Pro plan expires in ${Math.max(daysUntilExpiry, 0)} day(s)`,
            html,
          });
          await docSnap.ref.update({ expiryReminderSentFor: expiresAtKey });
          reminders++;
        } catch (e) {
          console.error(`[Sweep] ⚠️ reminder failed for ${u.email}:`, e.message);
        }
      }

      // Past grace period — fall back to Free tier.
      if (daysPastExpiry > GRACE_DAYS) {
        try {
          await docSnap.ref.update({
            plan: 'free', planStatus: 'expired', downgradedAt: FieldValue.serverTimestamp(),
          });
          if (u.email) {
            const html = buildDowngradedEmailHtml({ fullName: u.fullName, businessName: u.businessName });
            await resend.emails.send({
              from: FROM_EMAIL, to: [u.email], reply_to: 'radiexpense@slirus.com',
              subject: `Your RadiExpense account is now on the Free tier`,
              html,
            });
          }
          downgrades++;
        } catch (e) {
          console.error(`[Sweep] ⚠️ downgrade failed for uid ${docSnap.id}:`, e.message);
        }
      }
    }
    console.log(`[Sweep] checked ${checked} Pro accounts | ${reminders} reminder(s) sent | ${downgrades} downgraded`);
  } catch (err) {
    console.error('[Sweep] ❌ subscription sweep failed:', err.message);
  }
}

// Runs every 6 hours — frequent enough that the 3-day reminder and the
// grace-period fallback both land within hours of crossing their threshold,
// without hammering Firestore.
cron.schedule('0 */6 * * *', runSubscriptionSweep);
// Also run once at boot so a redeploy doesn't leave accounts waiting up to 6h.
runSubscriptionSweep();

// ─── Render free-tier keep-alive ────────────────────────────────────────────
const RENDER_URL = process.env.RENDER_EXTERNAL_URL;
if (RENDER_URL) {
  const PING_INTERVAL = 14 * 60 * 1000;
  setInterval(async () => {
    try {
      const res = await fetch(`${RENDER_URL}/api/health`);
      console.log(`[Keep-alive] Ping → ${res.status}`);
    } catch (err) {
      console.warn('[Keep-alive] Ping failed:', err.message);
    }
  }, PING_INTERVAL);
  console.log(`[Keep-alive] Self-ping enabled → ${RENDER_URL}/api/health`);
}