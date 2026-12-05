# Konekta

Demo pembayaran Solana — kirim & terima **SOL dan USDC** dengan QR Solana Pay, riwayat transaksi, dan **Merchant Mode** (tagihan Rupiah dengan kurs CoinGecko live yang dikunci 60 detik). Aplikasi web statis (tanpa backend), mobile-first, berbahasa Indonesia. Mendukung tiga jaringan Solana: **Devnet, Testnet, dan Mainnet** — dipilih lewat filter di header (default selalu Devnet).

> ⚠️ **MAINNET = UANG ASLI.** Di **Devnet/Testnet** semua saldo dan transaksi tidak ada nilainya. Di **Mainnet** transaksi memakai dana sungguhan dan **tidak bisa dibatalkan** — sebelum kirim apa pun di Mainnet, aplikasi meminta konfirmasi ekstra (jumlah, token, penerima) yang harus disetujui secara eksplisit. Aplikasi ini **tidak pernah meminta seed phrase atau private key** — jangan pernah memasukkannya di mana pun.

## Cara menjalankan (lokal)

Aplikasi ini memakai ES module, jadi harus disajikan lewat HTTP (tidak bisa dibuka langsung sebagai `file://`):

```bash
cd konekta
python3 -m http.server 8000
# buka http://localhost:8000 di browser
```

Butuh koneksi internet: pustaka web3.js dan QRCode.js dimuat dari CDN, data diambil dari RPC publik jaringan aktif (`https://api.devnet.solana.com`, `https://api.testnet.solana.com`, atau `https://api.mainnet-beta.solana.com`), dan kurs diambil dari endpoint publik CoinGecko (`https://api.coingecko.com/api/v3/simple/price` — **tanpa API key**).

## Filter jaringan (Devnet / Testnet / Mainnet)

Header aplikasi punya filter tiga jaringan (segmented control) + pill status jaringan aktif:

| Jaringan | Pill | Arti |
|---|---|---|
| **Devnet** (default) | hijau "DEVNET · BUKAN UANG ASLI" | Token gratis dari faucet, tidak ada nilainya |
| **Testnet** | kuning "TESTNET · BUKAN UANG ASLI" | Token gratis dari faucet, tidak ada nilainya; **SOL saja** (lihat bawah) |
| **Mainnet** | merah "MAINNET · UANG ASLI" | **Dana sungguhan, tidak bisa dibatalkan** |

Aturan yang berlaku di semua jaringan:

- **Default selalu Devnet** — tidak pernah Mainnet, bahkan bila terakhir memakai Mainnet lalu menutup tab (pilihan tersimpan di localStorage, tapi nilai yang tidak dikenal kembali ke Devnet).
- **Ganti jaringan = putus wallet.** Sesi Phantom terikat pada cluster jaringan lama, dan saldo/riwayat/struk jaringan lama tidak boleh tampil seolah-olah data jaringan baru — jadi wallet diputus dan kamu harus connect ulang di jaringan baru. Struk pembayaran hanya tampil di jaringan tempatnya dibuat.
- **Deep link Phantom + link Explorer** mengikuti jaringan aktif (cluster `devnet` / `testnet` / `mainnet-beta`).
- **Merchant Mode dan harga SOL live** bekerja sama di semua jaringan — kurs CoinGecko adalah harga pasar, bukan harga jaringan.
- **USDC Testnet tidak ada.** Circle tidak menerbitkan USDC di cluster Solana Testnet (daftar resmi Circle hanya mencantumkan "Solana Devnet" untuk testing, dan RPC testnet menolak mint devnet: "Invalid param: not a Token mint"). Maka di Testnet aplikasi ini **SOL-only**: opsi USDC dinonaktifkan di semua form (Kirim, Merchant, Terima) dengan catatan yang jelas. USDC tersedia di Devnet (`4zMMC9…JgZJDncDU`) dan Mainnet (`EPjFWdd5…ZwyTDt1v`, keduanya 6 desimal, keduanya dari Circle).

