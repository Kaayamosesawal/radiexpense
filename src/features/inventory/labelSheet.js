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