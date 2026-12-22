// Branded PDF export (RadiLink layout, RadiExpense colours). Builds a real PDF with jsPDF and downloads it.
// The logo is public/logo1.png. Needs: npm i jspdf

const BRAND = [255, 107, 43];
const BRAND_TINT = [255, 247, 242];
const BRAND_BAND = [255, 232, 217];
const INK = [31, 41, 55];
const MUTED = [107, 114, 128];
const WHITE = [255, 255, 255];
const RULE = [240, 226, 208];
const M = 14;

const clean = (v) => String(v)
  .replace(/[\u2013\u2014]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u00a0/g, ' ');
// null/undefined -> "-", a blank or non-breaking-space cell stays empty
const text = (v) => (v == null ? '-' : String(v).trim() === '' ? '' : clean(v));
const stamp = () => `${new Date().toLocaleString('en-UG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Kampala' })} EAT`;

async function loadLogo() {
  try {
    const blob = await (await fetch('/logo1.png')).blob();
    return await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  } catch {
    return null; // the PDF still works without the logo
  }
}

/**
 * `details` = a two-column label/value sheet; `landscape` suits wide lists.
 * Rows whose first cell is an UPPERCASE label with all other cells blank become section bands;
 * rows starting with Total / Net / Gross profit / Closing ... are drawn bold.
 */
