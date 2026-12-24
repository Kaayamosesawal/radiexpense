import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  EmailAuthProvider, reauthenticateWithCredential, updatePassword,
} from 'firebase/auth';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from './config.js';
import { api } from '../lib/business.js';
import { commit } from '../lib/offline.js';

// Resolves true/false instead of throwing, so sign-up never fails just because an email could not be queued.
const post = (path, body) => api(path, { method: 'POST', body }).then(() => true, () => false);

// ── Login throttle (client-side speed bump; Firebase also rate-limits server-side) ──
const LOCK_KEY = 'radi.loginLock', MAX_FAILS = 5, LOCK_MS = 5 * 60_000;
const readLock = () => { try { return JSON.parse(localStorage.getItem(LOCK_KEY)) || {}; } catch { return {}; } };   // corrupt data or private mode must never block login
export const lockRemainingMs = () => Math.max((readLock().until || 0) - Date.now(), 0);
function noteFailure() {
  const s = readLock(); const count = (s.until > Date.now() ? 0 : s.count || 0) + 1;
  try { localStorage.setItem(LOCK_KEY, JSON.stringify(count >= MAX_FAILS ? { count: 0, until: Date.now() + LOCK_MS } : { count, until: 0 })); } catch { /* private mode */ }
}

export async function login(email, password) {
  if (lockRemainingMs()) throw Object.assign(new Error('locked'), { code: 'app/locked' });
  try { const c = await signInWithEmailAndPassword(auth, email.trim(), password); try { localStorage.removeItem(LOCK_KEY); } catch { /* ignore */ } return c.user; }
  catch (e) { if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(e.code)) noteFailure(); throw e; }
}

export const logout = () => (navigator.onLine || window.confirm('You are offline. If you log out, you cannot log in again until you have internet. Log out?')
  ? signOut(auth) : Promise.resolve());
export const resetPassword = (email) => sendPasswordResetEmail(auth, email.trim());

/** Creates the login, then the business profile. New accounts always start on the Free tier. */
export async function register(email, password, profile) {
  const { user } = await createUserWithEmailAndPassword(auth, email.trim(), password);
  await createProfile(user, { ...profile, email: email.trim() });
  return user;
}

export async function createProfile(user, profile) {
  await setDoc(doc(db, 'users', user.uid), {
    ...profile, plan: 'free', planStatus: 'free', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  // `mail` lets a caller that is about to reload the page wait for the emails to be queued.
  return { mail: Promise.all([
    post('/api/send-verification-email', { fullName: profile.fullName }),
    post('/api/send-welcome-email', { fullName: profile.fullName, businessName: profile.businessName }),
  ]) };
}

/** Resolves true if the email was queued, false if the server could not be reached or refused (e.g. too many requests). */
export const resendVerification = () => post('/api/send-verification-email', {});

// Only identity/contact fields can be edited here — plan, tier, EFRIS etc. are server-only (see firestore.rules).
const EDITABLE = ['fullName', 'businessName', 'businessType', 'businessTypes', 'phone', 'address', 'district', 'tin', 'brn'];
export const updateProfile = (uid, patch) =>
  commit(updateDoc(doc(db, 'users', uid), { ...Object.fromEntries(EDITABLE.filter((k) => k in patch).map((k) => [k, patch[k]])), updatedAt: serverTimestamp() }), 'Your profile change');

export async function changePassword(current, next) {
  const u = auth.currentUser;
  await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, current));
  await updatePassword(u, next);
}
// Always signs out THIS device, even when the server is unreachable. Other devices are signed out when the server call succeeds.
export const logoutEverywhere = async () => {
  let others = true;
  try { await api('/api/auth/revoke-sessions', { method: 'POST' }); } catch { others = false; }
  await signOut(auth);
  return others;
};

export function authMessage(err) {
  const m = {
    'auth/invalid-credential': 'Wrong email or password.', 'auth/wrong-password': 'Wrong email or password.', 'auth/user-not-found': 'Wrong email or password.',
    'auth/email-already-in-use': 'That email is already registered. Log in instead.', 'auth/weak-password': 'Choose a stronger password.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes or reset your password.', 'auth/network-request-failed': 'No internet connection.',
    'auth/user-disabled': 'This account is suspended. Contact support.', 'auth/requires-recent-login': 'Please log in again, then retry.',
    'app/locked': `Too many failed attempts. Try again in ${Math.ceil(lockRemainingMs() / 60000)} minute(s).`,
  };
  return m[err?.code] || err?.message || 'Something went wrong. Try again.';
}