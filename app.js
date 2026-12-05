// Konekta — UI logic (static, no backend; Devnet / Testnet / Mainnet).
// Read operations use raw JSON-RPC over fetch (no library needed).
// Sending needs @solana/web3.js (CDN) to build the transaction; the user's own
// wallet (Phantom/Solflare) signs it. This app never sees or stores a key.
import {
  USDC_DECIMALS, SOL_DECIMALS, COINGECKO_PRICE_URL,
  NETWORKS, NETWORK_IDS, DEFAULT_NETWORK_ID, isValidNetworkId, getNetwork,
  isValidAddress, validateAmount, toBaseUnits, fromBaseUnits, lamportsToSol, formatSol,
  isSufficientBalance, buildSolanaPayUrl, parseBillLink, shortAddress,
  base58Decode, base58Encode,
  parseIdrAmount, formatIdrDecimal, idrToCrypto,
  quoteExpiresAt, quoteRemainingMs, isQuoteExpired, formatCountdown,
  receiptStatusFromSignatureStatus, buildReceipt,
  explorerTxUrl, explorerAddressUrl, formatTime, extractTxSummary,
} from './lib/pay.js';
import {
  PHANTOM_SESSION_KEYS, PHANTOM_PENDING_SEND_TTL_MS,
  PHANTOM_PENDING_CONNECT_TTL_MS, PHANTOM_SESSION_TTL_MS,
  writePhantomStore, readPhantomStore, removePhantomStore, clearPhantomStores,
  generateDappKeypair, deriveSharedSecret,
  encryptPhantomPayload, decryptPhantomResponse,
  buildPhantomConnectUrl, buildPhantomSignPayload, buildPhantomSignAndSendUrl,
  parsePhantomReturn,
} from './lib/phantom.js';

const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const SYSVAR_RENT_ID = 'SysvarRent111111111111111111111111111111111';
const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';
const FEE_BUFFER_LAMPORTS = 10_000n; // buffer for fee validation (real fee ~5.000 lamports)
const ATA_RENT_LAMPORTS = 2_039_280n; // rent-exempt minimum for a token account (165 bytes)

const $ = (id) => document.getElementById(id);

const state = {
  networkId: DEFAULT_NETWORK_ID, // devnet | testnet | mainnet (localStorage, default devnet)
  address: null,        // current wallet / viewed address
  connected: false,     // true when a wallet is connected (can send)
  provider: null,       // injected wallet provider
  providerName: '',
  connectionType: '',   // '' | 'injected' | 'deeplink'
  phantomSession: '',   // session token Phantom (deep link)
  phantomPublicKey: '', // encryption pubkey Phantom (deep link)
  sharedSecret: null,   // Uint8Array(32) — NaCl box shared secret, hanya di memori
  solLamports: null,    // bigint | null (null = unknown)
  usdcRaw: null,        // { amount: string (base units), uiAmountString: string } | null
  usdcDecimals: USDC_DECIMALS,
  usdcKnown: false,
  history: [],
  sendDraft: null,
  rates: null,          // { solIdr, solUsd, usdcIdr, usdcUsd, fetchedAt } | null (CoinGecko, publik, tanpa key)
  ratesError: false,
  quote: null,          // { idr, token, cryptoAmount, rate, expiresAt, url, note } | null
  quoteTimer: null,     // interval id untuk hitung mundur
  billToPay: null,      // tagihan hasil parse link (Kirim tab)
  billNote: '',         // catatan tagihan yang sedang dibayar -> masuk struk
  receipts: [],         // struk pembayaran (localStorage)
};

const RECEIPTS_KEY = 'konekta:receipts:v1';
const NETWORK_KEY = 'konekta:network:v1';
const PRICE_REFRESH_MS = 60_000;

/** Jaringan aktif (config lengkap dari lib/pay.js). */
function currentNetwork() {
  return getNetwork(state.networkId);
}

/** Baca jaringan tersimpan; apa pun yang tidak dikenal -> devnet (tidak pernah mainnet). */
function loadStoredNetwork() {
  try {
    const v = localStorage.getItem(NETWORK_KEY);
    return isValidNetworkId(v) ? v : DEFAULT_NETWORK_ID;
  } catch {
    return DEFAULT_NETWORK_ID;
  }
}

/** Perbarui seluruh UI yang bergantung pada jaringan aktif: filter header,
 *  pill jaringan, kotak peringatan, footer, petunjuk faucet, opsi token,
 *  label hero saldo, dan struk yang tampil (hanya jaringan aktif). */
function renderNetwork() {
  const net = currentNetwork();
  document.querySelectorAll('.net-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.network === net.id);
  });
  const pill = $('network-pill');
  pill.textContent = net.isMainnet ? 'MAINNET · UANG ASLI' : `${net.label.toUpperCase()} · BUKAN UANG ASLI`;
  pill.className = `network-pill pill-${net.id}`;
  const warnBox = $('warn-box');
  warnBox.classList.toggle('mainnet', net.isMainnet);
  if (net.isMainnet) {
    $('warn-title').textContent = '⚠ MAINNET — UANG ASLI.';
    $('warn-text').innerHTML = ' Semua transaksi di jaringan ini memakai <b>dana sungguhan</b> dan <b>tidak bisa dibatalkan</b>. Periksa alamat penerima dengan teliti. Aplikasi ini <b>tidak pernah</b> meminta seed phrase atau private key — jangan pernah memasukkannya di mana pun.';
  } else {
    $('warn-title').textContent = `⚠ Hanya jaringan ${net.id} (testnet).`;
    $('warn-text').innerHTML = ' Semua saldo dan transaksi di sini <b>bukan uang asli</b> dan tidak ada nilainya. Aplikasi ini <b>tidak pernah</b> meminta seed phrase atau private key — jangan pernah memasukkannya di mana pun.';
  }
  $('footer-network').innerHTML = `Jaringan: Solana ${net.label} · RPC publik <span class="mono">${net.rpc.replace('https://', '')}</span>`;
  if (net.usdcSupported) {
    $('footer-usdc').innerHTML = `USDC ${net.id} (Circle): <span class="mono">${net.usdcMint.slice(0, 6)}…${net.usdcMint.slice(-7)}</span> · 6 desimal`;
  } else {
    $('footer-usdc').textContent = 'USDC tidak tersedia di Testnet — Circle hanya menerbitkan USDC di Devnet untuk testing.';
  }
  $('faucet-hint').textContent = net.faucetHint;
  $('cf-warn').textContent = net.isMainnet
    ? 'MAINNET — uang asli. Transaksi ditandatangani di wallet kamu dan tidak bisa dibatalkan.'
    : 'TESTNET — bukan uang asli. Transaksi ditandatangani di wallet kamu.';
  $('bill-network-note').textContent = `Data by CoinGecko · Tagihan dibayar ke alamat wallet kamu (${net.id}${net.isMainnet ? ', UANG ASLI' : ', bukan uang asli'}).`;
  document.title = net.id === 'devnet' ? 'Konekta — Devnet' : `Konekta — ${net.label}`;
  const solSub = $('sol-sub');
  if (solSub) solSub.textContent = `Solana · ${net.id}`;
  const usdcSub = $('usdc-sub');
  if (usdcSub) {
    usdcSub.innerHTML = net.usdcSupported
      ? `Circle USDC · ${net.id} · <span class="mono" id="usdc-mint-short">—</span>`
      : 'USDC tidak tersedia di Testnet';
  }
  renderTokenOptions();
  renderBalances();
  renderReceipts();
}

/** Opsi USDC di semua select mengikuti jaringan: di Testnet dinonaktifkan
 *  (Circle tidak menerbitkan USDC di Solana Testnet) dan pilihannya kembali ke SOL. */
function renderTokenOptions() {
  const net = currentNetwork();
  for (const id of ['send-token', 'bill-token', 'recv-token']) {
    const sel = $(id);
    if (!sel) continue;
    const usdcOpt = sel.querySelector('option[value="USDC"]');
    if (!usdcOpt) continue;
    usdcOpt.disabled = !net.usdcSupported;
    usdcOpt.textContent = net.usdcSupported ? `USDC (${net.id})` : 'USDC (tidak tersedia di Testnet)';
    if (sel.value === 'USDC' && !net.usdcSupported) sel.value = 'SOL';
  }
}

