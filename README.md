# Konekta

Demo pembayaran Solana — kirim & terima **SOL dan USDC** dengan QR Solana Pay, riwayat transaksi, dan **Merchant Mode** (tagihan Rupiah dengan kurs CoinGecko live yang dikunci 60 detik). Aplikasi web statis (tanpa backend), mobile-first, berbahasa Indonesia.

> ⚠️ **DEVNET — BUKAN UANG ASLI.** Aplikasi ini hanya memakai jaringan Solana **devnet**. Semua saldo dan transaksi di sini tidak ada nilainya. Aplikasi ini **tidak pernah meminta seed phrase atau private key** — jangan pernah memasukkannya di mana pun.

## Cara menjalankan (lokal)

Aplikasi ini memakai ES module, jadi harus disajikan lewat HTTP (tidak bisa dibuka langsung sebagai `file://`):

```bash
cd konekta
python3 -m http.server 8000
# buka http://localhost:8000 di browser
```

Butuh koneksi internet: pustaka web3.js dan QRCode.js dimuat dari CDN, data diambil dari RPC devnet publik (`https://api.devnet.solana.com`), dan kurs diambil dari endpoint publik CoinGecko (`https://api.coingecko.com/api/v3/simple/price` — **tanpa API key**).

## Install sebagai aplikasi (PWA)

Konekta bisa di-install di HP seperti aplikasi biasa — ikon di layar utama, dibuka fullscreen tanpa bilah alamat browser:

- **Android (Chrome)**: buka demo di Chrome → menu ⋮ → **Install aplikasi** (atau **Tambahkan ke layar utama**). Bila tombol **"Install Aplikasi"** muncul di kartu Dompet, ketuk itu.
- **iPhone (Safari)**: buka demo di Safari → tombol **Share** → **Add to Home Screen**.
- **Desktop (Chrome/Edge)**: ikon install di bilah alamat, atau menu → Install.

Setelah ter-install, aplikasi tetap mengambil harga, saldo, dan riwayat dari jaringan seperti biasa — service worker hanya men-cache file aplikasinya sendiri (agar bisa dibuka cepat / saat offline tampil shell-nya), **tidak pernah** men-cache respons API. Bila ada update aplikasi, versi cache dinaikkan (`CACHE_VERSION` di `sw.js`) supaya perangkat mengambil versi terbaru.

## Connect Phantom di HP

- **Di laptop**: pakai ekstensi Phantom di browser seperti biasa — klik "Hubungkan Wallet".
- **Di HP**: Chrome/Safari biasa **tidak punya** ekstensi Phantom, jadi tombol connect tidak menemukan wallet. Caranya: buka aplikasi **Phantom** → tab **Browser** di dalam Phantom → tempel link demo Konekta → di sana Phantom menyuntikkan wallet-nya dan tombol "Hubungkan Wallet" jalan seperti di laptop.
- **Jujur**: meng-install PWA **tidak mengubah** soal wallet — aplikasi yang dibuka dari layar utama tidak punya ekstensi browser, jadi di HP wallet tetap connect lewat browser di dalam aplikasi Phantom. Pengiriman dan tanda tangan tetap terjadi di Phantom, bukan di Konekta.

## Cara mendapatkan SOL devnet gratis

1. Buka **https://faucet.solana.com** — pilih jaringan **Devnet**, masukkan alamat wallet kamu, lalu klaim (biasanya 2 SOL per permintaan; ada batas harian).
2. Atau lewat Solana CLI: `solana airdrop 2 --url devnet` (butuh dompet CLI devnet).
3. USDC devnet: tidak ada faucet resmi yang selalu tersedia — minta ke seseorang yang punya USDC devnet, atau tukar SOL devnet di DEX devnet. Mint USDC devnet yang dipakai aplikasi ini: `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` (Circle, 6 desimal).

## Cara pakai

1. **Hubungkan wallet** — klik "Hubungkan Wallet" dengan Phantom atau Solflare terpasang di browser. Semua transaksi ditandatangani di wallet kamu sendiri. (Tidak ada wallet? Masukkan alamat Solana di kolom "Alamat Solana" lalu klik "Lihat Saldo & Riwayat" — mode hanya-baca: bisa lihat saldo, QR terima, dan riwayat, tapi tidak bisa mengirim.)
2. **Saldo** — menampilkan SOL devnet dan USDC devnet (mint di atas) beserta tombol muat ulang, plus **harga SOL live dalam Rupiah dan USD** ("Harga SOL: RpX / $Y — Data by CoinGecko"), diperbarui otomatis tiap 60 detik. Bila kurs gagal diambil (offline / rate limit), tampil "harga tidak tersedia" — aplikasi tidak pernah mengarang harga.
3. **Kirim** — pilih token (SOL/USDC), isi alamat penerima dan jumlah, lalu "Tinjau Pengiriman" dan "Konfirmasi & Kirim". Aplikasi memeriksa alamat valid, jumlah > 0, dan saldo cukup. Setelah terkirim, tampil signature + tautan ke Solana Explorer (devnet) **dan struk digital** (lihat bawah). Atau **bayar dari link tagihan**: tempel URL Solana Pay dari penjual → lihat detail tagihan → "Bayar Tagihan Ini" mengisi form kirim otomatis.
4. **Terima** — alamat wallet kamu + QR code Solana Pay (`solana:<alamat>?amount=...&label=...&message=...`). Isi jumlah/label/pesan (opsional) untuk membuat QR berisi permintaan pembayaran. Alamat dan URL bisa disalin.
5. **Merchant** — buat tagihan dalam Rupiah: isi jumlah (Rp) + catatan (opsional), pilih dibayar USDC atau SOL, lalu "Buat Tagihan & Kunci Rate". Aplikasi mengambil kurs live CoinGecko, menghitung jumlah kripto yang pas (dihitung eksak, dibulatkan ke bawah supaya pembeli tidak membayar lebih), lalu menampilkan QR + URL Solana Pay. **Rate dikunci 60 detik** dengan hitung mundur ("Rate terkunci Rp18.xxx/USDC · 58 dtk lagi"); setelah habis, rate diperbarui otomatis. Perlu wallet terhubung — tagihan dibayar ke alamat wallet kamu.
6. **Riwayat** — 10 transaksi terakhir dari alamat itu (RPC devnet `getSignaturesForAddress`): status berhasil/gagal, jumlah, waktu, dan tautan Explorer. Di atasnya ada **Struk Pembayaran**: struk dari setiap pengiriman yang kamu lakukan lewat aplikasi, tersimpan di perangkat ini (localStorage), dengan status **Lunas** (terkonfirmasi on-chain), **Menunggu** (terkirim tapi belum terkonfirmasi), atau **Gagal**. Struk "Menunggu" bisa dicek ulang dengan tombol "Periksa status".

