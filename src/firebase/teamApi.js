import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { db } from './config.js';
import { api } from '../lib/business.js';
import { SOURCES, linkActors, toActivity } from '../lib/activity.js';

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
  const rowsOf = (snap) => snap.docs.map((d) => ({ ...d.data(), id: d.id }));
  const owned = (name) => getDocs(query(collection(db, name), where('uid', '==', ownerUid))).then(rowsOf);
  const [results, extra] = await Promise.all([
    Promise.allSettled(SOURCES.map((src) => getDocs(query(collection(db, src.name), where('uid', '==', ownerUid), orderBy('createdAt', 'desc'),
      limit(['journalEntries', 'auditLogs'].includes(src.name) ? 300 : perSource))).then(rowsOf))),   // more of these: they also name the person for other records
    Promise.allSettled([owned('products'), owned('stockTransfers')]),
  ]);
  const data = Object.fromEntries(SOURCES.map((s, i) => [s.name, results[i].value || []]));
  const [products, stockTransfers] = extra.map((r) => r.value || []);
  const productName = new Map(products.map((p) => [p.id, p.name]));
  const link = linkActors({ ...data, stockTransfers });
  const items = SOURCES.flatMap((src) => data[src.name].slice(0, perSource)
    .map((d) => toActivity(src, d.id, link(src.name, { ...d, productName: d.productName || productName.get(d.productId) }))));
  const failed = SOURCES.filter((_, i) => results[i].status === 'rejected').map((s) => s.name);
  items.sort((a, b) => (b.time?.getTime() || 0) - (a.time?.getTime() || 0));
  return { items: items.slice(0, 200), failed };
}