### Keamanan Mainnet (wajib dibaca sebelum kirim di Mainnet)

1. **Konfirmasi ekstra sebelum kirim apa pun** (kirim manual, bayar dari link, bayar tagihan Merchant): setelah panel konfirmasi biasa, muncul panel merah terpisah yang menampilkan **jumlah persis, token, dan alamat penerima** + peringatan "Transaksi ini memakai **UANG ASLI** dan **tidak bisa dibatalkan**". Kirim hanya terjadi bila kamu menekan **"Ya, Kirim dengan Uang Asli"** di panel itu.
2. **Kotak peringatan merah** di atas aplikasi menggantikan kotak kuning saat Mainnet aktif.
3. **Tidak ada faucet di Mainnet** — SOL harus dibeli atau ditransfer dari wallet lain (lihat bawah).
4. **Belum pernah diuji dengan dana sungguhan.** Kirim Mainnet tidak pernah dicoba saat build — pengiriman Mainnet pertama harus dilakukan sendiri oleh pengguna, dengan jumlah kecil dulu, dan risiko sepenuhnya di tangan pengguna.

## Install sebagai aplikasi (PWA)

Konekta bisa di-install di HP seperti aplikasi biasa — ikon di layar utama, dibuka fullscreen tanpa bilah alamat browser:

- **Android (Chrome)**: buka demo di Chrome → menu ⋮ → **Install aplikasi** (atau **Tambahkan ke layar utama**). Bila tombol **"Install Aplikasi"** muncul di kartu Dompet, ketuk itu.
- **iPhone (Safari)**: buka demo di Safari → tombol **Share** → **Add to Home Screen**.
- **Desktop (Chrome/Edge)**: ikon install di bilah alamat, atau menu → Install.

Setelah ter-install, aplikasi tetap mengambil harga, saldo, dan riwayat dari jaringan seperti biasa — service worker hanya men-cache file aplikasinya sendiri (agar bisa dibuka cepat / saat offline tampil shell-nya), **tidak pernah** men-cache respons API. Bila ada update aplikasi, versi cache dinaikkan (`CACHE_VERSION` di `sw.js`) supaya perangkat mengambil versi terbaru.

## Connect Phantom di HP

Ada dua cara — keduanya ditandatangani di Phantom, bukan di Konekta; cluster deep link mengikuti jaringan aktif (devnet / testnet / mainnet-beta):

- **Lewat browser di dalam aplikasi Phantom (cara lama)**: buka aplikasi **Phantom** → tab **Browser** di dalam Phantom → tempel link demo Konekta → di sana Phantom menyuntikkan wallet-nya dan tombol "Hubungkan Wallet" jalan seperti di laptop.
- **Lewat deep link, dari browser HP biasa (cara baru)**: buka demo di Chrome/Safari HP seperti biasa → ketuk "Hubungkan Wallet" → **aplikasi Phantom terbuka** untuk menyetujui koneksi → kamu kembali ke Konekta dengan wallet terhubung. Kirim pun sama: ketuk "Konfirmasi & Kirim" → Phantom terbuka untuk tanda tangan → kembali ke Konekta dengan struk. Cara ini yang dipakai aplikasi di video demo yang dikirim user (alurnya sama persis).
- **Di laptop**: pakai ekstensi Phantom di browser seperti biasa — klik "Hubungkan Wallet".
- **Jujur**: meng-install PWA **tidak mengubah** soal wallet — aplikasi yang dibuka dari layar utama tidak punya ekstensi browser, jadi di HP wallet tetap connect lewat deep link atau lewat browser di dalam aplikasi Phantom.

### Cara kerja deep link (dan peringatan Phantom)

Deep link memakai protokol resmi Phantom (`https://phantom.app/ul/v1/connect` dan `v1/signAndSendTransaction`, cluster mengikuti jaringan aktif):

