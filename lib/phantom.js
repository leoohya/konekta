// Konekta — Phantom deep-link protocol (connect + signAndSendTransaction).
//
// Sumber: Phantom deep-link demo app (github.com/phantom/deep-link-demo-app)
// dan panduan deeplink Phantom. Alur:
//   1. connect: dapp membuat keypair X25519 ephemeral, lalu membuka
//      https://phantom.app/ul/v1/connect?dapp_encryption_public_key=...&cluster=devnet
//      &app_url=...&redirect_link=...?phantom=connect
//   2. Phantom kembali ke redirect_link dengan query phantom_encryption_public_key,
//      nonce, data. Dapp menurunkan shared secret lewat
//      nacl.box.before(phantomPubkey, dappSecretKey) lalu mendekripsi `data`
//      -> JSON { public_key, session }.
//   3. signAndSendTransaction: payload terenkripsi { session, transaction,
//      send_options } dikirim lewat https://phantom.app/ul/v1/signAndSendTransaction
//      dengan param dapp_encryption_public_key, nonce, redirect_link, payload.
//      Phantom kembali dengan `data` terenkripsi -> JSON { signature }.
//   4. Bila user menolak, Phantom kembali dengan errorCode + errorMessage.
//
// Fungsi kripto menerima `nacl` sebagai parameter (dependency injection) supaya
// bisa dipakai di browser (window.nacl dari CDN tweetnacl) maupun di Node test
// (tweetnacl dari devDependencies). Fungsi lain di file ini murni — tidak
// menyentuh jaringan, wallet, atau secret apa pun.
import { base58Decode, base58Encode } from './pay.js';

export const PHANTOM_DEEPLINK_BASE = 'https://phantom.app/ul';
export const PHANTOM_CLUSTER = 'devnet';

// Nama kunci penyimpanan untuk sesi Phantom. Kunci ini TIDAK PERNAH berisi
// private key / seed phrase wallet — hanya keypair X25519 ephemeral milik
// dapp + token sesi opaque Phantom.
//
// PENYIMPANAN (diperbaiki 6 Des 2026 — sebelumnya sessionStorage, yang
// hanya hidup di SATU tab): state pending deep link + sesi terhubung kini
// disimpan di localStorage dengan TTL, supaya kembalian dari Phantom tetap
// bisa diproses bila Chrome Android membuang tab asal atau redirect kembali
// membuka tab baru. sessionStorage tetap dibaca sebagai fallback lama
// (sesi yang ditulis sebelum perbaikan), dan disconnect menghapus kedua
// penyimpanan.
export const PHANTOM_SESSION_KEYS = {
  dappSecret: 'konekta:phantom:dapp-secret', // base58 secret key X25519 dapp (32 byte)
  sharedSecret: 'konekta:phantom:shared-secret', // base58 shared secret NaCl box (32 byte)
  session: 'konekta:phantom:session', // token sesi opaque dari Phantom
  phantomPublicKey: 'konekta:phantom:phantom-pubkey', // base58 encryption pubkey Phantom
  publicKey: 'konekta:phantom:public-key', // alamat wallet pengguna (base58)
  pendingSend: 'konekta:phantom:pending-send', // draft pengiriman yang menunggu tanda tangan
};

// Pengiriman yang menunggu tanda tangan dianggap kedaluwarsa setelah ini —
// blockhash transaksi Solana kedaluwarsa ~60-90 detik, dan sesi yang terlalu
// lama tidak boleh dipakai untuk menyelesaikan kiriman lama.
export const PHANTOM_PENDING_SEND_TTL_MS = 15 * 60 * 1000;

// Kembalian connect Phantom dianggap kedaluwarsa setelah ini. 10 menit cukup
// untuk pengguna menyetujui koneksi di aplikasi Phantom, tapi cukup pendek
// supaya kunci ephemeral yang tertinggal tidak bisa dipakai lama.
export const PHANTOM_PENDING_CONNECT_TTL_MS = 10 * 60 * 1000;

// Sesi terhubung (wallet + shared secret + token) bertahan selama ini di
// perangkat, supaya wallet tidak terputus hanya karena tab dimuat ulang
// atau dibuka lagi. Disconnect menghapusnya lebih awal.
export const PHANTOM_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

