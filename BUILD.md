# BUILD.md — Solana Pay Demo

Log build aplikasi demo pembayaran Solana (devnet). Dibangun 5 Des 2026 ~21:21–14:40 WIB atas persetujuan user ("ya nomor 1 boleh", 5 Des 21:21 WIB). BUKAN bagian dari hackathon CoinGecko. Tidak di-deploy/publish ke mana pun.

## Yang dibuat

Static web app (tanpa backend), Bahasa Indonesia, mobile-first, di `~/workspace/solana-pay-demo/`:

| File | Isi |
|---|---|
| `index.html` | UI: banner TESTNET, kartu dompet, 4 tab (Saldo / Kirim / Terima / Riwayat) |
| `styles.css` | gaya mobile-first |
| `app.js` | wallet (injected provider Phantom/Solflare + mode hanya-baca), saldo SOL+USDC devnet, kirim SOL/USDC (ATA + TransferChecked), QR Solana Pay, riwayat (getSignaturesForAddress + getTransaction), retry RPC |
| `lib/pay.js` | fungsi murni: base58, validasi alamat/jumlah, konversi SOL↔lamports (BigInt), build/parse URL Solana Pay, link Explorer, ringkasan tx |
| `test/pay.test.js` | 23 test unit |
| `scripts/screenshot.mjs` | screenshot Playwright + server lokal + forward proxy (lihat bawah) |
| `docs/screenshots/` | 1-home.png, 2-kirim.png, 3-terima.png, 4-riwayat.png |
| `README.md` | cara pakai + cara dapat SOL devnet gratis |

## Aturan keras — dipatuhi

- Devnet saja (`https://api.devnet.solana.com`). Tidak ada kode mainnet. Wallet mainnet user (make.fun `FadwdtQ…`) tidak dipakai.
- Tidak menyimpan/membuat/menampilkan private key atau seed phrase apa pun. Transaksi ditandatangani user di wallet-nya sendiri.
- Label "DEVNET · BUKAN UANG ASLI" di header + banner peringatan di setiap halaman.

## Fakta yang diverifikasi (bukan dikarang)

- **RPC devnet sehat** (`getHealth` → ok).
- **Mint USDC devnet DIKOREKSI**: alamat di brief (`…JgZJDnc`, 42 karakter) salah — kurang `DU` di akhir dan ditolak RPC ("WrongSize"). Alamat benar: `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` (44 karakter), diverifikasi ke Circle docs, eco.com, helius.dev, kobaru.io, dan RPC langsung: owner = program SPL Token, 82 byte, `getTokenSupply` 6 desimal, supply ~18,29 miliar USDC.
- **CDN terverifikasi bisa dimuat**: web3.js IIFE `https://cdn.jsdelivr.net/npm/@solana/web3.js@1.98.2/lib/index.iife.min.js` (HTTP 200), qrcodejs `https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js` (HTTP 200).
- **Wallet adapter UMD TIDAK ADA di CDN**: `@solana/wallet-adapter-base@0.9.27` dan `@solana/wallet-adapter-wallets@0.19.32` tidak punya bundle iife/umd (404). Maka aplikasi memakai injected-provider API (`window.solana` Phantom / `window.solflare` Solflare) + fallback alamat manual. Ini didokumentasikan jujur di README, bukan disembunyikan.
- **Format Solana Pay v1** diverifikasi ke spesifikasi solana.com + docs.rs + barcoder.ai: `solana:<penerima>?amount=<jumlah>&spl-token=<mint>&reference=<ref>&label=<label>&message=<pesan>&memo=<memo>`; penerima = pubkey base58 akun SOL native (bukan ATA); jumlah tanpa notasi ilmiah, maks 9 desimal SOL / desimal mint untuk token.
- **Alamat demo untuk screenshot** (dipakai hanya-baca): `AVm1wwtnLtsdJSpgz8S2SfC4JDepipEwBpLYuHgQ25Yb` — fee payer asli dari sebuah blok devnet, saldo ~12.766 SOL saat screenshot, aktif bertransaksi (saldo berubah antar load). Penerima di form kirim: `dv3qDFk1DTF36Z62bNvrCXe9sKATA6xvVy6A798xxAS` (vote account validator dari blok yang sama). **Tidak ada transaksi yang dikirim selama build/screenshot** — tombol "Konfirmasi & Kirim" tidak pernah diklik.

## Test

```
node --test test/pay.test.js
# tests 23, pass 23, fail 0 (6 suite)
```

