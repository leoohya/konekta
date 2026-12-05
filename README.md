# Konekta

Solana payment demo — send & receive **SOL and USDC** with Solana Pay QR, transaction history, and **Merchant Mode** (Rupiah bills at a live CoinGecko rate locked for 60 seconds). A static web app (no backend), mobile-first, in English. It supports three Solana networks: **Devnet, Testnet, and Mainnet** — picked with the filter in the header (default is always Devnet).

> ⚠️ **MAINNET = REAL MONEY.** On **Devnet/Testnet** all balances and transactions are worthless. On **Mainnet** transactions use real funds and **cannot be reversed** — before sending anything on Mainnet, the app asks for an extra confirmation (amount, token, recipient) that must be explicitly approved. This app **never asks for a seed phrase or private key** — never enter them anywhere.

## Running it (local)

The app uses ES modules, so it must be served over HTTP (it cannot be opened directly as `file://`):

```bash
cd konekta
python3 -m http.server 8000
# open http://localhost:8000 in the browser
```

It needs an internet connection: the web3.js and QRCode.js libraries load from a CDN, data comes from the active network's public RPC (`https://api.devnet.solana.com`, `https://api.testnet.solana.com`, or `https://api.mainnet-beta.solana.com`), and rates come from CoinGecko's public endpoint (`https://api.coingecko.com/api/v3/simple/price` — **no API key**).

## Network filter (Devnet / Testnet / Mainnet)

The app header has a three-network filter (segmented control) + a status pill for the active network:

| Network | Pill | Meaning |
|---|---|---|
| **Devnet** (default) | green "DEVNET · NOT REAL MONEY" | Free tokens from the faucet, worthless |
| **Testnet** | amber "TESTNET · NOT REAL MONEY" | Free tokens from the faucet, worthless; **SOL only** (see below) |
| **Mainnet** | red "MAINNET · REAL MONEY" | **Real funds, cannot be reversed** |

Rules that apply on every network:

