// Tests for lib/pay.js — run with: node --test test/pay.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  USDC_MINT, MAINNET_USDC_MINT, SOL_DECIMALS, USDC_DECIMALS, COINGECKO_PRICE_URL, QUOTE_TTL_MS,
  NETWORKS, NETWORK_IDS, DEFAULT_NETWORK_ID, isValidNetworkId, getNetwork,
  base58Decode, isValidAddress,
  validateAmount, toBaseUnits, fromBaseUnits, lamportsToSol, solToLamports, formatSol,
  isSufficientBalance,
  buildSolanaPayUrl, parseSolanaPayUrl,
  parseIdrAmount, formatIdr, formatIdrDecimal,
  idrToCryptoUnits, idrToCrypto,
  quoteExpiresAt, quoteRemainingMs, isQuoteExpired, formatCountdown,
  parseBillLink, RECEIPT_STATUSES, receiptStatusFromSignatureStatus, buildReceipt,
  shortAddress, explorerTxUrl, explorerAddressUrl, formatTime,
  extractTxSummary,
} from '../lib/pay.js';

const DEMO_ADDR = 'AVm1wwtnLtsdJSpgz8S2SfC4JDepipEwBpLYuHgQ25Yb'; // real devnet address, used only as test data

describe('base58 / address', () => {
  it('decodes the system program address to 32 zero bytes', () => {
    const b = base58Decode('11111111111111111111111111111111');
    assert.equal(b.length, 32);
    assert.ok(b.every((x) => x === 0));
  });
  it('throws on characters outside the alphabet', () => {
    for (const bad of ['0', 'O', 'l', 'I', 'hello world']) {
      assert.throws(() => base58Decode(bad), /invalid base58/);
    }
  });
  it('accepts real devnet addresses, rejects the rest', () => {
    assert.equal(isValidAddress(DEMO_ADDR), true);
    assert.equal(isValidAddress(USDC_MINT), true);
    assert.equal(isValidAddress(''), false);
    assert.equal(isValidAddress('AVm1wwtn'), false); // too short, decodes to < 32 bytes
    assert.equal(isValidAddress('AVm1wwtnLtsdJSpgz8S2SfC4JDepipEwBpLYuHgQ25Yb0'), false); // '0' invalid
    assert.equal(isValidAddress('not an address'), false);
  });
});

describe('validateAmount', () => {
  it('accepts normal SOL amounts', () => {
    assert.deepEqual(validateAmount('1.5', SOL_DECIMALS), { ok: true, normalized: '1.5' });
    assert.deepEqual(validateAmount('0.000000001', SOL_DECIMALS), { ok: true, normalized: '0.000000001' });
    assert.deepEqual(validateAmount(' 2 ', SOL_DECIMALS), { ok: true, normalized: '2' });
    assert.deepEqual(validateAmount('1.500', SOL_DECIMALS), { ok: true, normalized: '1.5' });
  });
  it('rejects zero, negative, empty and garbage for sending', () => {
    assert.equal(validateAmount('0', SOL_DECIMALS).ok, false);
    assert.equal(validateAmount('-1', SOL_DECIMALS).ok, false);
    assert.equal(validateAmount('', SOL_DECIMALS).ok, false);
    assert.equal(validateAmount('abc', SOL_DECIMALS).ok, false);
    assert.equal(validateAmount('1e3', SOL_DECIMALS).ok, false);
    assert.equal(validateAmount('1,5', SOL_DECIMALS).ok, false);
  });
  it('rejects more decimals than the token allows', () => {
    assert.equal(validateAmount('0.0000000001', SOL_DECIMALS).ok, false); // 10 dp > 9
    assert.equal(validateAmount('0.0000001', USDC_DECIMALS).ok, false); // 7 dp > 6
    assert.equal(validateAmount('0.000001', USDC_DECIMALS).ok, true); // exactly 6
  });
  it('allows zero when explicitly permitted (QR amount)', () => {
    assert.equal(validateAmount('0', SOL_DECIMALS, { allowZero: true }).ok, true);
  });
});

describe('unit conversion', () => {
  it('converts SOL <-> lamports exactly with BigInt', () => {
    assert.equal(solToLamports('1.5'), 1_500_000_000n);
    assert.equal(solToLamports('0.000000001'), 1n);
    assert.equal(lamportsToSol(1_500_000_000n), '1.5');
    assert.equal(lamportsToSol(1n), '0.000000001');
    assert.equal(toBaseUnits('0.000001', USDC_DECIMALS), 1n);
    assert.equal(fromBaseUnits(1n, USDC_DECIMALS), '0.000001');
    assert.equal(fromBaseUnits(1234567n, USDC_DECIMALS), '1.234567');
  });
  it('formats SOL for display', () => {
    assert.equal(formatSol(1_500_000_000n), '1.5 SOL');
    assert.equal(formatSol(0n), '0 SOL');
  });
  it('checks balance sufficiency including fees', () => {
    assert.equal(isSufficientBalance(1000n, 900n, 100n), true);
    assert.equal(isSufficientBalance(1000n, 901n, 100n), false);
    assert.equal(isSufficientBalance(1000n, 1000n), true);
  });
});

describe('Solana Pay URL', () => {
  it('builds a SOL transfer URL exactly as the spec', () => {
    const url = buildSolanaPayUrl({
      recipient: DEMO_ADDR, amount: '1.5', label: 'Toko Kopi', message: 'Terima kasih',
    });
    assert.equal(url, `solana:${DEMO_ADDR}?amount=1.5&label=Toko+Kopi&message=Terima+kasih`);
  });
  it('builds a USDC transfer URL with spl-token', () => {
    const url = buildSolanaPayUrl({ recipient: DEMO_ADDR, amount: '0.01', token: USDC_MINT, label: 'Toko' });
    assert.ok(url.includes(`spl-token=${USDC_MINT}`));
    assert.ok(url.includes('amount=0.01'));
    assert.ok(url.startsWith(`solana:${DEMO_ADDR}?`));
  });
  it('omits amount when not given (wallet asks the user)', () => {
    const url = buildSolanaPayUrl({ recipient: DEMO_ADDR, label: 'Toko' });
    assert.equal(url, `solana:${DEMO_ADDR}?label=Toko`);
    assert.ok(!url.includes('amount='));
  });
  it('rejects bad recipient, bad amount, bad mint', () => {
    assert.throws(() => buildSolanaPayUrl({ recipient: 'nope', amount: '1' }), /penerima/);
    assert.throws(() => buildSolanaPayUrl({ recipient: DEMO_ADDR, amount: 'abc' }), /Jumlah/);
    assert.throws(() => buildSolanaPayUrl({ recipient: DEMO_ADDR, amount: '0.0000001', token: USDC_MINT }), /Jumlah/);
    assert.throws(() => buildSolanaPayUrl({ recipient: DEMO_ADDR, token: 'nope' }), /mint/);
  });
  it('round-trips through parse', () => {
    const url = buildSolanaPayUrl({
      recipient: DEMO_ADDR, amount: '2.25', token: USDC_MINT, label: 'Warung', message: 'Bayar', memo: 'INV-1',
    });
    const p = parseSolanaPayUrl(url);
    assert.equal(p.recipient, DEMO_ADDR);
    assert.equal(p.amount, '2.25');
    assert.equal(p.token, USDC_MINT);
    assert.equal(p.label, 'Warung');
    assert.equal(p.message, 'Bayar');
    assert.equal(p.memo, 'INV-1');
    assert.throws(() => parseSolanaPayUrl('https://example.com'), /solana:/);
  });
});

describe('display helpers', () => {
  it('shortens addresses and builds devnet explorer links', () => {
    assert.equal(shortAddress(DEMO_ADDR), 'AVm1…25Yb');
    assert.equal(shortAddress('abc'), 'abc');
    assert.ok(explorerTxUrl('sig123').includes('cluster=devnet'));
    assert.ok(explorerTxUrl('sig123').startsWith('https://explorer.solana.com/tx/sig123'));
    assert.ok(explorerAddressUrl(DEMO_ADDR).includes('cluster=devnet'));
  });
  it('formats unix time in Indonesian', () => {
    const s = formatTime(1796480591);
    assert.ok(typeof s === 'string' && s.length > 5);
    assert.equal(formatTime(0), '—');
    assert.equal(formatTime(null), '—');
  });
});

