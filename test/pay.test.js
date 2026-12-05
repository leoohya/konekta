// Tests for lib/pay.js — run with: node --test test/pay.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  USDC_MINT, SOL_DECIMALS, USDC_DECIMALS,
  base58Decode, isValidAddress,
  validateAmount, toBaseUnits, fromBaseUnits, lamportsToSol, solToLamports, formatSol,
  isSufficientBalance,
  buildSolanaPayUrl, parseSolanaPayUrl,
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