export async function buildPdf({ title, subtitle = '', headers, rows, details = false, landscape = false }) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: landscape ? 'landscape' : 'portrait' });
  const W = landscape ? 297 : 210;
  const H = landscape ? 210 : 297;
  const logo = await loadLogo();
  let y = 0;

  const color = (c) => doc.setTextColor(c[0], c[1], c[2]);
  const font = (style, size) => { doc.setFont('helvetica', style); doc.setFontSize(size); };

  const firstHeader = () => {
    doc.setFillColor(...BRAND);
    doc.rect(0, 0, W, 34, 'F');
    let x = M;
    if (logo) {
      doc.setFillColor(...WHITE);
      doc.roundedRect(M, 7, 20, 20, 3, 3, 'F');
      try {
        const p = doc.getImageProperties(logo);
        const scale = Math.min(16 / p.width, 16 / p.height);
        const iw = p.width * scale;
        const ih = p.height * scale;
        doc.addImage(logo, p.fileType || 'PNG', M + (20 - iw) / 2, 7 + (20 - ih) / 2, iw, ih);
        x = M + 25;
      } catch { x = M; }
    }
    color(WHITE);
    font('bold', 20);
    doc.text('RadiExpense', x, 18);
    font('normal', 9);
    doc.text('POS, Inventory and Finance (Books)', x, 24.5);
    font('bold', 11);
    doc.text('REPORT', W - M, 17, { align: 'right' });
    font('normal', 8.5);
    doc.text(`Generated ${stamp()}`, W - M, 23, { align: 'right' });
    y = 46;
  };

  const nextPage = () => {
    doc.addPage();
    doc.setFillColor(...BRAND);
    doc.rect(0, 0, W, 3, 'F');
    color(MUTED);
    font('normal', 8);
    doc.text(`RadiExpense  |  ${clean(title)}`, M, 12);
    y = 20;
  };

  // ── Title block
  firstHeader();
  font('bold', 17);
  color(INK);
  doc.splitTextToSize(clean(title), W - 2 * M).slice(0, 2).forEach((l) => { doc.text(l, M, y); y += 7; });
  if (subtitle) {
    font('normal', 10);
    color(MUTED);
    doc.splitTextToSize(clean(subtitle), W - 2 * M).slice(0, 3).forEach((l) => { doc.text(l, M, y); y += 5; });
  }
  y += 4;

  // ── Table geometry
  const avail = W - 2 * M;
  const data = rows.map((r) => headers.map((_, i) => text(r[i])));
  const numeric = headers.map((h, i) => {
    if (/code|date|receipt|ref|\bno\b/i.test(h)) return false;
    const vals = data.map((r) => r[i]).filter(Boolean);
    if (!vals.length) return false;
    const looks = vals.filter((v) => /^[\d,.()\-\s%]+$/.test(v)).length;
    return /ugx|amount|debit|credit|total|vat|paid|balance|borrowed|owing|instal|qty|gross|net/i.test(h) || looks / vals.length >= 0.8;
  });
  let cw;
  if (headers.length === 2 && details) cw = [avail * 0.32, avail * 0.68];
  else if (headers.length === 2 && numeric[1]) cw = [avail - 60, 60];
  else {
    const lens = headers.map((h, i) => Math.min(38, Math.max(numeric[i] ? 14 : 8, String(h).length, ...data.map((r) => r[i].length))));
    const total = lens.reduce((s, n) => s + n, 0);
    cw = lens.map((n) => (avail * n) / total);
  }
  const cx = cw.reduce((acc, w, i) => [...acc, acc[i] + w], [M]);

  const PAD = 2.2;
  const SIZE = 9;
  const LH = SIZE * 0.3528 * 1.35;
  const BOTTOM = H - 20;

  const cells = (vals, { style = 'normal', c = INK, size = SIZE, upper = false } = {}) => {
    font(style, size);
    color(c);
    const lines = vals.map((v, i) => doc.splitTextToSize(upper ? v.toUpperCase() : v, cw[i] - 2 * PAD));
    const h = Math.max(...lines.map((l) => l.length), 1) * (size * 0.3528 * 1.35) + 2 * PAD - 0.8;
    return { lines, h };
  };
  const put = (lines, top, size) => lines.forEach((ls, i) => {
    const right = numeric[i];
    ls.forEach((line, k) => {
      const base = top + PAD + size * 0.3528 * 0.9 + k * (size * 0.3528 * 1.35);
      if (right) doc.text(line, cx[i] + cw[i] - PAD, base, { align: 'right' });
      else doc.text(line, cx[i] + PAD, base);
    });
  });

  const headerRow = () => {
    const { lines, h } = cells(headers.map(text), { style: 'bold', c: WHITE, size: 8.5, upper: true });
    doc.setFillColor(...BRAND);
    doc.rect(M, y, avail, h, 'F');
    font('bold', 8.5);
    color(WHITE);
    put(lines, y, 8.5);
    y += h;
  };

  const bodyRow = (vals, { fill, bold, band, topRule }) => {
    const { lines, h } = band
      ? cells([vals[0], ...vals.slice(1).map(() => '')], { style: 'bold', c: BRAND })
      : cells(vals, { style: bold ? 'bold' : 'normal' });
    if (y + h + (band ? 9 : 0) > BOTTOM) { nextPage(); headerRow(); }
    if (band) { doc.setFillColor(...BRAND_BAND); doc.rect(M, y, avail, h, 'F'); }
    else if (fill) { doc.setFillColor(...BRAND_TINT); doc.rect(M, y, avail, h, 'F'); }
    font(band || bold ? 'bold' : 'normal', SIZE);
    color(band ? BRAND : INK);
    if (band) {
      doc.text(vals[0], M + PAD, y + PAD + SIZE * 0.3528 * 0.9);
    } else {
      put(lines, y, SIZE);
    }
    if (topRule) { doc.setDrawColor(...BRAND); doc.setLineWidth(0.4); doc.line(M, y, M + avail, y); }
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.2);
    doc.line(M, y + h, M + avail, y + h);
    y += h;
  };

  const TOTAL = /^(total|net (profit|loss|movement|sales)|gross profit|closing|vat payable|liabilities \+|balance due)/i;
  headerRow();
  if (!data.length) {
    bodyRow(['No records for this period.', ...headers.slice(1).map(() => '')], { fill: false });
  }
  let stripe = 0;
  data.forEach((r) => {
    const first = r[0];
    const restBlank = r.slice(1).every((v) => v === '');
    const isBand = headers.length > 1 && restBlank && first && first === first.toUpperCase() && /[A-Z]/.test(first);
    if (isBand) { stripe = 0; bodyRow(r, { band: true }); return; }
    const bold = TOTAL.test(first) || TOTAL.test(r[1] || '');
    bodyRow(r, { fill: stripe % 2 === 1, bold, topRule: bold });
    stripe += 1;
  });

  // ── Footers with page numbers
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(229, 231, 235);
    doc.setLineWidth(0.3);
    doc.line(M, H - 16, W - M, H - 16);
    font('normal', 7.5);
    color(MUTED);
    doc.text('Confidential  |  RadiExpense, a product of Slirus Limited  |  radiexpense@slirus.com', M, H - 11);
    doc.text('Contains business information. Handle with care.', M, H - 7.5);
    doc.text(`Page ${i} of ${pages}`, W - M, H - 11, { align: 'right' });
  }
  return doc;
}

// Same name as before, so existing callers keep working. Downloads the PDF (file name from the title).
export async function printPdf({ filename, ...options }) {
  const doc = await buildPdf(options);
  const base = String(options.title || 'report').replace(/[^\w &-]+/g, '').trim().replace(/\s+/g, '-') || 'report';
  doc.save(filename || `${base}-${new Date().toLocaleDateString('en-CA')}.pdf`);
  return doc;
}