// Registers the service worker. A new version waits until the person taps Update, so a sale is never interrupted.
import { useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

export default function UpdateBanner() {
  const [ready, setReady] = useState(false);
  const update = useRef(null);
  useEffect(() => { update.current ||= registerSW({ onNeedRefresh: () => setReady(true) }); }, []);
  if (!ready) return null;
  return (
    <div className="fixed inset-x-3 bottom-24 z-50 flex items-center justify-between gap-3 rounded-2xl bg-radi-dark p-3 text-sm font-bold text-white shadow-premium md:bottom-4 md:left-auto md:w-96">
      <span>A new version is ready.</span>
      <button type="button" className="rounded-xl bg-radi-orange px-4 py-2" onClick={() => update.current(true)}>Update now</button>
    </div>);
}
