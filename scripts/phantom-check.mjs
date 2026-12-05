// Konekta — verifikasi Phantom deep link dengan Playwright's headless Chromium.
//
// Round-trip sungguhan ke aplikasi Phantom TIDAK BISA diuji di headless
// Chromium (butuh HP fisik + aplikasi Phantom terpasang) — jadi yang
// diverifikasi di sini adalah kedua kaki alur yang bisa disimulasikan:
//   1. Kaki keluar (connect): tanpa provider ter-inject, klik "Hubungkan
//      Wallet" -> URL deep link connect ditangkap lewat hook verifikasi
//      window.__phantomNavigateStub (navigasi tidak benar-benar terjadi),
//      param diperiksa (cluster=devnet, app_url,
//      redirect_link ?phantom=connect, kunci enkripsi 32 byte), secret key
//      ephemeral tersimpan di localStorage (amplop TTL 10 menit), status
//      "Membuka aplikasi Phantom…" tampil. Screenshot 8-phantom-connect.png.
//   1b. Kaki keluar (sign): terhubung lewat kembalian connect simulasi,
//      lalu kirim 0,01 SOL lewat UI asli sampai tombol Konfirmasi — URL
//      signAndSendTransaction ditangkap hook, param diperiksa (marker
//      ?phantom=sign, nonce 24 byte, payload terenkripsi), draft tersimpan
//      di localStorage. Screenshot 10-phantom-sign.png (panel konfirmasi).
//   2. Kaki kembali (connect): respons Phantom DIENKRIPSI SUNGGUHAN dengan
//      tweetnacl (keypair dapp + keypair "Phantom" dibuat di script ini),
//      dimuat sebagai ?phantom=connect&phantom_encryption_public_key&nonce&data
//      dengan secret key dapp di-seed ke localStorage -> wallet tampil
//      terhubung, URL dibersihkan, sesi tersimpan di localStorage, secret key
//      dapp dihapus. Screenshot 9-phantom-connected.png.
//   3. Kaki kembali (sign): sesi + pengiriman tertunda di-seed ke
//      localStorage, respons { signature } dienkripsi sungguhan, dimuat
//      sebagai ?phantom=sign -> struk muncul dengan signature itu (status
//      "Menunggu" — signature palsu memang tidak ada di chain; poll 30 dtk
//      berjalan jujur sampai timeout).
//   4. Penolakan user: ?phantom=connect&errorCode=userRejected -> pesan
//      ramah, tetap terputus.
//   5. Sesi hilang: kembalian connect terenkripsi tapi tanpa secret key dapp
//      di penyimpanan mana pun -> error jelas soal sesi yang hilang.
//   6. Tab dibuang (bug HP Android 6 Des 2026): secret key dapp di-seed ke
//      localStorage, lalu sessionStorage DIKOSONGKAN (simulasi Chrome yang
//      membuang tab asal saat aplikasi Phantom dibuka) -> kembalian connect
//      tetap terdekripsi dan wallet terhubung. Inilah kasus yang gagal di
//      HP sungguhan sebelum perbaikan (sessionStorage saja).
//   7. Filter jaringan: cluster param deep link mengikuti jaringan aktif —
//      testnet -> cluster=testnet, mainnet -> cluster=mainnet-beta
//      (devnet sudah dicek di kasus 1).
//   8. 0 page error di semua kasus. Tidak ada transaksi yang dikirim.
// Usage: node scripts/phantom-check.mjs
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import net from 'node:net';
import { readFile, mkdir } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import nacl from 'tweetnacl';
import { base58Encode, base58Decode } from '../lib/pay.js';

const require = createRequire('/home/hatch/workspace/makefun/shot/node_modules/');
const { chromium } = require('playwright');

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, 'docs', 'screenshots');
const PORT = 8903;