describe('Merchant Mode — parseIdrAmount / formatIdr', () => {
  it('accepts plain digits and Indonesian thousand separators', () => {
    assert.deepEqual(parseIdrAmount('200000'), { ok: true, amount: '200000' });
    assert.deepEqual(parseIdrAmount('200.000'), { ok: true, amount: '200000' });
    assert.deepEqual(parseIdrAmount('1.000.000'), { ok: true, amount: '1000000' });
    assert.deepEqual(parseIdrAmount('  50.000 '), { ok: true, amount: '50000' });
  });
  it('rejects zero, negative, decimals, commas and malformed separators', () => {
    assert.equal(parseIdrAmount('0').ok, false);
    assert.equal(parseIdrAmount('0.000').ok, false);
    assert.equal(parseIdrAmount('-5000').ok, false);
    assert.equal(parseIdrAmount('').ok, false);
    assert.equal(parseIdrAmount('200,000').ok, false); // koma bukan pemisah ribuan di sini
    assert.equal(parseIdrAmount('200.00').ok, false); // kelompok harus 3 digit
    assert.equal(parseIdrAmount('200..000').ok, false);
    assert.equal(parseIdrAmount('Rp200.000').ok, false);
    assert.equal(parseIdrAmount('abc').ok, false);
  });
  it('formats Rupiah with dot separators', () => {
    assert.equal(formatIdr('200000'), '200.000');
    assert.equal(formatIdr('1000000'), '1.000.000');
    assert.equal(formatIdr('500'), '500');
    assert.equal(formatIdrDecimal('18376.11'), '18.376,11');
    assert.equal(formatIdrDecimal('1044905'), '1.044.905');
    assert.equal(formatIdrDecimal('18377.40'), '18.377,4');
  });
});

describe('Merchant Mode — idrToCrypto (exact, rounded DOWN)', () => {
  it('converts Rp200.000 to USDC at Rp18.376,11 (truncated to 6 dp)', () => {
    assert.equal(idrToCrypto('200000', '18376.11', USDC_DECIMALS), '10.883696');
    assert.equal(idrToCryptoUnits('200000', '18376.11', USDC_DECIMALS), 10883696n);
  });
  it('converts Rp1.000.000 to SOL at Rp1.044.905 (truncated to 9 dp)', () => {
    assert.equal(idrToCrypto('1000000', '1044905', SOL_DECIMALS), '0.957024801');
  });
  it('is exact when the division has no remainder', () => {
    assert.equal(idrToCrypto('100000', '20000', USDC_DECIMALS), '5');
  });
  it('handles small bills below one unit of rate', () => {
    assert.equal(idrToCrypto('5000', '18376.11', USDC_DECIMALS), '0.272092');
  });
  it('never rounds UP — buyer never pays more than the bill value', () => {
    // float value is 10.88369627... — truncation keeps 10.883696, rounding would give 10.883697
    assert.notEqual(idrToCrypto('200000', '18376.11', USDC_DECIMALS), '10.883697');
  });
  it('rejects invalid Rupiah and invalid/zero rates', () => {
    assert.throws(() => idrToCrypto('0', '18376.11', USDC_DECIMALS), /Rupiah/);
    assert.throws(() => idrToCrypto('abc', '18376.11', USDC_DECIMALS), /Rupiah/);
    assert.throws(() => idrToCrypto('200000', '0', USDC_DECIMALS), /Kurs/);
    assert.throws(() => idrToCrypto('200000', '-5', USDC_DECIMALS), /Kurs/);
    assert.throws(() => idrToCrypto('200000', 'n/a', USDC_DECIMALS), /Kurs/);
  });
});

describe('Merchant Mode — quote lock (60 s)', () => {
  it('locks for exactly 60.000 ms', () => {
    assert.equal(QUOTE_TTL_MS, 60_000);
    assert.equal(quoteExpiresAt(1_000_000), 1_060_000);
  });
  it('reports remaining time and expiry', () => {
    assert.equal(quoteRemainingMs(1_060_000, 1_001_600), 58_400);
    assert.equal(quoteRemainingMs(1_060_000, 1_060_000), 0);
    assert.equal(quoteRemainingMs(1_060_000, 1_070_000), 0); // never negative
    assert.equal(isQuoteExpired(1_060_000, 1_059_999), false);
    assert.equal(isQuoteExpired(1_060_000, 1_060_000), true);
    assert.equal(isQuoteExpired(1_060_000, 1_060_001), true);
  });
  it('formats the countdown in seconds (rounded up — the clock shows 59 until 58.0)', () => {
    assert.equal(formatCountdown(58_400), '59 dtk');
    assert.equal(formatCountdown(58_000), '58 dtk');
    assert.equal(formatCountdown(59_001), '60 dtk');
    assert.equal(formatCountdown(0), '0 dtk');
    assert.equal(formatCountdown(-100), '0 dtk');
  });
  it('uses the public CoinGecko endpoint with no key', () => {
    assert.ok(COINGECKO_PRICE_URL.startsWith('https://api.coingecko.com/api/v3/simple/price'));
    assert.ok(COINGECKO_PRICE_URL.includes('ids=solana,usd-coin'));
    assert.ok(COINGECKO_PRICE_URL.includes('vs_currencies=idr,usd'));
    assert.ok(!COINGECKO_PRICE_URL.includes('key') && !COINGECKO_PRICE_URL.includes('api_key'));
  });
});

describe('Pay from bill link — parseBillLink', () => {
  it('parses a USDC bill link into payable fields', () => {
    const url = buildSolanaPayUrl({
      recipient: DEMO_ADDR, amount: '10.883696', token: USDC_MINT, label: 'Konekta', message: 'Kopi susu',
    });
    const b = parseBillLink(url);
    assert.equal(b.recipient, DEMO_ADDR);
    assert.equal(b.amount, '10.883696');
    assert.equal(b.token, 'USDC');
    assert.equal(b.tokenMint, USDC_MINT);
    assert.equal(b.label, 'Konekta');
    assert.equal(b.message, 'Kopi susu');
  });
  it('parses a SOL bill link (no spl-token)', () => {
    const b = parseBillLink(buildSolanaPayUrl({ recipient: DEMO_ADDR, amount: '0.5', label: 'Konekta' }));
    assert.equal(b.token, 'SOL');
    assert.equal(b.tokenMint, null);
    assert.equal(b.amount, '0.5');
  });
  it('rejects links without an amount, with zero, or with an unsupported token', () => {
    assert.throws(() => parseBillLink(buildSolanaPayUrl({ recipient: DEMO_ADDR, label: 'Konekta' })), /jumlah/);
    assert.throws(() => parseBillLink(`solana:${DEMO_ADDR}?amount=0`), /lebih dari 0/);
    const otherMint = 'So11111111111111111111111111111111111111112'; // wSOL mint — not supported here
    assert.throws(
      () => parseBillLink(`solana:${DEMO_ADDR}?amount=1&spl-token=${otherMint}`),
      /tidak didukung/,
    );
    assert.throws(() => parseBillLink('https://example.com/pay'), /solana:/);
    assert.throws(() => parseBillLink('solana:alamat-salah?amount=1'), /penerima/);
  });
});

describe('Receipt — status mapping & buildReceipt', () => {
  it('maps getSignatureStatuses entries to receipt status', () => {
    assert.equal(receiptStatusFromSignatureStatus({ confirmationStatus: 'confirmed', err: null }), 'lunas');
    assert.equal(receiptStatusFromSignatureStatus({ confirmationStatus: 'finalized', err: null }), 'lunas');
    assert.equal(receiptStatusFromSignatureStatus({ confirmationStatus: 'processed', err: null }), 'menunggu');
    assert.equal(receiptStatusFromSignatureStatus(null), 'menunggu'); // not found yet
    assert.equal(receiptStatusFromSignatureStatus(undefined), 'menunggu');
    assert.equal(receiptStatusFromSignatureStatus({ confirmationStatus: 'confirmed', err: { InstructionError: [0, 'x'] } }), 'gagal');
    assert.equal(receiptStatusFromSignatureStatus({ confirmationStatus: null, err: 'x' }), 'gagal');
  });
  it('builds a valid receipt object (network defaults to devnet)', () => {
    const r = buildReceipt({
      signature: 'sigABC123', amount: '10.883696', token: 'USDC',
      recipient: DEMO_ADDR, note: 'Kopi susu', status: 'lunas', time: 1796480591,
    });
    assert.deepEqual(r, {
      signature: 'sigABC123', amount: '10.883696', token: 'USDC',
      recipient: DEMO_ADDR, note: 'Kopi susu', status: 'lunas', time: 1796480591, network: 'devnet',
    });
    assert.ok(RECEIPT_STATUSES.includes('lunas') && RECEIPT_STATUSES.includes('menunggu') && RECEIPT_STATUSES.includes('gagal'));
  });
  it('keeps an explicit network on the receipt and rejects an unknown one', () => {
    const base = {
      signature: 'sigABC123', amount: '1', token: 'SOL',
      recipient: DEMO_ADDR, note: '', status: 'lunas', time: 1796480591,
    };
    assert.equal(buildReceipt({ ...base, network: 'mainnet' }).network, 'mainnet');
    assert.equal(buildReceipt({ ...base, network: 'testnet' }).network, 'testnet');
    assert.throws(() => buildReceipt({ ...base, network: 'localnet' }), /Jaringan/);
  });
  it('rejects malformed receipts', () => {
    const base = {
      signature: 'sigABC123', amount: '1', token: 'SOL',
      recipient: DEMO_ADDR, note: '', status: 'lunas', time: 1796480591,
    };
    assert.throws(() => buildReceipt({ ...base, signature: '' }), /Signature/);
    assert.throws(() => buildReceipt({ ...base, token: 'BTC' }), /Token/);
    assert.throws(() => buildReceipt({ ...base, recipient: 'salah' }), /penerima/);
    assert.throws(() => buildReceipt({ ...base, status: 'pending' }), /Status/);
    assert.throws(() => buildReceipt({ ...base, time: 0 }), /Waktu/);
    assert.throws(() => buildReceipt(null), /tidak valid/);
  });
});

