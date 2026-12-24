// firebase-messaging-sw.js
//
// This is the ONLY service worker for the app — it handles Workbox
// precaching/offline fallback, background sync, AND Firebase Cloud
// Messaging push notifications, all in one file. Two separate service
// worker files (a plugin-generated one plus a hand-written one) would
// both register at scope '/' and fight over which controls the page, so
// everything lives here instead.
//
// This file is built via vite-plugin-pwa's `injectManifest` strategy (see
// vite.config.js) rather than served as a static file. That matters for
// two reasons:
//   1. `self.__WB_MANIFEST` below gets replaced at build time with the
//      real list of hashed build assets — that's what actually happens
//      instead of vite-plugin-pwa silently generating its own separate
//      service worker (which is what the default `generateSW` strategy
//      was doing before, orphaning this whole file).
//   2. `import.meta.env.VITE_FIREBASE_*` below only resolves because Vite
//      bundles this file at build time. A plain static file served as-is
//      would hit `import.meta` in a non-module script context, which
//      isn't valid — that was the actual bug in the previous version of
//      this file.
//
// Firebase web config values (apiKey, appId, etc.) are not secrets — they
// identify your project, not authenticate it; Firestore/Storage Security
// Rules do the real access control. Pulling them from VITE_FIREBASE_*
// build-time env vars (rather than hardcoding) just keeps one source of
// truth with the rest of the app's Firebase config.
// Ref: https://firebase.google.com/docs/projects/api-keys

import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { registerRoute, NavigationRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';

try {
  importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
} catch (err) { console.warn('[firebase-messaging-sw.js] Push libraries not loaded:', err); }

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const APP_ORIGIN = self.location.origin;

// =============================================================================
// PART 1 — Precaching (Workbox, replaces the old hand-rolled PRECACHE_URLS
// install step — this precaches every hashed build asset vite.config.js's
// workbox.globPatterns matches, not just a short manual list)
// =============================================================================

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Every screen (/pos, /ledger …) is the same single page, so serve the saved index.html for all of them.
// This is what lets a reload or a direct link work with no internet.
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), {
  denylist: [/^\/api\//, /^\/__\//, /\/[^/?]+\.[^/]+$/],   // Firebase helpers and real files go to the network
}));

// Carried over from the previous generateSW config's workbox.runtimeCaching
// — injectManifest mode doesn't read that vite.config.js option, so it has
// to be registered here directly to avoid silently losing font caching.
registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 }), // 1 year
    ],
  })
);

// Takes control of already-open tabs once this worker activates — without
// this, a tab that requested SKIP_WAITING would activate the new worker but
// never actually hand it control, so main.jsx's controllerchange-triggered
// reload would never fire.
self.addEventListener('activate', (event) => {
  // 'radi-v1' is left over from a short-lived sw.js; remove it.
  event.waitUntil(Promise.all([caches.delete('radi-v1'), caches.delete('radiexpense-runtime-v1'), self.clients.claim()]));
});

// Deliberately NOT calling self.skipWaiting() unconditionally on install —
// that was a bug in the previous sw.js: it made every new version activate
// immediately, which means there's never actually a "waiting" version to
// prompt the user about, and open tabs can have their scripts swapped out
// from under them mid-session. skipWaiting only happens on explicit user
// consent via the update banner, through the message listener below.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

// =============================================================================
// PART 2 — Push notifications (works even while the app is fully closed, as
// long as the device is online — this fires when your Cloud Function sends
// a push via the Admin SDK; see functions/index.js)
// =============================================================================

// Push is optional: if it can't start (unsupported browser, missing config) offline support must still install.
try {
  firebase.initializeApp(firebaseConfig);
  const messaging = firebase.messaging();
  messaging.onBackgroundMessage((payload) => {
    console.log('[firebase-messaging-sw.js] Background message received:', payload);
  
    const title = payload.notification?.title || payload.data?.title || 'RadiExpense Alert';
    const options = {
      body: payload.notification?.body || payload.data?.body || 'You have a new finance update.',
      icon: '/logo192.png',
      badge: '/badge.png',
      tag: payload.data?.type || 'general-alert',
      renotify: true,
      vibrate: [100, 50, 100],
      data: { url: payload.data?.click_action || payload.fcmOptions?.link || '/' },
      actions: [
        { action: 'open', title: 'View' },
        { action: 'dismiss', title: 'Dismiss' },
      ],
    };
  
    self.registration.showNotification(title, options);
  });
} catch (err) {
  console.warn('[firebase-messaging-sw.js] Push notifications unavailable:', err);
}

// Focus an already-open tab instead of always spawning a new window, and
// route it to the right in-app screen.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (new URL(client.url).origin === APP_ORIGIN && 'focus' in client) {
          if ('navigate' in client) client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});
