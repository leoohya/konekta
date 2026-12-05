// Solana Pay Demo — UI logic (static, no backend, devnet only).
// Read operations use raw JSON-RPC over fetch (no library needed).
// Sending needs @solana/web3.js (CDN) to build the transaction; the user's own
// wallet (Phantom/Solflare) signs it. This app never sees or stores a key.
import {
  DEVNET_RPC, USDC_MINT, USDC_DECIMALS, SOL_DECIMALS,
  isValidAddress, validateAmount, toBaseUnits, fromBaseUnits, lamportsToSol, formatSol,
  isSufficientBalance, buildSolanaPayUrl, shortAddress,
  explorerTxUrl, explorerAddressUrl, formatTime, extractTxSummary,
} from './lib/pay.js';

const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const SYSVAR_RENT_ID = 'SysvarRent111111111111111111111111111111111';
const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';
const FEE_BUFFER_LAMPORTS = 10_000n; // buffer for fee validation (real fee ~5.000 lamports)
const ATA_RENT_LAMPORTS = 2_039_280n; // rent-exempt minimum for a token account (165 bytes)

const $ = (id) => document.getElementById(id);

const state = {
  address: null,        // current wallet / viewed address
  connected: false,     // true when a wallet is connected (can send)
  provider: null,       // injected wallet provider
  providerName: '',
  solLamports: null,    // bigint | null (null = unknown)
  usdcRaw: null,        // { amount: string (base units), uiAmountString: string } | null
  usdcDecimals: USDC_DECIMALS,
  usdcKnown: false,
  history: [],
  sendDraft: null,
};

// ------------------------------------------------------------ RPC (fetch) --
async function rpc(method, params = []) {
  // RPC devnet publik membatasi laju (429) — coba lagi dengan jeda.
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(DEVNET_RPC, {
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
    const old = btn.textContent;
    btn.textContent = 'Disalin ✓';
    setTimeout(() => { btn.textContent = old; }, 1500);
  }
}

// ------------------------------------------------------------ wallet -------
function detectProvider() {
  if (window.solana && window.solana.isPhantom) return { provider: window.solana, name: 'Phantom' };
  if (window.solflare && window.solflare.isSolflare) return { provider: window.solflare, name: 'Solflare' };
  if (window.solana) return { provider: window.solana, name: 'Wallet' };
  return null;
}

async function connectWallet() {
  setError($('wallet-error'), null);
  const found = detectProvider();
  if (!found) {
    setError($('wallet-error'), 'Tidak ada wallet terdeteksi di browser ini. Pasang Phantom atau Solflare, atau pakai mode lihat alamat di bawah.');
    return;
  }
  try {
    const resp = await found.provider.connect();
    const address = resp.publicKey.toString();
    state.provider = found.provider;
    state.providerName = found.name;
    state.connected = true;
    await enterAddress(address, true);
    $('wallet-hint').textContent = `Terhubung ke ${found.name}. Transaksi ditandatangani di wallet kamu.`;
  } catch (e) {
    setError($('wallet-error'), `Gagal menghubungkan wallet: ${friendlyWalletError(e)}`);
  }
}

function friendlyWalletError(e) {
  const msg = String((e && e.message) || e);
  if (/user rejected/i.test(msg) || /4001/.test(msg)) return 'Koneksi ditolak di wallet.';
  return msg;
}

function disconnectWallet() {
  try { state.provider && state.provider.disconnect && state.provider.disconnect(); } catch { /* abaikan */ }
  state.provider = null; state.connected = false; state.providerName = '';
  state.address = null; state.solLamports = null; state.usdcRaw = null; state.usdcKnown = false; state.history = [];
  $('wallet-hint').textContent = 'Mendukung Phantom dan Solflare di browser. Transaksi ditandatangani di wallet kamu sendiri.';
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
      `<a href="${explorerAddressUrl(state.address)}" target="_blank" rel="noopener">Explorer ↗</a>`;
  } else {
    status.textContent = 'Belum terhubung.';
  }
  show($('btn-disconnect'), !!state.address);
  $('btn-connect').textContent = state.connected ? 'Terhubung ✓' : 'Hubungkan Wallet';
  $('btn-connect').disabled = state.connected;
  show($('send-needs-wallet'), !state.connected);
  show($('send-form'), state.connected);
}

