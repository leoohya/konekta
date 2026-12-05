// Konekta — pure functions (no dependencies).
// Shared by the browser app (app.js) and the Node tests (test/pay.test.js).
// Nothing here touches the network, a wallet, or any secret.

export const DEVNET_RPC = 'https://api.devnet.solana.com';
export const USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'; // Circle USDC devnet, verified via Circle docs + devnet RPC (owner = Token program, 82 bytes, 6 decimals)
export const MAINNET_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; // Circle USDC mainnet, verified via Circle docs + mainnet RPC (6 decimals, supply ~8,02 miliar USDC)
export const USDC_DECIMALS = 6;
export const SOL_DECIMALS = 9;
export const LAMPORTS_PER_SOL = 1_000_000_000n;

// ------------------------------------------------------------- networks ---
// SATU-SATUNYA sumber kebenaran soal jaringan (dipakai app.js + test).
// Devnet & testnet = jaringan testing (token gratis, tidak ada nilainya);
// mainnet = UANG ASLI (transaksi sungguhan, tidak bisa dibatalkan).
// USDC testnet: Circle TIDAK menerbitkan USDC di cluster Solana Testnet —
// daftar resmi Circle (developers.circle.com/stablecoins/usdc-contract-addresses,
// diperbarui 11 Nov 2026) hanya mencantumkan "Solana Devnet" untuk testnet,
// dan RPC testnet menolak mint devnet ("Invalid param: not a Token mint",
// dicek 6 Des 2026). Maka testnet di aplikasi ini SOL-only (usdcMint null,
// usdcSupported false) — jangan ditebak mint-nya.
export const NETWORKS = {
  devnet: {
    id: 'devnet',
    label: 'Devnet',
    rpc: 'https://api.devnet.solana.com',
    cluster: 'devnet', // param cluster Phantom deep link
    explorerCluster: 'devnet', // param ?cluster= Explorer
    usdcMint: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
    usdcSupported: true,
    isMainnet: false,
    faucetUrl: 'https://faucet.solana.com',
    faucetHint: 'SOL gratis: faucet.solana.com — pilih jaringan Devnet.',
  },
  testnet: {
    id: 'testnet',
    label: 'Testnet',
    rpc: 'https://api.testnet.solana.com',
    cluster: 'testnet',
    explorerCluster: 'testnet',
    usdcMint: null, // Circle tidak menerbitkan USDC di Solana Testnet
    usdcSupported: false,
    isMainnet: false,
    faucetUrl: 'https://faucet.solana.com',
    faucetHint: 'SOL gratis: faucet.solana.com — pilih jaringan Testnet. USDC tidak tersedia di Testnet (Circle hanya menerbitkan USDC di Devnet untuk testing).',
  },
  mainnet: {
    id: 'mainnet',
    label: 'Mainnet',
    rpc: 'https://api.mainnet-beta.solana.com',
    cluster: 'mainnet-beta',
    explorerCluster: 'mainnet-beta',
    usdcMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    usdcSupported: true,
    isMainnet: true,
    faucetUrl: null,
    faucetHint: 'Tidak ada faucet di Mainnet — SOL harus dibeli atau ditransfer dari wallet lain.',
  },
};
export const NETWORK_IDS = ['devnet', 'testnet', 'mainnet'];
export const DEFAULT_NETWORK_ID = 'devnet';

/** True bila id adalah salah satu dari devnet/testnet/mainnet. */
export function isValidNetworkId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(NETWORKS, id);
}

/** Ambil config jaringan; id tidak dikenal -> devnet (tidak pernah mainnet). */
export function getNetwork(id) {
  return isValidNetworkId(id) ? NETWORKS[id] : NETWORKS[DEFAULT_NETWORK_ID];
}

// ---------------------------------------------------------------- base58 ---
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = new Map([...BASE58_ALPHABET].map((c, i) => [c, i]));

