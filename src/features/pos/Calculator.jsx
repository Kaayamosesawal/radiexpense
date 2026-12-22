import { useState } from 'react';

// + - × ÷ with the usual precedence. No eval.
export function calculate(text) {
  const s = text.replace(/[,\s]/g, '').replace(/[x×]/g, '*').replace(/÷/g, '/');
  if (!/^\d+(\.\d+)?([+\-*/]\d+(\.\d+)?)*$/.test(s)) return null;
  const terms = s.replace(/-/g, '+-').split('+').map((t) => t.split(/([*/])/).reduce((acc, x, i, a) =>
    (i === 0 ? Number(x) : i % 2 ? acc : a[i - 1] === '*' ? acc * Number(x) : acc / Number(x)), 0));
  const n = terms.reduce((a, b) => a + b, 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export default function Calculator({ onUse }) {
  const [text, setText] = useState('');
  const result = calculate(text);
  return (
    <div className="mt-2 space-y-1 rounded-xl bg-white/10 p-2">
      <input value={text} onChange={(e) => setText(e.target.value)} inputMode="text" aria-label="Calculator" placeholder="e.g. 3 x 2500 + 1000" className="w-full rounded-lg bg-white p-2 font-bold text-black" />
      <div className="flex items-center justify-between text-sm font-bold">
        <span>{result === null ? '' : `= ${result.toLocaleString()}`}</span>
        <button type="button" disabled={!(result > 0)} onClick={() => onUse(String(Math.round(result)))} className="underline disabled:opacity-40">Use as amount received</button>
      </div>
    </div>);
}