describe('extractTxSummary', () => {
  const wallet = DEMO_ADDR;
  const other = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
  function baseTx(overrides = {}) {
    return {
      slot: 1,
      blockTime: 1796480591,
      transaction: {
        signatures: ['sigABC'],
        message: { accountKeys: [wallet, other] },
      },
      meta: {
        err: null,
        preBalances: [1_000_000_000, 0],
        postBalances: [2_000_000_000, 0],
        preTokenBalances: [],
        postTokenBalances: [],
        ...overrides.meta,
      },
      ...overrides.tx,
    };
  }
  it('detects an incoming SOL transfer', () => {
    const s = extractTxSummary(baseTx(), wallet);
    assert.equal(s.status, 'berhasil');
    assert.equal(s.kind, 'terima');
    assert.equal(s.solDeltaLamports, 1_000_000_000n);
    assert.equal(s.signature, 'sigABC');
    assert.equal(s.time, 1796480591);
  });
  it('detects an outgoing SOL transfer (delta negative)', () => {
    const tx = baseTx({ meta: { preBalances: [2_000_000_000, 0], postBalances: [999_995_000, 0] } });
    const s = extractTxSummary(tx, wallet);
    assert.equal(s.kind, 'kirim');
    assert.equal(s.solDeltaLamports, -1_000_005_000n);
  });
  it('marks a failed transaction', () => {
    const tx = baseTx({ meta: { err: { InstructionError: [0, 'Custom'] } } });
    assert.equal(extractTxSummary(tx, wallet).status, 'gagal');
  });
  it('detects a USDC receive from token balances', () => {
    const tx = baseTx({
      meta: {
        preBalances: [1_000_000_000, 0],
        postBalances: [999_995_000, 0],
        preTokenBalances: [],
        postTokenBalances: [{ mint: USDC_MINT, owner: wallet, uiTokenAmount: { uiAmountString: '20' } }],
      },
    });
    const s = extractTxSummary(tx, wallet);
    assert.equal(s.kind, 'terima');
    assert.equal(s.tokenDelta.uiAmountString, '20');
    assert.equal(s.tokenDelta.direction, 'terima');
  });
  it('detects a USDC send from token balances', () => {
    const tx = baseTx({
      meta: {
        preBalances: [1_000_000_000, 0],
        postBalances: [999_995_000, 0],
        preTokenBalances: [{ mint: USDC_MINT, owner: wallet, uiTokenAmount: { uiAmountString: '20' } }],
        postTokenBalances: [{ mint: USDC_MINT, owner: wallet, uiTokenAmount: { uiAmountString: '15.5' } }],
      },
    });
    const s = extractTxSummary(tx, wallet);
    assert.equal(s.kind, 'kirim');
    assert.equal(s.tokenDelta.uiAmountString, '4.5');
  });
  it('throws on a malformed transaction', () => {
    assert.throws(() => extractTxSummary(null, wallet), /tidak valid/);
    assert.throws(() => extractTxSummary({}, wallet), /tidak valid/);
  });
});

