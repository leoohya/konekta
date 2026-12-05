# Solana Pay Demo

Demo pembayaran Solana — kirim & terima **SOL dan USDC** dengan QR Solana Pay dan riwayat transaksi. Aplikasi web statis (tanpa backend), mobile-first, berbahasa Indonesia.

> ⚠️ **DEVNET — BUKAN UANG ASLI.** Aplikasi ini hanya memakai jaringan Solana **devnet**. Semua saldo dan transaksi di sini tidak ada nilainya. Aplikasi ini **tidak pernah meminta seed phrase atau private key** — jangan pernah memasukkannya di mana pun.

## Cara menjalankan (lokal)

Aplikasi ini memakai ES module, jadi harus disajikan lewat HTTP (tidak bisa dibuka langsung sebagai `file://`):

```bash
cd solana-pay-demo
python3 -m http.server 8000
# buka http://localhost:8000 di browser
```

Butuh koneksi internet: pustaka web3.js dan QRCode.js dimuat dari CDN, dan data diambil dari RPC devnet publik (`https://api.devnet.solana.com`).

## Cara mendapatkan SOL devnet gratis

1. Buka **https://faucet.solana.com** — pilih jaringan **Devnet**, masukkan alamat wallet kamu, lalu klaim (biasanya 2 SOL per permintaan; ada batas harian).
2. Atau lewat Solana CLI: `solana airdrop 2 --url devnet` (butuh dompet CLI devnet).
3. USDC devnet: tidak ada faucet resmi yang selalu tersedia — minta ke seseorang yang punya USDC devnet, atau tukar SOL devnet di DEX devnet. Mint USDC devnet yang dipakai aplikasi ini: `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` (Circle, 6 desimal).

## Cara pakai

1. **Hubungkan wallet** — klik "Hubungkan Wallet" dengan Phantom atau Solflare terpasang di browser. Semua transaksi ditandatangani di wallet kamu sendiri. (Tidak ada wallet? Masukkan alamat Solana di kolom "Alamat Solana" lalu klik "Lihat Saldo & Riwayat" — mode hanya-baca: bisa lihat saldo, QR terima, dan riwayat, tapi tidak bisa mengirim.)
2. **Saldo** — menampilkan SOL devnet dan USDC devnet (mint di atas) beserta tombol muat ulang.
3. **Kirim** — pilih token (SOL/USDC), isi alamat penerima dan jumlah, lalu "Tinjau Pengiriman" dan "Konfirmasi & Kirim". Aplikasi memeriksa alamat valid, jumlah > 0, dan saldo cukup. Setelah terkirim, tampil signature + tautan ke Solana Explorer (devnet).
4. **Terima** — alamat wallet kamu + QR code Solana Pay (`solana:<alamat>?amount=...&label=...&message=...`). Isi jumlah/label/pesan (opsional) untuk membuat QR berisi permintaan pembayaran. Alamat dan URL bisa disalin.
5. **Riwayat** — 10 transaksi terakhir dari alamat itu (RPC devnet `getSignaturesForAddress`): status berhasil/gagal, jumlah, waktu, dan tautan Explorer.

## Catatan teknis

- **USDC devnet** (Circle): `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`, 6 desimal. (Perhatian: alamat 42-karakter `…JgZJDnc` yang kadang beredar itu salah — kurang dua karakter `DU` — dan ditolak RPC.)
- **Format Solana Pay** (spesifikasi v1): `solana:<penerima>?amount=<jumlah>&spl-token=<mint>&reference=<ref>&label=<label>&message=<pesan>&memo=<memo>`. Jumlah dalam satuan user (SOL atau uiAmount token), tanpa notasi ilmiah.
- **Kirim USDC**: aplikasi membuat akun token penerima (ATA) dulu bila belum ada — biayanya ±0,002 SOL, dibayar pengirim.
- **Batas laju RPC**: RPC devnet publik membatasi laju (HTTP 429). Aplikasi me-retry otomatis sampai 3 kali dengan jeda; riwayat juga dijeda antar panggilan. Bila riwayat menampilkan jumlah "—" pada satu baris, artinya detail transaksi itu tidak berhasil diambil karena batas laju — signature dan statusnya tetap asli.
- **Tidak ada yang disimpan**: aplikasi tidak menyimpan, membuat, atau menampilkan private key/seed phrase. Tidak ada backend, tidak ada database, tidak ada pelacakan.
- **Bukan mainnet**: tidak ada kode mainnet di aplikasi ini. Wallet mainnet (mis. wallet make.fun) tidak boleh dipakai di sini.

## Struktur proyek

```
index.html                  UI (mobile-first, Indonesia)
styles.css                  gaya
app.js                      logika: wallet, saldo, kirim, terima, riwayat (ES module)
lib/pay.js                  fungsi murni: base58, validasi, konversi, URL Solana Pay
test/pay.test.js            23 test unit (node --test)
scripts/screenshot.mjs      screenshot Playwright (4 tampilan, data devnet asli)
docs/screenshots/           hasil screenshot (1-home, 2-kirim, 3-terima, 4-riwayat)
BUILD.md                    log build & verifikasi
```

## Test & screenshot

```bash
node --test test/pay.test.js     # 23 test, semua harus lolos
node scripts/screenshot.mjs     # 4 screenshot Playwright, 0 page error
```

Detail verifikasi ada di `BUILD.md`.
