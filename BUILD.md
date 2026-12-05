# BUILD.md — Konekta

Log build aplikasi demo pembayaran Solana (devnet). Dibangun 5 Des 2026 ~21:21–14:40 WIB atas persetujuan user ("ya nomor 1 boleh", 5 Des 21:21 WIB). BUKAN bagian dari hackathon CoinGecko. Tidak di-deploy/publish ke mana pun.

## Yang dibuat

Static web app (tanpa backend), Bahasa Indonesia, mobile-first, di `~/workspace/konekta/`:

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
- Tidak ada deploy/publish: tidak ada repo GitHub, tidak ada Pages. Parent menunjukkan ke user dulu. *(Catatan 5 Des 21:48 WIB: parent kemudian men-deploy aplikasi ini ke GitHub Pages sebagai `solana-pay-demo`, lalu mengganti nama menjadi `konekta` — repo https://github.com/leoohya/konekta, demo https://leoohya.github.io/konekta/. Upgrade Merchant Mode ini belum di-push/di-deploy — parent yang mem-publish.)*

## Yang belum selesai / batasan

- **Belum diuji dengan wallet sungguhan**: alur connect + kirim hanya diuji dengan mock provider di Playwright (form, validasi, panel konfirmasi). Pengiriman transaksi nyata (sign di Phantom/Solflare) belum dicoba — user harus mencobanya sendiri di devnet dengan wallet-nya.
- **Mode hanya-baca tidak bisa mengirim** (by design).
- **USDC devnet**: saldo USDC alamat demo = 0; alur kirim USDC (buat ATA + TransferChecked) sudah ditulis tapi belum diuji end-to-end di devnet (butuh USDC devnet di wallet penguji).
- **QR belum di-decode mesin**: QR terverifikasi tampil + URL yang sama ditampilkan verbatim di bawahnya; URL builder-nya tercover test (sekarang 42 test). Decode QR dari gambar belum dilakukan.
- RPC devnet publik bisa lambat/rate-limit (429) saat dipakai dari IP bersama — aplikasi sudah me-retry, tapi pengguna di jaringan ramai tetap bisa melihat muat ulang sesekali.

---

## Upgrade Merchant Mode (SettleScan-style) — 5 Des 2026 ~22:00 WIB

Dibangun atas persetujuan user ("ya buatkan", 5 Des 21:56 WIB) setelah user mengirim video demo SettleScan ("Sent ≠ paid", Merchant Mode + rate lock CoinGecko + struk digital). Tetap devnet saja, tanpa backend, tanpa API key.

### Yang ditambah

| Fitur | Implementasi |
|---|---|
| Tab **Merchant** (tab ke-5) | Isi tagihan Rupiah + catatan + pilih USDC/SOL → "Buat Tagihan & Kunci Rate" → QR + URL Solana Pay (`solana:<wallet>?amount=…&spl-token=<mint USDC devnet>&label=Konekta&message=<catatan>`) + tombol "Salin link" + "Perbarui rate". Penerima = wallet yang terhubung. |
| Kurs live CoinGecko | Endpoint publik `api.coingecko.com/api/v3/simple/price?ids=solana,usd-coin&vs_currencies=idr,usd`, fetch langsung dari browser, **tanpa API key** (tidak ada key di repo mana pun). Atribusi "Data by CoinGecko" di semua tempat yang menampilkan kurs. |
| Kunci rate 60 detik | Quote dihitung dari kurs saat dibuat, hitung mundur terlihat ("Rate terkunci Rp18.377,06/USDC · 60 dtk lagi"), lalu re-quote otomatis dari kurs terbaru. Bila re-quote gagal (CoinGecko down/rate limit), tagihan dibatalkan dengan pesan jelas — QR lama tidak dibiarkan beredar. |
| Konversi Rp → kripto | `idrToCrypto` di `lib/pay.js`: aritmetika BigInt eksak, **dibulatkan ke bawah** ke desimal token (pembeli tidak pernah membayar lebih dari nilai tagihan). Input Rupiah menerima pemisah ribuan "." (`200.000`). |
| Bayar dari link tagihan (tab Kirim) | Tempel URL `solana:…` → `parseBillLink` (wajib ada jumlah > 0; token hanya SOL/USDC devnet, mint lain ditolak) → panel detail → "Bayar Tagihan Ini" mengisi form kirim + panel konfirmasi lewat alur kirim yang sudah ada. |
| Struk digital | Setelah kirim, signature dipantau lewat `getSignatureStatuses` sampai total ~60 detik: `confirmed`/`finalized` → **"Lunas — terkonfirmasi on-chain"**, timeout → **"Terkirim — menunggu konfirmasi"**, `err` → **"Gagal"**. Struk (jumlah, token, penerima, catatan, signature + link Explorer, waktu) tampil di tab Kirim dan tersimpan di `localStorage` (`konekta:receipts:v1`, maks 20) → tampil di tab Riwayat dengan badge status + tombol "Periksa status" untuk yang masih menunggu. |
| Harga SOL live (tab Saldo) | "Harga SOL: RpX / $Y — Data by CoinGecko", tombol refresh, auto-refresh tiap 60 detik. Bila fetch gagal → "harga tidak tersedia", tidak pernah mengarang harga. |

### Test

```
node --test test/pay.test.js
# tests 42, pass 42, fail 0 (11 suite; sebelumnya 23)
```

19 test baru: `parseIdrAmount`/`formatIdr` (termasuk penolakan `200.00`, `200..000`, `Rp200.000`), `idrToCrypto` (Rp200.000 @ Rp18.376,11 → `10.883696` USDC, terpotong bukan dibulatkan ke atas; Rp1.000.000 @ Rp1.044.905 → `0.957024801` SOL), kunci rate 60 detik + hitung mundur, `parseBillLink` (termasuk penolakan link tanpa jumlah, jumlah 0, mint wSOL), pemetaan status struk + `buildReceipt`. Satu ekspektasi awal yang salah diperbaiki (`formatCountdown(58_400)` = `"59 dtk"`, bukan `"58 dtk"` — hitung mundur dibulatkan ke atas).

### Screenshot (Playwright, jujur)

```
node scripts/screenshot.mjs
# screenshots ok: 6/6, 0 page errors (28 respons 429 dari RPC devnet / CoinGecko, di-retry dan pulih)
```

- `5-merchant.png`: tagihan nyata Rp200.000 → **10.883133 USDC** pada kurs live Rp18.377,06/USDC, "Rate terkunci … · 60 dtk lagi", QR + URL Solana Pay, atribusi CoinGecko. Diverifikasi visual: layout rapi, tidak ada teks terpotong.
- `6-struk.png`: tab Riwayat dengan seksi "Struk Pembayaran" — struk **Lunas −0.0080134 SOL**, signature + tautan Explorer, "Ke: 4eAa7f…622Cxe". **Jujur soal asal struk ini**: struk di-seed dari transaksi devnet ASLI alamat demo (SOL benar-benar keluar dari wallet demo dan sampai ke wallet lain; jumlah = yang diterima penerima, fee tidak dihitung; status `finalized` diverifikasi lewat RPC) — karena tidak ada private key devnet untuk mengirim transaksi sungguhan lewat aplikasi. **Aplikasi tidak mengirim pembayaran ini.** Alur kirim + struk yang sesungguhnya (klik "Konfirmasi & Kirim" di wallet sungguhan) tetap belum diuji end-to-end.
- `1-home.png` & `2-kirim.png` diambil ulang: 5 tab muat rapi; tab Kirim menampilkan seksi baru "bayar dari link tagihan" di atas form manual; panel konfirmasi lama tidak berubah.
- Harga SOL diverifikasi terpisah di browser: `Rp1.009.769 / $54,92 · Data by CoinGecko`, 0 page error.
- Alur bayar-dari-link diverifikasi terpisah di browser (mock provider): tempel link tagihan SOL 0,25 → detail benar (jumlah, penerima, pesan "Kopi susu") → "Bayar Tagihan Ini" → panel konfirmasi SOL 0,25 ke alamat yang benar; link tidak valid → error "URL harus diawali solana:."; 0 page error; **tidak ada transaksi yang dikirim** (tombol "Konfirmasi & Kirim" tidak pernah diklik).
- Dua kali run screenshot gagal sebelum berhasil: (1) duplikat `id="qr-wrap"` di tab Merchant — diperbaiki jadi `bill-qr-wrap`; (2) alamat demo ternyata tidak pernah mengirim transfer sistem SOL — struk di-seed dari delta saldo SOL (penerima = akun yang SOL-nya bertambah), bukan dari instruksi transfer. Keduanya dicatat di sini, bukan disembunyikan.
- Tidak ada transaksi yang dikirim selama build/screenshot — tombol "Konfirmasi & Kirim" tidak pernah diklik di run mana pun.

### Keamanan

- Sweep secret: bersih — tidak ada API key, private key, atau seed phrase di proyek. Satu-satunya kemunculan kata "key" terkait CoinGecko adalah test yang MEMASTIKAN URL-nya tidak mengandung key.
- Tidak ada push ke GitHub / deploy — parent yang mem-publish.

### Yang belum selesai / batasan (tambahan)

- **Bayar dari link + USDC end-to-end belum diuji dengan wallet sungguhan** (sama seperti kirim biasa): parse + prefill + panel konfirmasi sudah diverifikasi di browser, tapi tanda tangan + pengiriman nyata belum.
- **Struk dari kirim sungguhan belum pernah terbentuk**: alur `confirmSend → poll → struk` ditulis dan diuji unit-nya, tapi belum ada transaksi nyata yang melewatinya (butuh wallet sungguhan + dana devnet).
- **Notifikasi push TIDAK termasuk**: tidak ada server, jadi tidak ada push notification. Struk hanya tampil di dalam aplikasi.
- **"Kunci rate" adalah kuotasi 60 detik**, bukan kunci on-chain; harga bisa berubah saat re-quote.
- CoinGecko publik bisa rate-limit (429) dari IP bersama — aplikasi retry 3× lalu menampilkan "harga tidak tersedia".

---

## Upgrade PWA (installable) — 5 Des 2026 ~22:33 WIB

Dibangun atas persetujuan user ("ya", 5 Des 22:32 WIB) setelah user bertanya apakah Konekta bisa dijadikan aplikasi dan connect ke Phantom wallet. Tetap devnet saja, tanpa backend, tanpa API key.

### Yang ditambah

| File / perubahan | Isi |
|---|---|
| `manifest.webmanifest` (baru) | name/short_name "Konekta", deskripsi Indonesia (devnet, bukan uang asli), start_url/scope ".", display "standalone", orientation "portrait", theme_color `#101c2e` (header navy), background_color `#f4f6f8` (latar halaman), 3 ikon |
| `icons/icon-192.png`, `icons/icon-512.png`, `icons/maskable-512.png` (baru) | Huruf "K" hijau `#19a974` datar di latar navy `#101c2e` penuh, tanpa teks lain. Digambar dengan kode (PIL + DejaVu Sans Bold, supersample 4× lalu LANCZOS) — bukan logo dari web. Maskable: K lebih kecil (50% canvas), aman di safe zone tengah 80% |
| `sw.js` (baru) | `CACHE_VERSION = 'konekta-v1'`. Install: cache app shell (index.html, app.js, styles.css, lib/pay.js, manifest, 3 ikon). Activate: hapus cache lama. Fetch: shell cache-first + fallback jaringan; selain shell (CoinGecko, RPC, CDN) network-first dan **tidak pernah di-cache** (sw.js tidak menyebut host API mana pun — dicek test) |
| `index.html` | `<link rel="manifest">`, `<meta name="theme-color" content="#101c2e">`, apple-touch-icon → icon-192.png, apple-mobile-web-app-capable + apple-mobile-web-app-title "Konekta". Tombol "⬇ Install Aplikasi" (`#btn-install`, hidden default) di kartu Dompet |
| `app.js` | `registerServiceWorker()`: hanya bila `navigator.serviceWorker` ada dan halaman di https/localhost; gagal registrasi di-catch diam-diam — aplikasi tetap jalan. `setupInstallPrompt()`: `beforeinstallprompt` → tampilkan tombol, klik → `prompt()`; `appinstalled` → sembunyikan tombol. Bila event tidak pernah datang, tidak ada tombol dan tidak ada error |
| `scripts/pwa-check.mjs` (baru) | Verifikasi PWA Playwright: manifest HTTP 200 + valid, service worker terdaftar & aktif, 0 page error, catat apakah beforeinstallprompt muncul, screenshot `7-pwa.png` |
| `scripts/screenshot.mjs` | MIME map ditambah `.webmanifest` → `application/manifest+json` dan `.png` → `image/png` (server lokal sebelumnya menyajikan keduanya sebagai octet-stream) |
| `README.md` | Seksi "Install sebagai aplikasi (PWA)" (Android Chrome / iPhone Safari / desktop) dan "Connect Phantom di HP" (buka link di browser dalam aplikasi Phantom) + struktur proyek diperbarui |

### Test

```
node --test test/pay.test.js
# tests 54, pass 54, fail 0 (14 suite; sebelumnya 42)
```

12 test PWA baru: manifest ter-parse (nama, display standalone, portrait, start/scope, warna palette), 3 ikon sesuai deklarasi + ada di disk + dimensi PNG persis (dibaca dari chunk IHDR, tanpa dependensi), sw.js punya `CACHE_VERSION` + men-cache tepat app shell + tidak menyebut host API, index.html punya link manifest + theme-color + meta iOS + tombol Install hidden, app.js mendaftarkan SW hanya di https/localhost + menangani beforeinstallprompt/appinstalled.

### Verifikasi Playwright (scripts/pwa-check.mjs)

```
manifest ok: name="Konekta", display=standalone, icons=3
service worker ok: state=activated, scope=http://localhost:8902/
beforeinstallprompt fired: false; tombol Install terlihat: false
screenshot ok: 7-pwa.png
pwa check ok: 0 page errors
```

- `7-pwa.png`: tab Saldo tampil rapi (alamat demo read-only, 5 tab). **Jujur: event `beforeinstallprompt` TIDAK muncul di headless Chromium** — itu perilaku normal di browser uji (kriteria install belum terpenuhi di sana), bukan kegagalan: tombol Install tetap tersembunyi dan tidak ada error. Alur tombol Install (muncul → prompt → sembunyi setelah ter-install) hanya tercover test unit (handler terdaftar), belum pernah terlihat di browser sungguhan.
- Tidak ada transaksi yang dikirim selama verifikasi.

### Keamanan

- Sweep secret: bersih — tidak ada API key, private key, atau seed phrase di proyek. Satu-satunya kemunculan kata "key"/"secret" adalah komentar peringatan dan test yang MEMASTIKAN URL CoinGecko tidak mengandung key.
- Tidak ada push ke GitHub / deploy — parent yang mem-publish (3 ikon PNG bersifat biner, di-upload terpisah).

### Yang belum selesai / batasan (tambahan)

- **Install di HP sungguhan belum diuji**: manifest + SW + tombol install terverifikasi di headless Chromium (localhost), tapi install nyata di Android Chrome / iPhone Safari belum pernah dicoba — user harus mencobanya sendiri dari demo live (butuh HTTPS — GitHub Pages sudah HTTPS).
- **Connect Phantom di HP belum diuji end-to-end**: jalurnya (buka link di browser dalam aplikasi Phantom → tombol Hubungkan Wallet) didokumentasikan di README, tapi belum pernah dicoba dengan Phantom sungguhan di HP.
- **Cache-first pada index.html**: pengguna yang sudah meng-install bisa melihat versi lama sampai `CACHE_VERSION` dinaikkan dan SW baru ter-install. Naikkan versi di `sw.js` setiap kali ada perubahan file shell.
