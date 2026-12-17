import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';

export default function CameraScanner({ onScan }) {
  const box = useRef(null);
  const handler = useRef(onScan);
  handler.current = onScan; // always call the latest version
  const [error, setError] = useState('');

  useEffect(() => {
    const el = document.createElement('div');
    el.id = `scan-${crypto.randomUUID()}`;
    box.current.appendChild(el);
    const scanner = new Html5Qrcode(el.id);
    let last = '', seen = 0;

    const started = scanner.start(
      { facingMode: 'environment' }, // back camera on phones, webcam on computers
      { fps: 10, qrbox: { width: 250, height: 150 } },
      (code) => {
        const now = Date.now();
        // A code counts once until it has been out of view for 1.5 seconds
        if (code !== last || now - seen > 1500) handler.current(code);
        last = code; seen = now;
      },
    ).then(() => true, () => { setError('Could not open the camera. Allow camera access and use https.'); return false; });

    return () => { started.then(async (ok) => { if (ok) await scanner.stop(); el.remove(); }); };
  }, []);

  return (<div><div ref={box} className="overflow-hidden rounded-xl" />{error && <p className="text-sm font-bold text-red-600">{error}</p>}</div>);
}