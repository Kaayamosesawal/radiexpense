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

import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';

importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

firebase.initializeApp(firebaseConfig);
const messaging = firebase.messaging();
const APP_ORIGIN = self.location.origin;

// =============================================================================
// PART 1 — Precaching (Workbox, replaces the old hand-rolled PRECACHE_URLS
// install step — this precaches every hashed build asset vite.config.js's
// workbox.globPatterns matches, not just a short manual list)
// =============================================================================

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Carried over from the previous generateSW config's workbox.runtimeCaching
// — injectManifest mode doesn't read that vite.config.js option, so it has
// to be registered here directly to avoid silently losing font caching.
registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com',
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }), // 1 year
    ],
  })
);

// Takes control of already-open tabs once this worker activates — without
// this, a tab that requested SKIP_WAITING would activate the new worker but
// never actually hand it control, so main.jsx's controllerchange-triggered
// reload would never fire.
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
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

// =============================================================================
// PART 3 — Runtime caching for non-precached requests, offline fallback,
// and the offline transaction queue (from sw.js, unchanged logic — this is
// what actually made offline mode work; precacheAndRoute above only covers
// the exact build assets, not navigation fallback or API calls).
// =============================================================================

const RUNTIME_CACHE = 'radiexpense-runtime-v1';
const OFFLINE_URL = '/offline.html';
const API_PATH_PREFIX = '/api/'; // adjust to match your real API routing, if any

const QUEUE_DB = 'radiexpense-offline-queue';
const QUEUE_STORE = 'pending-transactions';

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Precached build assets are already handled by precacheAndRoute above —
  // this only needs to cover what that doesn't: page navigations (with an
  // offline fallback) and API calls (network-first, so live data wins
  // whenever it's reachable).
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, OFFLINE_URL));
    return;
  }
  if (url.pathname.startsWith(API_PATH_PREFIX)) {
    event.respondWith(networkFirst(request));
    return;
  }
});

async function networkFirst(request, fallbackUrl) {
  try {
    const response = await fetch(request);
    const cache = await caches.open(RUNTIME_CACHE);
    cache.put(request, response.clone());
    return response;
  } catch (err) {
    const cached = await caches.match(request);
    if (cached) return cached;
    if (fallbackUrl) return caches.match(fallbackUrl);
    return new Response(JSON.stringify({ offline: true }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-pending-transactions') {
    event.waitUntil(flushPendingTransactions());
  }
});

function openQueueDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(QUEUE_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function flushPendingTransactions() {
  const db = await openQueueDb();
  const all = await new Promise((resolve, reject) => {
    const req = db.transaction(QUEUE_STORE, 'readonly').objectStore(QUEUE_STORE).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  for (const item of all) {
    try {
      const res = await fetch(`${API_PATH_PREFIX}transactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item.payload),
      });
      if (res.ok) {
        db.transaction(QUEUE_STORE, 'readwrite').objectStore(QUEUE_STORE).delete(item.id);
      }
    } catch (err) {
      console.warn('[firebase-messaging-sw.js] Could not flush a queued transaction, will retry later.', err);
    }
  }

  const openClients = await self.clients.matchAll({ type: 'window' });
  openClients.forEach((client) => client.postMessage({ type: 'PENDING_SYNCED' }));
}