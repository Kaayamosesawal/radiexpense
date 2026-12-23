import { useState } from 'react';
import { BUSINESS_TYPES, categoriesIn, typesIn } from '../../shared/tiers.js';
import { inputCls } from './ui.jsx';

const box = (on) => `flex cursor-pointer items-center gap-2 rounded-2xl border-2 p-2.5 text-sm ${on ? 'border-radi-orange bg-orange-50' : 'border-gray-200'}`;

/** Category tick → checklist of what the business deals in. `value` is a list of type keys; the first is the main one. */
export default function BusinessPicker({ sector, value, onChange }) {
  const [opened, setOpened] = useState(() => new Set(value.map((k) => BUSINESS_TYPES[k]?.category)));
  if (!sector) return <p className="text-xs text-gray-500">Pick “Register as” first.</p>;
  const toggleCategory = (c) => {
    const next = new Set(opened);
    if (next.has(c)) { next.delete(c); onChange(value.filter((k) => BUSINESS_TYPES[k].category !== c)); } else next.add(c);
    setOpened(next);
  };
  const toggle = (k) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k]);
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-xs font-black text-gray-600">What does your business deal in? Tick all that apply<span className="text-radi-orange"> *</span></legend>
      {categoriesIn(sector).map(([c, cat]) => (
        <div key={c} className="space-y-2">
          <label className={box(opened.has(c))}><input type="checkbox" className="accent-orange-500" checked={opened.has(c)} onChange={() => toggleCategory(c)} /><b>{cat.label}</b></label>
          {opened.has(c) && <div className="grid gap-2 pl-4 sm:grid-cols-2">{typesIn(c).map(([k, t]) => (
            <label key={k} className={box(value.includes(k))}><input type="checkbox" className="accent-orange-500" checked={value.includes(k)} onChange={() => toggle(k)} />{t.label}</label>))}</div>}
        </div>))}
      {value.length > 1 && (
        <label className="block text-xs font-bold text-gray-600">Main business (sets the default tax and first bookings tab)
          <select className={inputCls} value={value[0]} onChange={(e) => onChange([e.target.value, ...value.filter((k) => k !== e.target.value)])}>
            {value.map((k) => <option key={k} value={k}>{BUSINESS_TYPES[k].label}</option>)}</select></label>)}
    </fieldset>);
}
