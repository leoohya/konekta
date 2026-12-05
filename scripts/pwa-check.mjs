// Konekta — verifikasi PWA dengan Playwright's headless Chromium.
//
// Memeriksa, dengan server lokal (http://localhost, secure context):
//   1. manifest.webmanifest terambil (HTTP 200) dan ter-parse sebagai JSON,
//      dengan name/short_name "Konekta" dan ikon yang benar.
//   2. service worker (sw.js) terdaftar dan aktif.
//   3. 0 page error selama pemuatan.
//   4. Apakah event beforeinstallprompt muncul (dicatat jujur — di headless
//      Chromium biasanya TIDAK muncul; itu bukan kegagalan).
// Lalu mengambil 1 screenshot tab Saldo (7-pwa.png) dengan alamat demo
// read-only yang sama seperti shot 1.
// Tidak ada transaksi yang dikirim. Kegagalan apa pun menggagalkan run.
// Usage: node scripts/pwa-check.mjs
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import net from 'node:net';
import { readFile, mkdir } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire('/home/hatch/workspace/makefun/shot/node_modules/');
const { chromium } = require('playwright');

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, 'docs', 'screenshots');
const PORT = 8902;

// Real devnet address (fee payer of devnet block 529772137) — used read-only.
const DEMO_ADDR = 'AVm1wwtnLtsdJSpgz8S2SfC4JDepipEwBpLYuHgQ25Yb';

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    let path = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = join(ROOT, decodeURIComponent(path));
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});

// Local CONNECT forwarder to the VM's egress proxy (same pattern as
// scripts/screenshot.mjs — credentials from env at runtime, never in a file).
async function startForwardProxy() {
  const proxyUrl = new URL(process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '');
  const auth = 'Basic ' + Buffer.from(
    `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`,
  ).toString('base64');
  const fwd = createServer();
  fwd.on('connect', (req, clientSocket, head) => {
    const upstream = net.connect(Number(proxyUrl.port) || 80, proxyUrl.hostname, () => {
      upstream.write(`CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\nProxy-Authorization: ${auth}\r\nProxy-Connection: keep-alive\r\n\r\n`);
    });
    let done = false;
    upstream.on('data', (chunk) => {
      if (done) return;
      const headStr = chunk.toString('utf8');
      if (!headStr.startsWith('HTTP/1.1 200') && !headStr.startsWith('HTTP/1.0 200')) {
        clientSocket.end();
        upstream.end();
        return;
      }
      done = true;
      const idx = chunk.indexOf('\r\n\r\n');
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (idx >= 0 && chunk.length > idx + 4) upstream.unshift(chunk.subarray(idx + 4));
      if (head && head.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.on('error', () => clientSocket.end());
    clientSocket.on('error', () => upstream.end());
  });
  await new Promise((resolve) => fwd.listen(0, '127.0.0.1', resolve));
  return fwd;
}

await mkdir(OUT, { recursive: true });
await new Promise((resolve) => server.listen(PORT, resolve));
const fwd = await startForwardProxy();
const fwdPort = fwd.address().port;

const errors = [];
const badResponses = [];
const browser = await chromium.launch({
  proxy: { server: `http://127.0.0.1:${fwdPort}`, bypass: 'localhost,127.0.0.1' },
});
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    ignoreHTTPSErrors: true,
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => {
    if (r.status() >= 400) badResponses.push({ url: r.url(), status: r.status() });
  });

  // Catat apakah beforeinstallprompt pernah muncul (jujur — biasanya tidak di headless).
  await page.addInitScript(() => {
    window.__bipFired = false;
    window.addEventListener('beforeinstallprompt', () => { window.__bipFired = true; });
  });

  await page.goto(`http://localhost:${PORT}/?alamat=${DEMO_ADDR}`, { waitUntil: 'networkidle' });
  await page.waitForFunction(
    () => document.getElementById('bal-sol').textContent.includes('SOL'),
    { timeout: 30000 },
  );

  // 1 — manifest terambil dan valid
  const manifest = await page.evaluate(async () => {
    const res = await fetch('manifest.webmanifest');
    if (!res.ok) throw new Error(`manifest HTTP ${res.status}`);
    return res.json();
  });
  if (manifest.name !== 'Konekta' || manifest.short_name !== 'Konekta') {
    throw new Error(`manifest name tidak sesuai: ${manifest.name} / ${manifest.short_name}`);
  }
  if (manifest.display !== 'standalone' || manifest.theme_color !== '#101c2e') {
    throw new Error(`manifest display/theme tidak sesuai: ${manifest.display} / ${manifest.theme_color}`);
  }
  if (!Array.isArray(manifest.icons) || manifest.icons.length < 3) {
    throw new Error('manifest harus punya minimal 3 ikon');
  }
  console.log(`manifest ok: name="${manifest.name}", display=${manifest.display}, icons=${manifest.icons.length}`);

  // 2 — service worker terdaftar dan aktif
  await page.waitForFunction(
    async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return !!reg && !!reg.active;
    },
    { timeout: 30000 },
  );
  const swState = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return { scope: reg.scope, state: reg.active.state, scriptURL: reg.active.scriptURL };
  });
  console.log(`service worker ok: state=${swState.state}, scope=${swState.scope}`);

  // 3 — tombol install tersembunyi bila prompt tidak muncul (jujur, bukan gagal)
  const bipFired = await page.evaluate(() => window.__bipFired);
  const installVisible = await page.evaluate(() => !document.getElementById('btn-install').hidden);
  console.log(`beforeinstallprompt fired: ${bipFired}; tombol Install terlihat: ${installVisible}`);
  if (bipFired && !installVisible) throw new Error('prompt muncul tapi tombol Install tidak tampil');
  if (!bipFired && installVisible) throw new Error('tombol Install tampil padahal prompt tidak muncul');

  // 4 — screenshot tab Saldo (home)
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(OUT, '7-pwa.png') });
  console.log('screenshot ok: 7-pwa.png');
} finally {
  await browser.close();
  server.close();
  fwd.close();
}

if (errors.length) {
  console.error('ERRORS:');
  for (const e of errors) console.error(' -', e);
  process.exit(1);
}
const fatalResponses = badResponses.filter(
  (r) => !((r.status === 429 && r.url.includes('api.devnet.solana.com'))
    || (r.status === 429 && r.url.includes('api.coingecko.com'))),
);
if (fatalResponses.length) {
  console.error('FAILED RESPONSES:');
  for (const r of fatalResponses) console.error(' -', r.status, r.url);
  process.exit(1);
}
const rpc429 = badResponses.filter((r) => r.status === 429).length;
console.log(`pwa check ok: 0 page errors${rpc429 ? ` (${rpc429} respons 429 dari RPC devnet / CoinGecko, di-retry dan pulih)` : ''}`);
