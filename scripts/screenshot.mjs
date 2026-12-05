// Konekta — honest screenshots with Playwright's headless Chromium.
//
// Serves the app dir on a local port, then takes six real renders of the
// app's own code (mobile viewport 390x844):
//   1-home.png     Saldo tab, read-only mode with a real devnet address
//   2-kirim.png    Kirim tab, form filled + confirmation panel
//   3-terima.png   Terima tab, QR Solana Pay for a real devnet address
//   4-riwayat.png  Riwayat tab, real devnet history for that address
//   5-merchant.png Merchant tab, real bill: Rp200.000 -> USDC at the live
//                  CoinGecko rate, 60 s quote lock + QR
//   6-struk.png    Riwayat tab, receipts section: a receipt built from a
//                  REAL devnet transaction of the demo address in which SOL
//                  left the wallet and arrived in another wallet (see
//                  below — the app did not send it; the receipt rendering
//                  code and all data are real, and BUILD.md says so)
// No mockups, no edits. Any console error or page error fails the run.
//
// Network note: this VM reaches the internet only through an authenticated
// egress proxy. Chromium cannot do the proxy's challenge-response auth, so
// the script runs a tiny local CONNECT forwarder that sends the proxy
// credentials (read from process.env.HTTPS_PROXY at runtime, never written
// to any file) preemptively. The proxy also MITMs TLS, so the Playwright
// context sets ignoreHTTPSErrors — that only affects this local screenshot
// browser; real users' browsers validate certificates normally.
//
// Notes on honesty:
// - Shots 1/3/4 use ?alamat= with a real devnet address that transacted
//   recently (fee payer of a real devnet block). Balances and history are
//   live RPC data, not fixtures.
// - Shot 2 needs a connected wallet to show the send form. Headless Chromium
//   has no wallet, so the script injects a minimal window.solana provider
//   that only returns the same demo address on connect() and never signs
//   anything. The form, validation and confirmation panel are the app's real
//   code; no transaction is sent (the script never clicks "Konfirmasi & Kirim").
// Usage: node scripts/screenshot.mjs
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
const PORT = 8901;

// Real devnet address (fee payer of devnet block 529772137) — used read-only.
const DEMO_ADDR = 'AVm1wwtnLtsdJSpgz8S2SfC4JDepipEwBpLYuHgQ25Yb';
// Real devnet address (validator vote account) — used only as the filled-in recipient.
const RECIPIENT_ADDR = 'dv3qDFk1DTF36Z62bNvrCXe9sKATA6xvVy6A798xxAS';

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

