import { useEffect, useRef } from 'react';

// USB and Bluetooth scanners type very fast and finish with Enter.
// Text boxes are skipped: the POS search box already handles scans itself.
export default function useHardwareScanner(onScan) {
  const handler = useRef(onScan);
  handler.current = onScan;
  useEffect(() => {
    let buffer = '', last = 0;
    const onKey = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.timeStamp - last > 50) buffer = '';
      last = e.timeStamp;
      if (e.key === 'Enter' && buffer.length > 2) { e.preventDefault(); handler.current(buffer); buffer = ''; }
      else if (e.key.length === 1) buffer += e.key;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}