/** Decode a base58 string to bytes. Throws on any character outside the alphabet. */
export function base58Decode(str) {
  if (typeof str !== 'string' || str.length === 0) throw new Error('empty');
  let num = 0n;
  for (const ch of str) {
    const v = BASE58_MAP.get(ch);
    if (v === undefined) throw new Error(`invalid base58 character: ${ch}`);
    num = num * 58n + BigInt(v);
  }
  const bytes = [];
  while (num > 0n) {
    bytes.push(Number(num & 0xffn));
    num >>= 8n;
  }
  // leading '1's are leading zero bytes
  let leading = 0;
  for (const ch of str) {
    if (ch === '1') leading++;
    else break;
  }
  const out = new Uint8Array(leading + bytes.length);
  for (let i = 0; i < bytes.length; i++) out[leading + i] = bytes[bytes.length - 1 - i];
  return out;
}

/** Encode bytes to a base58 string (mirror of base58Decode). */
export function base58Encode(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new Error('input harus Uint8Array');
  let num = 0n;
  for (const b of bytes) num = (num << 8n) + BigInt(b);
  let out = '';
  while (num > 0n) {
    out = BASE58_ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  // leading zero bytes become leading '1's
  for (const b of bytes) {
    if (b === 0) out = '1' + out;
    else break;
  }
  return out;
}

/** True when the string is a valid Solana address (base58, 32 bytes). */
export function isValidAddress(str) {
  try {
    return base58Decode(str).length === 32;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- amounts --
const AMOUNT_RE = /^(0|[1-9][0-9]*)(\.[0-9]+)?$/;

/**
 * Validate a decimal amount string.
 * @param {string} str raw input
 * @param {number} maxDecimals e.g. 9 for SOL, 6 for USDC
 * @param {object} opts { allowZero?: boolean }
 * @returns {{ ok: boolean, error?: string, normalized?: string }}
 * Rules (Solana Pay spec): no sign, no scientific notation, leading 0 required
 * below 1, at most maxDecimals fractional digits.
 */
export function validateAmount(str, maxDecimals, opts = {}) {
  const allowZero = opts.allowZero === true;
  if (typeof str !== 'string') return { ok: false, error: 'Jumlah harus berupa teks.' };
  const s = str.trim();
  if (s === '') return { ok: false, error: 'Jumlah tidak boleh kosong.' };
  if (/[eE]/.test(s)) return { ok: false, error: 'Notasi ilmiah tidak didukung.' };
  if (s.startsWith('+') || s.startsWith('-')) return { ok: false, error: 'Jumlah tidak boleh negatif.' };
  if (!AMOUNT_RE.test(s)) return { ok: false, error: 'Format jumlah tidak valid.' };
  const dot = s.indexOf('.');
  const frac = dot === -1 ? '' : s.slice(dot + 1);
  if (frac.length > maxDecimals) {
    return { ok: false, error: `Maksimal ${maxDecimals} angka di belakang koma.` };
  }
  const normalized = dot === -1 ? s : s.replace(/0+$/, '').replace(/\.$/, '');
  if (!allowZero && (normalized === '0' || normalized === '')) {
    return { ok: false, error: 'Jumlah harus lebih dari 0.' };
  }
  return { ok: true, normalized: normalized === '' ? '0' : normalized };
}

/** Decimal string -> base units (BigInt). Assumes validateAmount passed. */
export function toBaseUnits(amountStr, decimals) {
  const [whole, frac = ''] = amountStr.split('.');
  const padded = (frac + '0'.repeat(decimals)).slice(0, decimals);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded || '0');
}

/** Base units (BigInt/number/string) -> display decimal string, trailing zeros trimmed. */
export function fromBaseUnits(units, decimals) {
  const u = BigInt(units);
  const base = 10n ** BigInt(decimals);
  const whole = u / base;
  const frac = (u % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return frac === '' ? whole.toString() : `${whole}.${frac}`;
}

export function lamportsToSol(lamports) {
  return fromBaseUnits(lamports, SOL_DECIMALS);
}

export function solToLamports(solStr) {
  return toBaseUnits(solStr, SOL_DECIMALS);
}

export function formatSol(lamports) {
  return `${lamportsToSol(lamports)} SOL`;
}

/** True when balance covers amount + fee (all in base units). */
export function isSufficientBalance(balanceUnits, amountUnits, feeUnits = 0n) {
  return BigInt(balanceUnits) >= BigInt(amountUnits) + BigInt(feeUnits);
}

// ------------------------------------------------------- Solana Pay URL ---
/**
 * Build a Solana Pay transfer-request URL (spec v1).
 * https://solana.com/developers/docs/tools/solana-pay/specification/version1.md
 * @param {object} o { recipient, amount?, token?, label?, message?, memo?, reference? }
 * amount: decimal string in user units (SOL or token uiAmount). Omit to let the
 * wallet ask the user. token: SPL mint address (omit for SOL).
 */
export function buildSolanaPayUrl(o) {
  if (!o || typeof o !== 'object') throw new Error('Parameter tidak valid.');
  const { recipient, amount, token, label, message, memo, reference } = o;
  if (!isValidAddress(recipient)) throw new Error('Alamat penerima tidak valid.');
  const maxDecimals = token ? USDC_DECIMALS : SOL_DECIMALS;
  const params = new URLSearchParams();
  if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
    const v = validateAmount(String(amount), maxDecimals, { allowZero: true });
    if (!v.ok) throw new Error(`Jumlah tidak valid: ${v.error}`);
    params.set('amount', v.normalized);
  }
  if (token !== undefined && token !== null && String(token).trim() !== '') {
    if (!isValidAddress(token)) throw new Error('Alamat mint token tidak valid.');
    params.set('spl-token', token);
  }
  if (reference) {
    if (!isValidAddress(reference)) throw new Error('Reference tidak valid.');
    params.set('reference', reference);
  }
  if (label) params.set('label', label);
  if (message) params.set('message', message);
  if (memo) params.set('memo', memo);
  const q = params.toString();
  return `solana:${recipient}${q ? `?${q}` : ''}`;
}

/** Parse a Solana Pay transfer-request URL back into its fields. Throws on bad input. */
export function parseSolanaPayUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('solana:')) {
    throw new Error('URL harus diawali solana:.');
  }
  const rest = url.slice('solana:'.length);
  const [recipient, query = ''] = rest.split('?');
  if (!isValidAddress(recipient)) throw new Error('Alamat penerima tidak valid.');
  const p = new URLSearchParams(query);
  const out = { recipient, amount: p.get('amount'), token: p.get('spl-token'), reference: p.get('reference'), label: p.get('label'), message: p.get('message'), memo: p.get('memo') };
  if (out.amount !== null) {
    const maxDecimals = out.token ? USDC_DECIMALS : SOL_DECIMALS;
    const v = validateAmount(out.amount, maxDecimals, { allowZero: true });
    if (!v.ok) throw new Error(`Jumlah tidak valid: ${v.error}`);
    out.amount = v.normalized;
  }
  if (out.token !== null && !isValidAddress(out.token)) throw new Error('Alamat mint token tidak valid.');
  return out;
}