// Real devnet address (fee payer of devnet block 529772137) — used read-only.
const DEMO_ADDR = 'AVm1wwtnLtsdJSpgz8S2SfC4JDepipEwBpLYuHgQ25Yb';
const OTHER_ADDR = 'dv3qDFk1DTF36Z62bNvrCXe9sKATA6xvVy6A798xxAS'; // vote account validator — penerima tes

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
// scripts/pwa-check.mjs — credentials from env at runtime, never in a file).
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

function fail(msg) { throw new Error(msg); }

/** Amplop penyimpanan ber-TTL — format yang sama dengan lib/phantom.js ({ v, exp }). */
function envelope(value, ttlMs, nowMs = Date.now()) {
  return JSON.stringify({ v: value, exp: nowMs + ttlMs });
}

/** Enkripsi objek JSON sebagai respons Phantom (shared secret dari dua keypair). */
function encryptResponse(payloadObj, dappKeypair, phantomKeypair) {
  const shared = nacl.box.before(phantomKeypair.publicKey, dappKeypair.secretKey);
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const boxed = nacl.box.after(new TextEncoder().encode(JSON.stringify(payloadObj)), nonce, shared);
  return {
    phantomEncryptionPublicKey: base58Encode(phantomKeypair.publicKey),
    nonceB58: base58Encode(nonce),
    dataB58: base58Encode(boxed),
    sharedSecretB58: base58Encode(shared),
  };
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

async function newPage() {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    ignoreHTTPSErrors: true,
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => {
    if (r.status() >= 400) badResponses.push({ url: r.url(), status: r.status() });
  });
  return { ctx, page };
}

