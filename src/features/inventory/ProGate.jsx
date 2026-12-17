import { Link } from 'react-router-dom';

/** Shown to Free users in place of a Pro feature. */
export default function ProGate({ title, points = [] }) {
  return (
    <div className="rounded-3xl border border-orange-200 bg-orange-50 p-6 text-center">
      <p className="text-lg font-black">🔒 {title}</p>
      <ul className="mx-auto mt-3 max-w-md space-y-1 text-left text-sm text-gray-700">{points.map((p) => <li key={p}>✓ {p}</li>)}</ul>
      <Link to="/profile" className="mt-4 inline-block rounded-2xl bg-radi-orange px-5 py-3 text-sm font-black text-white shadow-orange">Unlock with Silver, Gold or Platinum</Link>
      <p className="mt-2 text-xs text-gray-500">Unlocks automatically as soon as your payment is confirmed.</p>
    </div>);
}