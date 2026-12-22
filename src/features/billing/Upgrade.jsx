import { useState } from 'react';
import { Crown } from 'lucide-react';
import { TIERS } from '../../../shared/tiers.js';
import { btn } from '../../components/ui.jsx';
import SubscribeModal from './SubscribeModal.jsx';

// Metallic finish per plan. Dark text on all three keeps them readable.
export const METAL = {
  silver:   'border-[#8e969f] bg-gradient-to-br from-[#f4f6f8] via-[#c0c6cd] to-[#9aa2ab] text-[#1f2933]',
  gold:     'border-[#b8860b] bg-gradient-to-br from-[#fff1b8] via-[#f2c94c] to-[#c99a1c] text-[#3d2c00]',
  platinum: 'border-[#8f9bd0] bg-gradient-to-br from-[#ffffff] via-[#e3e8f8] to-[#b9c3ea] text-[#1e2350]',
};

export default function Upgrade({ biz }) {
  const [open, setOpen] = useState(false);
  const exp = biz.owner?.planExpiresAt?.toDate?.();
  const current = biz.isPro ? biz.owner.tier : null;
  return (
    <div className="space-y-3">
      <div className={`rounded-3xl p-5 shadow-premium ${current && METAL[current] ? `border-2 ${METAL[current]}` : 'bg-white'}`}>
        <p className="text-xs font-black uppercase tracking-wider opacity-60">Current plan</p>
        <p className="text-2xl font-black">{biz.isPro ? `Pro · ${TIERS[current]?.label || 'Pro'}` : 'Free'}</p>
        {biz.isPro && exp && <p className="text-sm opacity-80">Active until {exp.toLocaleDateString('en-UG', { dateStyle: 'long' })}</p>}
      </div>
      {biz.role === 'owner' && (
        <button type="button" className={`${btn.primary} inline-flex w-full items-center justify-center gap-2`} onClick={() => setOpen(true)}>
          <Crown size={16} aria-hidden="true" />{biz.isPro ? 'Renew or change plan' : 'Subscribe to Pro'}
        </button>)}
      <p className="text-xs text-gray-500">Silver adds team accounts, accounting and Excel import. Gold adds EFRIS. Platinum adds up to 3 branches.</p>
      {open && <SubscribeModal biz={biz} onClose={() => setOpen(false)} />}
    </div>);
}