// ------------------------------------------------- Merchant Mode (IDR) ----
// Harga live diambil dari endpoint PUBLIK CoinGecko (tanpa API key):
//   https://api.coingecko.com/api/v3/simple/price?ids=solana,usd-coin&vs_currencies=idr,usd
// Tidak ada key apa pun di repo ini.
export const COINGECKO_PRICE_URL =
  'https://api.coingecko.com/api/v3/simple/price?ids=solana,usd-coin&vs_currencies=idr,usd';
export const QUOTE_TTL_MS = 60_000; // kurs tagihan dikunci 60 detik, lalu di-quote ulang

/**
 * Parse jumlah Rupiah dari input pengguna.
 * Menerima digit dengan pemisah ribuan "." ala Indonesia (cth. "200.000").
 * Mengembalikan { ok: true, amount: "200000" } (string digit saja) atau
 * { ok: false, error } berbahasa Indonesia.
 */
export function parseIdrAmount(str) {
  if (typeof str !== 'string') return { ok: false, error: 'Jumlah harus berupa teks.' };
  const s = str.trim().replace(/\s+/g, '');
  if (s === '') return { ok: false, error: 'Jumlah tidak boleh kosong.' };
  // digit saja, atau pemisah ribuan "." yang benar (kelompok 3 digit): "200.000"
  if (!/^[0-9]+(\.[0-9]{3})*$/.test(s)) return { ok: false, error: 'Jumlah Rupiah hanya boleh berisi angka (pemboleh pemisah ribuan ".", cth. 200.000).' };
  const digits = s.replace(/\./g, '');
  if (/^0+$/.test(digits)) return { ok: false, error: 'Jumlah harus lebih dari Rp0.' };
  if (digits.length > 15) return { ok: false, error: 'Jumlah terlalu besar.' };
  return { ok: true, amount: digits.replace(/^0+/, '') || '0' };
}