/** Ganti jaringan. SELALU memutuskan wallet dulu: sesi Phantom terikat pada
 *  cluster jaringan lama, dan saldo/riwayat/struk jaringan lama tidak boleh
 *  tampil seolah-olah data jaringan baru. Pengguna harus connect ulang. */
function switchNetwork(id) {
  if (!isValidNetworkId(id) || id === state.networkId) return;
  disconnectWallet();
  state.networkId = id;
  try { localStorage.setItem(NETWORK_KEY, id); } catch { /* penyimpanan ditolak — abaikan */ }
  renderNetwork();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ------------------------------------------------------------ RPC (fetch) --
async function rpc(method, params = []) {
  // RPC jaringan aktif membatasi laju (429) — coba lagi dengan jeda.
  const rpcUrl = currentNetwork().rpc;
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
        lastError = new Error(`RPC sibuk (HTTP ${res.status}) — coba lagi.`);
        await sleep(attempt === 0 ? 600 : 1500);
        continue;
      }
      if (!res.ok) throw new Error(`RPC gagal (HTTP ${res.status}).`);
      const data = await res.json();
      if (data.error) throw new Error(`RPC: ${data.error.message || 'error'}`);
      return data.result;
    } catch (e) {
      lastError = e;
      if (attempt < 2) await sleep(attempt === 0 ? 600 : 1500);
    }
  }
  throw lastError;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ UI helpers ---
function show(el, visible) { el.hidden = !visible; }
function setError(el, msg) {
  if (!msg) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false; el.textContent = msg;
}
async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
  }
  if (btn) {
    // Simpan innerHTML (bukan textContent) supaya ikon SVG di dalam tombol
    // ikut kembali setelah feedback "Disalin ✓" selesai.
    const old = btn.innerHTML;
    btn.textContent = 'Disalin ✓';
    setTimeout(() => { btn.innerHTML = old; }, 1500);
  }
}

// ------------------------------------------------------------ wallet -------
function detectProvider() {
  if (window.solana && window.solana.isPhantom) return { provider: window.solana, name: 'Phantom' };
  if (window.solflare && window.solflare.isSolflare) return { provider: window.solflare, name: 'Solflare' };
  if (window.solana) return { provider: window.solana, name: 'Wallet' };
  return null;
}

function naclLib() {
  return window.nacl || null;
}

// Navigasi keluar ke aplikasi Phantom. Hook window.__phantomNavigateStub
// hanya dipakai oleh script verifikasi (scripts/phantom-check.mjs) untuk
// menangkap URL tanpa meninggalkan halaman; di pemakaian normal tidak ada.
function navigateToPhantom(url) {
  if (typeof window.__phantomNavigateStub === 'function') {
    window.__phantomNavigateStub(url);
    return;
  }
  window.location.href = url;
}

/** URL dasar aplikasi sendiri (asal + path, tanpa query) — dipakai sebagai app_url + redirect_link Phantom. */
function phantomBaseUrl() {
  return `${window.location.origin}${window.location.pathname}`;
}

function showPhantomStatus(msg) {
  const el = $('phantom-status');
  if (!msg) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false; el.textContent = msg;
}

/** Teks hint kartu Dompet: beda bila tidak ada wallet yang ter-inject di browser ini. */
function defaultWalletHint() {
  if (detectProvider()) {
    return 'Mendukung Phantom dan Solflare di browser. Transaksi ditandatangani di wallet kamu sendiri.';
  }
  return 'Tidak ada wallet terdeteksi di browser ini.';
}

async function connectWallet() {
  setError($('wallet-error'), null);
  showPhantomStatus(null);
  const found = detectProvider();
  if (found) {
    try {
      const resp = await found.provider.connect();
      const address = resp.publicKey.toString();
      state.provider = found.provider;
      state.providerName = found.name;
      state.connectionType = 'injected';
      state.connected = true;
      await enterAddress(address, true);
      $('wallet-hint').textContent = `Terhubung ke ${found.name}. Transaksi ditandatangani di wallet kamu.`;
    } catch (e) {
      setError($('wallet-error'), `Gagal menghubungkan wallet: ${friendlyWalletError(e)}`);
    }
    return;
  }
  // Tidak ada provider yang ter-inject (mis. Chrome/Safari di HP biasa) —
  // sambung lewat deep link: aplikasi Phantom dibuka untuk menyetujui koneksi.
  startPhantomDeeplinkConnect();
}

/**
 * Deep-link connect Phantom (docs Phantom: v1/connect).
 * Membuat keypair X25519 ephemeral, menyimpan secret-nya di localStorage
 * (amplop TTL 10 menit — BUKAN sessionStorage: di HP Android, tab asal
 * sering dibuang Chrome saat aplikasi Phantom dibuka, atau redirect kembali
 * membuka tab baru, sehingga sessionStorage hilang dan kembalian tidak bisa
 * didekripsi), lalu membuka https://phantom.app/ul/v1/connect. Phantom
 * kembali ke ?phantom=connect dengan data terenkripsi (ditangani
 * handlePhantomReturn).
 */
function startPhantomDeeplinkConnect() {
  const nacl = naclLib();
  if (!nacl) {
    setError($('wallet-error'), 'Pustaka enkripsi (tweetnacl) gagal dimuat — periksa koneksi internet, lalu muat ulang halaman.');
    return;
  }
  let keypair;
  try {
    keypair = generateDappKeypair(nacl);
  } catch (e) {
    setError($('wallet-error'), `Gagal membuat kunci sesi: ${e.message}`);
    return;
  }
  const stored = writePhantomStore(
    localStorage, PHANTOM_SESSION_KEYS.dappSecret,
    base58Encode(keypair.secretKey), PHANTOM_PENDING_CONNECT_TTL_MS,
  );
  if (!stored) {
    setError($('wallet-error'), 'Browser memblokir penyimpanan sesi — koneksi deep link tidak bisa dipakai. Coba buka aplikasi ini di browser dalam aplikasi Phantom.');
    return;
  }
  const base = phantomBaseUrl();
  let url;
  try {
    url = buildPhantomConnectUrl({
      appUrl: base,
      redirectLink: `${base}?phantom=connect`,
      dappEncryptionPublicKey: base58Encode(keypair.publicKey),
      cluster: currentNetwork().cluster,
    });
  } catch (e) {
    setError($('wallet-error'), `Gagal membuat link koneksi Phantom: ${e.message}`);
    return;
  }
  const btn = $('btn-connect');
  btn.disabled = true;
  btn.textContent = 'Membuka Phantom…';
  showPhantomStatus('Membuka aplikasi Phantom… setujui koneksi di sana, lalu kamu kembali ke sini.');
  // Navigasi keluar ke Phantom; halaman ini dimuat ulang saat Phantom kembali.
  navigateToPhantom(url);
}

function friendlyWalletError(e) {
  const msg = String((e && e.message) || e);
  if (/user rejected/i.test(msg) || /4001/.test(msg)) return 'Koneksi ditolak di wallet.';
  return msg;
}

// ------------------------------------------------- sesi Phantom (deep link)
// Sesi deep link disimpan di localStorage dengan TTL (bukan sessionStorage):
// Chrome Android sering membuang tab asal saat aplikasi Phantom dibuka, atau
// redirect kembali membuka tab baru — sessionStorage yang hanya hidup di
// satu tab membuat kembalian Phantom tidak bisa didekripsi ("Sesi koneksi
// tidak ditemukan"). localStorage bertahan antar tab dan muat ulang; TTL
// membatasi masa berlakunya (pending connect 10 mnt, sesi terhubung 24 jam,
// draft kirim 15 mnt). sessionStorage tetap dibaca sebagai fallback lama
// (sesi yang ditulis sebelum perbaikan ini). Isinya hanya keypair X25519
// ephemeral milik dapp + token sesi opaque Phantom — TIDAK PERNAH private
// key / seed phrase wallet.
function savePhantomSession({ publicKey, session, phantomPublicKey, sharedSecret }) {
  writePhantomStore(localStorage, PHANTOM_SESSION_KEYS.publicKey, publicKey, PHANTOM_SESSION_TTL_MS);
  writePhantomStore(localStorage, PHANTOM_SESSION_KEYS.session, session, PHANTOM_SESSION_TTL_MS);
  writePhantomStore(localStorage, PHANTOM_SESSION_KEYS.phantomPublicKey, phantomPublicKey, PHANTOM_SESSION_TTL_MS);
  writePhantomStore(localStorage, PHANTOM_SESSION_KEYS.sharedSecret, base58Encode(sharedSecret), PHANTOM_SESSION_TTL_MS);
}

