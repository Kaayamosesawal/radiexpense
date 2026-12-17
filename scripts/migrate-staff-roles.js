// One-off. Run once from the project root BEFORE deploying the new firestore.rules:
//   node scripts/migrate-staff-roles.js path\\to\\serviceAccount.json   (see the credentials note below)
// Gives every existing staffLinks doc a `roles` array (from its old single `role`) and an `email`.
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

// Credentials, first match wins:
//   1) a service-account JSON file:  node scripts/migrate-staff-roles.js C:\\path\\to\\serviceAccount.json
//   2) FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY in a .env file in the folder you run it from
// Get the JSON from Firebase console → Project settings → Service accounts → Generate new private key.
// Keep that file private and never commit it; delete it when the migration is done.
const file = process.argv[2];
let account;
if (file) {
  const j = JSON.parse(readFileSync(file, 'utf8'));
  account = { projectId: j.project_id, clientEmail: j.client_email, privateKey: j.private_key };
} else if (process.env.FIREBASE_PRIVATE_KEY && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PROJECT_ID) {
  account = { projectId: process.env.FIREBASE_PROJECT_ID, clientEmail: process.env.FIREBASE_CLIENT_EMAIL, privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n') };
} else {
  console.error('No Firebase credentials found.\nRun:  node scripts/migrate-staff-roles.js path\\to\\serviceAccount.json');
  process.exit(1);
}
const app = initializeApp({ credential: cert(account) });
const db = getFirestore(app); const auth = getAuth(app);

const ALL = ['pos', 'inventory', 'books'];
const MAP = { manager: ALL, accountant: ['books'], storekeeper: ['inventory'], cashier: ['pos'] };

let done = 0, skipped = 0;
for (const d of (await db.collection('staffLinks').get()).docs) {
  const l = d.data(); const patch = {};
  if (!Array.isArray(l.roles)) patch.roles = MAP[String(l.role || '').toLowerCase()] || [];
  if (!l.email) patch.email = (await auth.getUser(d.id).catch(() => null))?.email || '';
  if (!Object.keys(patch).length) { skipped++; continue; }
  await d.ref.update(patch); done++;
  console.log(`${d.id}: ${JSON.stringify(patch)}`);
}
console.log(`Updated ${done}, already fine ${skipped}.`);