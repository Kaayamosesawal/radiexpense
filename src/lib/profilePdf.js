import { TERMS_SECTIONS, TERMS_VERSION } from '../config/terms.js';

// RadiExpense brand colour (#FF6B2B) in place of RadiLink's teal
const BRAND = [255, 107, 43];
const BRAND_TINT = [255, 247, 242];
const INK = [31, 41, 55];
const MUTED = [107, 114, 128];
const WHITE = [255, 255, 255];
const W = 210;
const H = 297;
const M = 18;

const toDate = (v) => (v?.toDate ? v.toDate() : v ? new Date(v) : null);
const stamp = (d) => (d && !Number.isNaN(+d)
  ? `${d.toLocaleString('en-UG', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Kampala' })} EAT`
  : null);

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

// Builds a professional PDF of the account profile followed by the Terms and Privacy Policy.
export async function buildProfilePdf({ title, subtitle, rows = [], acceptedAt, acceptedVersion }) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const logo = await loadLogo();
  let y = 0;

  const color = (c) => doc.setTextColor(c[0], c[1], c[2]);
  const font = (style, size) => { doc.setFont('helvetica', style); doc.setFontSize(size); };

  const firstHeader = () => {
    doc.setFillColor(...BRAND);
    doc.rect(0, 0, W, 34, 'F');
    let x = M;
    if (logo) {
      // white tile so the logo stays readable on the orange band
      doc.setFillColor(...WHITE);
      doc.roundedRect(M, 7, 20, 20, 3, 3, 'F');
      try {
        const p = doc.getImageProperties(logo);
        const box = 16;
        const scale = Math.min(box / p.width, box / p.height);
        const iw = p.width * scale;
        const ih = p.height * scale;
        doc.addImage(logo, p.fileType || 'PNG', M + (20 - iw) / 2, 7 + (20 - ih) / 2, iw, ih);
        x = M + 25;
      } catch {
        x = M;
      }
    }
    color(WHITE);
    font('bold', 20);
    doc.text('RadiExpense', x, 18);
    font('normal', 9);
    doc.text('POS, Inventory and Finance (Books)', x, 24.5);
    font('bold', 11);
    doc.text('ACCOUNT PROFILE', W - M, 17, { align: 'right' });
    font('normal', 8.5);
    doc.text(`Generated ${stamp(new Date()) || ''}`, W - M, 23, { align: 'right' });
    y = 46;
  };

  const nextPage = () => {
    doc.addPage();
    doc.setFillColor(...BRAND);
    doc.rect(0, 0, W, 3, 'F');
    color(MUTED);
    font('normal', 8);
    doc.text('RadiExpense  |  Account Profile', M, 12);
    y = 22;
  };

  const room = (h) => { if (y + h > H - 22) nextPage(); };

  const para = (text, { size = 9.5, style = 'normal', c = INK, gap = 2, x = M, width = W - 2 * M } = {}) => {
    font(style, size);
    color(c);
    const lh = size * 0.3528 * 1.45;
    doc.splitTextToSize(String(text ?? ''), width).forEach((line) => {
      room(lh);
      doc.text(line, x, y);
      y += lh;
    });
    y += gap;
  };

  const bullet = (text) => {
    const size = 9.5;
    const lh = size * 0.3528 * 1.45;
    font('normal', size);
    color(INK);
    const lines = doc.splitTextToSize(String(text ?? ''), W - 2 * M - 6);
    lines.forEach((line, i) => {
      room(lh);
      if (i === 0) {
        doc.setFillColor(...BRAND);
        doc.circle(M + 1.6, y - 1.1, 0.6, 'F');
      }
      font('normal', size);
      color(INK);
      doc.text(line, M + 6, y);
      y += lh;
    });
    y += 1.4;
  };

  const heading = (text) => {
    room(14);
    y += 2;
    font('bold', 12);
    color(BRAND);
    doc.text(text, M, y);
    y += 2;
    doc.setDrawColor(...BRAND);
    doc.setLineWidth(0.5);
    doc.line(M, y, W - M, y);
    y += 6;
  };

  // ── Page 1: identity block
  firstHeader();
  font('bold', 20);
  color(INK);
  doc.splitTextToSize(String(title || 'Account'), W - 2 * M).slice(0, 2).forEach((line) => { doc.text(line, M, y); y += 8; });
  if (subtitle) {
    font('normal', 10.5);
    color(MUTED);
    doc.splitTextToSize(String(subtitle), W - 2 * M).slice(0, 2).forEach((line) => { doc.text(line, M, y); y += 5.5; });
  }
  y += 4;

  heading('Account details');
  rows.forEach(([label, value], i) => {
    const text = String(value ?? '').trim() || '-';
    const lines = doc.splitTextToSize(text, W - 2 * M - 58);
    const h = Math.max(9, lines.length * 4.6 + 4.4);
    room(h);
    if (i % 2 === 0) { doc.setFillColor(...BRAND_TINT); doc.rect(M, y - 5.4, W - 2 * M, h, 'F'); }
    font('bold', 9);
    color(MUTED);
    doc.text(String(label), M + 3, y);
    font('normal', 10);
    color(INK);
    doc.text(lines, M + 55, y);
    y += h;
  });

  // ── Terms and Privacy Policy
  nextPage();
  font('bold', 17);
  color(BRAND);
  doc.text('RadiExpense Terms & Privacy Policy', M, y);
  y += 7;
  para(`POS, Inventory and Finance (Books)  |  Text version ${TERMS_VERSION}`, { size: 9, c: MUTED, gap: 4 });
  TERMS_SECTIONS.forEach((section, i) => {
    room(18);
    para(`${i + 1}. ${section.title}`, { size: 11, style: 'bold', c: BRAND, gap: 1.2 });
    section.points.forEach((p) => bullet(p));
    y += 1.5;
  });

  // ── Acceptance box
  const when = stamp(toDate(acceptedAt));
  const version = acceptedVersion || null;
  const outdated = version && version !== TERMS_VERSION;
  const heading_ = when ? 'TERMS AND PRIVACY POLICY ACCEPTED' : 'TERMS AND PRIVACY POLICY';
  const note = when
    ? `Accepted on ${when} | version ${version || TERMS_VERSION}${outdated ? ` (current version is ${TERMS_VERSION})` : ''}.`
    : 'The date of acceptance is not on record for this account.';

  font('normal', 9.5);
  const noteLines = doc.splitTextToSize(note, W - 2 * M - 12);
  const bh = noteLines.length * 4.8 + 12;
  room(bh + 6);
  y += 2;
  doc.setDrawColor(...BRAND);
  doc.setLineWidth(0.4);
  doc.setFillColor(...BRAND_TINT);
  doc.roundedRect(M, y, W - 2 * M, bh, 2, 2, 'FD');
  font('bold', 9);
  color(BRAND);
  doc.text(heading_, M + 6, y + 7);
  font('normal', 9.5);
  color(INK);
  doc.text(noteLines, M + 6, y + 12.5);

  // ── Footers with page numbers
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(229, 231, 235);
    doc.setLineWidth(0.3);
    doc.line(M, H - 16, W - M, H - 16);
    font('normal', 7.5);
    color(MUTED);
    doc.text('RadiExpense  |  POS, Inventory and Finance (Books)', M, H - 11);
    doc.text('Contains personal information. Handle with care.', M, H - 7.5);
    doc.text(`Page ${i} of ${pages}`, W - M, H - 11, { align: 'right' });
  }
  return doc;
}

// Same name and options as before, so existing callers keep working.
// It now builds and downloads a real PDF instead of opening the print dialog.
export async function printProfileWithTerms({ filename = 'RadiExpense-profile.pdf', ...opts }) {
  const doc = await buildProfilePdf(opts);
  doc.save(filename);
  return doc;
}