/** Format string digit Rupiah dengan pemisah ribuan ".": "200000" -> "200.000". */
export function formatIdr(digits) {
  const d = String(digits).replace(/\D/g, '').replace(/^0+/, '') || '0';
  return d.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Format kurs desimal ala Indonesia: "18376.11" -> "18.376,11"; "1044905" -> "1.044.905". */
export function formatIdrDecimal(str) {
  const [whole, frac = ''] = String(str).split('.');
  const f = frac.replace(/0+$/, '');
  return f === '' ? formatIdr(whole) : `${formatIdr(whole)},${f}`;
}

/**
 * Konversi Rupiah -> kripto (BigInt base units), DIBULATKAN KE BAWAH ke jumlah
 * desimal token. Pembulatan ke bawah berarti pembeli tidak pernah membayar
 * lebih dari nilai tagihan.
 * @param {string} idrStr jumlah Rupiah (digit saja, dari parseIdrAmount)
 * @param {string} rateStr kurs Rupiah per 1 kripto, desimal (cth. "18376.11")
 * @param {number} decimals desimal token (9 SOL, 6 USDC)
 */
export function idrToCryptoUnits(idrStr, rateStr, decimals) {
  if (typeof idrStr !== 'string' || !/^[0-9]+$/.test(idrStr) || BigInt(idrStr) <= 0n) {
    throw new Error('Jumlah Rupiah tidak valid.');
  }
  if (typeof rateStr !== 'string' || !/^[0-9]+(\.[0-9]+)?$/.test(rateStr)) {
    throw new Error('Kurs tidak valid.');
  }
  const [rw, rf = ''] = rateStr.split('.');
  const rateInt = BigInt(rw + rf);
  if (rateInt <= 0n) throw new Error('Kurs harus lebih dari 0.');
  // kripto = idr / rate ; dalam base units, dibulatkan ke bawah:
  // floor(idr * 10^rateScale * 10^decimals / rateInt)
  return (BigInt(idrStr) * 10n ** BigInt(rf.length) * 10n ** BigInt(decimals)) / rateInt;
}

/** Konversi Rupiah -> string jumlah kripto siap tampil (cth. "10.883696"). */
export function idrToCrypto(idrStr, rateStr, decimals) {
  return fromBaseUnits(idrToCryptoUnits(idrStr, rateStr, decimals), decimals);
}

// ------------------------------------------------------------ quote lock ---
/** Waktu kedaluwarsa quote (epoch ms) untuk quote yang dibuat sekarang. */
export function quoteExpiresAt(nowMs) {
  return nowMs + QUOTE_TTL_MS;
}

/** Sisa waktu quote dalam ms (tidak pernah negatif). */
export function quoteRemainingMs(expiresAt, nowMs) {
  return Math.max(0, expiresAt - nowMs);
}

/** True bila quote sudah kedaluwarsa pada waktu nowMs. */
export function isQuoteExpired(expiresAt, nowMs) {
  return nowMs >= expiresAt;
}

/** Format sisa waktu untuk hitung mundur: 58400 -> "58 dtk". */
export function formatCountdown(ms) {
  return `${Math.ceil(Math.max(0, ms) / 1000)} dtk`;
}

// ------------------------------------------------------- bill link (pay) ---
/**
 * Parse link tagihan Solana Pay menjadi data pembayaran yang siap dipakai.
 * Mengembalikan { recipient, amount, token: 'SOL'|'USDC', tokenMint, label, message }.
 * Menolak: bukan URL solana:, tanpa jumlah, jumlah 0, atau token selain SOL/USDC
 * jaringan yang aktif (testnet: USDC tidak didukung — Circle tidak menerbitkan
 * USDC di Solana Testnet).
 * @param {string} url link tagihan
 * @param {string} [networkId='devnet'] jaringan aktif
 */
export function parseBillLink(url, networkId = DEFAULT_NETWORK_ID) {
  const net = getNetwork(networkId);
  const p = parseSolanaPayUrl(url);
  if (p.amount === null) throw new Error('Link tagihan tidak mencantumkan jumlah.');
  if (p.amount === '0') throw new Error('Jumlah tagihan harus lebih dari 0.');
  if (p.token !== null) {
    if (!net.usdcSupported || p.token !== net.usdcMint) {
      throw new Error(`Token di link tidak didukung — aplikasi ini hanya mendukung SOL${net.usdcSupported ? ' dan USDC' : ''} ${net.label}.`);
    }
  }
  return {
    recipient: p.recipient,
    amount: p.amount,
    token: p.token === null ? 'SOL' : 'USDC',
    tokenMint: p.token,
    label: p.label,
    message: p.message,
  };
}

// ------------------------------------------------------------- receipt -----
export const RECEIPT_STATUSES = ['lunas', 'menunggu', 'gagal'];

/**
 * Petakan hasil getSignatureStatuses (satu entri) ke status struk.
 * @param {object|null} info null bila signature belum ditemukan di jaringan.
 * @returns {'lunas'|'menunggu'|'gagal'}
 * confirmed/finalized -> lunas; err -> gagal; lainnya (processed / belum ada) -> menunggu.
 */
export function receiptStatusFromSignatureStatus(info) {
  if (info === null || info === undefined) return 'menunggu';
  if (info.err) return 'gagal';
  if (info.confirmationStatus === 'confirmed' || info.confirmationStatus === 'finalized') return 'lunas';
  return 'menunggu';
}

/**
 * Bangun objek struk pembayaran (disimpan di localStorage, tampil di Riwayat).
 * @param {object} o { signature, amount, token: 'SOL'|'USDC', recipient, note?, status, time, network? }
 * network: id jaringan saat transaksi dikirim ('devnet' bila tidak diisi —
 * struk lama sebelum filter jaringan dianggap devnet). Struk hanya tampil
 * di jaringan tempatnya dibuat, supaya struk devnet tidak dikira mainnet.
 */
export function buildReceipt(o) {
  if (!o || typeof o !== 'object') throw new Error('Data struk tidak valid.');
  const { signature, amount, token, recipient, note = '', status, time, network = DEFAULT_NETWORK_ID } = o;
  if (typeof signature !== 'string' || signature.trim() === '') throw new Error('Signature struk tidak valid.');
  if (typeof amount !== 'string' || amount.trim() === '') throw new Error('Jumlah struk tidak valid.');
  if (token !== 'SOL' && token !== 'USDC') throw new Error('Token struk tidak valid.');
  if (!isValidAddress(recipient)) throw new Error('Alamat penerima struk tidak valid.');
  if (!RECEIPT_STATUSES.includes(status)) throw new Error('Status struk tidak valid.');
  if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) throw new Error('Waktu struk tidak valid.');
  if (!isValidNetworkId(network)) throw new Error('Jaringan struk tidak valid.');
  return { signature: signature.trim(), amount: amount.trim(), token, recipient, note: String(note), status, time, network };
}