1. Saat ketuk connect, aplikasi membuat **keypair X25519 ephemeral** (sekali pakai, dibuat di browser kamu) dan membuka Phantom dengan `dapp_encryption_public_key` + `redirect_link` kembali ke aplikasi (`?phantom=connect`).
2. Phantom kembali dengan `phantom_encryption_public_key`, `nonce`, dan `data` terenkripsi; aplikasi menurunkan shared secret (NaCl box) dan mendekripsi respons → alamat wallet + token sesi.
3. Saat kirim, transaksi yang sama seperti biasa dibuat di aplikasi, dienkripsi dengan shared secret, dan dikirim ke `v1/signAndSendTransaction` (`?phantom=sign`); Phantom mengembalikan signature terenkripsi, lalu aplikasi menjalankan alur konfirmasi + struk yang sama.
4. **Yang disimpan**: di **localStorage dengan TTL** — keypair ephemeral dapp (maks 10 menit, dihapus begitu koneksi berhasil), shared secret + token sesi + alamat wallet (maks 24 jam, supaya wallet tetap terhubung bila tab dimuat ulang), dan draft pengiriman yang menunggu tanda tangan (maks 15 menit). sessionStorage hanya dibaca sebagai fallback lama. **Tidak pernah** private key / seed phrase wallet — aplikasi tidak pernah melihatnya.
5. **Peringatan "Identitas aplikasi ini tidak dapat diverifikasi"** dari Phantom adalah **normal, bukan bug**: Phantom menampilkan itu untuk aplikasi yang belum terverifikasi (seperti demo di GitHub Pages ini). Tetap bisa dihubungkan — periksa saja alamat/nama aplikasi yang tampil sebelum menyetujui.
6. **Batas**: blockhash transaksi kedaluwarsa ~60–90 detik — bila terlalu lama di Phantom, transaksi ditolak dan kamu bisa coba kirim lagi. Sesi koneksi bertahan bila tab dibuang Chrome saat di Phantom (disimpan di localStorage) — error "Sesi koneksi tidak ditemukan" hanya muncul bila kembalian datang lebih dari 10 menit setelah connect, atau penyimpanan browser dibersihkan.

## Cara mendapatkan SOL gratis (Devnet / Testnet)

- **Devnet**: buka **https://faucet.solana.com** — pilih jaringan **Devnet**, masukkan alamat wallet kamu, lalu klaim (biasanya 2 SOL per permintaan; ada batas harian). Atau lewat Solana CLI: `solana airdrop 2 --url devnet` (butuh dompet CLI devnet).
- **Testnet**: buka **https://faucet.solana.com** — pilih jaringan **Testnet**. Sama seperti devnet, hanya saja jaringannya Testnet.
- **Mainnet: tidak ada faucet.** SOL mainnet harus dibeli (bursa) atau ditransfer dari wallet lain — tidak ada SOL gratis di Mainnet.
- **USDC devnet**: tidak ada faucet resmi yang selalu tersedia — minta ke seseorang yang punya USDC devnet, atau tukar SOL devnet di DEX devnet. Mint USDC devnet yang dipakai aplikasi ini: `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` (Circle, 6 desimal).
- **USDC testnet: tidak ada.** Circle tidak menerbitkan USDC di Solana Testnet — di Testnet hanya SOL yang bisa dipakai (lihat "Filter jaringan").

## Cara pakai