## Struk: "Sent ≠ paid"

Kirim saja belum dihitung lunas. Setelah transaksi terkirim, aplikasi memantau signature di RPC devnet (`getSignatureStatuses`) sampai ~60 detik: bila statusnya `confirmed`/`finalized`, struk berbunyi **"Lunas — terkonfirmasi on-chain"**; bila waktu habis, struk berbunyi **"Terkirim — menunggu konfirmasi"** dan bisa diperiksa lagi nanti dari tab Riwayat.

## Catatan teknis

- **USDC devnet** (Circle): `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`, 6 desimal. (Perhatian: alamat 42-karakter `…JgZJDnc` yang kadang beredar itu salah — kurang dua karakter `DU` — dan ditolak RPC.)
- **Format Solana Pay** (spesifikasi v1): `solana:<penerima>?amount=<jumlah>&spl-token=<mint>&reference=<ref>&label=<label>&message=<pesan>&memo=<memo>`. Jumlah dalam satuan user (SOL atau uiAmount token), tanpa notasi ilmiah.
- **Kirim USDC**: aplikasi membuat akun token penerima (ATA) dulu bila belum ada — biayanya ±0,002 SOL, dibayar pengirim.
- **"Kunci rate" bukan kunci di chain**: rate tagihan adalah kuotasi yang berlaku 60 detik, lalu dihitung ulang dari kurs CoinGecko terbaru. Tidak ada yang mengunci harga di blockchain.
- **Notifikasi push TIDAK ada**: tidak ada server, jadi tidak ada notifikasi push ke HP. Yang ada adalah struk digital di dalam aplikasi (tab Riwayat) — statusnya diperbarui saat aplikasi dibuka / tombol "Periksa status" ditekan.
- **Batas laju RPC**: RPC devnet publik membatasi laju (HTTP 429). Aplikasi me-retry otomatis sampai 3 kali dengan jeda; riwayat juga dijeda antar panggilan. Bila riwayat menampilkan jumlah "—" pada satu baris, artinya detail transaksi itu tidak berhasil diambil karena batas laju — signature dan statusnya tetap asli.
- **Batas laju CoinGecko**: endpoint publik gratis dibatasi (~10–30 panggilan/menit per IP). Aplikasi mengambil kurs saat dibuka, tiap 60 detik, dan saat membuat tagihan — bila kena batas, tampil "harga tidak tersedia" / "gagal mengambil kurs" dan bisa dicoba lagi. Tidak ada API key yang dipakai atau disimpan.
- **Tidak ada yang disimpan**: aplikasi tidak menyimpan, membuat, atau menampilkan private key/seed phrase. Tidak ada backend, tidak ada database, tidak ada pelacakan. Yang disimpan hanya struk pembayaran di localStorage perangkat kamu sendiri (bisa dihapus dengan membersihkan data situs).
- **Bukan mainnet**: tidak ada kode mainnet di aplikasi ini. Wallet mainnet (mis. wallet make.fun) tidak boleh dipakai di sini.

## Struktur proyek

```
index.html                  UI (mobile-first, Indonesia)
styles.css                  gaya
app.js                      logika: wallet, saldo, kirim, terima, merchant, riwayat + struk (ES module)
                            + registrasi service worker & tombol install PWA
lib/pay.js                  fungsi murni: base58, validasi, konversi, URL Solana Pay, konversi Rp->kripto,
                            kunci rate 60 dtk, parse link tagihan, status struk
manifest.webmanifest        manifest PWA (nama, warna, ikon)
sw.js                       service worker: cache app shell saja, API tidak pernah di-cache
icons/                      ikon PWA: icon-192.png, icon-512.png, maskable-512.png ("K" hijau di navy)
test/pay.test.js            54 test unit (node --test)
scripts/screenshot.mjs      screenshot Playwright (6 tampilan, data devnet asli)
scripts/pwa-check.mjs       verifikasi PWA Playwright (manifest, service worker, 0 page error)
docs/screenshots/           hasil screenshot (1-home, 2-kirim, 3-terima, 4-riwayat, 5-merchant, 6-struk, 7-pwa)
BUILD.md                    log build & verifikasi
```

## Test & screenshot

```bash
node --test test/pay.test.js     # 54 test, semua harus lolos
node scripts/screenshot.mjs     # 6 screenshot Playwright, 0 page error
node scripts/pwa-check.mjs      # verifikasi PWA (manifest, service worker), 0 page error
```

Detail verifikasi ada di `BUILD.md`.
