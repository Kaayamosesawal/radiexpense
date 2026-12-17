import { TERMS_SECTIONS, TERMS_VERSION } from '../config/terms.js';

export default function TermsViewer() {
  return (
    <details className="rounded-2xl border border-gray-200 bg-gray-50 text-sm">
      <summary className="cursor-pointer select-none px-4 py-3 font-bold">Read the RadiExpense Terms &amp; Privacy Policy (v{TERMS_VERSION})</summary>
      <div className="max-h-72 space-y-4 overflow-y-auto border-t border-gray-200 px-4 py-3 text-xs leading-relaxed text-gray-600">
        {TERMS_SECTIONS.map((s, i) => (
          <section key={s.title}>
            <h4 className="font-black text-gray-800">{i + 1}. {s.title}</h4>
            <ul className="mt-1 list-disc space-y-1 pl-4">{s.points.map((p) => <li key={p}>{p}</li>)}</ul>
          </section>))}
      </div>
    </details>);
}
