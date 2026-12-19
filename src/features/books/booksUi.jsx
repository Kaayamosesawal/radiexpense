export const f = (n) => (n < 0 ? `(${Math.round(-n).toLocaleString()})` : Math.round(n || 0).toLocaleString());
export const ugx = (n) => `UGX ${f(n)}`;
export const fmt = (ms) => new Date(ms).toLocaleDateString('en-UG', { dateStyle: 'medium' });
export const today = () => new Date().toISOString().slice(0, 10);

export const Stat = ({ label, value, sub, tone }) => (
  <div className={`rounded-3xl p-4 shadow-premium ${tone === 'dark' ? 'bg-radi-dark text-white' : 'bg-white'}`}>
    <p className={`text-xs font-bold ${tone === 'dark' ? 'text-orange-300' : 'text-gray-500'}`}>{label}</p>
    <p className="mt-1 text-lg font-black">{value}</p>{sub && <p className="text-xs opacity-60">{sub}</p>}
  </div>);

export const Card = ({ title, action, children }) => (
  <section className="space-y-3 rounded-3xl bg-white p-4 shadow-premium">
    {(title || action) && <div className="flex items-center justify-between gap-2"><h2 className="font-black">{title}</h2>{action}</div>}{children}
  </section>);

/** Statement line: label, amount, optional bold/indent. */
export const SRow = ({ label, amount, bold, indent, note }) => (
  <tr className={bold ? 'border-t font-black' : ''}><td className={`py-1.5 ${indent ? 'pl-4 text-gray-600' : ''}`}>{label}{note && <span className="ml-2 text-xs font-normal text-gray-400">{note}</span>}</td><td className="py-1.5 text-right tabular-nums">{amount === undefined ? '' : f(amount)}</td></tr>);
export const SHead = ({ children }) => <tr><td colSpan={2} className="pt-3 text-xs font-black uppercase tracking-wide text-radi-orange">{children}</td></tr>;

export const Bar = ({ value, max, tone = 'bg-radi-orange' }) => (
  <div className="h-2.5 w-full rounded-full bg-orange-100"><div className={`h-2.5 rounded-full ${tone}`} style={{ width: `${Math.min(Math.max((value / (max || 1)) * 100, 0), 100)}%` }} /></div>);

export const Empty = ({ children }) => <p className="py-6 text-center text-sm text-gray-500">{children}</p>;