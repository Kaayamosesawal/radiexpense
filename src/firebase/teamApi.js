import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { db } from './config.js';
import { api } from '../lib/business.js';
import { SOURCES, toActivity } from '../lib/activity.js';

// Team accounts are created, changed and deleted by server.js (Admin SDK): it generates the password and emails it.
// The browser only reads the list directly from Firestore.
const run = (path, body) => api(path, { method: 'POST', body }).catch((e) => { throw new Error(e?.message || 'Something went wrong. Try again.'); });

export const createMember = ({ fullName, email, roles }) => run('/api/create-staff-account', { name: fullName, email, roles });
export const updateMember = (authUid, { fullName, roles }) => run('/api/update-staff-access', { authUid, roles, ...(fullName && { name: fullName }) });
export const deleteMember = (authUid) => run('/api/delete-staff-account', { authUid });
export const resetMemberPassword = (authUid) => run('/api/reset-staff-password', { authUid });

export async function listTeam(ownerUid) {
  const snap = await getDocs(query(collection(db, 'staffLinks'), where('ownerUid', '==', ownerUid)));
  return snap.docs.map((d) => ({ uid: d.id, ...d.data(), fullName: d.data().name || d.data().fullName || '' }))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

// Needs a composite index: auditLogs (uid ASC, createdAt DESC). Firestore prints the link in the console on first use.
export async function listAuditLogs(ownerUid, max = 150) {
  const snap = await getDocs(query(collection(db, 'auditLogs'), where('uid', '==', ownerUid), orderBy('createdAt', 'desc'), limit(max)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// Everything the owner's Audit tab shows: team events plus the app's own sales, stock and books records.
// Each collection is read on its own, so one missing index only hides that part (reported in `failed`).
// Rules already allow the owner to read all of these (see firestore.rules). Indexes: firestore.indexes.json.
export async function listActivity(ownerUid, perSource = 60) {
  const results = await Promise.allSettled(SOURCES.map(async (src) => {
    const snap = await getDocs(query(collection(db, src.name), where('uid', '==', ownerUid), orderBy('createdAt', 'desc'), limit(perSource)));
    return snap.docs.map((d) => toActivity(src, d.id, d.data()));
  }));
  const items = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const failed = SOURCES.filter((_, i) => results[i].status === 'rejected').map((s) => s.name);
  items.sort((a, b) => (b.time?.getTime() || 0) - (a.time?.getTime() || 0));
  return { items: items.slice(0, 200), failed };
}