// ------------------------------------------------------------ balances -----
async function loadBalances() {
  setError($('balance-error'), null);
  show($('balance-empty'), false);
  show($('balance-list'), true);
  $('bal-sol').textContent = 'Memuat…';
  $('bal-usdc').textContent = 'Memuat…';
  try {
    const [bal, tokenAccounts, supply] = await Promise.all([
      rpc('getBalance', [state.address]),
      rpc('getTokenAccountsByOwner', [state.address, { mint: USDC_MINT }, { encoding: 'jsonParsed' }]),
      rpc('getTokenSupply', [USDC_MINT]).catch(() => null),
    ]);
    state.solLamports = BigInt(bal.value);
    $('bal-sol').textContent = formatSol(state.solLamports);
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
    $('usdc-mint-short').textContent = `${USDC_MINT.slice(0, 6)}…${USDC_MINT.slice(-7)}`;
    const link = $('addr-link');
    link.textContent = shortAddress(state.address, 8, 8);
    link.href = explorerAddressUrl(state.address);
    renderSendHint();
  } catch (e) {
    state.solLamports = null; state.usdcRaw = null; state.usdcKnown = false;
    $('bal-sol').textContent = 'tidak diketahui';
    $('bal-usdc').textContent = 'tidak diketahui';
    setError($('balance-error'), `Gagal memuat saldo: ${e.message}`);
  }
}

function renderSendHint() {
  const hint = $('send-balance-hint');
  if (state.solLamports !== null) hint.textContent = `(saldo ${formatSol(state.solLamports)})`;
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
      $('history-empty').textContent = 'Belum ada transaksi untuk alamat ini di devnet.';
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
    empty.textContent = 'Belum ada transaksi untuk alamat ini di devnet.';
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
      <a href="${explorerTxUrl(h.signature)}" target="_blank" rel="noopener">${shortAddress(h.signature, 6, 6)} ↗</a></div>
    </li>`;
  }).join('');
}

// ------------------------------------------------------------ receive ------
function currentPayUrl() {
  if (!state.address) return '';
  const amount = $('recv-amount').value.trim();
  const token = $('recv-token').value === 'USDC' ? USDC_MINT : undefined;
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
  $('cf-token').textContent = token === 'USDC' ? 'USDC (devnet)' : 'SOL';
  $('cf-amount').textContent = token === 'USDC' ? `${v.normalized} USDC` : `${v.normalized} SOL`;
  $('cf-to').textContent = to;
  $('cf-fee').textContent = token === 'USDC' ? '±0,00204 SOL (termasuk kemungkinan pembuatan akun token)' : '±0,000005 SOL';
  show($('send-confirm'), true);
  $('send-confirm').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function confirmSend() {
  const draft = state.sendDraft;
  if (!draft) return;
  const btn = $('btn-send-confirm');
  btn.disabled = true;
  btn.textContent = 'Mengirim…';
  setError($('send-error'), null);
  show($('send-result'), false);
  try {
    const sig = await doSend(draft);
    show($('send-confirm'), false);
    state.sendDraft = null;
    $('send-result-text').textContent = `Terkirim! Signature: ${shortAddress(sig, 8, 8)} (TESTNET — bukan uang asli)`;
    const link = $('send-result-link');
    link.href = explorerTxUrl(sig);
    show($('send-result'), true);
    $('send-to').value = '';
    $('send-amount').value = '';
    await Promise.all([loadBalances(), loadHistory()]);
  } catch (e) {
    setError($('send-error'), `Gagal mengirim: ${friendlyWalletError(e)}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Konfirmasi & Kirim';
  }
}

async function doSend(draft) {
  const W3 = web3();
  const connection = new W3.Connection(DEVNET_RPC, 'confirmed');
  const fromPubkey = new W3.PublicKey(state.address);
  const toPubkey = new W3.PublicKey(draft.to);
  const mint = new W3.PublicKey(USDC_MINT);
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

// ------------------------------------------------------------ tabs & init --
function switchTab(name) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
}

function init() {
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
  $('btn-send-cancel').addEventListener('click', () => { show($('send-confirm'), false); state.sendDraft = null; });
  $('btn-copy-address').addEventListener('click', (e) => copyText(state.address || '', e.currentTarget));
  $('btn-copy-url').addEventListener('click', (e) => copyText($('recv-url').value, e.currentTarget));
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
  // mode hanya-baca dari ?alamat=
  const params = new URLSearchParams(window.location.search);
  const addr = params.get('alamat');
  if (addr && isValidAddress(addr)) {
    $('input-address').value = addr;
    enterAddress(addr, false);
  } else if (addr) {
    setError($('wallet-error'), 'Parameter ?alamat= tidak valid.');
  }
  renderWallet();
  renderHistory();
  renderReceive();
}

init();