// ------------------------------------------- penyimpanan ber-TTL ---------
// Semua nilai deep link disimpan sebagai amplop JSON { v, exp } agar bisa
// kedaluwarsa sendiri: { v: <nilai string>, exp: <epoch ms> }. Fungsi di
// sini murni dan tidak menyentuh storage sungguhan — `store` yang
// diteruskan hanya perlu getItem/setItem/removeItem (localStorage,
// sessionStorage, atau tiruan di test).

function safeGet(store, key) {
  try {
    return store ? store.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(store, key, value) {
  try {
    if (!store) return false;
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemove(store, key) {
  try {
    if (store) store.removeItem(key);
  } catch {
    // abaikan
  }
}

/** Bungkus nilai string menjadi amplop { v, exp } dengan TTL dari nowMs. */
export function packStoredValue(value, ttlMs, nowMs = Date.now()) {
  return JSON.stringify({ v: value, exp: nowMs + ttlMs });
}

/**
 * Buka amplop { v, exp }: kembalikan nilai bila masih berlaku, null bila
 * tidak ada / bukan amplop / sudah kedaluwarsa. Nilai mentah (bukan JSON,
 * mis. tulisan lama sebelum perbaikan) juga mengembalikan null — itu
 * ditangani oleh readPhantomStore lewat fallback sessionStorage.
 */
export function unpackStoredValue(raw, nowMs = Date.now()) {
  if (typeof raw !== 'string' || raw === '') return null;
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || typeof obj.exp !== 'number' || !('v' in obj)) return null;
  if (nowMs > obj.exp) return null;
  return obj.v;
}

/**
 * Tulis nilai ke store utama (localStorage) dengan amplop TTL.
 * @param {object} store localStorage (atau tiruan)
 * @returns {boolean} true bila berhasil ditulis (false bila penyimpanan diblokir)
 */
export function writePhantomStore(store, key, value, ttlMs, nowMs = Date.now()) {
  return safeSet(store, key, packStoredValue(value, ttlMs, nowMs));
}

/**
 * Baca nilai: localStorage (amplop TTL) dulu, lalu sessionStorage sebagai
 * fallback lama (nilai mentah tanpa amplop, ditulis sebelum perbaikan).
 * Mengembalikan null bila tidak ada di mana pun atau sudah kedaluwarsa.
 */
export function readPhantomStore(localStore, sessionStore, key, ttlMs, nowMs = Date.now()) {
  void ttlMs; // TTL sudah tercatat di amplop saat ditulis; parameter ada untuk kejelasan pemanggil
  const fromLocal = unpackStoredValue(safeGet(localStore, key), nowMs);
  if (fromLocal !== null) return fromLocal;
  return safeGet(sessionStore, key);
}

/** Hapus satu kunci dari kedua penyimpanan (localStorage + sessionStorage). */
export function removePhantomStore(localStore, sessionStore, key) {
  safeRemove(localStore, key);
  safeRemove(sessionStore, key);
}

/** Hapus semua kunci sesi Phantom dari kedua penyimpanan. */
export function clearPhantomStores(localStore, sessionStore) {
  for (const key of Object.values(PHANTOM_SESSION_KEYS)) {
    removePhantomStore(localStore, sessionStore, key);
  }
}

// ------------------------------------------------------------ keypair -----
/** Buat keypair X25519 ephemeral baru untuk satu sesi Phantom. */
export function generateDappKeypair(nacl) {
  if (!nacl || !nacl.box || typeof nacl.box.keyPair !== 'function') {
    throw new Error('Pustaka enkripsi (tweetnacl) tidak tersedia.');
  }
  return nacl.box.keyPair(); // { publicKey: Uint8Array(32), secretKey: Uint8Array(32) }
}

/**
 * Turunkan shared secret: nacl.box.before(theirPublicKey, ourSecretKey).
 * @param {object} nacl tweetnacl
 * @param {string} theirPublicKeyB58 kunci publik enkripsi Phantom (base58, 32 byte)
 * @param {Uint8Array} ourSecretKeyBytes secret key X25519 dapp (32 byte)
 * @returns {Uint8Array} shared secret (32 byte)
 */
export function deriveSharedSecret(nacl, theirPublicKeyB58, ourSecretKeyBytes) {
  if (!nacl || !nacl.box || typeof nacl.box.before !== 'function') {
    throw new Error('Pustaka enkripsi (tweetnacl) tidak tersedia.');
  }
  let their;
  try {
    their = base58Decode(theirPublicKeyB58);
  } catch {
    throw new Error('Kunci publik Phantom tidak valid.');
  }
  if (their.length !== nacl.box.publicKeyLength) {
    throw new Error('Kunci publik Phantom tidak valid.');
  }
  if (!(ourSecretKeyBytes instanceof Uint8Array)
    || ourSecretKeyBytes.length !== nacl.box.secretKeyLength) {
    throw new Error('Kunci rahasia dapp tidak valid.');
  }
  return nacl.box.before(their, ourSecretKeyBytes);
}

// ------------------------------------------------------------- crypto -----
/**
 * Enkripsi objek JSON dengan shared secret (NaCl box, nonce acak baru).
 * @returns {{ nonceB58: string, payloadB58: string }} keduanya base58
 */
export function encryptPhantomPayload(nacl, payloadObj, sharedSecret) {
  if (!nacl || !nacl.box || typeof nacl.box.after !== 'function') {
    throw new Error('Pustaka enkripsi (tweetnacl) tidak tersedia.');
  }
  if (!(sharedSecret instanceof Uint8Array) || sharedSecret.length !== nacl.box.sharedKeyLength) {
    throw new Error('Shared secret tidak valid.');
  }
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const msg = new TextEncoder().encode(JSON.stringify(payloadObj));
  const boxed = nacl.box.after(msg, nonce, sharedSecret);
  return { nonceB58: base58Encode(nonce), payloadB58: base58Encode(boxed) };
}

/**
 * Dekripsi respons Phantom (param `data` + `nonce` dari URL kembali).
 * @returns {object} JSON hasil dekripsi (cth. { public_key, session } atau { signature })
 * @throws bila base58 / nonce / dekripsi / JSON tidak valid
 */
export function decryptPhantomResponse(nacl, dataB58, nonceB58, sharedSecret) {
  if (!nacl || !nacl.box || typeof nacl.box.open.after !== 'function') {
    throw new Error('Pustaka enkripsi (tweetnacl) tidak tersedia.');
  }
  if (!(sharedSecret instanceof Uint8Array) || sharedSecret.length !== nacl.box.sharedKeyLength) {
    throw new Error('Shared secret tidak valid.');
  }
  let data;
  let nonce;
  try {
    data = base58Decode(dataB58);
    nonce = base58Decode(nonceB58);
  } catch {
    throw new Error('Respons Phantom tidak valid (bukan base58).');
  }
  if (nonce.length !== nacl.box.nonceLength) {
    throw new Error('Nonce respons Phantom tidak valid.');
  }
  const opened = nacl.box.open.after(data, nonce, sharedSecret);
  if (!opened) throw new Error('Gagal mendekripsi respons Phantom.');
  try {
    return JSON.parse(new TextDecoder().decode(opened));
  } catch {
    throw new Error('Respons Phantom bukan JSON yang valid.');
  }
}

// ------------------------------------------------------------ URL builders
/**
 * Bangun URL deep link connect Phantom.
 * @param {object} o { appUrl, redirectLink, dappEncryptionPublicKey, cluster? }
 * appUrl: URL aplikasi sendiri (asal + path, tanpa query) — tampil di layar
 *   persetujuan Phantom. redirectLink: URL kembali + marker ?phantom=connect.
 */
export function buildPhantomConnectUrl(o) {
  if (!o || typeof o !== 'object') throw new Error('Parameter tidak valid.');
  const { appUrl, redirectLink, dappEncryptionPublicKey, cluster = PHANTOM_CLUSTER } = o;
  if (typeof appUrl !== 'string' || !/^https?:\/\//.test(appUrl)) {
    throw new Error('app_url tidak valid.');
  }
  if (typeof redirectLink !== 'string' || !/^https?:\/\//.test(redirectLink)) {
    throw new Error('redirect_link tidak valid.');
  }
  if (typeof dappEncryptionPublicKey !== 'string') {
    throw new Error('dapp_encryption_public_key tidak valid.');
  }
  let keyBytes;
  try {
    keyBytes = base58Decode(dappEncryptionPublicKey);
  } catch {
    throw new Error('dapp_encryption_public_key bukan base58.');
  }
  if (keyBytes.length !== 32) {
    throw new Error('dapp_encryption_public_key harus 32 byte.');
  }
  if (typeof cluster !== 'string' || cluster === '') {
    throw new Error('cluster tidak valid.');
  }
  const params = new URLSearchParams({
    dapp_encryption_public_key: dappEncryptionPublicKey,
    cluster,
    app_url: appUrl,
    redirect_link: redirectLink,
  });
  return `${PHANTOM_DEEPLINK_BASE}/v1/connect?${params.toString()}`;
}

/**
 * Bangun payload terenkripsi untuk signAndSendTransaction.
 * @param {object} o { session, transactionB58, sendOptions? }
 * @returns {object} { session, transaction, send_options }
 * send_options default: skipPreflight false, preflightCommitment confirmed,
 * maxRetries 3 (sesuai dokumentasi Phantom).
 */
export function buildPhantomSignPayload(o) {
  if (!o || typeof o !== 'object') throw new Error('Parameter tidak valid.');
  const { session, transactionB58, sendOptions } = o;
  if (typeof session !== 'string' || session === '') {
    throw new Error('Session Phantom tidak valid.');
  }
  if (typeof transactionB58 !== 'string' || transactionB58 === '') {
    throw new Error('Transaksi tidak valid.');
  }
  return {
    session,
    transaction: transactionB58,
    send_options: sendOptions || {
      skipPreflight: false,
      preflightCommitment: 'confirmed',
      maxRetries: 3,
    },
  };
}

/**
 * Bangun URL deep link signAndSendTransaction Phantom.
 * @param {object} o { dappEncryptionPublicKey, nonceB58, redirectLink, payloadB58 }
 * redirectLink: URL kembali + marker ?phantom=sign.
 */
export function buildPhantomSignAndSendUrl(o) {
  if (!o || typeof o !== 'object') throw new Error('Parameter tidak valid.');
  const { dappEncryptionPublicKey, nonceB58, redirectLink, payloadB58 } = o;
  if (typeof dappEncryptionPublicKey !== 'string' || dappEncryptionPublicKey === '') {
    throw new Error('dapp_encryption_public_key tidak valid.');
  }
  if (typeof nonceB58 !== 'string' || nonceB58 === '') {
    throw new Error('nonce tidak valid.');
  }
  if (typeof redirectLink !== 'string' || !/^https?:\/\//.test(redirectLink)) {
    throw new Error('redirect_link tidak valid.');
  }
  if (typeof payloadB58 !== 'string' || payloadB58 === '') {
    throw new Error('payload tidak valid.');
  }
  const params = new URLSearchParams({
    dapp_encryption_public_key: dappEncryptionPublicKey,
    nonce: nonceB58,
    redirect_link: redirectLink,
    payload: payloadB58,
  });
  return `${PHANTOM_DEEPLINK_BASE}/v1/signAndSendTransaction?${params.toString()}`;
}

// ---------------------------------------------------------- return parse --
/**
 * Parse URL saat ini untuk mendeteksi kembalian dari Phantom.
 * @param {URLSearchParams|string} search window.location.search
 * @returns {object} { kind: 'connect'|'sign'|null,
 *   error: { code, message }|null,
 *   phantomEncryptionPublicKey, nonce, data }
 * kind terisi bila marker ?phantom=connect / ?phantom=sign ada. Bila Phantom
 * menolak, error terisi (errorCode/errorMessage) dan data kosong.
 */
export function parsePhantomReturn(search) {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  const marker = p.get('phantom');
  const empty = {
    kind: null, error: null, phantomEncryptionPublicKey: null, nonce: null, data: null,
  };
  if (marker !== 'connect' && marker !== 'sign') return empty;
  const errorCode = p.get('errorCode');
  if (errorCode) {
    return {
      ...empty,
      kind: marker,
      error: { code: errorCode, message: p.get('errorMessage') || '' },
    };
  }
  return {
    kind: marker,
    error: null,
    phantomEncryptionPublicKey: p.get('phantom_encryption_public_key'),
    nonce: p.get('nonce'),
    data: p.get('data'),
  };
}
