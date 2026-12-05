// Konekta — service worker (PWA).
// Hanya men-cache app shell statis. TIDAK PERNAH men-cache respons API
// (CoinGecko, RPC Solana, CDN) — harga, saldo, dan riwayat selalu dari jaringan.
// Naikkan CACHE_VERSION setiap kali ada perubahan pada file shell agar
// pengguna mendapat versi terbaru (index.html ikut cache-first).
const CACHE_VERSION = 'konekta-v2';
const CACHE_NAME = `konekta-shell-${CACHE_VERSION}`;
const SHELL = [
  './',
  'index.html',
  'app.js',
  'styles.css',
  'lib/pay.js',
  'lib/phantom.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
];

function isShellRequest(url) {
  if (url.origin !== self.location.origin) return false;
  const path = url.pathname;
  return SHELL.some((entry) => {
    if (entry === './') return path === '/' || path.endsWith('/');
    return path.endsWith(`/${entry}`) || path.endsWith(entry);
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (isShellRequest(url)) {
    // App shell: cache-first, fallback ke jaringan bila belum ada di cache.
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request)),
    );
    return;
  }
  // Selain app shell (API, RPC, CDN): network-first, TIDAK PERNAH di-cache.
  event.respondWith(fetch(event.request));
});