/** Baca sesi Phantom tersimpan; null bila tidak lengkap / tidak valid / kedaluwarsa. */
function readPhantomSession() {
  const publicKey = readPhantomStore(localStorage, sessionStorage, PHANTOM_SESSION_KEYS.publicKey, PHANTOM_SESSION_TTL_MS);
  const session = readPhantomStore(localStorage, sessionStorage, PHANTOM_SESSION_KEYS.session, PHANTOM_SESSION_TTL_MS);
  const phantomPublicKey = readPhantomStore(localStorage, sessionStorage, PHANTOM_SESSION_KEYS.phantomPublicKey, PHANTOM_SESSION_TTL_MS);
  const sharedB58 = readPhantomStore(localStorage, sessionStorage, PHANTOM_SESSION_KEYS.sharedSecret, PHANTOM_SESSION_TTL_MS);
  if (!publicKey || !isValidAddress(publicKey) || !session
    || !phantomPublicKey || !sharedB58) return null;
  let sharedSecret;
  try {
    sharedSecret = base58Decode(sharedB58);
  } catch {
    return null;
  }
  if (sharedSecret.length !== 32) return null;
  return { publicKey, session, phantomPublicKey, sharedSecret };
}

function clearPhantomSession() {
  clearPhantomStores(localStorage, sessionStorage);
}

/** Draft pengiriman yang menunggu tanda tangan di Phantom (deep link). */
function savePendingSend(draft) {
  writePhantomStore(localStorage, PHANTOM_SESSION_KEYS.pendingSend, JSON.stringify({
    token: draft.token,
    to: draft.to,
    amountStr: draft.amountStr,
    amountUnits: draft.amountUnits.toString(),
    decimals: draft.decimals,
    note: draft.note || '',
    time: Date.now(),
  }), PHANTOM_PENDING_SEND_TTL_MS);
}

function readPendingSend() {
  const raw = readPhantomStore(localStorage, sessionStorage, PHANTOM_SESSION_KEYS.pendingSend, PHANTOM_PENDING_SEND_TTL_MS);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object' || typeof p.to !== 'string'
      || typeof p.amountStr !== 'string' || typeof p.amountUnits !== 'string'
      || (p.token !== 'SOL' && p.token !== 'USDC')
      || typeof p.time !== 'number'
      || Date.now() - p.time > PHANTOM_PENDING_SEND_TTL_MS) return null;
    return { ...p, amountUnits: BigInt(p.amountUnits) };
  } catch {
    return null;
  }
}

function clearPendingSend() {
  removePhantomStore(localStorage, sessionStorage, PHANTOM_SESSION_KEYS.pendingSend);
}

/**
 * Pulihkan sesi deep link tersimpan ke state (dipakai saat kembali dari
 * Phantom setelah tanda tangan, dan saat memuat ulang halaman — sesi kini
 * bertahan 24 jam di localStorage, bukan hanya di tab yang sama).
 * @returns {boolean} true bila sesi berhasil dipulihkan
 */
function restorePhantomSession() {
  const saved = readPhantomSession();
  if (!saved) return false;
  state.address = saved.publicKey;
  state.connected = true;
  state.connectionType = 'deeplink';
  state.provider = null;
  state.providerName = 'Phantom (deep link)';
  state.phantomSession = saved.session;
  state.phantomPublicKey = saved.phantomPublicKey;
  state.sharedSecret = saved.sharedSecret;
  return true;
}

/**
 * Tangani kembalian dari aplikasi Phantom (?phantom=connect / ?phantom=sign).
 * Dijalankan paling awal di init(), sebelum pemuatan lain. Mengembalikan true
 * bila URL memang membawa kembalian Phantom (sudah ditangani), false bila tidak.
 * Query param dibersihkan dari URL setelah diproses supaya refresh tidak
 * memproses ulang respons yang sama.
 */
async function handlePhantomReturn() {
  const parsed = parsePhantomReturn(window.location.search);
  if (!parsed.kind) return false;
  // Bersihkan query param dulu — respons tidak boleh diproses dua kali.
  const clean = new URL(window.location.href);
  clean.search = '';
  window.history.replaceState(null, '', clean.toString());
  showPhantomStatus(null);
  if (parsed.error) {
    // Phantom menolak (user menekan batal / menolak di aplikasi Phantom).
    if (parsed.kind === 'sign') clearPendingSend();
    const code = parsed.error.code || '';
    const msg = /userRejected/i.test(code) || /reject/i.test(code)
      ? 'Dibatalkan di Phantom — tidak ada yang dikirim.'
      : `Phantom menolak permintaan (${code}${parsed.error.message ? `: ${parsed.error.message}` : ''}) — tidak ada yang dikirim.`;
    setError($('wallet-error'), msg);
    return true;
  }
  if (!parsed.phantomEncryptionPublicKey || !parsed.nonce || !parsed.data) {
    setError($('wallet-error'), 'Phantom kembali tanpa data yang lengkap — coba hubungkan lagi.');
    return true;
  }
  const nacl = naclLib();
  if (!nacl) {
    setError($('wallet-error'), 'Pustaka enkripsi (tweetnacl) gagal dimuat — muat ulang halaman dan coba lagi.');
    return true;
  }
  try {
    if (parsed.kind === 'connect') {
      // Secret ephemeral dibaca dari localStorage dulu (bertahan bila tab
      // asal dibuang Chrome saat di Phantom); sessionStorage hanya fallback
      // lama. Bila sudah kedaluwarsa (>10 menit), tetap error yang ramah.
      const secretB58 = readPhantomStore(localStorage, sessionStorage, PHANTOM_SESSION_KEYS.dappSecret, PHANTOM_PENDING_CONNECT_TTL_MS);
      if (!secretB58) {
        throw new Error('Sesi koneksi tidak ditemukan — tab mungkin tertutup saat membuka Phantom. Coba hubungkan lagi.');
      }
      const dappSecret = base58Decode(secretB58);
      const sharedSecret = deriveSharedSecret(nacl, parsed.phantomEncryptionPublicKey, dappSecret);
      const data = decryptPhantomResponse(nacl, parsed.data, parsed.nonce, sharedSecret);
      if (!data || !data.public_key || !isValidAddress(data.public_key)
        || typeof data.session !== 'string' || data.session === '') {
        throw new Error('Respons koneksi Phantom tidak valid.');
      }
      // Simpan sesi; kunci rahasia ephemeral dapp tidak lagi dibutuhkan —
      // hapus dari kedua penyimpanan begitu shared secret terbentuk.
      savePhantomSession({
        publicKey: data.public_key,
        session: data.session,
        phantomPublicKey: parsed.phantomEncryptionPublicKey,
        sharedSecret,
      });
      removePhantomStore(localStorage, sessionStorage, PHANTOM_SESSION_KEYS.dappSecret);
      state.sharedSecret = sharedSecret;
      state.phantomSession = data.session;
      state.phantomPublicKey = parsed.phantomEncryptionPublicKey;
      state.connectionType = 'deeplink';
      state.connected = true;
      state.provider = null;
      state.providerName = 'Phantom (deep link)';
      await enterAddress(data.public_key, true);
      $('wallet-hint').textContent = 'Terhubung ke Phantom lewat deep link. Transaksi ditandatangani di aplikasi Phantom.';
      return true;
    }
    // kind === 'sign': Phantom mengembalikan signature transaksi.
    if (!restorePhantomSession()) {
      throw new Error('Sesi Phantom tidak ditemukan — tab mungkin tertutup saat membuka Phantom. Coba kirim lagi.');
    }
    const sharedSecret = state.sharedSecret;
    const data = decryptPhantomResponse(nacl, parsed.data, parsed.nonce, sharedSecret);
    if (!data || typeof data.signature !== 'string' || data.signature === '') {
      throw new Error('Respons tanda tangan Phantom tidak valid.');
    }
    const pending = readPendingSend();
    clearPendingSend();
    if (!pending) {
      throw new Error('Signature diterima dari Phantom, tapi tidak ada pengiriman yang menunggu — struk tidak bisa dibuat. Cek riwayat on-chain alamat kamu.');
    }
    renderWallet();
    await handleSentSignature(data.signature, pending);
    return true;
  } catch (e) {
    clearPendingSend();
    setError($('wallet-error'), e.message || 'Gagal memproses kembalian dari Phantom.');
    return true;
  }
}

