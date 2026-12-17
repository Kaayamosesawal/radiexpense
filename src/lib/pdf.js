// Branded PDF export. Opens the print window; choosing "Save as PDF" there creates the file.
// No PDF library needed. The logo is public/logo1.png.
const LOGO = '/logo1.png';

const esc = (v) => String(v === 0 ? 0 : v || '—').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const CSS = `
  *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body{font:11px/1.45 Inter,Arial,sans-serif;color:#111;margin:0}
  header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-bottom:12px;border-bottom:3px solid #FF9800}
  .brand{display:flex;align-items:center;gap:10px;font-size:20px;font-weight:900}
  .brand img{width:44px;height:44px;object-fit:contain;border-radius:10px}
  .brand b{color:#FF9800}
  .meta{text-align:right;color:#777;font-size:10px}
  h1{font-size:17px;margin:16px 0 2px}
  .sub{color:#777;margin:0 0 12px}
  table{width:100%;border-collapse:separate;border-spacing:0;border:1px solid #f0e2d0;border-radius:10px;overflow:hidden}
  th{background:#111;color:#fff;text-align:left;padding:8px;font-size:10px;text-transform:uppercase;letter-spacing:.6px}
  td{padding:8px;border-top:1px solid #f0e2d0;vertical-align:top;overflow-wrap:anywhere}
  tbody tr:nth-child(even) td{background:#FFF7ED}
  .details td:first-child{width:32%;font-weight:700;color:#666}
  thead{display:table-header-group}
  tr{page-break-inside:avoid}
  footer{margin-top:14px;padding-top:8px;border-top:1px solid #eee;text-align:center;color:#999;font-size:9px}
`;

/** `details` = a two-column label/value sheet; `landscape` suits wide lists. */
export function buildPdfHtml({ title, subtitle = '', headers, rows, details = false, landscape = false, origin = window.location.origin }) {
  const row = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${esc(c)}</${tag}>`).join('')}</tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>${CSS}@page{size:A4 ${landscape ? 'landscape' : 'portrait'};margin:14mm}</style></head><body>
    <header>
      <div class="brand"><img src="${origin}${LOGO}" alt=""><span>Radi<b>Expense</b></span></div>
      <div class="meta">Generated<br>${new Date().toLocaleString('en-UG', { dateStyle: 'medium', timeStyle: 'short' })}</div>
    </header>
    <h1>${esc(title)}</h1>${subtitle ? `<p class="sub">${esc(subtitle)}</p>` : ''}
    <table class="${details ? 'details' : ''}"><thead>${row(headers, 'th')}</thead><tbody>${rows.map((r) => row(r, 'td')).join('')}</tbody></table>
    <footer>Confidential · RadiExpense, a product of Slirus Limited · radiexpense@slirus.com</footer>
    </body></html>`;
}

export function printPdf(options) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');   // no scripts: the data is user-typed
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  frame.onload = () => {                                             // fires after the logo has loaded
    const before = document.title;
    document.title = options.title;                                  // suggested file name
    frame.contentWindow.onafterprint = () => { document.title = before; frame.remove(); };
    frame.contentWindow.focus();
    frame.contentWindow.print();
  };
  frame.srcdoc = buildPdfHtml(options);
  document.body.appendChild(frame);
}