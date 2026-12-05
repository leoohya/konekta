// Solana Pay Demo — pure functions (no dependencies).
// Shared by the browser app (app.js) and the Node tests (test/pay.test.js).
// Nothing here touches the network, a wallet, or any secret.

export const DEVNET_RPC = 'https://api.devnet.solana.com';
export const USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'; // Circle USDC devnet, verified via Circle docs + devnet RPC (owner = Token program, 82 bytes, 6 decimals)
export const USDC_DECIMALS = 6;
export const SOL_DECIMALS = 9;
export const LAMPORTS_PER_SOL = 1_000_000_000n;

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

// ---------------------------------------------------------------- display --
export function shortAddress(addr, head = 4, tail = 4) {
  if (typeof addr !== 'string' || addr.length <= head + tail + 1) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

export function explorerTxUrl(signature) {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export function explorerAddressUrl(address) {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`;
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