- **Default is always Devnet** — never Mainnet, even if you last used Mainnet and then closed the tab (the choice is stored in localStorage, but an unrecognized value falls back to Devnet).
- **Switching networks = disconnect the wallet.** The Phantom session is tied to the old network's cluster, and the old network's balances/history/receipts must not show up as if they were the new network's data — so the wallet is disconnected and you have to connect again on the new network. Payment receipts only show on the network where they were created.
- **Phantom deep link + Explorer links** follow the active network (cluster `devnet` / `testnet` / `mainnet-beta`).
- **Merchant Mode and the live SOL price** work the same on every network — the CoinGecko rate is the market price, not a network price.
- **There is no USDC on Testnet.** Circle does not issue USDC on the Solana Testnet cluster (Circle's official list only names "Solana Devnet" for testing, and the testnet RPC rejects the devnet mint: "Invalid param: not a Token mint"). So on Testnet this app is **SOL-only**: the USDC option is disabled in every form (Send, Merchant, Receive) with a clear note. USDC is available on Devnet (`4zMMC9…JgZJDncDU`) and Mainnet (`EPjFWdd5…ZwyTDt1v`, both 6 decimals, both from Circle).

### Mainnet safety (read before sending on Mainnet)

1. **Extra confirmation before sending anything** (manual send, pay from a link, pay a Merchant bill): after the regular confirmation panel, a separate red panel appears showing the **exact amount, token, and recipient address** + the warning "This transaction uses **REAL MONEY** and **cannot be reversed**". Sending only happens if you press **"Yes, Send with Real Money"** on that panel.
2. **A red warning box** above the app replaces the amber box while Mainnet is active.
3. **No faucet on Mainnet** — SOL must be bought or transferred from another wallet (see below).
4. **Never tested with real funds.** Mainnet sending was never tried during the build — the first Mainnet send must be done by the user themselves, with a small amount first, and the risk is entirely theirs.

## Install as an app (PWA)

Konekta can be installed on a phone like a regular app — an icon on the home screen, opened fullscreen without the browser address bar:

- **Android (Chrome)**: open the demo in Chrome → menu ⋮ → **Install app** (or **Add to Home screen**). If the **"Install App"** button appears on the Wallet card, tap that.
- **iPhone (Safari)**: open the demo in Safari → **Share** button → **Add to Home Screen**.
- **Desktop (Chrome/Edge)**: the install icon in the address bar, or menu → Install.

After installing, the app still fetches prices, balances, and history from the network as usual — the service worker only caches the app's own files (so it opens fast / shows its shell offline), and **never** caches API responses. When the app updates, the cache version is bumped (`CACHE_VERSION` in `sw.js`) so devices pick up the latest version.

## Connect Phantom on a phone

Two ways — both sign in Phantom, not in Konekta; the deep-link cluster follows the active network (devnet / testnet / mainnet-beta):

- **Through the browser inside the Phantom app (the old way)**: open the **Phantom** app → the **Browser** tab inside Phantom → paste the Konekta demo link → there Phantom injects its wallet and the "Connect Wallet" button works like on a laptop.
- **Through a deep link, from a regular phone browser (the new way)**: open the demo in the phone's Chrome/Safari as usual → tap "Connect Wallet" → **the Phantom app opens** to approve the connection → you return to Konekta with the wallet connected. Sending works the same: tap "Confirm & Send" → Phantom opens for the signature → back to Konekta with a receipt. This is the flow the app in the demo video the user sent uses (exactly the same flow).
- **On a laptop**: use the Phantom extension in the browser as usual — click "Connect Wallet".
- **Honest note**: installing the PWA **does not change** anything about wallets — an app opened from the home screen has no browser extensions, so on a phone the wallet still connects via deep link or via the browser inside the Phantom app.

### How the deep link works (and Phantom's warning)

The deep link uses Phantom's official protocol (`https://phantom.app/ul/v1/connect` and `v1/signAndSendTransaction`, cluster following the active network):

1. When you tap connect, the app creates an **ephemeral X25519 keypair** (single-use, made in your browser) and opens Phantom with `dapp_encryption_public_key` + a `redirect_link` back to the app (`?phantom=connect`).
2. Phantom returns with `phantom_encryption_public_key`, `nonce`, and encrypted `data`; the app derives the shared secret (NaCl box) and decrypts the response → wallet address + session token.
3. When sending, the same transaction as usual is built in the app, encrypted with the shared secret, and sent to `v1/signAndSendTransaction` (`?phantom=sign`); Phantom returns the encrypted signature, then the app runs the same confirmation + receipt flow.
4. **What is stored**: in **localStorage with TTL** — the ephemeral dapp keypair (max 10 minutes, deleted once the connection succeeds), the shared secret + session token + wallet address (max 24 hours, so the wallet stays connected if the tab reloads), and the send draft waiting for a signature (max 15 minutes). sessionStorage is only read as a legacy fallback. **Never** the wallet's private key / seed phrase — the app never sees them.
5. Phantom's **"This app's identity cannot be verified"** warning is **normal, not a bug**: Phantom shows it for apps that are not verified yet (like this demo on GitHub Pages). You can still connect — just check the address/app name shown before approving.
6. **Limits**: a transaction's blockhash expires in ~60–90 seconds — if you linger too long in Phantom, the transaction is rejected and you can try sending again. The connection session survives if Chrome discards the tab while you're in Phantom (it is stored in localStorage) — the "Connection session not found" error only appears if the return comes more than 10 minutes after connecting, or if the browser storage was cleared.

## Getting free SOL (Devnet / Testnet)

- **Devnet**: open **https://faucet.solana.com** — pick the **Devnet** network, enter your wallet address, then claim (usually 2 SOL per request; there is a daily limit). Or via the Solana CLI: `solana airdrop 2 --url devnet` (needs a devnet CLI wallet).
- **Testnet**: open **https://faucet.solana.com** — pick the **Testnet** network. Same as devnet, just a different network.
- **Mainnet: no faucet.** Mainnet SOL must be bought (exchange) or transferred from another wallet — there is no free SOL on Mainnet.
- **Devnet USDC**: no official faucet is reliably available — ask someone who has devnet USDC, or swap devnet SOL on a devnet DEX. The devnet USDC mint this app uses: `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` (Circle, 6 decimals).
- **Testnet USDC: none.** Circle does not issue USDC on Solana Testnet — on Testnet only SOL can be used (see "Network filter").

## How to use

1. **Connect your wallet** — click "Connect Wallet" with Phantom or Solflare installed in the browser. All transactions are signed in your own wallet. (No wallet? Enter a Solana address in the "Solana Address" field, then click "View Balance & History" — read-only mode: you can view the balance, receive QR, and history, but you cannot send.)
2. **Balance** — shows the active network's SOL and USDC with a reload button, plus a **live SOL price in Rupiah and USD** ("SOL Price: RpX / $Y — Data by CoinGecko"), refreshed automatically every 60 seconds. If the rate fails to load (offline / rate limit), it shows "price unavailable" — the app never invents a price. On Testnet, the USDC row reads "not available on Testnet" (see "Network filter").
3. **Send** — pick a token (SOL/USDC; on Testnet only SOL), enter the recipient address and amount, then "Review Send" and "Confirm & Send". The app checks that the address is valid, the amount is > 0, and the balance is sufficient. **On Mainnet, an extra confirmation panel appears after that** (see "Mainnet safety"). After sending, it shows the signature + a link to Solana Explorer (active network) **and a digital receipt** (see below). Or **pay from a bill link**: paste a seller's Solana Pay URL → view the bill details → "Pay This Bill" fills the send form automatically (a USDC link is only accepted if its mint matches the active network).
4. **Receive** — your wallet address + a Solana Pay QR code (`solana:<address>?amount=...&label=...&message=...`). Fill in an amount/label/message (optional) to make a QR containing a payment request. The address and URL can be copied.
5. **Merchant** — create a bill in Rupiah: enter the amount (Rp) + a note (optional), choose USDC or SOL, then "Create Bill & Lock Rate". The app fetches the live CoinGecko rate, computes the exact matching crypto amount (computed exactly, rounded down so the buyer never pays more), then shows a QR + Solana Pay URL. **The rate is locked for 60 seconds** with a countdown ("Rate locked Rp18.xxx/USDC · 58s left"); after it expires, the rate refreshes automatically. A wallet must be connected — bills are paid to your wallet address. On Testnet only SOL can be picked; on Mainnet bills are paid with real money.
6. **History** — the last 10 transactions for that address (active network's RPC `getSignaturesForAddress`): success/failure status, amount, time, and Explorer links. Above it is **Payment Receipt**: a receipt for every send you made through the app, stored on this device (localStorage), with status **Settled** (confirmed on-chain), **Pending** (sent but not yet confirmed), or **Failed**. "Pending" receipts can be re-checked with the "Check status" button. **Receipts only show on the network where they were created** — switching networks hides the old network's receipts.

## Receipts: "Sent ≠ paid"

Sending alone does not count as settled. After a transaction is sent, the app watches the signature on the active network's RPC (`getSignatureStatuses`) for ~60 seconds: if the status is `confirmed`/`finalized`, the receipt reads **"Settled — confirmed on-chain"**; if time runs out, the receipt reads **"Sent — waiting for on-chain confirmation"** and can be checked again later from the History tab.

## Design

A modern fintech look, keeping the same brand (navy `#101c2e` + green `#19a974`, matching the "K" icon):

- **Header**: navy → green gradient (starting at `#101c2e`, so the PWA `theme_color` does not change), "K" logo, network filter segmented control (Devnet green / Testnet amber / Mainnet red) + active-network status pill below it (green "DEVNET · NOT REAL MONEY", amber "TESTNET · NOT REAL MONEY", red "MAINNET · REAL MONEY").
- **Typography**: Plus Jakarta Sans from the Google Fonts CDN, with a system-font fallback if the CDN is unreachable (the app still looks normal offline).
- **Balance hero**: navy-green gradient card with a large SOL number; live SOL price (IDR/USD) below it with a pulsing "live" dot.
- **Tabs**: segmented control — one rounded container with an active navy pill that slides (CSS `:has`, no JS; old browsers without `:has` use a navy background on the active tab as a fallback), SVG icon + label on each tab.
- **Cards & buttons**: soft-shadowed white cards with large rounded corners; green-gradient primary buttons with a press effect; inputs with a green focus ring; status pills ("Settled" green, "Pending" amber, "Failed" red) on soft backgrounds.
- **Touch**: minimum 44px touch targets, 150–200ms transitions when switching tabs and pressing buttons, smooth panel entrance animations (disabled when the user enables `prefers-reduced-motion`).

## Technical notes

- **Networks & USDC** (single source of truth: `NETWORKS` in `lib/pay.js`):
  | Network | RPC | Phantom / Explorer cluster | USDC (Circle, 6 decimals) |
  |---|---|---|---|
  | Devnet | `api.devnet.solana.com` | `devnet` | `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
  | Testnet | `api.testnet.solana.com` | `testnet` | **none — SOL-only** (Circle does not issue USDC on Solana Testnet; checked via Circle's official list + testnet RPC 6 Dec 2026) |
  | Mainnet | `api.mainnet-beta.solana.com` | `mainnet-beta` | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (supply ~8.02 billion USDC, checked via mainnet RPC 6 Dec 2026) |
  (Note: the 42-character address `…JgZJDnc` that sometimes circulates is wrong — it is missing two characters `DU` — and is rejected by the RPC.)
- **Solana Pay format** (spec v1): `solana:<recipient>?amount=<amount>&spl-token=<mint>&reference=<ref>&label=<label>&message=<message>&memo=<memo>`. Amounts in user units (SOL or token uiAmount), no scientific notation.
- **Sending USDC**: the app creates the recipient's token account (ATA) first if it does not exist yet — the cost is ±0.002 SOL, paid by the sender.
- **"Rate lock" is not an on-chain lock**: a bill's rate is a quote valid for 60 seconds, then recalculated from the latest CoinGecko rate. Nothing locks the price on the blockchain.
- **No push notifications**: there is no server, so there are no push notifications to the phone. What exists is the digital receipt inside the app (History tab) — its status updates when the app is opened / the "Check status" button is pressed.
- **RPC rate limits**: the public RPC rate-limits (HTTP 429). The app retries automatically up to 3 times with delays; history is also paced between calls. If a history row shows an amount of "—", it means that transaction's details could not be fetched because of the rate limit — its signature and status are still real.
- **CoinGecko rate limits**: the free public endpoint is limited (~10–30 calls/minute per IP). The app fetches the rate on open, every 60 seconds, and when creating a bill — if it hits the limit, it shows "price unavailable" / "failed to fetch the rate" and can be retried. No API key is used or stored.
- **Nothing is stored**: the app does not store, create, or display private keys/seed phrases. No backend, no database, no tracking. Only payment receipts + the network choice are stored in localStorage on your own device (clearable by clearing site data). Receipts stored before the English UI used Indonesian statuses (`lunas`/`menunggu`/`gagal`); they are migrated to `settled`/`pending`/`failed` on load.
- **Mainnet**: Mainnet sending has **never been tested with real funds** — the extra confirmation panel and the whole Mainnet flow were only tested with a mock wallet + real RPC data (see `BUILD.md`). The first Mainnet send must be done by the user themselves, with a small amount first.

## Project structure

```
index.html                  UI (mobile-first, English)
styles.css                  styles
app.js                      logic: wallet (injected + Phantom deep link), balance, send, receive, merchant, history + receipts (ES module)
                            + service worker registration & PWA install button
lib/pay.js                  pure functions: base58 (+encode), validation, conversion, Solana Pay URL, Rp->crypto conversion,
                            60 s rate lock, bill link parsing, receipt status, + NETWORKS config
                            (RPC/cluster/mint per network, default devnet)
lib/phantom.js              Phantom deep link protocol: connect/signAndSendTransaction URLs, NaCl box encryption/decryption,
                            parsing returns (?phantom=connect / ?phantom=sign), TTL localStorage
manifest.webmanifest        PWA manifest (name, colors, icons)
sw.js                       service worker: caches the app shell only, never caches APIs
icons/                      PWA icons: icon-192.png, icon-512.png, maskable-512.png (green "K" on navy)
test/pay.test.js            118 unit tests (node --test) — including Phantom encryption round-trips (needs tweetnacl)
                            + 22 network tests (config, mint, Explorer, per-network link parsing, filter & mainnet panel wiring)
package.json                devDependency tweetnacl (Node tests only) — run `npm install` once
scripts/screenshot.mjs      Playwright screenshots (9 views: 1–6 old + 7-testnet, 8-mainnet, 9-mainnet-confirm; real data)
scripts/pwa-check.mjs       Playwright PWA verification (manifest, service worker, 0 page errors)
scripts/phantom-check.mjs   Playwright Phantom deep link verification (7 cases: outgoing URL + simulated encrypted returns
                            + cluster following the active network, 0 page errors)
docs/screenshots/           screenshot results (1-home, 2-kirim, 3-terima, 4-riwayat, 5-merchant, 6-struk, 7-pwa,
                            7-testnet, 8-mainnet, 8-phantom-connect, 9-mainnet-confirm, 9-phantom-connected, 10-phantom-sign)
BUILD.md                    build & verification log
```

## Tests & screenshots

```bash
npm install                  # once — tweetnacl (devDependency, Node tests only)
node --test test/pay.test.js     # 118 tests, all must pass
node scripts/screenshot.mjs     # 9 Playwright screenshots, 0 page errors
node scripts/pwa-check.mjs      # PWA verification (manifest, service worker), 0 page errors
node scripts/phantom-check.mjs  # Phantom deep link verification (7 cases, including per-network cluster), 0 page errors
```

Verification details are in `BUILD.md`.
