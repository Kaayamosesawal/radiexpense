import { useState } from 'react';
import { collection, limit, orderBy, query } from 'firebase/firestore';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';
import { api } from '../../lib/business.js';
import { Alert, Field, Modal, btn, inputCls } from '../../components/ui.jsx';
import { MAX_WORDS, MAX_IMAGE_CHARS, countWords, limitWords } from '../../../shared/announce.js';
import { Notice } from './Banner.jsx';

// Shrinks any photo to a small JPEG before upload.
async function compress(file) {
  const bmp = await createImageBitmap(file);
  for (let width = Math.min(bmp.width, 1200); width > 200; width = Math.round(width * 0.75)) {
    const c = document.createElement('canvas'); c.width = width; c.height = Math.round((bmp.height * width) / bmp.width);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.8);
    if (url.length <= MAX_IMAGE_CHARS) return url;
  }
  throw new Error('That image is too large.');
}

export default function AdminNotify({ onClose }) {
  const [tab, setTab] = useState('home');
  const [title, setTitle] = useState(''); const [body, setBody] = useState('');
  const [subject, setSubject] = useState(''); const [message, setMessage] = useState('');
  const [image, setImage] = useState(''); const [busy, setBusy] = useState(false);
  const [note, setNote] = useState({ kind: 'success', text: '' });
  const posted = useLive(() => query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(10)), []);
  const home = tab === 'home';

  const run = async (work) => {
    setBusy(true); setNote({ kind: 'success', text: '' });
    try { setNote({ kind: 'success', text: await work() }); } catch (e) { setNote({ kind: 'error', text: e.message }); }
    setBusy(false);
  };
  const pick = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) run(async () => { setImage(await compress(f)); return ''; }); };
  const post = () => run(async () => {
    await api('/api/admin/announcements', { method: 'POST', body: { title, body, image } });
    setTitle(''); setBody(''); setImage(''); return 'Posted. Everyone now sees it on their home page.';
  });
  const email = (test) => run(async () => {
    if (!test) {
      const { count } = await api('/api/admin/broadcast/recipients');
      if (!count) return 'There are no verified business owners to email.';
      if (!window.confirm(`Email ${count} business owner(s)? This cannot be undone.`)) return '';
    }
    const r = await api('/api/admin/broadcast', { method: 'POST', body: { subject, message, image, test } });
    if (r.failed) throw new Error(`${r.sent} sent, ${r.failed} failed. Check the email provider’s daily limit.`);
    if (test) return 'Test sent to your own email.';
    setSubject(''); setMessage(''); setImage(''); return `Sent to ${r.sent} business owner(s).`;
  });
  const close = () => { if (!busy && (!(title || body || subject || message) || window.confirm('Discard what you typed?'))) onClose(); };

  return (
    <Modal title="Send notification" onClose={close}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 rounded-2xl bg-gray-100 p-1">
          {[['home', 'Home page notice'], ['email', 'Email owners']].map(([k, l]) => (
            <button key={k} type="button" disabled={busy} onClick={() => { setTab(k); setNote({ kind: 'success', text: '' }); }} className={`rounded-xl py-2 text-sm font-black ${tab === k ? 'bg-white shadow' : 'text-gray-500'}`}>{l}</button>))}
        </div>
        {home ? (<>
          <Field label="Title" required><input className={inputCls} maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Message" required><textarea className={inputCls} rows={3} maxLength={400} value={body} onChange={(e) => setBody(limitWords(e.target.value))} /></Field>
          <p className={`text-right text-xs font-bold ${countWords(body) >= MAX_WORDS ? 'text-red-600' : 'text-gray-400'}`}>{countWords(body)} / {MAX_WORDS} words</p>
        </>) : (<>
          <Field label="Subject" required><input className={inputCls} maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
          <Field label="Email message" required><textarea className={inputCls} rows={7} maxLength={5000} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
          <p className="text-xs text-gray-500">Goes to business owners only, not their team members.</p>
        </>)}
        <Field label="Image (optional)"><input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={pick} className="block w-full text-sm" /></Field>
        {image && !home && <img src={image} alt="Selected" className="max-h-40 rounded-2xl" />}
        {image && <button type="button" className="text-xs font-bold text-red-600 underline" onClick={() => setImage('')}>Remove image</button>}
        {home && (title || body || image) && <Notice title={title || 'Title'} body={body || 'Your message'} image={image} />}
        <Alert kind={note.kind}>{note.text}</Alert>
        {home
          ? <button className={`${btn.primary} w-full`} disabled={busy || !title.trim() || !body.trim()} onClick={post}>{busy ? 'Working…' : 'Post notice'}</button>
          : <div className="flex gap-2">
              <button className={btn.outline} disabled={busy || !subject.trim() || !message.trim()} onClick={() => email(true)}>Send test to me</button>
              <button className={`${btn.primary} flex-1`} disabled={busy || !subject.trim() || !message.trim()} onClick={() => email(false)}>{busy ? 'Working…' : 'Send to all owners'}</button>
            </div>}
        {home && posted.items.length > 0 && (
          <ul className="divide-y border-t pt-2 text-sm">{posted.items.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 py-2"><span className="truncate">{a.title}</span>
              <button type="button" disabled={busy} className="text-xs font-bold text-red-600 underline" onClick={() => window.confirm('Remove this notice for everyone?') && run(async () => { await api('/api/admin/announcements/delete', { method: 'POST', body: { id: a.id } }); return 'Notice removed.'; })}>Remove</button></li>))}
          </ul>)}
      </div>
    </Modal>);
}