// ------------------------------------------------------------- PWA ---------
// Manifest, service worker, dan wiring install — dibaca langsung dari file
// repo (bukan dari asumsi), supaya perubahan yang merusak langsung ketahuan.
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/** Baca dimensi PNG dari chunk IHDR (tanpa dependensi): lebar di byte 16-19, tinggi di 20-23 (big-endian). */
function pngDimensions(path) {
  const buf = readFileSync(path);
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${path} bukan file PNG`);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', `${path} tanpa chunk IHDR`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe('PWA — manifest', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.webmanifest'), 'utf8'));
  it('parses and names the app Konekta', () => {
    assert.equal(manifest.name, 'Konekta');
    assert.equal(manifest.short_name, 'Konekta');
    assert.match(manifest.description, /devnet/i);
  });
  it('is standalone, portrait, rooted at the app itself', () => {
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.orientation, 'portrait');
    assert.equal(manifest.start_url, '.');
    assert.equal(manifest.scope, '.');
  });
  it('uses the app palette for theme and background', () => {
    assert.equal(manifest.theme_color, '#101c2e'); // header navy (styles.css .topbar)
    assert.equal(manifest.background_color, '#f4f6f8'); // latar halaman (styles.css --bg)
  });
  it('declares the three icons, all present on disk with exact dimensions', () => {
    const expected = [
      { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ];
    assert.deepEqual(manifest.icons, expected);
    for (const icon of expected) {
      const path = join(ROOT, icon.src);
      assert.ok(existsSync(path), `${icon.src} tidak ada di disk`);
      const [w, h] = icon.sizes.split('x').map(Number);
      assert.deepEqual(pngDimensions(path), { width: w, height: h }, `${icon.src} dimensinya salah`);
    }
  });
});

describe('PWA — service worker', () => {
  const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  it('exists and carries a cache version to bump on updates', () => {
    assert.match(sw, /const CACHE_VERSION = 'konekta-v\d+'/);
  });
  it('caches exactly the app shell (and nothing else)', () => {
    for (const file of ['index.html', 'app.js', 'styles.css', 'lib/pay.js', 'lib/phantom.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png']) {
      assert.ok(sw.includes(`'${file}'`), `sw.js tidak men-cache ${file}`);
    }
  });
  it('never references API hosts — no API response is ever cached', () => {
    assert.ok(!sw.includes('coingecko'), 'sw.js menyebut CoinGecko');
    assert.ok(!sw.includes('api.devnet'), 'sw.js menyebut RPC devnet');
    assert.ok(!sw.includes('jsdelivr') && !sw.includes('cdnjs'), 'sw.js menyebut CDN');
  });
  it('serves the shell cache-first and everything else network-only', () => {
    assert.ok(sw.includes('caches.match'), 'sw.js tidak memakai caches.match (cache-first)');
    assert.ok(sw.includes('caches.open'), 'sw.js tidak membuka cache');
    assert.ok(sw.includes('caches.delete'), 'sw.js tidak membersihkan cache lama');
  });
});

// ------------------------------------------- Phantom deep link -----------
// tweetnacl dipakai untuk test enkripsi (round-trip). Bila belum ter-install
// (jalankan: npm install), test kripto di-skip dengan pesan yang jelas —
// test murni lain tetap jalan.
import {
  PHANTOM_DEEPLINK_BASE, PHANTOM_CLUSTER, PHANTOM_SESSION_KEYS, PHANTOM_PENDING_SEND_TTL_MS,
  PHANTOM_PENDING_CONNECT_TTL_MS, PHANTOM_SESSION_TTL_MS,
  packStoredValue, unpackStoredValue,
  writePhantomStore, readPhantomStore, removePhantomStore, clearPhantomStores,
  generateDappKeypair, deriveSharedSecret,
  encryptPhantomPayload, decryptPhantomResponse,
  buildPhantomConnectUrl, buildPhantomSignPayload, buildPhantomSignAndSendUrl,
  parsePhantomReturn,
} from '../lib/phantom.js';
import { base58Encode } from '../lib/pay.js';

let nacl = null;
try {
  nacl = (await import('tweetnacl')).default;
} catch {
  nacl = null;
}
function skipIfNoNacl(t) {
  if (!nacl) {
    t.skip('tweetnacl belum ter-install — jalankan: npm install');
    return true;
  }
  return false;
}

describe('base58Encode', () => {
  it('round-trips with base58Decode, including leading zero bytes', () => {
    for (const s of [DEMO_ADDR, USDC_MINT, '11111111111111111111111111111111']) {
      assert.equal(base58Encode(base58Decode(s)), s);
    }
    assert.equal(base58Encode(new Uint8Array([0, 0, 0])), '111');
    assert.equal(base58Encode(new Uint8Array([0])), '1');
    assert.equal(base58Encode(new Uint8Array([])), '');
    assert.equal(base58Encode(new Uint8Array([255, 255])), base58Encode(base58Decode(base58Encode(new Uint8Array([255, 255])))));
  });
  it('rejects non-Uint8Array input', () => {
    assert.throws(() => base58Encode('abc'), /Uint8Array/);
    assert.throws(() => base58Encode([1, 2, 3]), /Uint8Array/);
  });
});

describe('Phantom deep link — URL builders', () => {
  const dappPub = base58Encode(new Uint8Array(32).fill(7));
  it('builds the connect URL with devnet cluster + redirect marker', () => {
    const url = buildPhantomConnectUrl({
      appUrl: 'https://leoohya.github.io/konekta/',
      redirectLink: 'https://leoohya.github.io/konekta/?phantom=connect',
      dappEncryptionPublicKey: dappPub,
    });
    assert.ok(url.startsWith(`${PHANTOM_DEEPLINK_BASE}/v1/connect?`), url);
    const p = new URL(url).searchParams;
    assert.equal(p.get('cluster'), 'devnet');
    assert.equal(p.get('cluster'), PHANTOM_CLUSTER);
    assert.equal(p.get('app_url'), 'https://leoohya.github.io/konekta/');
    assert.equal(p.get('redirect_link'), 'https://leoohya.github.io/konekta/?phantom=connect');
    assert.equal(p.get('dapp_encryption_public_key'), dappPub);
    assert.equal(base58Decode(p.get('dapp_encryption_public_key')).length, 32);
  });
  it('defaults cluster to devnet when not given', () => {
    const url = buildPhantomConnectUrl({
      appUrl: 'http://localhost:8000/',
      redirectLink: 'http://localhost:8000/?phantom=connect',
      dappEncryptionPublicKey: dappPub,
    });
    assert.equal(new URL(url).searchParams.get('cluster'), 'devnet');
  });
  it('rejects bad app_url, redirect_link, cluster and key', () => {
    const good = {
      appUrl: 'https://leoohya.github.io/konekta/',
      redirectLink: 'https://leoohya.github.io/konekta/?phantom=connect',
      dappEncryptionPublicKey: dappPub,
    };
    assert.throws(() => buildPhantomConnectUrl({ ...good, appUrl: 'notaurl' }), /app_url/);
    assert.throws(() => buildPhantomConnectUrl({ ...good, redirectLink: 'notaurl' }), /redirect_link/);
    assert.throws(() => buildPhantomConnectUrl({ ...good, cluster: '' }), /cluster/);
    assert.throws(() => buildPhantomConnectUrl({ ...good, dappEncryptionPublicKey: 'bukan base58!!' }), /base58/);
    assert.throws(() => buildPhantomConnectUrl({ ...good, dappEncryptionPublicKey: base58Encode(new Uint8Array(16)) }), /32 byte/);
    assert.throws(() => buildPhantomConnectUrl(null), /tidak valid/);
  });
  it('builds the signAndSendTransaction URL with nonce + payload + sign marker', () => {
    const url = buildPhantomSignAndSendUrl({
      dappEncryptionPublicKey: dappPub,
      nonceB58: base58Encode(new Uint8Array(24).fill(3)),
      redirectLink: 'https://leoohya.github.io/konekta/?phantom=sign',
      payloadB58: 'payloadBase58DiSini',
    });
    assert.ok(url.startsWith(`${PHANTOM_DEEPLINK_BASE}/v1/signAndSendTransaction?`), url);
    const p = new URL(url).searchParams;
    assert.equal(p.get('dapp_encryption_public_key'), dappPub);
    assert.equal(base58Decode(p.get('nonce')).length, 24);
    assert.equal(p.get('redirect_link'), 'https://leoohya.github.io/konekta/?phantom=sign');
    assert.equal(p.get('payload'), 'payloadBase58DiSini');
  });
  it('builds the sign payload with session + transaction + send_options', () => {
    const payload = buildPhantomSignPayload({ session: 'sess-abc', transactionB58: 'txBase58' });
    assert.deepEqual(payload, {
      session: 'sess-abc',
      transaction: 'txBase58',
      send_options: { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 },
    });
    assert.deepEqual(
      buildPhantomSignPayload({ session: 's', transactionB58: 't', sendOptions: { skipPreflight: true } }).send_options,
      { skipPreflight: true },
    );
    assert.throws(() => buildPhantomSignPayload({ session: '', transactionB58: 't' }), /Session/);
    assert.throws(() => buildPhantomSignPayload({ session: 's', transactionB58: '' }), /Transaksi/);
  });
});

describe('Phantom deep link — return parsing', () => {
  it('parses a connect return', () => {
    const r = parsePhantomReturn('?phantom=connect&phantom_encryption_public_key=PK123&nonce=N1&data=D1');
    assert.equal(r.kind, 'connect');
    assert.equal(r.error, null);
    assert.equal(r.phantomEncryptionPublicKey, 'PK123');
    assert.equal(r.nonce, 'N1');
    assert.equal(r.data, 'D1');
  });
  it('parses a sign return', () => {
    const r = parsePhantomReturn('?phantom=sign&phantom_encryption_public_key=PK9&nonce=N2&data=D2');
    assert.equal(r.kind, 'sign');
    assert.equal(r.error, null);
    assert.equal(r.data, 'D2');
  });
  it('parses a user rejection as an error, not a success', () => {
    const r = parsePhantomReturn('?phantom=connect&errorCode=userRejected&errorMessage=User%20rejected%20the%20request');
    assert.equal(r.kind, 'connect');
    assert.equal(r.error.code, 'userRejected');
    assert.match(r.error.message, /rejected/);
    assert.equal(r.data, null);
  });
  it('returns kind null when there is no phantom marker', () => {
    for (const q of ['', '?alamat=abc', '?phantom=other&data=x', '?phantom=']) {
      const r = parsePhantomReturn(q);
      assert.equal(r.kind, null, q);
      assert.equal(r.error, null);
    }
  });
  it('tolerates a missing data field (handled as incomplete by the app)', () => {
    const r = parsePhantomReturn('?phantom=connect&phantom_encryption_public_key=PK');
    assert.equal(r.kind, 'connect');
    assert.equal(r.data, null);
    assert.equal(r.nonce, null);
  });
});

describe('Phantom deep link — storage keys & TTLs', () => {
  it('uses konekta:phantom: keys with a TTL per kind of state', () => {
    for (const k of Object.values(PHANTOM_SESSION_KEYS)) {
      assert.match(k, /^konekta:phantom:/, k);
    }
    assert.equal(PHANTOM_PENDING_SEND_TTL_MS, 15 * 60 * 1000);
    assert.equal(PHANTOM_PENDING_CONNECT_TTL_MS, 10 * 60 * 1000);
    assert.equal(PHANTOM_SESSION_TTL_MS, 24 * 60 * 60 * 1000);
    assert.ok(PHANTOM_SESSION_KEYS.dappSecret && PHANTOM_SESSION_KEYS.sharedSecret
      && PHANTOM_SESSION_KEYS.session && PHANTOM_SESSION_KEYS.pendingSend);
  });
});

// --------------------------------- Phantom deep link — persistence ---------
// Penyimpanan deep link (diperbaiki 6 Des 2026): localStorage ber-TTL,
// bukan sessionStorage — supaya kembalian Phantom tetap bisa diproses bila
// Chrome Android membuang tab asal atau redirect membuka tab baru. Store
// di sini adalah tiruan in-memory (getItem/setItem/removeItem).
function fakeStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

describe('Phantom deep link — persistence (localStorage + TTL)', () => {
  const KEY = PHANTOM_SESSION_KEYS.dappSecret;
  it('packs and unpacks a value with its expiry', () => {
    const raw = packStoredValue('abc123', 600_000, 1_000_000);
    const obj = JSON.parse(raw);
    assert.equal(obj.v, 'abc123');
    assert.equal(obj.exp, 1_600_000);
    assert.equal(unpackStoredValue(raw, 1_599_999), 'abc123');
    assert.equal(unpackStoredValue(raw, 1_600_000), 'abc123'); // tepat di batas masih berlaku
    assert.equal(unpackStoredValue(raw, 1_600_001), null); // lewat batas -> kedaluwarsa
  });
  it('rejects malformed envelopes and raw values', () => {
    assert.equal(unpackStoredValue('', 1000), null);
    assert.equal(unpackStoredValue(null, 1000), null);
    assert.equal(unpackStoredValue('bukan-json', 1000), null);
    assert.equal(unpackStoredValue('{"v":"x"}', 1000), null); // tanpa exp
    assert.equal(unpackStoredValue('{"exp":9999}', 1000), null); // tanpa v
    assert.equal(unpackStoredValue('{"v":"x","exp":"nanti"}', 1000), null); // exp bukan angka
    assert.equal(unpackStoredValue('plain-raw-value', 1000), null);
  });
  it('writes to localStorage and reads it back within TTL', () => {
    const local = fakeStore();
    const session = fakeStore();
    writePhantomStore(local, KEY, 'secret-b58', PHANTOM_PENDING_CONNECT_TTL_MS, 1_000_000);
    assert.equal(
      readPhantomStore(local, session, KEY, PHANTOM_PENDING_CONNECT_TTL_MS, 1_000_000 + 9 * 60_000),
      'secret-b58',
    );
  });
  it('pending connect state expires after its 10-minute TTL', () => {
    assert.equal(PHANTOM_PENDING_CONNECT_TTL_MS, 10 * 60 * 1000);
    const local = fakeStore();
    const session = fakeStore();
    writePhantomStore(local, KEY, 'secret-b58', PHANTOM_PENDING_CONNECT_TTL_MS, 1_000_000);
    assert.equal(
      readPhantomStore(local, session, KEY, PHANTOM_PENDING_CONNECT_TTL_MS, 1_000_000 + 10 * 60_000 + 1),
      null,
    );
  });
  it('falls back to the legacy sessionStorage value when localStorage is empty', () => {
    const local = fakeStore();
    const session = fakeStore({ [KEY]: 'legacy-raw-secret' });
    assert.equal(
      readPhantomStore(local, session, KEY, PHANTOM_PENDING_CONNECT_TTL_MS, 1_000_000),
      'legacy-raw-secret',
    );
  });
  it('falls back to sessionStorage when the localStorage envelope expired', () => {
    const local = fakeStore();
    const session = fakeStore({ [KEY]: 'legacy-raw-secret' });
    writePhantomStore(local, KEY, 'baru', PHANTOM_PENDING_CONNECT_TTL_MS, 1_000_000);
    assert.equal(
      readPhantomStore(local, session, KEY, PHANTOM_PENDING_CONNECT_TTL_MS, 1_000_000 + 11 * 60_000),
      'legacy-raw-secret',
    );
  });
  it('returns null when nothing is stored anywhere', () => {
    assert.equal(readPhantomStore(fakeStore(), fakeStore(), KEY, PHANTOM_PENDING_CONNECT_TTL_MS, 1_000_000), null);
  });
  it('connected session persists for 24 hours, then expires', () => {
    assert.equal(PHANTOM_SESSION_TTL_MS, 24 * 60 * 60 * 1000);
    const local = fakeStore();
    const session = fakeStore();
    const key = PHANTOM_SESSION_KEYS.sharedSecret;
    writePhantomStore(local, key, 'shared-b58', PHANTOM_SESSION_TTL_MS, 1_000_000);
    assert.equal(
      readPhantomStore(local, session, key, PHANTOM_SESSION_TTL_MS, 1_000_000 + 23 * 60 * 60 * 1000),
      'shared-b58',
    );
    assert.equal(
      readPhantomStore(local, session, key, PHANTOM_SESSION_TTL_MS, 1_000_000 + 24 * 60 * 60 * 1000 + 1),
      null,
    );
  });
  it('pending send keeps its 15-minute TTL', () => {
    assert.equal(PHANTOM_PENDING_SEND_TTL_MS, 15 * 60 * 1000);
    const local = fakeStore();
    const session = fakeStore();
    const key = PHANTOM_SESSION_KEYS.pendingSend;
    writePhantomStore(local, key, '{"token":"SOL"}', PHANTOM_PENDING_SEND_TTL_MS, 1_000_000);
    assert.equal(
      readPhantomStore(local, session, key, PHANTOM_PENDING_SEND_TTL_MS, 1_000_000 + 14 * 60_000),
      '{"token":"SOL"}',
    );
    assert.equal(
      readPhantomStore(local, session, key, PHANTOM_PENDING_SEND_TTL_MS, 1_000_000 + 16 * 60_000),
      null,
    );
  });
  it('removePhantomStore deletes from both storages', () => {
    const local = fakeStore({ [KEY]: packStoredValue('a', 600_000, 1_000_000) });
    const session = fakeStore({ [KEY]: 'legacy' });
    removePhantomStore(local, session, KEY);
    assert.equal(local.getItem(KEY), null);
    assert.equal(session.getItem(KEY), null);
  });
  it('clearPhantomStores (disconnect) removes every Phantom key from both storages', () => {
    const local = fakeStore();
    const session = fakeStore();
    for (const k of Object.values(PHANTOM_SESSION_KEYS)) {
      local.setItem(k, packStoredValue('x', 600_000, 1_000_000));
      session.setItem(k, 'legacy');
    }
    clearPhantomStores(local, session);
    for (const k of Object.values(PHANTOM_SESSION_KEYS)) {
      assert.equal(local.getItem(k), null, k);
      assert.equal(session.getItem(k), null, k);
    }
  });
  it('writePhantomStore returns false when the store is blocked', () => {
    const blocked = {
      getItem: () => null,
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    };
    assert.equal(writePhantomStore(blocked, KEY, 'x', 600_000, 1_000_000), false);
    assert.equal(readPhantomStore(blocked, fakeStore(), KEY, 600_000, 1_000_000), null);
  });
});

describe('Phantom deep link — encrypt/decrypt round-trip', () => {
  it('derives a shared secret and round-trips a connect payload', (t) => {
    if (skipIfNoNacl(t)) return;
    const dapp = generateDappKeypair(nacl);
    const phantom = generateDappKeypair(nacl);
    assert.equal(dapp.publicKey.length, 32);
    assert.equal(dapp.secretKey.length, 32);
    const sharedA = deriveSharedSecret(nacl, base58Encode(phantom.publicKey), dapp.secretKey);
    const sharedB = deriveSharedSecret(nacl, base58Encode(dapp.publicKey), phantom.secretKey);
    assert.deepEqual(sharedA, sharedB); // kedua arah menurunkan secret yang sama
    const payload = { public_key: DEMO_ADDR, session: 'sess-xyz-123' };
    const { nonceB58, payloadB58 } = encryptPhantomPayload(nacl, payload, sharedA);
    assert.equal(base58Decode(nonceB58).length, nacl.box.nonceLength);
    const back = decryptPhantomResponse(nacl, payloadB58, nonceB58, sharedB);
    assert.deepEqual(back, payload);
  });
  it('round-trips a sign payload (signature response)', (t) => {
    if (skipIfNoNacl(t)) return;
    const dapp = generateDappKeypair(nacl);
    const phantom = generateDappKeypair(nacl);
    const shared = deriveSharedSecret(nacl, base58Encode(phantom.publicKey), dapp.secretKey);
    const { nonceB58, payloadB58 } = encryptPhantomPayload(nacl, { signature: 'sigABC123' }, shared);
    assert.deepEqual(decryptPhantomResponse(nacl, payloadB58, nonceB58, shared), { signature: 'sigABC123' });
  });
  it('fails decryption with the wrong secret or tampered data', (t) => {
    if (skipIfNoNacl(t)) return;
    const dapp = generateDappKeypair(nacl);
    const phantom = generateDappKeypair(nacl);
    const other = generateDappKeypair(nacl);
    const shared = deriveSharedSecret(nacl, base58Encode(phantom.publicKey), dapp.secretKey);
    const wrong = deriveSharedSecret(nacl, base58Encode(other.publicKey), dapp.secretKey);
    const { nonceB58, payloadB58 } = encryptPhantomPayload(nacl, { public_key: DEMO_ADDR }, shared);
    assert.throws(() => decryptPhantomResponse(nacl, payloadB58, nonceB58, wrong), /Gagal mendekripsi/);
    // data diutak-atik satu byte
    const bytes = base58Decode(payloadB58);
    bytes[0] ^= 1;
    assert.throws(() => decryptPhantomResponse(nacl, base58Encode(bytes), nonceB58, shared), /Gagal mendekripsi/);
    // nonce salah panjang
    assert.throws(
      () => decryptPhantomResponse(nacl, payloadB58, base58Encode(new Uint8Array(8)), shared),
      /Nonce/,
    );
    // base58 tidak valid
    assert.throws(() => decryptPhantomResponse(nacl, 'bukan base58!!', nonceB58, shared), /base58/);
  });
  it('rejects invalid keys when deriving the shared secret', (t) => {
    if (skipIfNoNacl(t)) return;
    const dapp = generateDappKeypair(nacl);
    assert.throws(() => deriveSharedSecret(nacl, 'pendek', dapp.secretKey), /tidak valid/);
    assert.throws(() => deriveSharedSecret(nacl, base58Encode(new Uint8Array(32)), new Uint8Array(16)), /tidak valid/);
    assert.throws(() => deriveSharedSecret(nacl, base58Encode(new Uint8Array(32)), 'bukan-bytes'), /tidak valid/);
  });
});

describe('Phantom deep link — wiring di index.html dan app.js', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const app = readFileSync(join(ROOT, 'app.js'), 'utf8');
  it('index.html memuat tweetnacl dari CDN (UMD) sebelum app.js', () => {
    assert.ok(html.includes('https://cdn.jsdelivr.net/npm/tweetnacl@1.0.3/nacl.min.js'), 'tidak ada script tweetnacl');
    assert.ok(html.indexOf('tweetnacl') < html.indexOf('app.js'), 'tweetnacl harus dimuat sebelum app.js');
  });
  it('index.html punya elemen status Phantom (hidden default)', () => {
    assert.ok(html.includes('id="phantom-status"'), 'tidak ada elemen phantom-status');
    assert.match(html, /id="phantom-status"[^>]*hidden/, 'phantom-status tidak hidden secara default');
  });
  it('app.js mengimplementasikan alur deep link (connect, return, sign, disconnect)', () => {
    assert.ok(app.includes('startPhantomDeeplinkConnect'), 'tidak ada startPhantomDeeplinkConnect');
    assert.ok(app.includes('handlePhantomReturn'), 'tidak ada handlePhantomReturn');
    assert.ok(app.includes('sendViaPhantomDeeplink'), 'tidak ada sendViaPhantomDeeplink');
    assert.ok(app.includes('navigateToPhantom'), 'tidak ada navigateToPhantom (hook verifikasi navigasi)');
    assert.ok(app.includes('buildPhantomConnectUrl'), 'tidak ada pemakaian buildPhantomConnectUrl');
    assert.ok(app.includes('buildPhantomSignAndSendUrl'), 'tidak ada pemakaian buildPhantomSignAndSendUrl');
    assert.ok(app.includes('clearPhantomSession'), 'disconnect tidak membersihkan sesi Phantom');
    // Sesi Phantom memakai localStorage ber-TTL (bertahan bila tab dibuang
    // Chrome saat di Phantom); sessionStorage hanya fallback lama.
    assert.ok(app.includes('readPhantomStore'), 'app.js tidak memakai readPhantomStore (localStorage + fallback)');
    assert.ok(app.includes('writePhantomStore'), 'app.js tidak memakai writePhantomStore');
    assert.ok(app.includes('clearPhantomStores'), 'disconnect tidak membersihkan kedua penyimpanan');
    assert.ok(app.includes('localStorage'), 'sesi Phantom harus memakai localStorage (bertahan antar tab)');
    assert.ok(app.includes('sessionStorage'), 'sessionStorage harus tetap dipakai sebagai fallback lama');
  });
  it('app.js memulihkan sesi deep link saat muat ulang dan memberi hint deep link bila tidak ada provider', () => {
    assert.ok(app.includes('restorePhantomSession'), 'tidak ada restorePhantomSession');
    assert.ok(app.includes('phantom.app'), 'tidak ada tautan/petunjuk phantom.app');
    assert.ok(app.includes('Membuka aplikasi Phantom'), 'tidak ada status "Membuka aplikasi Phantom"');
  });
});

describe('PWA — wiring di index.html dan app.js', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const app = readFileSync(join(ROOT, 'app.js'), 'utf8');
  it('index.html links the manifest and sets theme + iOS meta', () => {
    assert.ok(html.includes('<link rel="manifest" href="manifest.webmanifest">'), 'tidak ada link manifest');
    assert.ok(html.includes('<meta name="theme-color" content="#101c2e">'), 'tidak ada theme-color');
    assert.ok(html.includes('<meta name="color-scheme" content="light">'), 'tidak ada color-scheme light (browser HP bisa menggelapkan desain)');
    assert.ok(html.includes('<link rel="apple-touch-icon" href="icons/icon-192.png">'), 'tidak ada apple-touch-icon');
    assert.ok(html.includes('<meta name="apple-mobile-web-app-capable" content="yes">'), 'tidak ada apple-mobile-web-app-capable');
    assert.ok(html.includes('<meta name="apple-mobile-web-app-title" content="Konekta">'), 'tidak ada apple-mobile-web-app-title');
  });
  it('tombol Install ada di kartu Dompet dan tersembunyi secara default', () => {
    assert.ok(html.includes('id="btn-install"'), 'tidak ada tombol btn-install');
    assert.match(html, /id="btn-install"[^>]*hidden/, 'tombol Install tidak hidden secara default');
  });
  it('app.js mendaftarkan service worker hanya di https/localhost dan gagal diam-diam', () => {
    assert.ok(app.includes("navigator.serviceWorker.register('sw.js')"), 'tidak ada registrasi service worker');
    assert.ok(app.includes("'serviceWorker' in navigator"), 'tidak ada pengecekan dukungan service worker');
    assert.ok(app.includes("window.location.protocol === 'https:'"), 'tidak ada pengecekan https');
    assert.ok(app.includes("host === 'localhost'"), 'tidak ada pengecualian localhost');
  });
  it('app.js menangani beforeinstallprompt dan appinstalled', () => {
    assert.ok(app.includes("addEventListener('beforeinstallprompt'"), 'tidak ada handler beforeinstallprompt');
    assert.ok(app.includes("addEventListener('appinstalled'"), 'tidak ada handler appinstalled');
    assert.ok(app.includes('deferredInstallPrompt.prompt()'), 'tombol Install tidak memanggil prompt()');
  });
});

// ------------------------------------------- Desain (redesign visual) ----
// Hanya memeriksa wiring desain (font, tab segmented, hero saldo) —
// tampilan akhir diverifikasi lewat screenshot Playwright, bukan di sini.
describe('Desain — tipografi, tab segmented, hero saldo', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const css = readFileSync(join(ROOT, 'styles.css'), 'utf8');
  it('index.html memuat Plus Jakarta Sans dari Google Fonts', () => {
    assert.ok(html.includes('fonts.googleapis.com/css2?family=Plus+Jakarta+Sans'), 'tidak ada link Google Fonts Plus Jakarta Sans');
    assert.ok(html.includes('fonts.gstatic.com'), 'tidak ada preconnect fonts.gstatic.com');
  });
  it('styles.css memakai Plus Jakarta Sans dengan fallback font sistem', () => {
    assert.ok(css.includes('Plus Jakarta Sans'), 'font-family tidak menyebut Plus Jakarta Sans');
    assert.ok(css.includes('-apple-system'), 'tidak ada fallback font sistem');
  });
  it('styles.css menetapkan color-scheme light agar browser HP tidak menggelapkan desain', () => {
    assert.ok(css.includes('color-scheme: light'), 'tidak ada color-scheme: light di :root');
  });
  it('header memakai gradasi yang diawali navy #101c2e (theme_color PWA tetap valid)', () => {
    assert.ok(css.includes('.topbar'), 'tidak ada aturan .topbar');
    const topbar = css.slice(css.indexOf('.topbar'), css.indexOf('.topbar') + 400);
    assert.ok(topbar.includes('linear-gradient'), 'header bukan gradasi');
    assert.ok(topbar.includes('#101c2e'), 'gradasi header tidak diawali #101c2e');
  });
  it('tab memakai segmented control: slider + ikon SVG di tiap tab', () => {
    assert.ok(html.includes('class="tab-slider"'), 'tidak ada elemen .tab-slider');
    assert.ok(css.includes('.tab-slider'), 'tidak ada aturan .tab-slider');
    for (const tab of ['saldo', 'kirim', 'terima', 'merchant', 'riwayat']) {
      assert.ok(css.includes(`.tabs:has(.tab[data-tab="${tab}"].active)`), `tidak ada aturan :has untuk tab ${tab}`);
      assert.ok(html.includes(`data-tab="${tab}"`), `tidak ada tombol tab ${tab}`);
    }
    const nav = html.slice(html.indexOf('<nav class="tabs"'), html.indexOf('</nav>'));
    assert.equal((nav.match(/<svg/g) || []).length, 5, 'tiap tab harus punya 1 ikon SVG');
  });
  it('saldo memakai hero gradasi (balance-list punya class balance-hero)', () => {
    assert.ok(html.includes('id="balance-list" class="balance-hero"'), 'balance-list bukan hero');
    assert.ok(css.includes('.balance-hero'), 'tidak ada aturan .balance-hero');
    assert.ok(css.includes('.balance-hero .balance-row:first-child .token-amount'), 'angka SOL hero tidak diperbesar');
  });
  it('tombol aksi punya ikon SVG (salin, muat ulang, install)', () => {
    for (const id of ['btn-copy-address', 'btn-copy-url', 'btn-copy-bill-url', 'btn-bill-requote', 'btn-refresh', 'btn-price-refresh', 'btn-history-refresh', 'btn-install']) {
      const start = html.indexOf(`id="${id}"`);
      assert.ok(start >= 0, `tidak ada tombol ${id}`);
      const btn = html.slice(start, html.indexOf('</button>', start));
      assert.ok(btn.includes('<svg'), `tombol ${id} tidak punya ikon SVG`);
    }
  });
  it('copyText menyimpan innerHTML supaya ikon tombol salin kembali setelah "Disalin ✓"', () => {
    const app = readFileSync(join(ROOT, 'app.js'), 'utf8');
    assert.ok(app.includes('btn.innerHTML = old'), 'copyText tidak memulihkan innerHTML tombol');
  });
});

// ------------------------------------------- Jaringan (filter Devnet/Testnet/Mainnet) ----
// Keputusan USDC testnet (dicek 6 Des 2026, dua sumber independen):
// - Daftar resmi Circle (developers.circle.com/stablecoins/usdc-contract-addresses,
//   diperbarui 11 Nov 2026) hanya mencantumkan "Solana Devnet" untuk testnet —
//   TIDAK ada USDC Solana Testnet.
// - RPC testnet menolak mint devnet: getTokenSupply(4zMMC9...) di
//   api.testnet.solana.com -> "Invalid param: not a Token mint".
// Maka testnet di aplikasi ini SOL-only (usdcMint null, usdcSupported false).
// Mint mainnet EPjFWdd5... terverifikasi di RPC mainnet (6 desimal,
// supply ~8,02 miliar USDC).
describe('Networks — config & per-network behavior', () => {
  it('punya tepat 3 jaringan: devnet, testnet, mainnet', () => {
    assert.deepEqual(NETWORK_IDS, ['devnet', 'testnet', 'mainnet']);
    assert.deepEqual(Object.keys(NETWORKS).sort(), ['devnet', 'mainnet', 'testnet']);
  });
  it('default SELALU devnet — tidak pernah mainnet', () => {
    assert.equal(DEFAULT_NETWORK_ID, 'devnet');
  });
  it('RPC endpoint per jaringan benar', () => {
    assert.equal(NETWORKS.devnet.rpc, 'https://api.devnet.solana.com');
    assert.equal(NETWORKS.testnet.rpc, 'https://api.testnet.solana.com');
    assert.equal(NETWORKS.mainnet.rpc, 'https://api.mainnet-beta.solana.com');
  });
  it('cluster param Phantom + Explorer per jaringan benar', () => {
    assert.equal(NETWORKS.devnet.cluster, 'devnet');
    assert.equal(NETWORKS.testnet.cluster, 'testnet');
    assert.equal(NETWORKS.mainnet.cluster, 'mainnet-beta');
    assert.equal(NETWORKS.devnet.explorerCluster, 'devnet');
    assert.equal(NETWORKS.testnet.explorerCluster, 'testnet');
    assert.equal(NETWORKS.mainnet.explorerCluster, 'mainnet-beta');
  });
  it('USDC mint: devnet + mainnet terverifikasi, testnet TIDAK ADA (SOL-only)', () => {
    assert.equal(NETWORKS.devnet.usdcMint, USDC_MINT);
    assert.equal(NETWORKS.devnet.usdcMint, '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU');
    assert.equal(NETWORKS.mainnet.usdcMint, MAINNET_USDC_MINT);
    assert.equal(NETWORKS.mainnet.usdcMint, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
    assert.equal(NETWORKS.testnet.usdcMint, null);
    assert.equal(NETWORKS.testnet.usdcSupported, false);
    assert.equal(NETWORKS.devnet.usdcSupported, true);
    assert.equal(NETWORKS.mainnet.usdcSupported, true);
  });
  it('hanya mainnet yang isMainnet', () => {
    assert.equal(NETWORKS.devnet.isMainnet, false);
    assert.equal(NETWORKS.testnet.isMainnet, false);
    assert.equal(NETWORKS.mainnet.isMainnet, true);
  });
  it('petunjuk faucet per jaringan: devnet/testnet ada link, mainnet tidak ada faucet', () => {
    assert.equal(NETWORKS.devnet.faucetUrl, 'https://faucet.solana.com');
    assert.equal(NETWORKS.testnet.faucetUrl, 'https://faucet.solana.com');
    assert.equal(NETWORKS.mainnet.faucetUrl, null);
    assert.ok(NETWORKS.mainnet.faucetHint.includes('Tidak ada faucet'));
    assert.ok(NETWORKS.devnet.faucetHint.includes('faucet.solana.com'));
    assert.ok(NETWORKS.testnet.faucetHint.includes('USDC tidak tersedia'));
  });
  it('getNetwork fallback ke devnet untuk id tidak dikenal; isValidNetworkId ketat', () => {
    assert.equal(getNetwork('mainnet').id, 'mainnet');
    assert.equal(getNetwork('testnet').id, 'testnet');
    assert.equal(getNetwork('localnet').id, 'devnet');
    assert.equal(getNetwork('').id, 'devnet');
    assert.equal(getNetwork(undefined).id, 'devnet');
    assert.equal(isValidNetworkId('devnet'), true);
    assert.equal(isValidNetworkId('mainnet'), true);
    assert.equal(isValidNetworkId('localnet'), false);
    assert.equal(isValidNetworkId(''), false);
  });
  it('explorer URL mengikuti jaringan aktif (default devnet)', () => {
    assert.equal(explorerTxUrl('sig123'), 'https://explorer.solana.com/tx/sig123?cluster=devnet');
    assert.equal(explorerTxUrl('sig123', 'testnet'), 'https://explorer.solana.com/tx/sig123?cluster=testnet');
    assert.equal(explorerTxUrl('sig123', 'mainnet'), 'https://explorer.solana.com/tx/sig123?cluster=mainnet-beta');
    assert.equal(explorerAddressUrl(DEMO_ADDR, 'mainnet'), `https://explorer.solana.com/address/${DEMO_ADDR}?cluster=mainnet-beta`);
    assert.equal(explorerAddressUrl(DEMO_ADDR, 'bogus'), `https://explorer.solana.com/address/${DEMO_ADDR}?cluster=devnet`);
  });
  it('parseBillLink: USDC devnet hanya di devnet, USDC mainnet hanya di mainnet', () => {
    const devnetUsdc = buildSolanaPayUrl({ recipient: DEMO_ADDR, amount: '1', token: USDC_MINT, label: 'Konekta' });
    const mainnetUsdc = buildSolanaPayUrl({ recipient: DEMO_ADDR, amount: '1', token: MAINNET_USDC_MINT, label: 'Konekta' });
    assert.equal(parseBillLink(devnetUsdc, 'devnet').token, 'USDC');
    assert.equal(parseBillLink(mainnetUsdc, 'mainnet').token, 'USDC');
    assert.equal(parseBillLink(mainnetUsdc, 'mainnet').tokenMint, MAINNET_USDC_MINT);
    assert.throws(() => parseBillLink(devnetUsdc, 'mainnet'), /tidak didukung/);
    assert.throws(() => parseBillLink(mainnetUsdc, 'devnet'), /tidak didukung/);
  });
  it('parseBillLink: USDC ditolak di testnet (SOL-only); SOL diterima di semua jaringan', () => {
    const devnetUsdc = buildSolanaPayUrl({ recipient: DEMO_ADDR, amount: '1', token: USDC_MINT, label: 'Konekta' });
    assert.throws(() => parseBillLink(devnetUsdc, 'testnet'), /tidak didukung/);
    const sol = buildSolanaPayUrl({ recipient: DEMO_ADDR, amount: '0.5', label: 'Konekta' });
    for (const net of ['devnet', 'testnet', 'mainnet']) {
      assert.equal(parseBillLink(sol, net).token, 'SOL');
    }
  });
});