function disconnectWallet() {
  try { state.provider && state.provider.disconnect && state.provider.disconnect(); } catch { /* abaikan */ }
  clearPhantomSession();
  state.provider = null; state.connected = false; state.providerName = '';
  state.connectionType = ''; state.phantomSession = ''; state.phantomPublicKey = ''; state.sharedSecret = null;
  state.address = null; state.solLamports = null; state.usdcRaw = null; state.usdcKnown = false; state.history = [];
  clearQuote();
  state.billToPay = null; state.billNote = '';
  state.sendDraft = null;
  show($('send-confirm'), false);
  show($('send-confirm-mainnet'), false);
  $('wallet-hint').textContent = defaultWalletHint();
  renderWallet(); renderBalances(); renderHistory(); renderReceive();
}

async function viewAddress() {
  const addr = $('input-address').value.trim();
  setError($('wallet-error'), null);
  if (!isValidAddress(addr)) {
    setError($('wallet-error'), 'Alamat tidak valid — harus 44 karakter base58.');
    return;
  }
  await enterAddress(addr, false);
}

async function enterAddress(address, connected) {
  state.address = address;
  state.connected = connected;
  renderWallet();
  await Promise.all([loadBalances(), loadHistory()]);
  renderReceive();
}

function renderWallet() {
  const status = $('wallet-status');
  if (state.address) {
    const mode = state.connected ? `Terhubung (${state.providerName})` : 'Mode hanya-baca';
    status.innerHTML = `${mode} · <span class="mono">${shortAddress(state.address, 6, 6)}</span> ` +
      `<a href="${explorerAddressUrl(state.address, state.networkId)}" target="_blank" rel="noopener">Explorer ↗</a>`;
  } else {
    status.textContent = 'Belum terhubung.';
  }
  show($('btn-disconnect'), !!state.address);
  $('btn-connect').textContent = state.connected ? 'Terhubung ✓' : 'Hubungkan Wallet';
  $('btn-connect').disabled = state.connected;
  show($('send-needs-wallet'), !state.connected);
  show($('send-form'), state.connected);
  show($('merchant-needs-wallet'), !state.connected);
  show($('merchant-form'), state.connected);
}

// ------------------------------------------------------------ balances -----
/** Kembalikan tampilan saldo ke keadaan kosong (dipakai saat putus wallet /
 *  ganti jaringan). Dipanggil disconnectWallet — sebelumnya fungsi ini tidak
 *  ada sehingga tombol Putuskan melempar ReferenceError dan riwayat/QR lama
 *  tidak ikut direset. */
function renderBalances() {
  if (state.address) {
    show($('balance-empty'), false);
    show($('balance-list'), true);
    return;
  }
  setError($('balance-error'), null);
  show($('balance-empty'), true);
  show($('balance-list'), false);
  $('bal-sol').textContent = '—';
  $('bal-usdc').textContent = '—';
  renderSendHint();
}

async function loadBalances() {
  const net = currentNetwork();
  setError($('balance-error'), null);
  show($('balance-empty'), false);
  show($('balance-list'), true);
  $('bal-sol').textContent = 'Memuat…';
  $('bal-usdc').textContent = net.usdcSupported ? 'Memuat…' : 'tidak tersedia di Testnet';
  try {
    // Testnet tidak punya USDC (Circle tidak menerbitkannya di sana):
    // jangan panggil getTokenAccountsByOwner/getTokenSupply untuk mint yang
    // tidak ada — cukup lewati bagian USDC.
    const [bal, tokenAccounts, supply] = await Promise.all([
      rpc('getBalance', [state.address]),
      net.usdcSupported
        ? rpc('getTokenAccountsByOwner', [state.address, { mint: net.usdcMint }, { encoding: 'jsonParsed' }])
        : Promise.resolve({ value: [] }),
      net.usdcSupported
        ? rpc('getTokenSupply', [net.usdcMint]).catch(() => null)
        : Promise.resolve(null),
    ]);
    state.solLamports = BigInt(bal.value);
    $('bal-sol').textContent = formatSol(state.solLamports);
    if (net.usdcSupported) {
      if (supply && supply.value && typeof supply.value.decimals === 'number') {
        state.usdcDecimals = supply.value.decimals;
        state.usdcKnown = true;
      } else {
        state.usdcKnown = false;
      }
      const accounts = tokenAccounts.value || [];
      let total = 0n;
      let ui = '0';
      for (const a of accounts) {
        const amt = a.account.data.parsed.info.tokenAmount;
        total += BigInt(amt.amount);
        ui = amt.uiAmountString;
      }
      state.usdcRaw = { amount: total.toString(), uiAmountString: ui };
      $('bal-usdc').textContent = state.usdcKnown ? `${ui} USDC` : 'tidak diketahui';
      const mintShort = $('usdc-mint-short');
      if (mintShort) mintShort.textContent = `${net.usdcMint.slice(0, 6)}…${net.usdcMint.slice(-7)}`;
    } else {
      state.usdcRaw = null;
      state.usdcKnown = false;
      $('bal-usdc').textContent = 'tidak tersedia di Testnet';
    }
    const link = $('addr-link');
    link.textContent = shortAddress(state.address, 8, 8);
    link.href = explorerAddressUrl(state.address, state.networkId);
    renderSendHint();
  } catch (e) {
    state.solLamports = null; state.usdcRaw = null; state.usdcKnown = false;
    $('bal-sol').textContent = 'tidak diketahui';
    $('bal-usdc').textContent = net.usdcSupported ? 'tidak diketahui' : 'tidak tersedia di Testnet';
    setError($('balance-error'), `Gagal memuat saldo: ${e.message}`);
  }
}

function renderSendHint() {
  const hint = $('send-balance-hint');
  if (state.solLamports !== null) hint.textContent = `(saldo ${formatSol(state.solLamports)})`;
}

// ------------------------------------------------------------ harga live ---
// Kurs dari endpoint PUBLIK CoinGecko — tanpa API key, tanpa akun.
// Bila gagal (offline / rate limit), tampilkan "harga tidak tersedia" —
// aplikasi TIDAK PERNAH mengarang harga.
async function fetchRates() {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(COINGECKO_PRICE_URL);
      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`CoinGecko sibuk (HTTP ${res.status}).`);
        await sleep(800 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(`CoinGecko gagal (HTTP ${res.status}).`);
      const data = await res.json();
      const sol = data && data.solana;
      const usdc = data && data['usd-coin'];
      if (!sol || typeof sol.idr !== 'number' || typeof sol.usd !== 'number'
        || !usdc || typeof usdc.idr !== 'number' || typeof usdc.usd !== 'number') {
        throw new Error('Format harga CoinGecko tidak dikenal.');
      }
      state.rates = { solIdr: sol.idr, solUsd: sol.usd, usdcIdr: usdc.idr, usdcUsd: usdc.usd, fetchedAt: Date.now() };
      state.ratesError = false;
      renderPrice();
      return true;
    } catch (e) {
      lastError = e;
      if (attempt < 2) await sleep(800 * (attempt + 1));
    }
  }
  state.ratesError = true;
  renderPrice();
  return false;
}

function renderPrice() {
  const values = $('price-values');
  const updated = $('price-updated');
  if (state.rates) {
    const idr = state.rates.solIdr.toLocaleString('id-ID');
    const usd = state.rates.solUsd.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    values.textContent = `Rp${idr} / $${usd}`;
    updated.textContent = `Diperbarui ${new Date(state.rates.fetchedAt).toLocaleTimeString('id-ID')} · Data by CoinGecko`;
    setError($('price-error'), null);
  } else {
    values.textContent = 'harga tidak tersedia';
    updated.textContent = 'Data by CoinGecko';
    if (state.ratesError) {
      setError($('price-error'), 'Gagal mengambil harga dari CoinGecko — periksa koneksi internet, lalu ketuk "↻ Harga".');
    }
  }
}

