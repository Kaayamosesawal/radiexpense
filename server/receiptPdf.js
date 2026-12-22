import PDFDocument from 'pdfkit';

const ugx = (n) => `UGX ${Number(n).toLocaleString('en-US')}`;
const day = (d) => new Date(d).toLocaleDateString('en-GB', { timeZone: 'Africa/Kampala', day: 'numeric', month: 'long', year: 'numeric' });

/** Returns the receipt as a PDF Buffer. */
export function buildReceiptPdf({ order, user, planLabel, paidAt, expiresAt }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);

    doc.font('Helvetica-Bold').fontSize(22).fillColor('#FF6B2B').text('RadiExpense');
    doc.font('Helvetica').fontSize(9).fillColor('#6B7280').text('A product of Slirus Limited · P.O Box 331921, Juba Road, Lira, Uganda');
    doc.moveDown(1.5).font('Helvetica-Bold').fontSize(15).fillColor('#111827').text('Payment receipt');

    const section = (title, rows) => {
      doc.moveDown().font('Helvetica-Bold').fontSize(11).fillColor('#111827').text(title, 50);
      doc.moveDown(0.3).fontSize(10);
      for (const [k, v] of rows) {
        if (!v) continue;
        const y = doc.y;
        doc.font('Helvetica').fillColor('#6B7280').text(k, 50, y, { width: 150 });
        doc.fillColor('#111827').text(String(v), 210, y, { width: 335 });
        doc.moveDown(0.2);
      }
    };

    section('Receipt', [['Reference', order.reference], ['Date paid', day(paidAt)], ['Paid with', order.network === 'mtn' ? 'MTN Mobile Money' : 'Airtel Money'], ['Phone', order.phone]]);
    section('Billed to', [['Business', user.businessName], ['Owner', user.fullName], ['Email', user.email], ['Phone', user.phone],
      ['Address', [user.address, user.district].filter(Boolean).join(', ')], ['URA TIN', user.tin], ['BRN / ERN', user.brn]]);
    section('Plan', [['Plan', `${planLabel} (Pro)`], ['Duration', `${order.months} month(s)`], ['Active until', day(expiresAt)]]);
    section('Amount', [
      [`${ugx(order.monthly)} x ${order.months}`, ugx(order.subtotal)],
      ['Discount (7%)', order.discount ? `- ${ugx(order.discount)}` : ''],
      ['One-time setup fee', order.setupFee ? ugx(order.setupFee) : ''],
      ['Total paid', ugx(order.amount)],
    ]);
    doc.moveDown(2).fontSize(9).fillColor('#6B7280').text('We will email you a reminder 3 days before your plan expires. This receipt is not a URA EFRIS invoice.', 50);
    doc.end();
  });
}
