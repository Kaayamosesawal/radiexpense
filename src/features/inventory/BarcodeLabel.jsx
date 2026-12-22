import { useRef, useState } from 'react';
import Barcode from 'react-barcode';
import { downloadLabelSheet } from './labelSheet.js';

// `unit` (optional): print a label for a box, sack or packet barcode, e.g. unit="box" prints "Sugar (box)".
export default function BarcodeLabel({ name: itemName, unit, price, barcode }) {
  const name = unit ? `${itemName} (${unit})` : itemName;
  const label = useRef(null);
  const [copies, setCopies] = useState(1);

  const print = () => {
    const w = window.open('', '_blank', 'width=400,height=500');
    if (!w) return alert('Allow pop-ups to print labels.');
    w.document.body.style.cssText = 'margin:0;font-family:sans-serif;text-align:center';
    for (let i = 0; i < Math.min(Math.max(copies, 1), 100); i++) {
      const copy = w.document.importNode(label.current, true);
      copy.style.cssText = 'padding:8px;break-inside:avoid';
      w.document.body.appendChild(copy);
    }
    w.focus(); w.print();
  };

  return (
    <div className="space-y-3 text-center">
      <div ref={label}>
        <div><b>{name}</b></div>
        <div>UGX {Number(price).toLocaleString()}</div>
        <Barcode value={barcode} format="CODE128" width={2} height={60} />
      </div>
      <label className="text-sm">Copies <input type="number" min="1" max="100" value={copies} onChange={(e) => setCopies(Number(e.target.value))} className="w-20 rounded border p-1" /></label>
      <button type="button" onClick={print} className="ml-3 rounded-xl border px-4 py-2 font-bold">Print label</button>
      <div className="flex justify-center gap-2">
        {['a4', 'letter'].map((paper) => (
          <button key={paper} type="button" onClick={() => downloadLabelSheet({ name, price, barcode, paper })} className="rounded-xl border px-4 py-2 font-bold">
            Download 100 ({paper === 'a4' ? 'A4' : 'Letter'} PDF)
          </button>))}
      </div>
    </div>
  );
}