// ------------------------------------------------------------ history ------
async function loadHistory() {
  setError($('history-error'), null);
  show($('history-empty'), false);
  const list = $('history-list');
  list.innerHTML = '<li class="muted">Memuat riwayat…</li>';
  show(list, true);
  try {
    let sigs = await rpc('getSignaturesForAddress', [state.address, { limit: 10 }]);
    if (!sigs.length) {
      // Hasil kosong bisa jadi node RPC yang tertinggal — cek sekali lagi.
      await sleep(1500);
      sigs = await rpc('getSignaturesForAddress', [state.address, { limit: 10 }]);
    }
    if (!sigs.length) {
      list.innerHTML = '';
      show($('history-empty'), true);
      $('history-empty').textContent = `Belum ada transaksi untuk alamat ini di ${state.networkId}.`;
      show(list, false);
      state.history = [];
      return;
    }
    const rows = [];
    for (const s of sigs) {
      // jeda antar panggilan agar tidak menabrak batas laju RPC
      await sleep(200);
      try {
        const tx = await rpc('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
        if (tx) rows.push(extractTxSummary(tx, state.address));
        else rows.push({ signature: s.signature, time: s.blockTime, status: s.err ? 'gagal' : 'berhasil', solDeltaLamports: null, tokenDelta: null, kind: 'lainnya' });
      } catch {
        rows.push({ signature: s.signature, time: s.blockTime, status: s.err ? 'gagal' : 'berhasil', solDeltaLamports: null, tokenDelta: null, kind: 'lainnya' });
      }
    }
    state.history = rows;
    renderHistory();
  } catch (e) {
    setError($('history-error'), `Gagal memuat riwayat: ${e.message}`);
  }
}

function renderHistory() {
  const list = $('history-list');
  const empty = $('history-empty');
  if (!state.address) {
    show(empty, true);
    empty.textContent = 'Hubungkan wallet atau masukkan alamat untuk melihat riwayat.';
    show(list, false);
    return;
  }
  if (!state.history.length) {
    show(empty, true);
    empty.textContent = `Belum ada transaksi untuk alamat ini di ${state.networkId}.`;
    show(list, false);
    return;
  }
  show(empty, false);
  show(list, true);
  list.innerHTML = state.history.map((h) => {
    let amountHtml = '<span class="muted">—</span>';
    if (h.tokenDelta) {
      const sign = h.tokenDelta.direction === 'kirim' ? '−' : '+';
      const cls = h.tokenDelta.direction === 'kirim' ? 'out' : 'in';
      amountHtml = `<span class="h-amount ${cls}">${sign}${h.tokenDelta.uiAmountString} USDC</span>`;
    } else if (h.solDeltaLamports !== null && h.solDeltaLamports !== 0n) {
      const sign = h.solDeltaLamports < 0n ? '−' : '+';
      const cls = h.solDeltaLamports < 0n ? 'out' : 'in';
      const abs = h.solDeltaLamports < 0n ? -h.solDeltaLamports : h.solDeltaLamports;
      amountHtml = `<span class="h-amount ${cls}">${sign}${lamportsToSol(abs)} SOL</span>`;
    }
    const kind = h.kind === 'kirim' ? 'Kirim' : h.kind === 'terima' ? 'Terima' : 'Transaksi';
    const pill = h.status === 'berhasil'
      ? '<span class="pill ok">Berhasil</span>'
      : '<span class="pill bad">Gagal</span>';
    return `<li>
      <div class="h-top"><span><strong>${kind}</strong> ${pill}</span>${amountHtml}</div>
      <div class="h-meta"><span>${formatTime(h.time)}</span>
      <a href="${explorerTxUrl(h.signature, state.networkId)}" target="_blank" rel="noopener">${shortAddress(h.signature, 6, 6)} ↗</a></div>
    </li>`;
  }).join('');
}

// ------------------------------------------------------------ struk --------
function loadReceipts() {
  try {
    const raw = localStorage.getItem(RECEIPTS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    state.receipts = Array.isArray(arr)
      ? arr.filter((r) => r && typeof r.signature === 'string').slice(0, 20)
      : [];
  } catch {
    state.receipts = [];
  }
}

function persistReceipts() {
  try {
    localStorage.setItem(RECEIPTS_KEY, JSON.stringify(state.receipts));
  } catch {
    // penyimpanan penuh/diblokir — struk tetap tampil di layar sesi ini
  }
}

function saveReceipt(receipt) {
  state.receipts = [receipt, ...state.receipts.filter((r) => r.signature !== receipt.signature)].slice(0, 20);
  persistReceipts();
  renderReceipts();
}

function updateReceiptStatus(signature, status) {
  const r = state.receipts.find((x) => x.signature === signature);
  if (!r) return;
  r.status = status;
  persistReceipts();
  renderReceipts();
}

function renderReceipts() {
  const list = $('receipt-list');
  const empty = $('receipt-empty');
  // Struk hanya tampil di jaringan tempatnya dibuat — struk devnet tidak
  // boleh dikira struk mainnet (dan sebaliknya). Struk lama tanpa field
  // network dianggap devnet.
  const visible = state.receipts.filter((r) => (r.network || DEFAULT_NETWORK_ID) === state.networkId);
  if (!visible.length) {
    show(empty, true);
    show(list, false);
    return;
  }
  show(empty, false);
  show(list, true);
  list.innerHTML = visible.map((r) => {
    const pill = r.status === 'lunas'
      ? '<span class="pill ok">Lunas</span>'
      : r.status === 'gagal'
        ? '<span class="pill bad">Gagal</span>'
        : '<span class="pill warn">Menunggu</span>';
    const recheck = r.status === 'menunggu'
      ? `<button class="btn small" type="button" data-recheck="${r.signature}">Periksa status</button>`
      : '';
    const note = r.note ? ` · ${escapeHtml(r.note)}` : '';
    return `<li>
      <div class="h-top"><span><strong>Struk</strong> ${pill}</span><span class="h-amount out">−${escapeHtml(r.amount)} ${r.token}</span></div>
      <div class="h-meta"><span>${formatTime(r.time)}${note}</span>
      <a href="${explorerTxUrl(r.signature, r.network || DEFAULT_NETWORK_ID)}" target="_blank" rel="noopener">${shortAddress(r.signature, 6, 6)} ↗</a></div>
      <div class="h-meta"><span>Ke: ${shortAddress(r.recipient, 6, 6)}</span>${recheck}</div>
    </li>`;
  }).join('');
}

/** Poll getSignatureStatuses sampai terkonfirmasi/finalized, gagal, atau timeout. */
async function pollConfirmation(signature, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await rpc('getSignatureStatuses', [[signature]]);
      const info = res && res.value ? res.value[0] : null;
      const status = receiptStatusFromSignatureStatus(info === undefined ? null : info);
      if (status !== 'menunggu') return status;
    } catch {
      // RPC gagal sesaat — coba lagi sampai timeout
    }
    await sleep(3000);
  }
  return 'menunggu';
}

function renderSendReceipt(receipt) {
  const statusEl = $('receipt-status');
  if (receipt.status === 'lunas') {
    statusEl.textContent = '✓ Lunas — terkonfirmasi on-chain';
    statusEl.className = 'receipt-status ok';
  } else if (receipt.status === 'gagal') {
    statusEl.textContent = '✗ Gagal — transaksi ditolak jaringan';
    statusEl.className = 'receipt-status bad';
  } else {
    statusEl.textContent = 'Terkirim — menunggu konfirmasi on-chain';
    statusEl.className = 'receipt-status warn';
  }
  $('rc-amount').textContent = `${receipt.amount} ${receipt.token}`;
  $('rc-to').textContent = receipt.recipient;
  $('rc-note').textContent = receipt.note || '—';
  $('rc-time').textContent = formatTime(receipt.time);
  $('rc-sig').textContent = shortAddress(receipt.signature, 10, 10);
  $('rc-link').href = explorerTxUrl(receipt.signature, receipt.network || state.networkId);
  show($('send-receipt'), true);
}

// ------------------------------------------------------------ receive ------
function currentPayUrl() {
  if (!state.address) return '';
  const amount = $('recv-amount').value.trim();
  const token = $('recv-token').value === 'USDC' ? currentNetwork().usdcMint : undefined;
  const label = $('recv-label').value.trim() || undefined;
  const message = $('recv-message').value.trim() || undefined;
  try {
    return buildSolanaPayUrl({ recipient: state.address, amount: amount || undefined, token, label, message });
  } catch (e) {
    setError($('recv-error'), e.message);
    return '';
  }
}

