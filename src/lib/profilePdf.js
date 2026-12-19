import { TERMS_SECTIONS, TERMS_VERSION } from '../config/terms.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const toDate = (v) => (v?.toDate ? v.toDate() : v ? new Date(v) : null);
const stamp = (d) => (d && !Number.isNaN(+d)
  ? `${d.toLocaleString('en-UG', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Kampala' })} EAT` : null);

const CSS = `
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font: 12px/1.5 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #1f2937; }
  .brand { font-size: 22px; font-weight: 900; letter-spacing: -.3px; } .brand b { color: #FF6B2B; }
  h1 { font-size: 18px; margin: 14px 0 0; } .sub { color: #6b7280; margin: 2px 0 12px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
  th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  th { width: 34%; color: #6b7280; font-weight: 700; background: #f9fafb; }
  h2 { font-size: 15px; margin: 22px 0 4px; padding-top: 12px; border-top: 2px solid #FF6B2B; }
  .ver { color: #6b7280; margin: 0 0 8px; font-size: 11px; }
  section { break-inside: avoid; margin-bottom: 8px; }
  h3 { font-size: 12px; margin: 8px 0 2px; } ul { margin: 0; padding-left: 18px; color: #374151; font-size: 11px; } li { margin-bottom: 2px; }
  .accept { margin-top: 18px; padding: 14px 18px; border-radius: 12px; background: #FF6B2B; color: #fff; break-inside: avoid; }
  .accept b { display: block; font-size: 13px; margin-bottom: 2px; } .accept span { font-size: 12px; }
`;

export function buildProfileHtml({ title, subtitle, rows, acceptedAt, acceptedVersion }) {
  const when = stamp(toDate(acceptedAt));
  const version = acceptedVersion || null;
  const outdated = version && version !== TERMS_VERSION;
  const box = when
    ? `<b>Terms and Privacy Policy accepted</b><span>Accepted on ${esc(when)} · version ${esc(version || TERMS_VERSION)}${outdated ? ` (current version is ${esc(TERMS_VERSION)})` : ''}</span>`
    : '<b>Terms and Privacy Policy</b><span>The date of acceptance is not on record for this account.</span>';

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
    <div class="brand">Radi<b>Expense</b></div>
    <h1>${esc(title)}</h1><p class="sub">${esc(subtitle)} · generated ${esc(stamp(new Date()))}</p>
    <table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v) || '—'}</td></tr>`).join('')}</table>
    <h2>RadiExpense Terms &amp; Privacy Policy</h2>
    <p class="ver">POS, Inventory and Finance (Books) · text version ${esc(TERMS_VERSION)}</p>
    ${TERMS_SECTIONS.map((s, i) => `<section><h3>${i + 1}. ${esc(s.title)}</h3><ul>${s.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></section>`).join('')}
    <div class="accept">${box}</div>
  </body></html>`;
}

// Prints through a hidden iframe (no pop-up to block). In the print dialog choose "Save as PDF".
export function printProfileWithTerms(opts) {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  f.srcdoc = buildProfileHtml(opts);
  f.onload = () => {
    const w = f.contentWindow; w.onafterprint = () => f.remove();
    w.focus(); w.print();
    setTimeout(() => f.remove(), 120000);
  };
  document.body.appendChild(f);
}