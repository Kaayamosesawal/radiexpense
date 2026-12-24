// Admin notices (home page) and email broadcasts to business owners.
import { MAX_WORDS, countWords, IMAGE_RE, MAX_IMAGE_CHARS } from '../shared/announce.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const str = (v, max) => String(v ?? '').trim().slice(0, max);
function cleanImage(v) {
  if (!v) return '';
  if (typeof v !== 'string' || v.length > MAX_IMAGE_CHARS || !IMAGE_RE.test(v)) throw new Error('Use a JPG, PNG or WebP image under 290 KB.');
  return v;
}

const emailHtml = ({ subject, message, imageUrl }) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:32px 16px;background:#F3F4F6;font-family:'Helvetica Neue',Arial,sans-serif;">
<div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:16px;overflow:hidden;">
  <div style="background:#FF6B2B;background:linear-gradient(135deg,#FF6B2B,#FF8C42);padding:32px;text-align:center;">
    <p style="margin:0 0 8px;font-size:14px;font-weight:900;color:#fff;">RadiExpense</p>
    <h1 style="margin:0;font-size:22px;color:#fff;">${esc(subject)}</h1></div>
  ${imageUrl ? `<img src="${imageUrl}" alt="" width="600" style="display:block;width:100%;height:auto;border:0;">` : ''}
  <div style="padding:32px;font-size:15px;line-height:1.7;color:#374151;">${esc(message).replace(/\n/g, '<br>')}
    <p style="text-align:center;margin:28px 0 0;"><a href="https://radiexpense.slirus.com/login" style="display:inline-block;background:#FF6B2B;color:#fff;font-weight:900;padding:14px 36px;border-radius:50px;text-decoration:none;">Open RadiExpense</a></p></div>
  <div style="background:#F9FAFB;padding:20px 32px;text-align:center;font-size:11px;color:#9CA3AF;">You are receiving this because you own a business account on RadiExpense. To stop these updates, reply with “unsubscribe”.<br>Slirus Limited · P.O Box 331921, Juba Road, Lira, Uganda</div>
</div></body></html>`;

export function registerAnnouncementRoutes(app, { db, authAdmin, resend, from, publicUrl }) {
  async function admin(req, res, next) {
    try {
      const dec = await authAdmin.verifyIdToken((req.headers.authorization || '').replace(/^Bearer /, ''), true);
      if (!(await db.collection('admins').doc(dec.uid).get()).exists) return res.status(403).json({ error: 'Admins only' });
      req.admin = dec; next();
    } catch { res.status(401).json({ error: 'Sign in required' }); }
  }
  const wrap = (fn) => async (req, res) => { try { res.json(await fn(req)); } catch (e) { console.error('[Announce]', e.message); res.status(400).json({ error: e.message }); } };

  app.post('/api/admin/announcements', admin, wrap(async (req) => {
    const title = str(req.body?.title, 60), body = str(req.body?.body, 400);
    if (!title || !body) throw new Error('Add a title and a message.');
    if (countWords(body) > MAX_WORDS) throw new Error(`The message can have at most ${MAX_WORDS} words.`);
    await db.collection('announcements').add({ title, body, image: cleanImage(req.body.image), createdAt: Date.now(), createdBy: req.admin.uid });
    return { ok: true };
  }));
  app.post('/api/admin/announcements/delete', admin, wrap(async (req) => {
    await db.collection('announcements').doc(String(req.body?.id)).delete(); return { ok: true };
  }));

  // Owners = accounts with a business profile. Team members without one are never included.
  // Addresses come from Firebase Auth (not the editable profile), verified and enabled only.
  async function owners() {
    const [profiles, admins] = await Promise.all([db.collection('users').select('suspended').get(), db.collection('admins').get()]);
    const skip = new Set(admins.docs.map((d) => d.id));
    const ids = profiles.docs.filter((d) => !skip.has(d.id) && !d.data().suspended).map((d) => ({ uid: d.id }));
    const emails = new Set();
    for (let i = 0; i < ids.length; i += 100) {
      const { users } = await authAdmin.getUsers(ids.slice(i, i + 100));
      users.filter((u) => u.email && u.emailVerified && !u.disabled).forEach((u) => emails.add(u.email.toLowerCase()));
    }
    return [...emails];
  }
  app.get('/api/admin/broadcast/recipients', admin, wrap(async () => ({ count: (await owners()).length })));

  let sending = false;
  app.post('/api/admin/broadcast', admin, wrap(async (req) => {
    const subject = str(req.body?.subject, 120), message = str(req.body?.message, 5000), test = !!req.body?.test;
    if (!subject || !message) throw new Error('Add a subject and a message.');
    const image = cleanImage(req.body.image);
    if (sending) throw new Error('A broadcast is already being sent.');
    sending = true;
    try {
      const list = test ? [req.admin.email] : await owners();
      const ref = db.collection('broadcasts').doc();
      await ref.set({ subject, message, image, test, createdAt: Date.now(), createdBy: req.admin.uid });
      const html = emailHtml({ subject, message, imageUrl: image && `${publicUrl}/api/broadcast-image/${ref.id}` });
      let sent = 0, failed = 0;
      for (let i = 0; i < list.length; i += 100) {          // one private email per owner, 100 per request
        const chunk = list.slice(i, i + 100);
        const { error } = await resend.batch.send(chunk.map((to) => ({ from, to: [to], replyTo: 'radiexpense@slirus.com', subject, html, text: message })));
        if (error) { failed += chunk.length; console.error('[Announce] batch failed:', error.message); } else sent += chunk.length;
        await new Promise((r) => setTimeout(r, 700));        // stay under the provider's rate limit
      }
      await ref.update({ sent, failed });
      return { sent, failed };
    } finally { sending = false; }
  }));

  // Public on purpose: email apps cannot sign in. The id is random and unguessable.
  app.get('/api/broadcast-image/:id', async (req, res) => {
    const image = (await db.collection('broadcasts').doc(String(req.params.id)).get().catch(() => null))?.data()?.image;
    if (!image) return res.status(404).end();
    const [head, data] = image.split(',');
    res.set({ 'Content-Type': head.slice(5).split(';')[0], 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'public, max-age=86400' });
    res.send(Buffer.from(data, 'base64'));
  });
}