try {
  // ---------------------------------------------------------- kasus 1: connect keluar
  {
    const { ctx, page } = await newPage();
    // Hook verifikasi: tangkap URL deep link tanpa meninggalkan halaman
    // (navigasi sungguhan akan membatalkan dokumen dan sessionStorage).
    await page.addInitScript(() => {
      window.__capturedPhantomUrl = null;
      window.__phantomNavigateStub = (url) => { window.__capturedPhantomUrl = url; };
    });
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    // tweetnacl CDN harus termuat (window.nacl) — kalau tidak, deep link tidak bisa jalan
    const hasNacl = await page.evaluate(() => !!window.nacl && !!window.nacl.box);
    if (!hasNacl) fail('kasus 1: window.nacl tidak ada — CDN tweetnacl gagal dimuat');
    // hint deep link tampil bila tidak ada provider ter-inject
    const hint = await page.evaluate(() => document.getElementById('wallet-hint').textContent);
    if (!hint.includes('Phantom akan terbuka')) fail(`kasus 1: hint deep link tidak tampil: "${hint}"`);
    await page.click('#btn-connect');
    await page.waitForTimeout(1200);
    const captured = await page.evaluate(() => window.__capturedPhantomUrl);
    if (!captured) fail('kasus 1: klik Hubungkan Wallet tidak membuka deep link Phantom');
    const u = new URL(captured);
    if (u.origin + u.pathname !== 'https://phantom.app/ul/v1/connect') {
      fail(`kasus 1: endpoint deep link salah: ${u.origin}${u.pathname}`);
    }
    const p = u.searchParams;
    if (p.get('cluster') !== 'devnet') fail(`kasus 1: cluster bukan devnet: ${p.get('cluster')}`);
    if (!p.get('app_url') || !p.get('app_url').startsWith(`http://localhost:${PORT}/`)) {
      fail(`kasus 1: app_url salah: ${p.get('app_url')}`);
    }
    if (!p.get('redirect_link') || !p.get('redirect_link').includes('?phantom=connect')) {
      fail(`kasus 1: redirect_link tidak bermarker ?phantom=connect: ${p.get('redirect_link')}`);
    }
    if (base58Decode(p.get('dapp_encryption_public_key')).length !== 32) {
      fail('kasus 1: dapp_encryption_public_key bukan 32 byte');
    }
    const dappSecret = await page.evaluate(() => {
      const raw = localStorage.getItem('konekta:phantom:dapp-secret');
      if (!raw) return null;
      return JSON.parse(raw);
    });
    if (!dappSecret || base58Decode(dappSecret.v).length !== 32) {
      fail('kasus 1: secret key ephemeral tidak tersimpan di localStorage');
    }
    if (typeof dappSecret.exp !== 'number' || dappSecret.exp - Date.now() > 10 * 60 * 1000
      || dappSecret.exp - Date.now() < 9 * 60 * 1000) {
      fail(`kasus 1: amplop TTL secret key salah (exp dalam ${dappSecret.exp - Date.now()} ms, harus ~10 menit)`);
    }
    const status = await page.evaluate(() => document.getElementById('phantom-status').textContent);
    if (!status.includes('Membuka aplikasi Phantom')) fail(`kasus 1: status "Membuka aplikasi Phantom" tidak tampil: "${status}"`);
    console.log('kasus 1 ok: URL connect deep link benar (cluster=devnet, marker ?phantom=connect, kunci 32 byte)');
    await page.screenshot({ path: join(OUT, '8-phantom-connect.png') });
    console.log('screenshot ok: 8-phantom-connect.png');
    await ctx.close();
  }

  // --------------------------------------- kasus 1b: sign keluar (UI kirim asli)
  // Terhubung dulu lewat kembalian connect simulasi, lalu kirim 0,01 SOL
  // lewat UI asli sampai tombol Konfirmasi — URL signAndSendTransaction
  // ditangkap hook (tidak ada transaksi yang dikirim).
  {
    const dapp = nacl.box.keyPair();
    const phantom = nacl.box.keyPair();
    const resp = encryptResponse({ public_key: DEMO_ADDR, session: 'test-session-xyz' }, dapp, phantom);
    const { ctx, page } = await newPage();
    await page.addInitScript((secretB58) => {
      localStorage.setItem('konekta:phantom:dapp-secret', JSON.stringify({
        v: secretB58, exp: Date.now() + 10 * 60 * 1000,
      }));
    }, base58Encode(dapp.secretKey));
    const returnUrl = `http://localhost:${PORT}/?phantom=connect`
      + `&phantom_encryption_public_key=${encodeURIComponent(resp.phantomEncryptionPublicKey)}`
      + `&nonce=${encodeURIComponent(resp.nonceB58)}`
      + `&data=${encodeURIComponent(resp.dataB58)}`;
    await page.goto(returnUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => document.getElementById('bal-sol').textContent.includes('SOL'),
      undefined,
      { timeout: 60000 },
    );
    // Hint deep link baru ditulis SETELAH enterAddress selesai (riwayat
    // selesai dimuat) — tunggu itu juga sebelum screenshot, supaya tidak
    // memotret keadaan di tengah jalan.
    await page.waitForFunction(
      () => document.getElementById('wallet-hint').textContent.includes('deep link'),
      undefined,
      { timeout: 60000 },
    );
    // Pasang hook penangkap navigasi SETELAH kembalian connect diproses.
    await page.evaluate(() => {
      window.__capturedPhantomUrl = null;
      window.__phantomNavigateStub = (url) => { window.__capturedPhantomUrl = url; };
    });
    // Pindah ke tab Kirim dulu — form kirim ada di tab itu (tabpane lain display:none).
    await page.click('.tab[data-tab="kirim"]');
    await page.selectOption('#send-token', 'SOL');
    await page.fill('#send-to', OTHER_ADDR);
    await page.fill('#send-amount', '0.01');
    await page.click('#btn-send-review');
    await page.waitForFunction(() => !document.getElementById('send-confirm').hidden, undefined, { timeout: 15000 });
    const cfAmount = await page.evaluate(() => document.getElementById('cf-amount').textContent);
    if (!cfAmount.includes('0.01 SOL')) fail(`kasus 1b: panel konfirmasi salah: "${cfAmount}"`);
    await page.screenshot({ path: join(OUT, '10-phantom-sign.png') });
    await page.click('#btn-send-confirm');
    await page.waitForTimeout(2500);
    const captured = await page.evaluate(() => window.__capturedPhantomUrl);
    if (!captured) fail('kasus 1b: Konfirmasi & Kirim tidak membuka deep link sign');
    const u = new URL(captured);
    if (u.origin + u.pathname !== 'https://phantom.app/ul/v1/signAndSendTransaction') {
      fail(`kasus 1b: endpoint deep link salah: ${u.origin}${u.pathname}`);
    }
    const p = u.searchParams;
    if (!p.get('redirect_link') || !p.get('redirect_link').includes('?phantom=sign')) {
      fail(`kasus 1b: redirect_link tidak bermarker ?phantom=sign: ${p.get('redirect_link')}`);
    }
    if (base58Decode(p.get('nonce')).length !== 24) fail('kasus 1b: nonce bukan 24 byte');
    if (!p.get('payload')) fail('kasus 1b: payload terenkripsi tidak ada');
    if (p.get('dapp_encryption_public_key') !== resp.phantomEncryptionPublicKey) {
      fail('kasus 1b: dapp_encryption_public_key bukan kunci Phantom dari sesi');
    }
    const pending = await page.evaluate(() => {
      const raw = localStorage.getItem('konekta:phantom:pending-send');
      return raw ? JSON.parse(JSON.parse(raw).v) : null;
    });
    if (!pending || pending.to !== OTHER_ADDR || pending.amountStr !== '0.01' || pending.token !== 'SOL') {
      fail(`kasus 1b: pending-send tidak tersimpan dengan benar: ${JSON.stringify(pending)}`);
    }
    const status = await page.evaluate(() => document.getElementById('phantom-status').textContent);
    if (!status.includes('Membuka aplikasi Phantom')) fail(`kasus 1b: status Phantom tidak tampil: "${status}"`);
    console.log('kasus 1b ok: URL signAndSendTransaction benar (marker ?phantom=sign, payload terenkripsi, draft tersimpan)');
    console.log('screenshot ok: 10-phantom-sign.png');
    await ctx.close();
  }

  // ------------------------------------------------- kasus 2: kembalian connect
  {
    const dapp = nacl.box.keyPair();
    const phantom = nacl.box.keyPair();
    const resp = encryptResponse({ public_key: DEMO_ADDR, session: 'test-session-xyz' }, dapp, phantom);
    const { ctx, page } = await newPage();
    await page.addInitScript((secretB58) => {
      localStorage.setItem('konekta:phantom:dapp-secret', JSON.stringify({
        v: secretB58, exp: Date.now() + 10 * 60 * 1000,
      }));
    }, base58Encode(dapp.secretKey));
    const returnUrl = `http://localhost:${PORT}/?phantom=connect`
      + `&phantom_encryption_public_key=${encodeURIComponent(resp.phantomEncryptionPublicKey)}`
      + `&nonce=${encodeURIComponent(resp.nonceB58)}`
      + `&data=${encodeURIComponent(resp.dataB58)}`;
    await page.goto(returnUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => document.getElementById('bal-sol').textContent.includes('SOL'),
      undefined,
      { timeout: 60000 },
    );
    // Hint deep link baru ditulis SETELAH enterAddress selesai (riwayat
    // selesai dimuat) — tunggu itu juga sebelum screenshot.
    await page.waitForFunction(
      () => document.getElementById('wallet-hint').textContent.includes('deep link'),
      undefined,
      { timeout: 60000 },
    );
    const status = await page.evaluate(() => document.getElementById('wallet-status').textContent);
    if (!status.includes('Terhubung (Phantom (deep link))')) {
      fail(`kasus 2: status wallet bukan deep link: "${status}"`);
    }
    if (!status.includes('AVm1ww')) fail(`kasus 2: alamat demo tidak tampil di status: "${status}"`);
    const sendVisible = await page.evaluate(() => !document.getElementById('send-form').hidden);
    if (!sendVisible) fail('kasus 2: form Kirim tidak tampil setelah connect');
    if (await page.evaluate(() => window.location.search) !== '') {
      fail('kasus 2: query param Phantom tidak dibersihkan dari URL');
    }
    // Sesi tersimpan di localStorage sebagai amplop TTL — buka amplopnya.
    const stored = await page.evaluate(() => {
      const read = (k) => {
        const raw = localStorage.getItem(k);
        return raw ? JSON.parse(raw).v : null;
      };
      return {
        session: read('konekta:phantom:session'),
        shared: read('konekta:phantom:shared-secret'),
        pubkey: read('konekta:phantom:public-key'),
        dappSecret: localStorage.getItem('konekta:phantom:dapp-secret'),
      };
    });
    if (stored.session !== 'test-session-xyz') fail('kasus 2: session tidak tersimpan');
    if (stored.shared !== resp.sharedSecretB58) fail('kasus 2: shared secret tersimpan tidak cocok');
    if (stored.pubkey !== DEMO_ADDR) fail('kasus 2: public key tidak tersimpan');
    if (stored.dappSecret !== null) fail('kasus 2: secret key dapp seharusnya dihapus setelah connect');
    console.log('kasus 2 ok: kembalian connect terdekripsi, wallet terhubung (deep link), URL dibersihkan');
    await page.screenshot({ path: join(OUT, '9-phantom-connected.png') });
    console.log('screenshot ok: 9-phantom-connected.png');
    await ctx.close();
  }

  // ---------------------------------------------------- kasus 3: kembalian sign
  {
    const dapp = nacl.box.keyPair();
    const phantom = nacl.box.keyPair();
    const resp = encryptResponse({ signature: 'FAKEsig11111111111111111111111111111111111111111111111111111111111111' }, dapp, phantom);
    const { ctx, page } = await newPage();
    const pending = {
      token: 'SOL', to: OTHER_ADDR, amountStr: '0.01', amountUnits: '10000000',
      decimals: 9, note: 'Test deep link', time: Date.now(),
    };
    await page.addInitScript((seed) => {
      const env = (v, ttlMs) => JSON.stringify({ v, exp: Date.now() + ttlMs });
      localStorage.setItem('konekta:phantom:public-key', env(seed.publicKey, 24 * 60 * 60 * 1000));
      localStorage.setItem('konekta:phantom:session', env(seed.session, 24 * 60 * 60 * 1000));
      localStorage.setItem('konekta:phantom:phantom-pubkey', env(seed.phantomPublicKey, 24 * 60 * 60 * 1000));
      localStorage.setItem('konekta:phantom:shared-secret', env(seed.sharedSecretB58, 24 * 60 * 60 * 1000));
      localStorage.setItem('konekta:phantom:pending-send', env(JSON.stringify(seed.pending), 15 * 60 * 1000));
    }, {
      publicKey: DEMO_ADDR, session: 'test-session-xyz',
      phantomPublicKey: resp.phantomEncryptionPublicKey,
      sharedSecretB58: resp.sharedSecretB58, pending,
    });
    const returnUrl = `http://localhost:${PORT}/?phantom=sign`
      + `&phantom_encryption_public_key=${encodeURIComponent(resp.phantomEncryptionPublicKey)}`
      + `&nonce=${encodeURIComponent(resp.nonceB58)}`
      + `&data=${encodeURIComponent(resp.dataB58)}`;
    await page.goto(returnUrl, { waitUntil: 'domcontentloaded' });
    // Struk muncul setelah poll konfirmasi ~30 dtk (signature palsu tidak ada di chain -> Menunggu).
    // Teks status memakai huruf kecil: "Terkirim — menunggu konfirmasi on-chain".
    await page.waitForFunction(
      () => document.getElementById('receipt-status').textContent.includes('menunggu'),
      undefined,
      { timeout: 90000 },
    );
    const resultText = await page.evaluate(() => document.getElementById('send-result-text').textContent);
    // Signature ditampilkan terpotong (shortAddress 8+8): "FAKEsig1…11111111".
    if (!resultText.includes('FAKEsig1')) fail(`kasus 3: signature tidak tampil di hasil kirim: "${resultText}"`);
    const receiptStatus = await page.evaluate(() => document.getElementById('receipt-status').textContent);
    if (!receiptStatus.includes('menunggu')) fail(`kasus 3: status struk bukan menunggu: "${receiptStatus}"`);
    const pendingLeft = await page.evaluate(() => localStorage.getItem('konekta:phantom:pending-send'));
    if (pendingLeft !== null) fail('kasus 3: pending-send seharusnya dihapus setelah diproses');
    console.log('kasus 3 ok: kembalian sign terdekripsi, struk tampil (Menunggu — signature simulasi memang tidak ada di chain)');
    await ctx.close();
  }

  // ------------------------------------------------- kasus 4: user menolak
  {
    const { ctx, page } = await newPage();
    await page.goto(`http://localhost:${PORT}/?phantom=connect&errorCode=userRejected&errorMessage=User%20rejected%20the%20request`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const err = await page.evaluate(() => document.getElementById('wallet-error').textContent);
    if (!err.includes('Dibatalkan di Phantom')) fail(`kasus 4: pesan penolakan tidak ramah: "${err}"`);
    const status = await page.evaluate(() => document.getElementById('wallet-status').textContent);
    if (!status.includes('Belum terhubung')) fail(`kasus 4: seharusnya tetap terputus: "${status}"`);
    console.log('kasus 4 ok: penolakan user ditangani dengan pesan ramah, tetap terputus');
    await ctx.close();
  }

  // -------------------------------------------------- kasus 5: sesi hilang
  {
    const dapp = nacl.box.keyPair();
    const phantom = nacl.box.keyPair();
    const resp = encryptResponse({ public_key: DEMO_ADDR, session: 'test-session-xyz' }, dapp, phantom);
    const { ctx, page } = await newPage();
    // Sengaja TIDAK men-seed secret key dapp — seolah tab tertutup saat di Phantom.
    const returnUrl = `http://localhost:${PORT}/?phantom=connect`
      + `&phantom_encryption_public_key=${encodeURIComponent(resp.phantomEncryptionPublicKey)}`
      + `&nonce=${encodeURIComponent(resp.nonceB58)}`
      + `&data=${encodeURIComponent(resp.dataB58)}`;
    await page.goto(returnUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const err = await page.evaluate(() => document.getElementById('wallet-error').textContent);
    if (!err.includes('Sesi koneksi tidak ditemukan')) fail(`kasus 5: error sesi hilang tidak jelas: "${err}"`);
    const status = await page.evaluate(() => document.getElementById('wallet-status').textContent);
    if (!status.includes('Belum terhubung')) fail(`kasus 5: seharusnya tetap terputus: "${status}"`);
    console.log('kasus 5 ok: kembalian tanpa secret key dapp ditolak dengan pesan jelas');
    await ctx.close();
  }

  // --------------------------------- kasus 6: tab dibuang (bug HP Android)
  // Simulasi kegagalan di HP sungguhan 6 Des 2026: secret key dapp di-seed
  // ke localStorage (seperti yang ditulis aplikasi saat connect), lalu
  // sessionStorage DIKOSONGKAN — seolah Chrome Android membuang tab asal
  // saat aplikasi Phantom dibuka, atau redirect kembali membuka tab baru.
  // Sebelum perbaikan, kembalian connect gagal didekripsi di sini
  // ("Sesi koneksi tidak ditemukan"); setelah perbaikan, localStorage yang
  // dipakai dan wallet tetap terhubung.
  {
    const dapp = nacl.box.keyPair();
    const phantom = nacl.box.keyPair();
    const resp = encryptResponse({ public_key: DEMO_ADDR, session: 'test-session-xyz' }, dapp, phantom);
    const { ctx, page } = await newPage();
    await page.addInitScript((secretB58) => {
      localStorage.setItem('konekta:phantom:dapp-secret', JSON.stringify({
        v: secretB58, exp: Date.now() + 10 * 60 * 1000,
      }));
      // Tab asal dibuang: sessionStorage kosong. localStorage bertahan.
      sessionStorage.clear();
    }, base58Encode(dapp.secretKey));
    const returnUrl = `http://localhost:${PORT}/?phantom=connect`
      + `&phantom_encryption_public_key=${encodeURIComponent(resp.phantomEncryptionPublicKey)}`
      + `&nonce=${encodeURIComponent(resp.nonceB58)}`
      + `&data=${encodeURIComponent(resp.dataB58)}`;
    await page.goto(returnUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => document.getElementById('bal-sol').textContent.includes('SOL'),
      undefined,
      { timeout: 60000 },
    );
    await page.waitForFunction(
      () => document.getElementById('wallet-hint').textContent.includes('deep link'),
      undefined,
      { timeout: 60000 },
    );
    const status = await page.evaluate(() => document.getElementById('wallet-status').textContent);
    if (!status.includes('Terhubung (Phantom (deep link))')) {
      fail(`kasus 6: wallet tidak terhubung setelah tab dibuang: "${status}"`);
    }
    const err = await page.evaluate(() => document.getElementById('wallet-error').textContent);
    if (err.includes('Sesi koneksi tidak ditemukan')) {
      fail('kasus 6: error sesi hilang muncul padahal secret ada di localStorage');
    }
    const dappSecretLeft = await page.evaluate(() => localStorage.getItem('konekta:phantom:dapp-secret'));
    if (dappSecretLeft !== null) fail('kasus 6: secret key dapp seharusnya dihapus setelah connect');
    const sessionSaved = await page.evaluate(() => {
      const raw = localStorage.getItem('konekta:phantom:session');
      return raw ? JSON.parse(raw).v : null;
    });
    if (sessionSaved !== 'test-session-xyz') fail('kasus 6: sesi tidak tersimpan di localStorage setelah connect');
    console.log('kasus 6 ok: tab dibuang (sessionStorage kosong) tapi kembalian connect tetap terdekripsi dari localStorage, wallet terhubung');
    await ctx.close();
  }

  // ------------------------------------------- kasus 7: cluster mengikuti jaringan
  for (const [net, expectedCluster, expectedPill] of [
    ['testnet', 'testnet', 'TESTNET · BUKAN UANG ASLI'],
    ['mainnet', 'mainnet-beta', 'MAINNET · UANG ASLI'],
  ]) {
    const { ctx, page } = await newPage();
    await page.addInitScript(() => {
      window.__capturedPhantomUrl = null;
      window.__phantomNavigateStub = (url) => { window.__capturedPhantomUrl = url; };
    });
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    await page.click(`[data-network="${net}"]`);
    await page.waitForFunction(
      (pill) => document.getElementById('network-pill').textContent === pill,
      expectedPill,
      { timeout: 10000 },
    );
    await page.click('#btn-connect');
    await page.waitForTimeout(1200);
    const captured = await page.evaluate(() => window.__capturedPhantomUrl);
    if (!captured) fail(`kasus 7 (${net}): klik Hubungkan Wallet tidak membuka deep link Phantom`);
    const u = new URL(captured);
    if (u.searchParams.get('cluster') !== expectedCluster) {
      fail(`kasus 7 (${net}): cluster bukan ${expectedCluster}: ${u.searchParams.get('cluster')}`);
    }
    console.log(`kasus 7 ok: jaringan ${net} -> deep link connect cluster=${expectedCluster}`);
    await ctx.close();
  }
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
console.log(`phantom check ok: 7/7 kasus, 0 page errors${rpc429 ? ` (${rpc429} respons 429 dari RPC devnet / CoinGecko, di-retry dan pulih)` : ''}`);
