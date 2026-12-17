export const btn = {
  login:   'flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#FF9800] to-[#FF6B2B] px-5 py-3.5 text-base font-black text-white shadow-orange transition hover:brightness-105 active:scale-[0.98] disabled:opacity-40',
  logout:  'inline-flex items-center justify-center gap-1.5 rounded-full border-2 border-red-200 bg-white px-4 py-2 text-xs font-black text-red-600 transition hover:border-red-600 hover:bg-red-600 hover:text-white active:scale-95',
  primary: 'rounded-2xl bg-radi-orange px-4 py-2.5 text-sm font-black text-white shadow-orange transition hover:brightness-95 disabled:opacity-40',
  outline: 'rounded-2xl border-2 border-gray-200 bg-white px-4 py-2.5 text-sm font-bold text-radi-dark transition hover:border-radi-orange disabled:opacity-40',
  danger:  'rounded-2xl bg-red-600 px-4 py-2.5 text-sm font-black text-white disabled:opacity-40',
};
export const inputCls = 'w-full rounded-2xl border-2 border-gray-200 bg-white p-3 text-sm outline-none focus:border-radi-orange';

export function Field({ label, required, className = '', children }) {
  return <label className={`block ${className}`}><span className="mb-1 block text-xs font-black text-gray-600">{label}{required && <span className="text-radi-orange"> *</span>}</span>{children}</label>;
}
export function Alert({ kind = 'error', children }) {
  if (!children) return null;
  return <p role="alert" className={`rounded-2xl p-3 text-sm font-bold ${kind === 'success' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>{children}</p>;
}
export function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={onClose}>
      <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-black">{title}</h2><button onClick={onClose} aria-label="Close" className="text-xl">×</button></div>
        {children}
      </div>
    </div>);
}
export const Chip = ({ tone = 'gray', children }) => (
  <span className={`rounded-full px-2.5 py-0.5 text-xs font-black ${{ gray: 'bg-gray-100 text-gray-600', orange: 'bg-orange-100 text-orange-700', green: 'bg-green-100 text-green-700', red: 'bg-red-100 text-red-700', amber: 'bg-amber-100 text-amber-800' }[tone]}`}>{children}</span>);
