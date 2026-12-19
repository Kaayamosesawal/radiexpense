import { useState } from 'react';
import { getFirestore, collection, doc, setDoc } from 'firebase/firestore';

// Pick an existing customer or add one on the spot. Credit sales need a customer.
export default function CustomerPicker({ uid, customers, value, onChange }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState(''); const [phone, setPhone] = useState('');

  // keep a just-created customer in the list until the snapshot catches up
  const list = value && !customers.some((c) => c.id === value.id) ? [...customers, value] : customers;

  const create = () => {
    if (!name.trim()) return;
    const ref = doc(collection(getFirestore(), 'customers')); // id is made on the device, so this works offline
    const c = { name: name.trim(), phone: phone.trim() };
    setDoc(ref, { uid, ...c, createdAt: Date.now() }).catch((e) => console.error('customer not saved', e)); // not awaited
    onChange({ id: ref.id, ...c });
    setAdding(false); setName(''); setPhone('');
  };

  const field = 'w-full rounded-xl bg-white/10 p-2 text-sm';
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <select aria-label="Customer" value={value?.id || ''} onChange={(e) => onChange(list.find((c) => c.id === e.target.value) || null)} className={field}>
          <option value="" className="text-black">Choose customer…</option>
          {[...list].sort((a, b) => a.name.localeCompare(b.name)).map((c) => <option key={c.id} value={c.id} className="text-black">{c.name}{c.phone ? `, ${c.phone}` : ''}</option>)}
        </select>
        <button type="button" onClick={() => setAdding(!adding)} className="shrink-0 rounded-xl border border-white/40 px-3 text-sm font-bold">{adding ? 'Cancel' : 'New'}</button>
      </div>
      {adding && (
        <div className="space-y-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Customer name" className={field} />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Phone (for WhatsApp invoice)" className={field} />
          <button type="button" onClick={create} disabled={!name.trim()} className="w-full rounded-xl bg-white/20 p-2 text-sm font-bold disabled:opacity-40">Save customer</button>
        </div>)}
    </div>
  );
}