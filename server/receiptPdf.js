// Payment receipt in the same design as src/lib/profilePdf.js (orange header, tinted rows, footer).
import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';

const BRAND = '#FF6B2B';
const BRAND_TINT = '#FFF7F2';
const INK = '#1F2937';
const MUTED = '#6B7280';
const RULE = '#E5E7EB';
const WHITE = '#FFFFFF';
const mm = (v) => (v * 72) / 25.4;   // same millimetre layout as the profile PDF
const W = 210, H = 297, M = 18;

const ugx = (n) => `UGX ${Number(n).toLocaleString('en-US')}`;
const day = (d) => new Date(d).toLocaleDateString('en-GB', { timeZone: 'Africa/Kampala', day: 'numeric', month: 'long', year: 'numeric' });
const stamp = (d) => `${d.toLocaleString('en-UG', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Kampala' })} EAT`;

function loadLogo() {
  try { return readFileSync(new URL('../public/logo1.png', import.meta.url)); }
  catch { return null; }   // the receipt still works without the logo
}

/** Returns the receipt as a PDF Buffer. */
export function buildReceiptPdf({ order, user, planLabel, paidAt, expiresAt }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
    let y = 0;

    const font = (style, size) => doc.font(style === 'bold' ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
    const write = (text, x, at, color) => doc.fillColor(color).text(String(text), mm(x), mm(at), { lineBreak: false, baseline: 'alphabetic' });
    const writeRight = (text, at, color) => write(text, W - M - (doc.widthOfString(String(text)) * 25.4) / 72, at, color);
    const rule = (at, color, width) => doc.moveTo(mm(M), mm(at)).lineTo(mm(W - M), mm(at)).lineWidth(mm(width)).strokeColor(color).stroke();

    const room = (h) => {
      if (y + h <= H - 22) return;
      doc.addPage();
      doc.rect(0, 0, mm(W), mm(3)).fill(BRAND);
      font('normal', 8); write('RadiExpense  |  Payment Receipt', M, 12, MUTED);
      y = 22;
    };

    // ── Header band
    doc.rect(0, 0, mm(W), mm(34)).fill(BRAND);
    let x = M;
    const logo = loadLogo();
    if (logo) {
      doc.roundedRect(mm(M), mm(7), mm(20), mm(20), mm(3)).fill(WHITE);
      try { doc.image(logo, mm(M + 2), mm(9), { fit: [mm(16), mm(16)], align: 'center', valign: 'center' }); x = M + 25; }
      catch { x = M; }
    }
    font('bold', 20); write('RadiExpense', x, 18, WHITE);
    font('normal', 9); write('POS, Inventory and Finance (Books)', x, 24.5, WHITE);
    font('bold', 11); writeRight('PAYMENT RECEIPT', 17, WHITE);
    font('normal', 8.5); writeRight(`Generated ${stamp(new Date())}`, 23, WHITE);
    y = 46;

    // ── Identity block
    font('bold', 20).fillColor(INK);
    const title = String(user.businessName || user.fullName || 'Customer');
    doc.text(title, mm(M), mm(y), { width: mm(W - 2 * M), height: 48, ellipsis: true, baseline: 'alphabetic' });
    y += doc.widthOfString(title) > mm(W - 2 * M) ? 16 : 8;
    font('normal', 10.5); write('A product of Slirus Limited · P.O Box 331921, Juba Road, Lira, Uganda', M, y, MUTED);
    y += 9;

    const section = (heading, rows) => {
      room(25);
      y += 2;
      font('bold', 12); write(heading, M, y, BRAND);
      y += 2; rule(y, BRAND, 0.5); y += 6;
      rows.filter(([, v]) => v).forEach(([label, value], i) => {
        font('normal', 10);
        const width = mm(W - 2 * M - 58);
        const lines = Math.round(doc.heightOfString(String(value), { width }) / doc.currentLineHeight());
        const h = Math.max(8, lines * 4.6 + 3.4);
        room(h);
        if (i % 2 === 0) doc.rect(mm(M), mm(y - 5.2), mm(W - 2 * M), mm(h)).fill(BRAND_TINT);
        font('bold', 9); write(label, M + 3, y, MUTED);
        font('normal', 10).fillColor(INK).text(String(value), mm(M + 55), mm(y), { width, baseline: 'alphabetic' });
        y += h;
      });
      y += 1;
    };

    section('Receipt details', [['Reference', order.reference], ['Date paid', day(paidAt)],
      ['Paid with', order.network === 'mtn' ? 'MTN Mobile Money' : 'Airtel Money'], ['Paying number', order.phone]]);
    section('Billed to', [['Business', user.businessName], ['Owner', user.fullName], ['Email', user.email], ['Phone', user.phone],
      ['Address', [user.address, user.district].filter(Boolean).join(', ')], ['URA TIN', user.tin], ['BRN / ERN', user.brn]]);
    section('Plan', [['Plan', `${planLabel} (Pro)`], ['Duration', `${order.months} month(s)`], ['Active until', day(expiresAt)]]);
    section('Amount', [
      [`${ugx(order.monthly)} x ${order.months}`, ugx(order.subtotal)],
      ['Discount (7%)', order.discount ? `- ${ugx(order.discount)}` : ''],
      ['One-time setup fee', order.setupFee ? ugx(order.setupFee) : ''],
      ['Total paid', ugx(order.amount)],
    ]);

    // ── Confirmation box (like the acceptance box on the profile)
    room(28);
    y += 2;
    doc.roundedRect(mm(M), mm(y), mm(W - 2 * M), mm(22), mm(2)).lineWidth(mm(0.4)).fillAndStroke(BRAND_TINT, BRAND);
    font('bold', 9); write(`PAYMENT RECEIVED: ${ugx(order.amount)}`, M + 6, y + 7, BRAND);
    font('normal', 9.5);
    write('We will email you a reminder 3 days before your plan expires.', M + 6, y + 12.5, INK);
    write('This receipt is not a URA EFRIS invoice.', M + 6, y + 17.5, INK);

    // ── Footers with page numbers
    const { start, count } = doc.bufferedPageRange();
    for (let i = 0; i < count; i += 1) {
      doc.switchToPage(start + i);
      rule(H - 16, RULE, 0.3);
      font('normal', 7.5);
      write('RadiExpense  |  POS, Inventory and Finance (Books)', M, H - 11, MUTED);
      write('Contains personal information. Handle with care.', M, H - 7.5, MUTED);
      writeRight(`Page ${i + 1} of ${count}`, H - 11, MUTED);
    }
    doc.end();
  });
}