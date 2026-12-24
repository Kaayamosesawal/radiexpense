import { useState } from 'react';
import { collection, limit, orderBy, query } from 'firebase/firestore';
import { Megaphone, X } from 'lucide-react';
import { db } from '../../firebase/config.js';
import { useLive } from '../../hooks/useLive.js';

const read = (k) => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } };

export function Notice({ title, body, image, createdAt, onDismiss }) {
  return (
    <article className="overflow-hidden rounded-3xl border border-orange-100 bg-white shadow-premium">
      <div className="h-1.5 bg-gradient-to-r from-[#FF9800] to-[#FF6B2B]" />
      {image && <img src={image} alt="" className="max-h-64 w-full object-cover" />}
      <div className="flex items-start gap-3 p-4">
        <span className="rounded-2xl bg-orange-50 p-2.5 text-radi-orange"><Megaphone size={20} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-black uppercase tracking-wide text-radi-orange">Announcement{createdAt ? ` · ${new Date(createdAt).toLocaleDateString('en-UG', { dateStyle: 'medium' })}` : ''}</p>
          <h2 className="break-words font-black text-radi-dark">{title}</h2>
          <p className="mt-1 whitespace-pre-line break-words text-sm text-gray-600">{body}</p>
        </div>
        {onDismiss && <button type="button" onClick={onDismiss} aria-label="Dismiss announcement" className="text-gray-400 hover:text-radi-dark"><X size={18} /></button>}
      </div>
    </article>);
}

export default function Announcements({ uid }) {
  const key = `radi.dismissed.${uid}`;
  const [hidden, setHidden] = useState(() => read(key));
  const list = useLive(() => query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(3)), []);
  const dismiss = (id) => { const next = [...hidden, id].slice(-50); setHidden(next); try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ } };
  return list.items.filter((a) => !hidden.includes(a.id)).map((a) => <Notice key={a.id} {...a} onDismiss={() => dismiss(a.id)} />);
}