function renderReceive() {
  const hasAddress = !!state.address;
  show($('receive-empty'), !hasAddress);
  show($('receive-body'), hasAddress);
  if (!hasAddress) return;
  setError($('recv-error'), null);
  $('recv-address').textContent = state.address;
  const url = currentPayUrl();
  $('recv-url').value = url;
  const qrEl = $('qr');
  qrEl.innerHTML = '';
  if (url && window.QRCode) {
    // eslint-disable-next-line no-new
    new window.QRCode(qrEl, { text: url, width: 200, height: 200, correctLevel: window.QRCode.CorrectLevel.M });
    show($('qr-note'), false);
  } else if (url) {
    show($('qr-note'), true);
  }
}

// ------------------------------------------------------------ merchant -----
function stopQuoteTimer() {
  if (state.quoteTimer !== null) {
    clearInterval(state.quoteTimer);
    state.quoteTimer = null;
  }
}

function clearQuote() {
  stopQuoteTimer();
  state.quote = null;
  show($('bill-quote'), false);
  $('bill-status').textContent = '';
}

function renderQuote() {
  const q = state.quote;
  show($('bill-quote'), !!q);
  if (!q) return;
  $('bill-crypto').textContent = `${q.cryptoAmount} ${q.token}`;
  $('bill-rate').textContent = `Rate terkunci Rp${formatIdrDecimal(q.rate)}/${q.token} · ${formatCountdown(quoteRemainingMs(q.expiresAt, Date.now()))} lagi`;
  $('bill-url').value = q.url;
  const qrEl = $('bill-qr');
  qrEl.innerHTML = '';
  if (window.QRCode) {
    // eslint-disable-next-line no-new
    new window.QRCode(qrEl, { text: q.url, width: 200, height: 200, correctLevel: window.QRCode.CorrectLevel.M });
  }
}

function startQuoteTimer() {
  stopQuoteTimer();
  state.quoteTimer = setInterval(async () => {
    const q = state.quote;
    if (!q) { stopQuoteTimer(); return; }
    if (isQuoteExpired(q.expiresAt, Date.now())) {
      // rate kedaluwarsa — quote ulang otomatis dari kurs terbaru
      stopQuoteTimer();
      $('bill-status').textContent = 'Rate kedaluwarsa — memperbarui dari CoinGecko…';
      const ok = await fetchRates();
      if (!ok) {
        clearQuote();
        setError($('bill-error'), 'Rate kedaluwarsa dan gagal diperbarui dari CoinGecko — buat tagihan baru.');
        return;
      }
      buildQuote(q.idr, q.token, q.note);
      return;
    }
    $('bill-rate').textContent = `Rate terkunci Rp${formatIdrDecimal(q.rate)}/${q.token} · ${formatCountdown(quoteRemainingMs(q.expiresAt, Date.now()))} lagi`;
  }, 1000);
}

function buildQuote(idrAmount, token, note) {
  const rate = token === 'USDC' ? state.rates.usdcIdr : state.rates.solIdr;
  const decimals = token === 'USDC' ? USDC_DECIMALS : SOL_DECIMALS;
  const crypto = idrToCrypto(idrAmount, String(rate), decimals);
  const url = buildSolanaPayUrl({
    recipient: state.address,
    amount: crypto,
    token: token === 'USDC' ? currentNetwork().usdcMint : undefined,
    label: 'Konekta',
    message: note || undefined,
  });
  state.quote = {
    idr: idrAmount, token, cryptoAmount: crypto,
    rate: String(rate), expiresAt: quoteExpiresAt(Date.now()), url, note,
  };
  $('bill-status').textContent = '';
  renderQuote();
  startQuoteTimer();
}

async function createBill() {
  setError($('bill-error'), null);
  if (!state.connected) {
    setError($('bill-error'), 'Hubungkan wallet dulu — tagihan dibayar ke alamat wallet kamu.');
    return;
  }
  const parsed = parseIdrAmount($('bill-idr').value);
  if (!parsed.ok) { setError($('bill-error'), parsed.error); return; }
  const token = $('bill-token').value;
  if (token === 'USDC' && !currentNetwork().usdcSupported) {
    setError($('bill-error'), 'USDC tidak tersedia di Testnet — pilih SOL.');
    return;
  }
  const note = $('bill-note').value.trim();
  // kurs segar: pakai yang ada bila masih < 60 dtk, kalau tidak ambil baru
  if (!state.rates || Date.now() - state.rates.fetchedAt > PRICE_REFRESH_MS) {
    $('bill-status').textContent = 'Mengambil kurs CoinGecko…';
    const ok = await fetchRates();
    if (!ok) {
      $('bill-status').textContent = '';
      setError($('bill-error'), 'Gagal mengambil kurs CoinGecko — periksa koneksi, lalu coba lagi.');
      return;
    }
  }
  buildQuote(parsed.amount, token, note);
}

// ------------------------------------------------------- bayar dari link --
function parseBillLinkUI() {
  setError($('paylink-error'), null);
  show($('bill-details'), false);
  state.billToPay = null;
  let bill;
  try {
    bill = parseBillLink($('bill-link').value.trim(), state.networkId);
  } catch (e) {
    setError($('paylink-error'), e.message);
    return;
  }
  state.billToPay = bill;
  $('bd-amount').textContent = `${bill.amount} ${bill.token}`;
  $('bd-to').textContent = bill.recipient;
  $('bd-label').textContent = bill.label || '—';
  $('bd-message').textContent = bill.message || '—';
  show($('bill-details'), true);
}

function payBill() {
  const bill = state.billToPay;
  if (!bill) return;
  if (bill.recipient === state.address) {
    setError($('paylink-error'), 'Tagihan ini ditujukan ke alamat kamu sendiri.');
    return;
  }
  $('send-token').value = bill.token;
  $('send-to').value = bill.recipient;
  $('send-amount').value = bill.amount;
  state.billNote = bill.message || '';
  show($('bill-details'), false);
  reviewSend();
}

// ------------------------------------------------------------ send ---------
function web3() {
  return window.solanaWeb3 || null;
}

function sendFormValues() {
  const token = $('send-token').value;
  const to = $('send-to').value.trim();
  const amountStr = $('send-amount').value.trim();
  return { token, to, amountStr };
}