// ---------------------------------------------------------------- display --
export function shortAddress(addr, head = 4, tail = 4) {
  if (typeof addr !== 'string' || addr.length <= head + tail + 1) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

export function explorerTxUrl(signature, networkId = DEFAULT_NETWORK_ID) {
  return `https://explorer.solana.com/tx/${signature}?cluster=${getNetwork(networkId).explorerCluster}`;
}

export function explorerAddressUrl(address, networkId = DEFAULT_NETWORK_ID) {
  return `https://explorer.solana.com/address/${address}?cluster=${getNetwork(networkId).explorerCluster}`;
}

export function formatTime(unixSeconds) {
  if (!unixSeconds) return '—';
  return new Date(unixSeconds * 1000).toLocaleString('id-ID', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

// ------------------------------------------------------------- history ----
/**
 * Summarize one parsed transaction (getTransaction, jsonParsed) for a wallet.
 * Returns { signature, time, status: 'berhasil'|'gagal', solDeltaLamports: bigint|null,
 * tokenDelta: { mint, uiAmountString }|null, kind: 'kirim'|'terima'|'lainnya' }.
 * SOL delta comes from pre/post balances; token delta from pre/post token balances
 * for the USDC mint. Pure function — easy to test with a fixture.
 */
export function extractTxSummary(tx, walletAddress, usdcMint = USDC_MINT) {
  if (!tx || !tx.transaction) throw new Error('Transaksi tidak valid.');
  const meta = tx.meta || {};
  const msg = tx.transaction.message || {};
  const keys = msg.accountKeys || [];
  const idx = keys.findIndex((k) => (typeof k === 'string' ? k : k.pubkey) === walletAddress);
  const status = meta.err ? 'gagal' : 'berhasil';
  let solDelta = null;
  if (idx >= 0 && Array.isArray(meta.preBalances) && Array.isArray(meta.postBalances)) {
    solDelta = BigInt(meta.postBalances[idx]) - BigInt(meta.preBalances[idx]);
  }
  let tokenDelta = null;
  const pre = (meta.preTokenBalances || []).filter((b) => b.mint === usdcMint && b.owner === walletAddress);
  const post = (meta.postTokenBalances || []).filter((b) => b.mint === usdcMint && b.owner === walletAddress);
  const preAmt = pre.length ? pre[0].uiTokenAmount : null;
  const postAmt = post.length ? post[0].uiTokenAmount : null;
  if (preAmt && postAmt && preAmt.uiAmountString !== postAmt.uiAmountString) {
    const d = Number(postAmt.uiAmountString) - Number(preAmt.uiAmountString);
    tokenDelta = { mint: usdcMint, uiAmountString: String(Math.abs(d)), direction: d < 0 ? 'kirim' : 'terima' };
  } else if (postAmt && !preAmt) {
    tokenDelta = { mint: usdcMint, uiAmountString: postAmt.uiAmountString, direction: 'terima' };
  } else if (preAmt && !postAmt) {
    tokenDelta = { mint: usdcMint, uiAmountString: preAmt.uiAmountString, direction: 'kirim' };
  }
  let kind = 'lainnya';
  if (tokenDelta) kind = tokenDelta.direction;
  else if (solDelta !== null && solDelta !== 0n) kind = solDelta < 0n ? 'kirim' : 'terima';
  return {
    signature: tx.transaction.signatures ? tx.transaction.signatures[0] : '',
    time: tx.blockTime || null,
    status,
    solDeltaLamports: solDelta,
    tokenDelta,
    kind,
  };
}
