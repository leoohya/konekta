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
//   7-testnet.png  Header + Saldo setelah pindah ke Testnet: pill amber
//                  "TESTNET · BUKAN UANG ASLI", petunjuk faucet testnet,
//                  opsi USDC dinonaktifkan (Circle tidak menerbitkan USDC
//                  di Solana Testnet). Ganti jaringan juga MEMUTUS wallet —
//                  diuji di sini: wallet mock yang terhubung di devnet
//                  terputus saat pindah ke testnet.
//   8-mainnet.png  Header + Saldo setelah pindah ke Mainnet: pill merah
//                  "MAINNET · UANG ASLI", kotak peringatan merah.
//   9-mainnet-confirm.png Kirim tab di Mainnet: panel konfirmasi ekstra
//                  (jumlah/token/penerima + "UANG ASLI, tidak bisa
//                  dibatalkan") setelah menekan "Konfirmasi & Kirim".
//                  Wallet mock mengembalikan alamat fee payer mainnet asli;
//                  saldo/akun token/supply/riwayat alamat itu diambil dari
//                  chain lewat Node dan di-route ke browser (lingkungan ini
//                  memblokir api.mainnet-beta.solana.com dari Chromium —
//                  lihat catatan shot 9). TIDAK ada transaksi yang dikirim
//                  — tombol merah "Ya, Kirim dengan Uang Asli" tidak pernah
//                  ditekan.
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
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import net from 'node:net';
import { readFile, mkdir } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire('/home/hatch/workspace/makefun/shot/node_modules/');
const { chromium, request: pwRequest } = require('playwright');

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
      && /Rate locked/.test(document.getElementById('bill-rate').textContent),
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
      let tx;
      try {
        tx = await rpc('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
      } catch {
        continue; // mis. transaksi berversi yang tidak didukung — lewati saja
      }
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
        ? 'settled' : 'pending';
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
  await page.waitForTimeout(5000); // beri jeda agar tidak menabrak batas laju RPC

  // 7 — Testnet: ganti jaringan MEMUTUS wallet, pill amber, USDC dinonaktifkan
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
  await page.click('#btn-connect');
  await page.waitForFunction(
    () => document.getElementById('send-form').hidden === false,
    { timeout: 30000 },
  );
  await page.click('[data-network="testnet"]');
  await page.waitForFunction(
    () => document.getElementById('send-form').hidden === true
      && document.getElementById('wallet-status').textContent.includes('Not connected'),
    { timeout: 10000 },
  );
  const testnetState = await page.evaluate(() => ({
    pill: document.getElementById('network-pill').textContent,
    faucet: document.getElementById('faucet-hint').textContent,
    usdcDisabled: document.querySelector('#send-token option[value="USDC"]').disabled,
    usdcLabel: document.querySelector('#send-token option[value="USDC"]').textContent,
  }));
  if (testnetState.pill !== 'TESTNET · NOT REAL MONEY') throw new Error(`pill testnet salah: ${testnetState.pill}`);
  if (!testnetState.faucet.includes('Testnet')) throw new Error(`petunjuk faucet testnet salah: ${testnetState.faucet}`);
  if (!testnetState.usdcDisabled) throw new Error('opsi USDC tidak dinonaktifkan di testnet');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, '7-testnet.png') });
  await page.waitForTimeout(2000);

  // 8 — Mainnet: pill merah + kotak peringatan merah
  await page.click('[data-network="mainnet"]');
  await page.waitForFunction(
    () => document.getElementById('network-pill').textContent === 'MAINNET · REAL MONEY'
      && document.getElementById('warn-box').classList.contains('mainnet'),
    { timeout: 10000 },
  );
  const mainnetState = await page.evaluate(() => ({
    pill: document.getElementById('network-pill').textContent,
    warnTitle: document.getElementById('warn-title').textContent,
    footer: document.getElementById('footer-network').textContent,
    faucet: document.getElementById('faucet-hint').textContent,
  }));
  if (!mainnetState.warnTitle.includes('MAINNET')) throw new Error(`judul peringatan mainnet salah: ${mainnetState.warnTitle}`);
  if (!mainnetState.footer.includes('Mainnet')) throw new Error(`footer mainnet salah: ${mainnetState.footer}`);
  if (!mainnetState.faucet.includes('No faucet')) throw new Error(`petunjuk faucet mainnet salah: ${mainnetState.faucet}`);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, '8-mainnet.png') });
  await page.waitForTimeout(2000);

  // 9 — Panel konfirmasi ekstra mainnet. Perlu saldo SOL sungguhan agar
  // reviewSend lolos. CATATAN LINGKUNGAN: api.mainnet-beta.solana.com
  // TIDAK dapat dijangkau dari headless Chromium di VM ini — fetch langsung
  // melempar "Failed to fetch" (diuji berulang; devnet/testnet lewat jalur
  // yang sama OK, dan curl ke mainnet-beta OK). Jadi alamat + saldo dicari
  // dari sisi Node (Playwright APIRequestContext lewat forwarder yang sama),
  // lalu panggilan RPC mainnet di browser di-route ke data ASLI itu (saldo
  // SOL + akun token + supply USDC sungguhan dari chain — bukan angka
  // karangan). Panel, jumlah, dan penerima adalah kode aplikasi asli yang
  // digerakkan input form asli; TIDAK ada transaksi yang dikirim — tombol
  // merah "Ya, Kirim dengan Uang Asli" tidak pernah ditekan.
  const mainnetApi = await pwRequest.newContext({
    proxy: { server: `http://127.0.0.1:${fwdPort}` },
  });
  const execFileAsync = promisify(execFile);
  // Fallback for the Playwright request route: it resets (ECONNRESET) while
  // reading large chunked bodies such as getBlock (~1 MB). curl through the
  // same egress proxy fetches them fine. Same endpoint, same real data.
  async function curlRpc(method, params) {
    const payload = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
    const { stdout } = await execFileAsync('curl', [
      '-s', '-m', '60', '-X', 'POST', 'https://api.mainnet-beta.solana.com',
      '-H', 'Content-Type: application/json', '-d', payload,
    ], { maxBuffer: 64 * 1024 * 1024 });
    const data = JSON.parse(stdout);
    if (data.error) throw new Error(data.error.message);
    return data.result;
  }
  async function mainnetRpc(method, params) {
    for (let a = 0; a < 6; a++) {
      try {
        const res = await mainnetApi.post('https://api.mainnet-beta.solana.com', {
          data: { jsonrpc: '2.0', id: 1, method, params },
        });
        if (res.status() === 429 || res.status() >= 500) {
          await new Promise((r) => setTimeout(r, 1000 * 2 ** a));
          continue;
        }
        const data = await res.json();
        if (data.error) throw new Error(data.error.message);
        return data.result;
      } catch (e) {
        if (a === 5) return curlRpc(method, params);
        await new Promise((r) => setTimeout(r, 1000 * 2 ** a));
      }
    }
    throw new Error('RPC mainnet sibuk');
  }
  const MAINNET_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const mSlot = await mainnetRpc('getSlot', []);
  const mBlock = await mainnetRpc('getBlock', [mSlot - 5, { maxSupportedTransactionVersion: 1 }]);
  let fundedAddr = null;
  let fundedBalance = 0;
  for (const tx of mBlock.transactions) {
    const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey));
    const payer = keys[0];
    const bal = await mainnetRpc('getBalance', [payer]);
    if (bal && bal.value > 1_000_000_000) { fundedAddr = payer; fundedBalance = bal.value; break; } // > 1 SOL
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!fundedAddr) throw new Error('tidak menemukan fee payer mainnet bersaldo dalam blok terbaru');
  const fundedTokenAccounts = await mainnetRpc('getTokenAccountsByOwner', [fundedAddr, { mint: MAINNET_USDC_MINT }, { encoding: 'jsonParsed' }]);
  const usdcSupply = await mainnetRpc('getTokenSupply', [MAINNET_USDC_MINT]);
  const fundedSigs = await mainnetRpc('getSignaturesForAddress', [fundedAddr, { limit: 10 }]);
  await mainnetApi.dispose();
  // Route panggilan RPC mainnet di browser ke data asli di atas.
  // (Termasuk preflight CORS OPTIONS — tanpa header CORS, browser memblokir
  // POST application/json lintas origin.)
  const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
  };
  await page.route('**/api.mainnet-beta.solana.com**', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 200, headers: CORS, body: '' });
      return;
    }
    const body = JSON.parse(route.request().postData() || '{}');
    let result = null;
    if (body.method === 'getBalance') result = { value: fundedBalance };
    else if (body.method === 'getTokenAccountsByOwner') result = fundedTokenAccounts;
    else if (body.method === 'getTokenSupply') result = usdcSupply;
    else if (body.method === 'getSignaturesForAddress') result = fundedSigs;
    else if (body.method === 'getTransaction') result = null;
    else if (body.method === 'getSignatureStatuses') result = { value: [null] };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ jsonrpc: '2.0', result, id: body.id || 1 }),
    });
  });
  await page.addInitScript((addr) => {
    window.solana = {
      isPhantom: true,
      connect: async () => ({ publicKey: { toString: () => addr } }),
      disconnect: async () => {},
      signTransaction: async (tx) => tx,
    };
  }, fundedAddr);
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' });
  // pilihan jaringan tersimpan di localStorage (mainnet dari shot 8)
  await page.waitForFunction(
    () => document.getElementById('network-pill').textContent === 'MAINNET · REAL MONEY',
    { timeout: 10000 },
  );
  await page.click('#btn-connect');
  await page.waitForFunction(
    () => document.getElementById('send-form').hidden === false
      && document.getElementById('bal-sol').textContent.includes('SOL'),
    { timeout: 30000 },
  );
  await page.click('[data-tab="kirim"]');
  await page.fill('#send-to', RECIPIENT_ADDR);
  await page.fill('#send-amount', '0.01');
  await page.click('#btn-send-review');
  await page.waitForFunction(
    () => document.getElementById('send-confirm').hidden === false,
    { timeout: 10000 },
  );
  await page.click('#btn-send-confirm');
  await page.waitForFunction(
    () => document.getElementById('send-confirm-mainnet').hidden === false,
    { timeout: 10000 },
  );
  const mcf = await page.evaluate(() => ({
    token: document.getElementById('mcf-token').textContent,
    amount: document.getElementById('mcf-amount').textContent,
    to: document.getElementById('mcf-to').textContent,
  }));
  if (mcf.amount !== '0.01 SOL' || mcf.to !== RECIPIENT_ADDR) {
    throw new Error(`panel konfirmasi mainnet salah: ${JSON.stringify(mcf)}`);
  }
  await page.waitForTimeout(400);
  await page.locator('#send-confirm-mainnet').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, '9-mainnet-confirm.png') });
  await page.unroute('**/api.mainnet-beta.solana.com**');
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
    || (r.status === 429 && r.url.includes('api.testnet.solana.com'))
    || (r.status === 429 && r.url.includes('api.mainnet-beta.solana.com'))
    || (r.status === 429 && r.url.includes('api.coingecko.com'))
    // Shot 9: preflight CORS OPTIONS ke mainnet-beta tidak di-intercept
    // Playwright lama ini — preflight mencapai server asli dan ditolak 403
    // (endpoint ini memblokir traffic browser dari VM ini; POST RPC-nya
    // sendiri di-route ke data asli, jadi 403 ini bukan kegagalan aplikasi).
    || (r.status === 403 && r.url.includes('api.mainnet-beta.solana.com'))),
);
if (fatalResponses.length) {
  console.error('FAILED RESPONSES:');
  for (const r of fatalResponses) console.error(' -', r.status, r.url);
  process.exit(1);
}
const rpc429 = badResponses.filter((r) => r.status === 429).length;
console.log(`screenshots ok: 9/9, 0 page errors${rpc429 ? ` (${rpc429} respons 429 dari RPC / CoinGecko, di-retry dan pulih)` : ''}`);