Mencakup: validasi alamat base58 (termasuk string 43-karakter yang ternyata decode 32 byte), validasi jumlah (0 valid per spesifikasi Solana Pay), konversi SOL↔lamports BigInt, build/parse URL Solana Pay (SOL + USDC + reference/label/message/memo), link Explorer devnet, ringkasan transaksi (delta SOL, delta token, gagal). Dua ekspektasi awal yang salah sudah diperbaiki (bukan test yang dilonggarkan).

## Screenshot (Playwright, jujur)

```
node scripts/screenshot.mjs
# screenshots ok: 4/4, 0 page errors
```

- 390×844 (mobile), 4 tampilan: `1-home.png` (Saldo, saldo asli ~12.766 SOL), `2-kirim.png` (form terisi 0,5 SOL + panel konfirmasi), `3-terima.png` (QR Solana Pay + URL, label "Toko Kopi", pesan "Kopi susu"), `4-riwayat.png` (transaksi asli 5 Des 14.38 dengan jumlah −0,008023514 / −0,001271654 SOL + tautan Explorer).
- **Verifikasi visual**: keempatnya dibaca langsung — layout rapi, tidak ada teks terpotong/tumpang tindih, semua data asli (bukan fixture).
- **Kendala sandbox & perbaikan**: Chromium headless tidak bisa keluar internet langsung (proxy egress butuh auth + MITM TLS). Solusinya di `scripts/screenshot.mjs`: forward proxy CONNECT lokal (kredensial dibaca dari env `HTTPS_PROXY` saat runtime, tidak pernah ditulis ke file) + `ignoreHTTPSErrors: true` pada context Playwright (hanya untuk browser screenshot lokal; browser user tetap memvalidasi sertifikat normal). Shot 2 memakai mock minimal `window.solana` yang hanya mengembalikan alamat demo saat `connect()` dan tidak pernah menandatangani apa pun — form/panel konfirmasi adalah kode asli aplikasi; tidak ada transaksi yang dikirim.
- **Batas laju RPC devnet (HTTP 429)**: IP egress bersama kena rate limit berat (22 respons 429 pada run terakhir). Perbaikan di aplikasi: `rpc()` retry sampai 3× dengan jeda 600/1500 ms untuk 429/502/503/504, jeda 200 ms antar panggilan `getTransaction`, dan cek ulang sekali bila `getSignaturesForAddress` mengembalikan kosong. Script screenshot memaafkan 429 dari `api.devnet.solana.com` yang pulih setelah retry, tapi tetap menggagalkan run bila ada respons gagal lain (mis. CDN) atau pageerror.
- **Satu baris riwayat menampilkan "—"**: 1 dari ~10 baris tidak menampilkan jumlah karena detail transaksinya gagal diambil setelah retry kehabisan (batas laju) — signature dan statusnya tetap asli; ini degradasi yang jujur, bukan data karangan.

## Keamanan / determinisme

- Sweep secret: bersih — tidak ada private key, seed phrase, API key, atau wallet mainnet di proyek (satu-satunya kemunculan kata "secret" adalah komentar "Nothing here touches … any secret").
- Deterministik: file statis tanpa build step; dua run `sha256sum` atas 6 file utama hasilnya identik.
- Tidak ada deploy/publish: tidak ada repo GitHub, tidak ada Pages. Parent menunjukkan ke user dulu.

## Yang belum selesai / batasan

- **Belum diuji dengan wallet sungguhan**: alur connect + kirim hanya diuji dengan mock provider di Playwright (form, validasi, panel konfirmasi). Pengiriman transaksi nyata (sign di Phantom/Solflare) belum dicoba — user harus mencobanya sendiri di devnet dengan wallet-nya.
- **Mode hanya-baca tidak bisa mengirim** (by design).
- **USDC devnet**: saldo USDC alamat demo = 0; alur kirim USDC (buat ATA + TransferChecked) sudah ditulis tapi belum diuji end-to-end di devnet (butuh USDC devnet di wallet penguji).
- **QR belum di-decode mesin**: QR terverifikasi tampil + URL yang sama ditampilkan verbatim di bawahnya; URL builder-nya tercover 23 test. Decode QR dari gambar belum dilakukan.
- RPC devnet publik bisa lambat/rate-limit (429) saat dipakai dari IP bersama — aplikasi sudah me-retry, tapi pengguna di jaringan ramai tetap bisa melihat muat ulang sesekali.