function reviewSend() {
  setError($('send-error'), null);
  show($('send-result'), false);
  const { token, to, amountStr } = sendFormValues();
  if (!web3()) {
    setError($('send-error'), 'Pustaka Solana (web3.js) gagal dimuat — pengiriman tidak tersedia saat ini.');
    return;
  }
  if (token === 'USDC' && !currentNetwork().usdcSupported) {
    setError($('send-error'), 'USDC tidak tersedia di Testnet — pilih SOL.');
    return;
  }
  if (!isValidAddress(to)) { setError($('send-error'), 'Alamat penerima tidak valid.'); return; }
  if (to === state.address) { setError($('send-error'), 'Alamat penerima sama dengan alamat kamu.'); return; }
  const decimals = token === 'USDC' ? state.usdcDecimals : SOL_DECIMALS;
  const v = validateAmount(amountStr, decimals);
  if (!v.ok) { setError($('send-error'), v.error); return; }
  const amountUnits = toBaseUnits(v.normalized, decimals);
  if (token === 'SOL') {
    if (state.solLamports === null) { setError($('send-error'), 'Saldo SOL tidak diketahui — muat ulang saldo dulu.'); return; }
    if (!isSufficientBalance(state.solLamports, amountUnits, FEE_BUFFER_LAMPORTS)) {
      setError($('send-error'), 'Saldo SOL tidak cukup (jumlah + perkiraan biaya jaringan).'); return;
    }
  } else {
    if (!state.usdcKnown || !state.usdcRaw) { setError($('send-error'), 'Saldo USDC tidak diketahui — muat ulang saldo dulu.'); return; }
    if (BigInt(state.usdcRaw.amount) < amountUnits) { setError($('send-error'), 'Saldo USDC tidak cukup.'); return; }
    if (state.solLamports === null || state.solLamports < FEE_BUFFER_LAMPORTS + ATA_RENT_LAMPORTS) {
      setError($('send-error'), 'Saldo SOL tidak cukup untuk biaya jaringan (dan kemungkinan biaya pembuatan akun token penerima).'); return;
    }
  }
  state.sendDraft = { token, to, amountStr: v.normalized, amountUnits, decimals };
  $('cf-token').textContent = token === 'USDC' ? `USDC (${currentNetwork().id})` : 'SOL';
  $('cf-amount').textContent = token === 'USDC' ? `${v.normalized} USDC` : `${v.normalized} SOL`;
  $('cf-to').textContent = to;
  $('cf-fee').textContent = token === 'USDC' ? '±0,00204 SOL (termasuk kemungkinan pembuatan akun token)' : '±0,000005 SOL';
  show($('send-confirm'), true);
  $('send-confirm').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function confirmSend() {
  const draft = state.sendDraft;
  if (!draft) return;
  // MAINNET: konfirmasi ekstra WAJIB sebelum kirim — panel biasa saja tidak
  // cukup. Tampilkan jumlah/token/penerima + peringatan uang asli; kirim
  // hanya bila pengguna menekan "Ya, Kirim dengan Uang Asli" di panel itu
  // (draft.mainnetConfirmed = true). Batal kembali ke panel biasa.
  if (currentNetwork().isMainnet && !draft.mainnetConfirmed) {
    $('mcf-token').textContent = draft.token === 'USDC' ? `USDC (${currentNetwork().id})` : 'SOL';
    $('mcf-amount').textContent = `${draft.amountStr} ${draft.token}`;
    $('mcf-to').textContent = draft.to;
    show($('send-confirm'), false);
    show($('send-confirm-mainnet'), true);
    $('send-confirm-mainnet').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  const btn = $('btn-send-confirm');
  btn.disabled = true;
  btn.textContent = 'Mengirim…';
  setError($('send-error'), null);
  show($('send-result'), false);
  show($('send-receipt'), false);
  // Catatan tagihan (bila membayar dari link) ikut ke struk.
  draft.note = state.billNote || '';
  try {
    const sig = await doSend(draft);
    await handleSentSignature(sig, draft);
  } catch (e) {
    // Deep link: halaman sedang berpindah ke aplikasi Phantom — bukan error.
    if (e && e.redirected) return;
    setError($('send-error'), `Gagal mengirim: ${friendlyWalletError(e)}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Konfirmasi & Kirim';
  }
}

/**
 * Alur setelah signature didapat (jalur injected maupun deep link):
 * tampilkan hasil, buat struk digital, pantau konfirmasi on-chain
 * ("Sent ≠ paid" — lunas hanya bila signature terkonfirmasi), lalu muat
 * ulang saldo + riwayat. Draft berisi { token, to, amountStr, amountUnits,
 * decimals, note }.
 */
async function handleSentSignature(sig, draft) {
  show($('send-confirm'), false);
  show($('send-confirm-mainnet'), false);
  state.sendDraft = null;
  $('send-result-text').textContent = currentNetwork().isMainnet
    ? `Terkirim! Signature: ${shortAddress(sig, 8, 8)} (MAINNET — UANG ASLI, tidak bisa dibatalkan)`
    : `Terkirim! Signature: ${shortAddress(sig, 8, 8)} (TESTNET — bukan uang asli)`;
  const link = $('send-result-link');
  link.href = explorerTxUrl(sig, state.networkId);
  show($('send-result'), true);
  $('send-to').value = '';
  $('send-amount').value = '';
  // Struk: doSend sudah menunggu konfirmasi sampai ~30 dtk (jalur injected);
  // cek sekali lagi lalu poll sampai total ~60 dtk.
  let status = 'menunggu';
  try {
    const res = await rpc('getSignatureStatuses', [[sig]]);
    status = receiptStatusFromSignatureStatus(res && res.value ? res.value[0] : null);
  } catch {
    status = 'menunggu';
  }
  if (status === 'menunggu') status = await pollConfirmation(sig, 30_000);
  const receipt = buildReceipt({
    signature: sig,
    amount: draft.amountStr,
    token: draft.token,
    recipient: draft.to,
    note: draft.note || '',
    status,
    time: Math.floor(Date.now() / 1000),
    network: state.networkId,
  });
  state.billNote = '';
  saveReceipt(receipt);
  renderSendReceipt(receipt);
  await Promise.all([loadBalances(), loadHistory()]);
}

/** Bangun transaksi pengiriman (SOL transfer / USDC TransferChecked + ATA bila perlu). */
async function buildSendTransaction(draft) {
  const W3 = web3();
  const connection = new W3.Connection(currentNetwork().rpc, 'confirmed');
  const fromPubkey = new W3.PublicKey(state.address);
  const toPubkey = new W3.PublicKey(draft.to);
  const mint = new W3.PublicKey(currentNetwork().usdcMint);
  const tokenProgram = new W3.PublicKey(TOKEN_PROGRAM_ID);
  const ataProgram = new W3.PublicKey(ATA_PROGRAM_ID);
  const tx = new W3.Transaction();
  tx.feePayer = fromPubkey;
  const { blockhash } = await connection.getLatestBlockhash('finalized');
  tx.recentBlockhash = blockhash;

  if (draft.token === 'SOL') {
    tx.add(W3.SystemProgram.transfer({ fromPubkey, toPubkey, lamports: Number(draft.amountUnits) }));
  } else {
    const [senderAta] = await W3.PublicKey.findProgramAddress(
      [fromPubkey.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ataProgram);
    const [recipientAta] = await W3.PublicKey.findProgramAddress(
      [toPubkey.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ataProgram);
    const recipientAtaInfo = await connection.getAccountInfo(recipientAta);
    if (!recipientAtaInfo) {
      tx.add(new W3.TransactionInstruction({
        programId: ataProgram,
        keys: [
          { pubkey: fromPubkey, isSigner: true, isWritable: true },
          { pubkey: recipientAta, isSigner: false, isWritable: true },
          { pubkey: toPubkey, isSigner: false, isWritable: false },
          { pubkey: mint, isSigner: false, isWritable: false },
          { pubkey: W3.SystemProgram.programId, isSigner: false, isWritable: false },
          { pubkey: tokenProgram, isSigner: false, isWritable: false },
          { pubkey: new W3.PublicKey(SYSVAR_RENT_ID), isSigner: false, isWritable: false },
        ],
        data: Buffer.alloc(0),
      }));
    }
    const amountBuf = Buffer.alloc(8);
    amountBuf.writeBigUInt64LE(draft.amountUnits);
    const data = Buffer.concat([Buffer.from([3]), amountBuf, Buffer.from([draft.decimals])]);
    tx.add(new W3.TransactionInstruction({
      programId: tokenProgram,
      keys: [
        { pubkey: senderAta, isSigner: false, isWritable: true },
        { pubkey: mint, isSigner: false, isWritable: false },
        { pubkey: recipientAta, isSigner: false, isWritable: true },
        { pubkey: fromPubkey, isSigner: true, isWritable: false },
      ],
      data,
    }));
  }
  return { tx, connection };
}

/**
 * Kirim lewat deep link Phantom (v1/signAndSendTransaction): serialisasi
 * transaksi yang sama seperti jalur injected, enkripsi dengan shared secret,
 * simpan draft di localStorage (halaman dimuat ulang saat Phantom kembali),
 * lalu navigasi ke Phantom. TIDAK PERNAH mengembalikan signature — halaman
 * ini ditinggalkan; signature diterima lewat handlePhantomReturn.
 * Melempar { redirected: true } supaya confirmSend tidak menampilkan error.
 */
function sendViaPhantomDeeplink(tx, draft) {
  const nacl = naclLib();
  if (!nacl) throw new Error('Pustaka enkripsi (tweetnacl) gagal dimuat — periksa koneksi internet, lalu muat ulang halaman.');
  if (!state.phantomSession || !state.sharedSecret || !state.phantomPublicKey) {
    throw new Error('Sesi Phantom tidak ditemukan — hubungkan wallet lagi.');
  }
  let serialized;
  try {
    serialized = tx.serialize({ requireAllSignatures: false });
  } catch (e) {
    throw new Error(`Gagal membuat transaksi: ${e.message}`);
  }
  const payloadObj = buildPhantomSignPayload({
    session: state.phantomSession,
    transactionB58: base58Encode(serialized),
  });
  const { nonceB58, payloadB58 } = encryptPhantomPayload(nacl, payloadObj, state.sharedSecret);
  savePendingSend(draft);
  const base = phantomBaseUrl();
  const url = buildPhantomSignAndSendUrl({
    dappEncryptionPublicKey: state.phantomPublicKey,
    nonceB58,
    redirectLink: `${base}?phantom=sign`,
    payloadB58,
  });
  showPhantomStatus('Membuka aplikasi Phantom… setujui dan tanda tangani transaksi di sana, lalu kamu kembali ke sini.');
  navigateToPhantom(url);
  const err = new Error('redirecting to Phantom');
  err.redirected = true;
  throw err;
}

async function doSend(draft) {
  const { tx, connection } = await buildSendTransaction(draft);
  if (state.connectionType === 'deeplink') {
    // Tidak kembali — signature diterima lewat ?phantom=sign.
    sendViaPhantomDeeplink(tx, draft);
    return null; // tidak tercapai (navigasi / throw di atas)
  }
  const signed = await state.provider.signTransaction(tx);
  const sig = await connection.sendRawTransaction(signed.serialize());
  // tunggu konfirmasi (maks ~30 detik)
  for (let i = 0; i < 15; i++) {
    await sleep(2000);
    const st = await connection.getSignatureStatuses([sig]);
    const info = st && st.value && st.value[0];
    if (info && info.err) throw new Error('Transaksi ditolak jaringan.');
    if (info && (info.confirmationStatus === 'confirmed' || info.confirmationStatus === 'finalized')) return sig;
  }
  return sig; // terkirim tapi belum terkonfirmasi saat dicek — tampilkan signature-nya
}

// ------------------------------------------------------------ PWA --------
// Service worker: hanya bila didukung browser dan halaman di HTTPS atau
// localhost. Kegagalan registrasi TIDAK PERNAH merusak aplikasi — diam-diam
// dilewati, aplikasi tetap jalan penuh tanpa mode offline.
function registerServiceWorker() {
  try {
    if (!('serviceWorker' in navigator)) return;
    const host = window.location.hostname;
    const isSecure = window.location.protocol === 'https:'
      || host === 'localhost' || host === '127.0.0.1';
    if (!isSecure) return;
    navigator.serviceWorker.register('sw.js').catch(() => { /* abaikan */ });
  } catch {
    // abaikan — aplikasi tetap jalan tanpa service worker
  }
}

// Install prompt: tombol "Install Aplikasi" hanya muncul bila browser
// mengirim event beforeinstallprompt. Bila event tidak pernah datang
// (mis. iOS Safari, atau kriteria install belum terpenuhi), tombol tidak
// muncul dan tidak ada error.
let deferredInstallPrompt = null;
function setupInstallPrompt() {
  const btn = $('btn-install');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    show(btn, true);
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    show(btn, false);
  });
  btn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch { /* abaikan */ }
    deferredInstallPrompt = null;
    show(btn, false);
  });
}

// ------------------------------------------------------------ tabs & init --
function switchTab(name) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
}

async function init() {
  // Filter jaringan di header: default selalu devnet; pilihan tersimpan di
  // localStorage. Ganti jaringan = putus wallet (lihat switchNetwork).
  state.networkId = loadStoredNetwork();
  document.querySelectorAll('.net-btn').forEach((b) => {
    b.addEventListener('click', () => switchNetwork(b.dataset.network));
  });
  document.querySelectorAll('.tab').forEach((b) => {
    b.addEventListener('click', () => switchTab(b.dataset.tab));
  });
  $('btn-connect').addEventListener('click', connectWallet);
  $('btn-disconnect').addEventListener('click', disconnectWallet);
  $('btn-view').addEventListener('click', viewAddress);
  $('btn-refresh').addEventListener('click', loadBalances);
  $('btn-history-refresh').addEventListener('click', loadHistory);
  $('btn-send-review').addEventListener('click', reviewSend);
  $('btn-send-confirm').addEventListener('click', confirmSend);
  $('btn-send-cancel').addEventListener('click', () => { show($('send-confirm'), false); show($('send-confirm-mainnet'), false); state.sendDraft = null; });
  // Panel konfirmasi ekstra mainnet: tombol merah = kirim dengan uang asli;
  // batal kembali ke panel konfirmasi biasa.
  $('btn-send-confirm-mainnet').addEventListener('click', () => {
    if (!state.sendDraft) return;
    state.sendDraft.mainnetConfirmed = true;
    show($('send-confirm-mainnet'), false);
    confirmSend();
  });
  $('btn-send-cancel-mainnet').addEventListener('click', () => {
    show($('send-confirm-mainnet'), false);
    show($('send-confirm'), true);
  });
  $('btn-copy-address').addEventListener('click', (e) => copyText(state.address || '', e.currentTarget));
  $('btn-copy-url').addEventListener('click', (e) => copyText($('recv-url').value, e.currentTarget));
  $('btn-price-refresh').addEventListener('click', fetchRates);
  $('btn-bill-create').addEventListener('click', createBill);
  $('btn-bill-requote').addEventListener('click', createBill);
  $('btn-copy-bill-url').addEventListener('click', (e) => copyText($('bill-url').value, e.currentTarget));
  $('btn-bill-parse').addEventListener('click', parseBillLinkUI);
  $('btn-bill-pay').addEventListener('click', payBill);
  ['bill-idr', 'bill-token', 'bill-note'].forEach((id) => {
    $(id).addEventListener('input', clearQuote);
    $(id).addEventListener('change', clearQuote);
  });
  $('receipt-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-recheck]');
    if (!btn) return;
    const sig = btn.dataset.recheck;
    btn.disabled = true;
    btn.textContent = 'Memeriksa…';
    const status = await pollConfirmation(sig, 30_000);
    updateReceiptStatus(sig, status);
  });
  ['recv-amount', 'recv-token', 'recv-label', 'recv-message'].forEach((id) => {
    $(id).addEventListener('input', renderReceive);
    $(id).addEventListener('change', renderReceive);
  });
  $('send-token').addEventListener('change', () => { show($('send-confirm'), false); state.sendDraft = null; renderSendHint(); });
  // catatan jujur bila pustaka gagal dimuat
  window.addEventListener('load', () => {
    if (!web3()) show($('send-lib-note'), true);
    if (!window.QRCode) show($('qr-note'), true);
  });
  // Kembalian dari aplikasi Phantom (?phantom=connect / ?phantom=sign) harus
  // ditangani PALING AWAL — sebelum pemuatan lain, dan sebelum ?alamat=.
  const phantomReturn = await handlePhantomReturn();
  // Bila tidak ada kembalian Phantom: pulihkan sesi deep link tersimpan
  // (24 jam di localStorage — tetap berlaku sampai diputus atau kedaluwarsa),
  // supaya wallet tidak terputus hanya karena halaman dimuat ulang.
  if (!phantomReturn && restorePhantomSession()) {
    $('wallet-hint').textContent = 'Terhubung ke Phantom lewat deep link. Transaksi ditandatangani di aplikasi Phantom.';
  }
  // mode hanya-baca dari ?alamat= (diabaikan bila tadi ada kembalian Phantom)
  const params = new URLSearchParams(window.location.search);
  const addr = params.get('alamat');
  if (!phantomReturn && addr && isValidAddress(addr)) {
    $('input-address').value = addr;
    enterAddress(addr, false);
  } else if (!phantomReturn && addr) {
    setError($('wallet-error'), 'Parameter ?alamat= tidak valid.');
  }
  // Hint kartu Dompet: bila tidak ada wallet ter-inject, jelaskan bahwa
  // tombol connect akan membuka aplikasi Phantom (deep link).
  if (!state.connected) {
    const hint = $('wallet-hint');
    if (!detectProvider()) {
      hint.innerHTML = 'Tidak ada wallet terdeteksi di browser ini. Di HP, ketuk "Hubungkan Wallet" — aplikasi Phantom akan terbuka untuk menyetujui koneksi. (Belum pasang Phantom? Unduh dulu di <a href="https://phantom.app" target="_blank" rel="noopener">phantom.app</a>.)';
    } else {
      hint.textContent = defaultWalletHint();
    }
  }
  loadReceipts();
  renderNetwork(); // filter header, pill, kotak peringatan, footer, faucet, opsi token, struk jaringan aktif
  renderWallet();
  renderHistory();
  renderReceive();
  // Bila sesi deep link dipulihkan (bukan dari kembalian Phantom), muat saldo +
  // riwayat — handlePhantomReturn sudah memuatnya sendiri bila ia yang connect.
  if (!phantomReturn && state.connected && state.connectionType === 'deeplink') {
    await Promise.all([loadBalances(), loadHistory()]);
    renderReceive();
  }
  // harga SOL live (CoinGecko publik, tanpa key) + refresh otomatis tiap 60 dtk
  fetchRates();
  setInterval(fetchRates, PRICE_REFRESH_MS);
  // PWA: service worker + tombol install (gagal diam-diam, tidak merusak aplikasi)
  registerServiceWorker();
  setupInstallPrompt();
}

init();