// Hanya memeriksa wiring (filter ada, ganti jaringan memutus wallet, panel
// konfirmasi ekstra mainnet ada) — perilaku akhir diverifikasi lewat
// screenshot Playwright, bukan di sini.
describe('Network filter — wiring di index.html, app.js, styles.css', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const css = readFileSync(join(ROOT, 'styles.css'), 'utf8');
  const app = readFileSync(join(ROOT, 'app.js'), 'utf8');
  const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  it('header punya filter segmented Devnet / Testnet / Mainnet + pill jaringan aktif', () => {
    assert.ok(html.includes('class="network-filter"'), 'tidak ada .network-filter di header');
    for (const net of ['devnet', 'testnet', 'mainnet']) {
      assert.ok(html.includes(`data-network="${net}"`), `tidak ada tombol filter ${net}`);
    }
    assert.ok(html.includes('class="net-btn active" data-network="devnet"'), 'devnet bukan default aktif di HTML');
    assert.ok(html.includes('id="network-pill"'), 'tidak ada #network-pill');
    assert.ok(html.includes('DEVNET · BUKAN UANG ASLI'), 'pill default bukan DEVNET · BUKAN UANG ASLI');
    assert.ok(!html.includes('badge-devnet'), 'badge statis lama masih ada di header');
  });
  it('styles.css punya warna per jaringan + pill per jaringan + varian mainnet merah', () => {
    assert.ok(css.includes('.network-filter'), 'tidak ada aturan .network-filter');
    assert.ok(css.includes('.net-btn.active[data-network="devnet"]'), 'tidak ada gaya aktif devnet');
    assert.ok(css.includes('.net-btn.active[data-network="testnet"]'), 'tidak ada gaya aktif testnet');
    assert.ok(css.includes('.net-btn.active[data-network="mainnet"]'), 'tidak ada gaya aktif mainnet');
    assert.ok(css.includes('.network-pill.pill-devnet'), 'tidak ada .pill-devnet');
    assert.ok(css.includes('.network-pill.pill-testnet'), 'tidak ada .pill-testnet');
    assert.ok(css.includes('.network-pill.pill-mainnet'), 'tidak ada .pill-mainnet');
    assert.ok(css.includes('.card.warn.mainnet'), 'tidak ada varian kotak peringatan mainnet');
    assert.ok(css.includes('.confirm.danger'), 'tidak ada gaya panel konfirmasi ekstra mainnet');
    assert.ok(css.includes('.btn.danger'), 'tidak ada gaya tombol bahaya mainnet');
  });
  it('kotak peringatan + footer + petunjuk faucet punya id dinamis', () => {
    assert.ok(html.includes('id="warn-box"'), 'tidak ada #warn-box');
    assert.ok(html.includes('id="warn-title"'), 'tidak ada #warn-title');
    assert.ok(html.includes('id="warn-text"'), 'tidak ada #warn-text');
    assert.ok(html.includes('id="faucet-hint"'), 'tidak ada #faucet-hint');
    assert.ok(html.includes('id="footer-network"'), 'tidak ada #footer-network');
    assert.ok(html.includes('id="footer-usdc"'), 'tidak ada #footer-usdc');
    assert.ok(html.includes('id="bill-network-note"'), 'tidak ada #bill-network-note');
    assert.ok(html.includes('id="cf-warn"'), 'tidak ada #cf-warn di panel konfirmasi');
  });
  it('app.js: ganti jaringan memutus wallet dan menyimpan pilihan (default devnet)', () => {
    assert.ok(app.includes('function switchNetwork(id)'), 'tidak ada switchNetwork');
    assert.ok(app.includes('disconnectWallet();'), 'switchNetwork tidak memutus wallet');
    assert.ok(app.includes('konekta:network:v1'), 'tidak ada kunci localStorage jaringan');
    assert.ok(app.includes('state.networkId = loadStoredNetwork()'), 'init tidak memuat jaringan tersimpan');
    assert.ok(app.includes('DEFAULT_NETWORK_ID'), 'default jaringan tidak memakai DEFAULT_NETWORK_ID');
    assert.ok(app.includes("b.addEventListener('click', () => switchNetwork(b.dataset.network))"), 'tombol filter tidak terhubung ke switchNetwork');
    assert.ok(app.includes('function renderNetwork()'), 'tidak ada renderNetwork');
    assert.ok(app.includes('MAINNET · UANG ASLI'), 'pill mainnet tidak ada di renderNetwork');
  });
  it('app.js: RPC, cluster Phantom, dan Explorer mengikuti jaringan aktif', () => {
    assert.ok(app.includes('currentNetwork().rpc'), 'rpc() tidak memakai RPC jaringan aktif');
    assert.ok(app.includes('cluster: currentNetwork().cluster'), 'deep link Phantom tidak memakai cluster jaringan aktif');
    assert.ok(app.includes('explorerAddressUrl(state.address, state.networkId)'), 'link Explorer alamat tidak mengikuti jaringan');
    assert.ok(app.includes('explorerTxUrl(h.signature, state.networkId)'), 'link Explorer riwayat tidak mengikuti jaringan');
    assert.ok(app.includes('explorerTxUrl(sig, state.networkId)'), 'link Explorer hasil kirim tidak mengikuti jaringan');
    assert.ok(app.includes('currentNetwork().usdcMint'), 'mint USDC tidak mengikuti jaringan aktif');
  });
  it('app.js: USDC dinonaktifkan di testnet (saldo, opsi token, kirim, tagihan)', () => {
    assert.ok(app.includes('function renderTokenOptions()'), 'tidak ada renderTokenOptions');
    assert.ok(app.includes('usdcOpt.disabled = !net.usdcSupported'), 'opsi USDC tidak dinonaktifkan di testnet');
    assert.ok(app.includes('net.usdcSupported'), 'loadBalances tidak memeriksa usdcSupported');
    assert.ok(app.includes("setError($('send-error'), 'USDC tidak tersedia di Testnet — pilih SOL.')"), 'reviewSend tidak menolak USDC di testnet');
    assert.ok(app.includes("setError($('bill-error'), 'USDC tidak tersedia di Testnet — pilih SOL.')"), 'createBill tidak menolak USDC di testnet');
  });
  it('app.js: struk hanya tampil di jaringan tempatnya dibuat', () => {
    assert.ok(app.includes('network: state.networkId'), 'struk baru tidak menyimpan jaringan');
    assert.ok(app.includes("(r.network || DEFAULT_NETWORK_ID) === state.networkId"), 'renderReceipts tidak memfilter struk per jaringan');
  });
  it('konfirmasi ekstra mainnet WAJIB sebelum kirim apa pun (kirim, link, tagihan)', () => {
    assert.ok(html.includes('id="send-confirm-mainnet"'), 'tidak ada panel konfirmasi ekstra mainnet');
    assert.ok(html.includes('id="btn-send-confirm-mainnet"'), 'tidak ada tombol kirim mainnet');
    assert.ok(html.includes('id="btn-send-cancel-mainnet"'), 'tidak ada tombol batal mainnet');
    assert.ok(html.includes('Transaksi ini memakai <b>UANG ASLI</b> dan <b>tidak bisa dibatalkan</b>'), 'panel mainnet tidak memuat peringatan uang asli');
    assert.ok(app.includes('currentNetwork().isMainnet && !draft.mainnetConfirmed'), 'confirmSend tidak menggerbang kirim mainnet');
    assert.ok(app.includes('state.sendDraft.mainnetConfirmed = true'), 'tombol mainnet tidak menandai draft terkonfirmasi');
    assert.ok(app.includes("$('mcf-token').textContent"), 'panel mainnet tidak mengisi token');
    assert.ok(app.includes("$('mcf-amount').textContent"), 'panel mainnet tidak mengisi jumlah');
    assert.ok(app.includes("$('mcf-to').textContent"), 'panel mainnet tidak mengisi penerima');
  });
  it('disconnectWallet membersihkan draft + panel mainnet (bug lama: renderBalances tidak ada)', () => {
    assert.ok(app.includes('function renderBalances()'), 'renderBalances tidak didefinisikan (tombol Putuskan melempar ReferenceError)');
    assert.ok(app.includes("show($('send-confirm-mainnet'), false)"), 'disconnect tidak menyembunyikan panel mainnet');
    assert.ok(app.includes('state.sendDraft = null;'), 'disconnect tidak membersihkan draft kirim');
  });
  it('styles.css: [hidden] menang atas display author (bug lama: tombol Putuskan/Install tetap tampil)', () => {
    assert.ok(css.includes('[hidden]'), 'tidak ada aturan [hidden] di styles.css');
    assert.ok(css.includes('display: none !important'), 'aturan [hidden] tidak memakai !important');
  });
  it('service worker cache dibump ke v5 (file shell berubah)', () => {
    assert.ok(sw.includes("CACHE_VERSION = 'konekta-v5'"), 'CACHE_VERSION bukan konekta-v5');
  });
});
