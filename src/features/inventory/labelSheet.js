import { jsPDF } from 'jspdf';
import JsBarcode from 'jsbarcode';

// 100 labels on one portrait page: 5 across, 20 down. paper is 'a4' or 'letter'.
export function downloadLabelSheet({ name, price, barcode, paper = 'a4' }) {
  const pdf = new jsPDF({ unit: 'mm', format: paper, orientation: 'portrait' });
  const margin = 8, cols = 5, rows = 20;
  const w = (pdf.internal.pageSize.getWidth() - margin * 2) / cols;
  const h = (pdf.internal.pageSize.getHeight() - margin * 2) / rows;

  const canvas = document.createElement('canvas');
  JsBarcode(canvas, barcode, { format: 'CODE128', displayValue: false, margin: 0, width: 4, height: 100 });
  const image = canvas.toDataURL('image/png');

  pdf.setFontSize(6);
  const title = pdf.splitTextToSize(String(name), w - 3)[0]; // one line only
  const amount = `UGX ${Number(price).toLocaleString()}`;

  for (let i = 0; i < cols * rows; i++) {
    const x = margin + (i % cols) * w, y = margin + Math.floor(i / cols) * h, mid = x + w / 2;
    pdf.text(title, mid, y + 2.2, { align: 'center' });
    pdf.addImage(image, 'PNG', mid - 16, y + 3, 32, h - 8, 'bar');
    pdf.text(`${barcode}  ${amount}`, mid, y + h - 2.5, { align: 'center' });
  }
  pdf.save(`labels-${barcode}.pdf`);
}

// One shelf label per item: 3 across, 8 down, on A4.
export function downloadShelfLabels(items) {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  items.filter((p) => p.barcode).forEach((p, i) => {
    if (i && i % 24 === 0) pdf.addPage();
    const x = 8 + (i % 3) * 65, y = 8 + Math.floor((i % 24) / 3) * 35, mid = x + 32;
    const canvas = document.createElement('canvas');
    JsBarcode(canvas, p.barcode, { format: 'CODE128', displayValue: false, margin: 0, width: 4, height: 100 });
    pdf.setFontSize(9); pdf.text(pdf.splitTextToSize(String(p.name), 60)[0], mid, y + 5, { align: 'center' });
    pdf.setFontSize(12); pdf.text(`UGX ${Number(p.price).toLocaleString()}`, mid, y + 11, { align: 'center' });
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', x + 10, y + 13, 44, 14);
    pdf.setFontSize(7); pdf.text(String(p.barcode), mid, y + 31, { align: 'center' });
  });
  pdf.save('shelf-labels.pdf');
}