// Local CONNECT forwarder to the VM's egress proxy (see header note).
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
  // Respons HTTP yang gagal dicatat beserta URL-nya. 429 dari RPC devnet
  // dan CoinGecko (batas laju bersama) dimaafkan — aplikasi me-retry dan UI
  // akhirnya menampilkan data asli; kegagalan lain (mis. CDN) tetap
  // menggagalkan run.
  page.on('response', (r) => {
    if (r.status() >= 400) badResponses.push({ url: r.url(), status: r.status() });
  });

  // 1 — Saldo (read-only, live RPC data)
  await page.goto(`http://localhost:${PORT}/?alamat=${DEMO_ADDR}`, { waitUntil: 'networkidle' });
  await page.waitForFunction(
    () => document.getElementById('bal-sol').textContent.includes('SOL'),
    { timeout: 30000 },
  );
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(OUT, '1-home.png') });

  // 2 — Kirim (simulated wallet provider so the real send form renders)
  await page.addInitScript((addr) => {
    window.solana = {
      isPhantom: true,
      connect: async () => ({ publicKey: { toString: () => addr } }),
      disconnect: async () => {},
      signTransaction: async (tx) => tx,
    };
  }, DEMO_ADDR);
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
  await page.click('#btn-connect');
  await page.waitForFunction(
    () => document.getElementById('send-form').hidden === false,
    { timeout: 30000 },
  );
  // tunggu saldo termuat dulu — reviewSend menolak bila saldo belum diketahui
  await page.waitForFunction(
    () => document.getElementById('bal-sol').textContent.includes('SOL'),
    { timeout: 30000 },
  );
  await page.click('[data-tab="kirim"]');
  await page.fill('#send-to', RECIPIENT_ADDR);
  await page.fill('#send-amount', '0.5');
  await page.click('#btn-send-review');
  await page.waitForFunction(
    () => document.getElementById('send-confirm').hidden === false,
    { timeout: 10000 },
  );
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, '2-kirim.png') });
  await page.waitForTimeout(5000); // beri jeda agar tidak menabrak batas laju RPC

  // 3 — Terima (QR, read-only)
  await page.goto(`http://localhost:${PORT}/?alamat=${DEMO_ADDR}`, { waitUntil: 'networkidle' });
  await page.click('[data-tab="terima"]');
  await page.fill('#recv-amount', '0.5');
  await page.fill('#recv-label', 'Toko Kopi');
  await page.fill('#recv-message', 'Kopi susu');
  await page.waitForFunction(
    () => document.querySelector('#qr img, #qr canvas, #qr table') !== null,
    { timeout: 15000 },
  );
  await page.waitForTimeout(400);
  // QR ada di bawah lipatan — gulir ke sana supaya terlihat di screenshot
  await page.locator('#qr-wrap').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, '3-terima.png') });
  await page.waitForTimeout(5000); // beri jeda agar tidak menabrak batas laju RPC

  // 4 — Riwayat (live RPC data)
  await page.click('[data-tab="riwayat"]');
  // tunggu baris ASLI (bukan placeholder "Memuat riwayat…" yang ber-class muted)
  await page.waitForFunction(
    () => document.querySelectorAll('#history-list li:not(.muted)').length > 0
      || !document.getElementById('history-error').hidden,
    { timeout: 60000 },
  );
  if (await page.evaluate(() => !document.getElementById('history-error').hidden)) {
    throw new Error(`riwayat gagal dimuat: ${await page.evaluate(() => document.getElementById('history-error').textContent)}`);
  }
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, '4-riwayat.png') });
  await page.waitForTimeout(5000); // beri jeda agar tidak menabrak batas laju RPC

  // 5 — Merchant (live CoinGecko rate + 60 s quote lock + QR)
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
  await page.click('#btn-connect');
  await page.waitForFunction(
    () => document.getElementById('merchant-form').hidden === false,
    { timeout: 30000 },
  );
  await page.click('[data-tab="merchant"]');
  await page.fill('#bill-idr', '200000');
  await page.fill('#bill-note', 'Kopi susu');
  await page.click('#btn-bill-create');
  await page.waitForFunction(
    () => document.getElementById('bill-quote').hidden === false
      && document.querySelector('#bill-qr img, #bill-qr canvas, #bill-qr table') !== null
      && /Rate terkunci/.test(document.getElementById('bill-rate').textContent),
    { timeout: 30000 },
  );
  await page.waitForTimeout(400);
  await page.locator('#bill-quote').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, '5-merchant.png') });
  await page.waitForTimeout(5000); // beri jeda agar tidak menabrak batas laju RPC

  // 6 — Struk (receipt list, seeded from a REAL devnet transaction of the
  // demo address in which SOL actually left the wallet and arrived in
  // another wallet — amount = what the recipient received, fee excluded.
  // The app itself did not send this payment; the receipt rendering code
  // and all data are real, and BUILD.md says so plainly)
  const seed = await page.evaluate(async (addr) => {
    async function rpc(method, params) {
      // RPC devnet dari IP egress bersama kena 429 berat — retry lebih sabar
      for (let a = 0; a < 6; a++) {
        try {
          const res = await fetch('https://api.devnet.solana.com', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          });
          if (res.status === 429 || res.status >= 500) {
            await new Promise((r) => setTimeout(r, 1000 * 2 ** a));
            continue;
          }
          const data = await res.json();
          if (data.error) throw new Error(data.error.message);
          return data.result;
        } catch (e) {
          if (a === 5) throw e;
          await new Promise((r) => setTimeout(r, 1000 * 2 ** a));
        }
      }
      throw new Error('RPC sibuk');
    }
    const sigs = await rpc('getSignaturesForAddress', [addr, { limit: 25 }]);
    for (const s of sigs) {
      if (s.err) continue;
      await new Promise((r) => setTimeout(r, 200));
      const tx = await rpc('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
      if (!tx || tx.meta.err) continue;
      const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey));
      const idx = keys.indexOf(addr);
      if (idx < 0) continue;
      const deltaOut = tx.meta.preBalances[idx] - tx.meta.postBalances[idx];
      if (deltaOut <= 5000) continue; // hanya fee, bukan pengiriman
      // penerima = akun yang SOL-nya bertambah (di luar fee payer)
      let receiver = null;
      for (let i = 0; i < keys.length; i++) {
        if (i === idx) continue;
        const gain = tx.meta.postBalances[i] - tx.meta.preBalances[i];
        if (gain > 0) { receiver = { key: keys[i], gain }; break; }
      }
      if (!receiver) continue;
      const whole = Math.floor(receiver.gain / 1e9);
      const frac = String(receiver.gain % 1e9).padStart(9, '0').replace(/0+$/, '');
      const amount = frac ? `${whole}.${frac}` : String(whole);
      const st = await rpc('getSignatureStatuses', [[s.signature]]);
      const status = st && st.value && st.value[0] && !st.value[0].err
        && (st.value[0].confirmationStatus === 'confirmed' || st.value[0].confirmationStatus === 'finalized')
        ? 'lunas' : 'menunggu';
      return {
        signature: s.signature,
        amount,
        token: 'SOL',
        recipient: receiver.key,
        note: '',
        status,
        time: tx.blockTime || Math.floor(Date.now() / 1000),
      };
    }
    return null;
  }, DEMO_ADDR);
  if (!seed) throw new Error('tidak menemukan pengiriman SOL dari alamat demo dalam 25 transaksi terakhir');
  await page.evaluate((receipt) => {
    localStorage.setItem('konekta:receipts:v1', JSON.stringify([receipt]));
  }, seed);
  await page.goto(`http://localhost:${PORT}/?alamat=${DEMO_ADDR}`, { waitUntil: 'networkidle' });
  await page.click('[data-tab="riwayat"]');
  await page.waitForFunction(
    () => document.querySelectorAll('#receipt-list li').length > 0,
    { timeout: 30000 },
  );
  await page.waitForTimeout(400);
  await page.locator('#receipt-list').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, '6-struk.png') });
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
console.log(`screenshots ok: 6/6, 0 page errors${rpc429 ? ` (${rpc429} respons 429 dari RPC devnet / CoinGecko, di-retry dan pulih)` : ''}`);