1. **Hubungkan wallet** — klik "Hubungkan Wallet" dengan Phantom atau Solflare terpasang di browser. Semua transaksi ditandatangani di wallet kamu sendiri. (Tidak ada wallet? Masukkan alamat Solana di kolom "Alamat Solana" lalu klik "Lihat Saldo & Riwayat" — mode hanya-baca: bisa lihat saldo, QR terima, dan riwayat, tapi tidak bisa mengirim.)
2. **Saldo** — menampilkan SOL dan USDC jaringan aktif beserta tombol muat ulang, plus **harga SOL live dalam Rupiah dan USD** ("Harga SOL: RpX / $Y — Data by CoinGecko"), diperbarui otomatis tiap 60 detik. Bila kurs gagal diambil (offline / rate limit), tampil "harga tidak tersedia" — aplikasi tidak pernah mengarang harga. Di Testnet, baris USDC berbunyi "tidak tersedia di Testnet" (lihat "Filter jaringan").
3. **Kirim** — pilih token (SOL/USDC; di Testnet hanya SOL), isi alamat penerima dan jumlah, lalu "Tinjau Pengiriman" dan "Konfirmasi & Kirim". Aplikasi memeriksa alamat valid, jumlah > 0, dan saldo cukup. **Di Mainnet, setelah itu muncul panel konfirmasi ekstra** (lihat "Keamanan Mainnet"). Setelah terkirim, tampil signature + tautan ke Solana Explorer (jaringan aktif) **dan struk digital** (lihat bawah). Atau **bayar dari link tagihan**: tempel URL Solana Pay dari penjual → lihat detail tagihan → "Bayar Tagihan Ini" mengisi form kirim otomatis (link USDC hanya diterima bila mint-nya cocok dengan jaringan aktif).
4. **Terima** — alamat wallet kamu + QR code Solana Pay (`solana:<alamat>?amount=...&label=...&message=...`). Isi jumlah/label/pesan (opsional) untuk membuat QR berisi permintaan pembayaran. Alamat dan URL bisa disalin.
5. **Merchant** — buat tagihan dalam Rupiah: isi jumlah (Rp) + catatan (opsional), pilih dibayar USDC atau SOL, lalu "Buat Tagihan & Kunci Rate". Aplikasi mengambil kurs live CoinGecko, menghitung jumlah kripto yang pas (dihitung eksak, dibulatkan ke bawah supaya pembeli tidak membayar lebih), lalu menampilkan QR + URL Solana Pay. **Rate dikunci 60 detik** dengan hitung mundur ("Rate terkunci Rp18.xxx/USDC · 58 dtk lagi"); setelah habis, rate diperbarui otomatis. Perlu wallet terhubung — tagihan dibayar ke alamat wallet kamu. Di Testnet hanya SOL yang bisa dipilih; di Mainnet tagihan dibayar dengan uang asli.
6. **Riwayat** — 10 transaksi terakhir dari alamat itu (RPC jaringan aktif `getSignaturesForAddress`): status berhasil/gagal, jumlah, waktu, dan tautan Explorer. Di atasnya ada **Struk Pembayaran**: struk dari setiap pengiriman yang kamu lakukan lewat aplikasi, tersimpan di perangkat ini (localStorage), dengan status **Lunas** (terkonfirmasi on-chain), **Menunggu** (terkirim tapi belum terkonfirmasi), atau **Gagal**. Struk "Menunggu" bisa dicek ulang dengan tombol "Periksa status". **Struk hanya tampil di jaringan tempatnya dibuat** — pindah jaringan menyembunyikan struk jaringan lama.

## Struk: "Sent ≠ paid"

Kirim saja belum dihitung lunas. Setelah transaksi terkirim, aplikasi memantau signature di RPC jaringan aktif (`getSignatureStatuses`) sampai ~60 detik: bila statusnya `confirmed`/`finalized`, struk berbunyi **"Lunas — terkonfirmasi on-chain"**; bila waktu habis, struk berbunyi **"Terkirim — menunggu konfirmasi"** dan bisa diperiksa lagi nanti dari tab Riwayat.

## Desain

Tampilan bergaya fintech modern, tetap dengan merek yang sama (navy `#101c2e` + hijau `#19a974`, sesuai ikon "K"):

- **Header**: gradasi navy → hijau (diawali `#101c2e`, jadi `theme_color` PWA tidak berubah), logo "K", filter jaringan segmented (Devnet hijau / Testnet kuning-oranye / Mainnet merah) + pill status jaringan aktif di bawahnya (hijau "DEVNET · BUKAN UANG ASLI", kuning "TESTNET · BUKAN UANG ASLI", merah "MAINNET · UANG ASLI").
- **Tipografi**: Plus Jakarta Sans dari Google Fonts CDN, dengan fallback font sistem bila CDN tidak terjangkau (aplikasi tetap tampil normal saat offline).
- **Hero saldo**: kartu gradasi navy-hijau dengan angka SOL besar; harga SOL live (IDR/USD) di bawahnya dengan titik "live" berdenyut.
- **Tab**: segmented control — satu wadah membulat dengan pil aktif navy yang bergeser (CSS `:has`, tanpa JS; browser lama tanpa `:has` memakai latar navy pada tab aktif sebagai fallback), ikon SVG + label di tiap tab.
- **Kartu & tombol**: kartu putih berbayangan lembut, sudut membulat besar; tombol utama bergradasi hijau dengan efek tekan; input dengan focus ring hijau; pill status ("Lunas" hijau, "Menunggu" kuning, "Gagal" merah) berlatar lembut.
- **Sentuhan**: target sentuh minimal 44px, transisi 150–200ms saat pindah tab dan menekan tombol, animasi masuk panel yang halus (dimatikan bila pengguna mengaktifkan `prefers-reduced-motion`).

## Catatan teknis

- **Jaringan & USDC** (satu-satunya sumber kebenaran: `NETWORKS` di `lib/pay.js`):
  | Jaringan | RPC | Cluster Phantom / Explorer | USDC (Circle, 6 desimal) |
  |---|---|---|---|
  | Devnet | `api.devnet.solana.com` | `devnet` | `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
  | Testnet | `api.testnet.solana.com` | `testnet` | **tidak ada — SOL-only** (Circle tidak menerbitkan USDC di Solana Testnet; dicek via daftar resmi Circle + RPC testnet 6 Des 2026) |
  | Mainnet | `api.mainnet-beta.solana.com` | `mainnet-beta` | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (supply ~8,02 miliar USDC, dicek via RPC mainnet 6 Des 2026) |
  (Perhatian: alamat 42-karakter `…JgZJDnc` yang kadang beredar itu salah — kurang dua karakter `DU` — dan ditolak RPC.)
- **Format Solana Pay** (spesifikasi v1): `solana:<penerima>?amount=<jumlah>&spl-token=<mint>&reference=<ref>&label=<label>&message=<pesan>&memo=<memo>`. Jumlah dalam satuan user (SOL atau uiAmount token), tanpa notasi ilmiah.
- **Kirim USDC**: aplikasi membuat akun token penerima (ATA) dulu bila belum ada — biayanya ±0,002 SOL, dibayar pengirim.
- **"Kunci rate" bukan kunci di chain**: rate tagihan adalah kuotasi yang berlaku 60 detik, lalu dihitung ulang dari kurs CoinGecko terbaru. Tidak ada yang mengunci harga di blockchain.
- **Notifikasi push TIDAK ada**: tidak ada server, jadi tidak ada notifikasi push ke HP. Yang ada adalah struk digital di dalam aplikasi (tab Riwayat) — statusnya diperbarui saat aplikasi dibuka / tombol "Periksa status" ditekan.
- **Batas laju RPC**: RPC publik membatasi laju (HTTP 429). Aplikasi me-retry otomatis sampai 3 kali dengan jeda; riwayat juga dijeda antar panggilan. Bila riwayat menampilkan jumlah "—" pada satu baris, artinya detail transaksi itu tidak berhasil diambil karena batas laju — signature dan statusnya tetap asli.
- **Batas laju CoinGecko**: endpoint publik gratis dibatasi (~10–30 panggilan/menit per IP). Aplikasi mengambil kurs saat dibuka, tiap 60 detik, dan saat membuat tagihan — bila kena batas, tampil "harga tidak tersedia" / "gagal mengambil kurs" dan bisa dicoba lagi. Tidak ada API key yang dipakai atau disimpan.
- **Tidak ada yang disimpan**: aplikasi tidak menyimpan, membuat, atau menampilkan private key/seed phrase. Tidak ada backend, tidak ada database, tidak ada pelacakan. Yang disimpan hanya struk pembayaran + pilihan jaringan di localStorage perangkat kamu sendiri (bisa dihapus dengan membersihkan data situs).
- **Mainnet**: kirim Mainnet **belum pernah diuji dengan dana sungguhan** — panel konfirmasi ekstra dan seluruh alur Mainnet hanya diuji dengan wallet mock + data RPC asli (lihat `BUILD.md`). Pengiriman Mainnet pertama harus dilakukan sendiri oleh pengguna, dengan jumlah kecil dulu.

## Struktur proyek

```
index.html                  UI (mobile-first, Indonesia)
styles.css                  gaya
app.js                      logika: wallet (injected + Phantom deep link), saldo, kirim, terima, merchant, riwayat + struk (ES module)
                            + registrasi service worker & tombol install PWA
lib/pay.js                  fungsi murni: base58 (+encode), validasi, konversi, URL Solana Pay, konversi Rp->kripto,
                            kunci rate 60 dtk, parse link tagihan, status struk, + config jaringan NETWORKS
                            (RPC/cluster/mint per jaringan, default devnet)
lib/phantom.js              protokol deep link Phantom: URL connect/signAndSendTransaction, enkripsi/dekripsi NaCl box,
                            parse kembalian (?phantom=connect / ?phantom=sign), penyimpanan localStorage ber-TTL
manifest.webmanifest        manifest PWA (nama, warna, ikon)
sw.js                       service worker: cache app shell saja, API tidak pernah di-cache
icons/                      ikon PWA: icon-192.png, icon-512.png, maskable-512.png ("K" hijau di navy)
test/pay.test.js            118 test unit (node --test) — termasuk round-trip enkripsi Phantom (butuh tweetnacl)
                            + 22 test jaringan (config, mint, Explorer, parse link per jaringan, wiring filter & panel mainnet)
package.json                devDependency tweetnacl (hanya untuk test Node) — jalankan `npm install` sekali
scripts/screenshot.mjs      screenshot Playwright (9 tampilan: 1–6 lama + 7-testnet, 8-mainnet, 9-mainnet-confirm; data asli)
scripts/pwa-check.mjs       verifikasi PWA Playwright (manifest, service worker, 0 page error)
scripts/phantom-check.mjs   verifikasi deep link Phantom Playwright (7 kasus: URL keluar + kembalian terenkripsi simulasi
                            + cluster mengikuti jaringan aktif, 0 page error)
docs/screenshots/           hasil screenshot (1-home, 2-kirim, 3-terima, 4-riwayat, 5-merchant, 6-struk, 7-pwa,
                            7-testnet, 8-mainnet, 8-phantom-connect, 9-mainnet-confirm, 9-phantom-connected, 10-phantom-sign)
BUILD.md                    log build & verifikasi
```

## Test & screenshot

```bash
npm install                  # sekali saja — tweetnacl (devDependency, hanya untuk test Node)
node --test test/pay.test.js     # 118 test, semua harus lolos
node scripts/screenshot.mjs     # 9 screenshot Playwright, 0 page error
node scripts/pwa-check.mjs      # verifikasi PWA (manifest, service worker), 0 page error
node scripts/phantom-check.mjs  # verifikasi deep link Phantom (7 kasus, termasuk cluster per jaringan), 0 page error
```

Detail verifikasi ada di `BUILD.md`.
