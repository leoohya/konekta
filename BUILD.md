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
### Yang belum selesai / batasan (tambahan)

- **Install di HP sungguhan belum diuji**: manifest + SW + tombol install terverifikasi di headless Chromium (localhost), tapi install nyata di Android Chrome / iPhone Safari belum pernah dicoba — user harus mencobanya sendiri dari demo live (butuh HTTPS — GitHub Pages sudah HTTPS).
- **Connect Phantom di HP belum diuji end-to-end**: jalurnya (buka link di browser dalam aplikasi Phantom → tombol Hubungkan Wallet) didokumentasikan di README, tapi belum pernah dicoba dengan Phantom sungguhan di HP.
- **Cache-first pada index.html**: pengguna yang sudah meng-install bisa melihat versi lama sampai `CACHE_VERSION` dinaikkan dan SW baru ter-install. Naikkan versi di `sw.js` setiap kali ada perubahan file shell.

---

## Upgrade Phantom deep link (connect dari browser HP biasa) — 5 Des 2026 ~23:10 WIB

Dibangun atas persetujuan user ("ya", 5 Des 23:09 WIB) setelah user mengirim video aplikasi lain yang connect ke Phantom lewat deep link (tap Connect → aplikasi Phantom terbuka → approve → kembali ke aplikasi dengan wallet terhubung). Tetap devnet saja, tanpa backend, tanpa API key.

### Sumber protokol

- URL docs yang diminta di brief (`https://docs.phantom.com/solana/deeplinks`) **404** — dokumentasi Phantom sudah pindah. Protokol diimplementasi dari dua sumber yang diverifikasi: (1) DeepWiki atas repo resmi Phantom `phantom/deep-link-demo-app` (operasi `v1/connect` dan `v1/signAndSendTransaction`, parameter URL, struktur payload terenkripsi, penanganan respons); (2) panduan deeplink di phantom.com/learn (universal link `https://phantom.app/ul/`, pola dua kaki URL). Payload `send_options` (`{ skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 }`) mengikuti dokumentasi Phantom untuk `signAndSendTransaction` — demo app tidak memakainya, tapi field ini terdokumentasi sebagai opsional di payload.
- **CDN terverifikasi**: tweetnacl UMD `https://cdn.jsdelivr.net/npm/tweetnacl@1.0.3/nacl.min.js` (HTTP 200, 18.456 byte, global `nacl` dengan `box.before/after/open.after/keyPair/randomBytes` — round-trip enkripsi diuji di Node). bs58 CDN **tidak dipakai**: `bs58@5.0.0/dist/index.min.js` 404 — sebagai gantinya `base58Encode` murni ditambahkan ke `lib/pay.js` (round-trip dengan `base58Decode`, tercover test).

### Yang ditambah

| File / perubahan | Isi |
|---|---|
| `lib/phantom.js` (baru) | Protokol deep link: `buildPhantomConnectUrl` (`v1/connect`, `cluster=devnet`, `app_url`, `redirect_link` `?phantom=connect`), `buildPhantomSignPayload` (`{ session, transaction, send_options }`), `buildPhantomSignAndSendUrl` (`v1/signAndSendTransaction`, `?phantom=sign`), `generateDappKeypair` / `deriveSharedSecret` / `encryptPhantomPayload` / `decryptPhantomResponse` (NaCl box, `nacl` di-inject sebagai parameter supaya bisa dipakai browser + Node test), `parsePhantomReturn` (marker connect/sign, `errorCode`/`errorMessage`), `PHANTOM_SESSION_KEYS` + TTL pending-send 15 menit |
| `lib/pay.js` | `base58Encode` (mirror `base58Decode`, termasuk leading zero byte → `1`) |
| `index.html` | Script tweetnacl CDN (UMD, sebelum `app.js`); elemen `<p id="phantom-status" hidden>` untuk status "Membuka aplikasi Phantom…" |
| `app.js` | `connectWallet`: bila ada provider ter-inject → jalur lama (tidak berubah); bila tidak ada → `startPhantomDeeplinkConnect` (keypair ephemeral baru, secret di sessionStorage, buka `v1/connect`). `handlePhantomReturn` (paling awal di `init()`): parse `?phantom=connect/sign`, bersihkan query param, dekripsi respons, simpan sesi, hapus secret key dapp setelah connect, pulihkan sesi tersimpan (`restorePhantomSession`) saat muat ulang tab yang sama; penolakan user → pesan ramah; sesi hilang → error jelas. `doSend` di-refactor: `buildSendTransaction` (transaksi yang sama persis seperti jalur injected) + `sendViaPhantomDeeplink` (serialisasi → enkripsi → simpan draft di sessionStorage → buka `v1/signAndSendTransaction`); kembalian `?phantom=sign` menyelesaikan kiriman lewat `handleSentSignature` yang sama (hasil + struk + poll konfirmasi + muat ulang saldo/riwayat). `disconnectWallet` membersihkan sesi Phantom juga. Hint kartu Dompet: bila tidak ada provider, jelaskan deep link + tautan `phantom.app`. `navigateToPhantom` — hook `window.__phantomNavigateStub` hanya untuk script verifikasi |
| `sw.js` | `CACHE_VERSION` naik ke `konekta-v2`; `lib/phantom.js` masuk app shell (kalau tidak, PWA offline akan gagal memuat modul itu) |
| `package.json` (baru) | `type: module`, `private: true`, devDependency `tweetnacl@1.0.3` (hanya untuk test Node — `npm install` sekali), script `test`. **Tidak untuk di-push sembarangan**: `node_modules/` JANGAN di-push; `package.json` (+ `package-lock.json`) boleh ikut supaya test bisa dijalankan dari checkout baru |
| `test/pay.test.js` | 21 test baru (total 75): `base58Encode` round-trip, URL connect (cluster devnet + marker), URL sign (nonce 24 byte + marker), payload sign (send_options default), parse kembalian (connect/sign/error/tanpa marker), kunci sessionStorage + TTL 15 menit, round-trip enkripsi connect + sign dengan keypair tes (NaCl box, shared secret sama dua arah), gagal dekripsi (secret salah / data diutak-atik / nonce salah / base58 rusak), wiring (script tweetnacl sebelum app.js, elemen phantom-status hidden, `navigateToPhantom`, session di sessionStorage bukan localStorage). Test kripto di-skip dengan pesan jelas bila tweetnacl belum ter-install |
| `scripts/phantom-check.mjs` (baru) | Verifikasi Playwright: server lokal + forward proxy (pola yang sama seperti pwa-check) |
| `docs/screenshots/` | `8-phantom-connect.png`, `9-phantom-connected.png`, `10-phantom-sign.png` (baru); 1–6 diambil ulang (regression) |

### Test

```
npm install
node --test test/pay.test.js
# tests 75, pass 75, fail 0, skipped 0 (20 suite; sebelumnya 54)
```

### Verifikasi Playwright (scripts/phantom-check.mjs)

```
kasus 1 ok: URL connect deep link benar (cluster=devnet, marker ?phantom=connect, kunci 32 byte)
kasus 1b ok: URL signAndSendTransaction benar (marker ?phantom=sign, payload terenkripsi, draft tersimpan)
kasus 2 ok: kembalian connect terdekripsi, wallet terhubung (deep link), URL dibersihkan
kasus 3 ok: kembalian sign terdekripsi, struk tampil (Menunggu — signature simulasi memang tidak ada di chain)
kasus 4 ok: penolakan user ditangani dengan pesan ramah, tetap terputus
kasus 5 ok: kembalian tanpa secret key dapp ditolak dengan pesan jelas
phantom check ok: 0 page errors
```

- Respons Phantom **dienkripsi sungguhan** di script check (tweetnacl Node, keypair dapp + keypair "Phantom" dibuat per kasus) — bukan fixture teks: kembalian connect/sign didekripsi oleh kode aplikasi yang sama dengan yang dipakai di HP.
- Kasus 1b memakai UI kirim asli: connect simulasi → isi form 0,01 SOL → Tinjau → Konfirmasi → URL sign ditangkap hook `window.__phantomNavigateStub` (navigasi tidak benar-benar terjadi, supaya halaman dan sessionStorage tetap bisa diperiksa).
- `8-phantom-connect.png`: hint deep link + status "Membuka aplikasi Phantom… setujui koneksi di sana, lalu kamu kembali ke sini." + tombol "Membuka Phantom…" (disabled). Diverifikasi visual: layout rapi.
- `9-phantom-connected.png`: "Terhubung (Phantom (deep link)) · AVm1ww…gQ25Yb", tombol "Terhubung ✓" + "Putuskan", hint "Terhubung ke Phantom lewat deep link…". Diverifikasi visual.
- `10-phantom-sign.png`: tab Kirim, form terisi 0,01 SOL ke dv3qDFk1… + panel "Konfirmasi pengiriman" (0.01 SOL, ±0,000005 SOL). Saldo alamat demo yang tampil (12.698,95 SOL) adalah data RPC asli saat itu.
- Tiga kali run check gagal sebelum berhasil — semuanya bug di script check / test, bukan di aplikasi: (1) `page.route` + `route.abort()` untuk navigasi Phantom membuat dokumen kehilangan akses sessionStorage — diganti hook `navigateToPhantom`; (2) `waitForFunction(fn, { timeout })` — argumen kedua adalah `arg`, bukan opsi, jadi timeout default 30 dtk yang dipakai (diperbaiki ke bentuk 3 argumen); (3) `waitForFunction` untuk struk memakai `Menunggu` kapital padahal teks aplikasi "menunggu" kecil, dan cek signature memakai `FAKEsig11` padahal tampil terpotong `FAKEsig1…`. Semuanya dicatat di sini, bukan disembunyikan.
- Regression: `scripts/screenshot.mjs` 6/6, 0 page error (24 respons 429 di-retry dan pulih) — satu run pertama gagal TimeoutError karena badai 429 RPC yang lambat, run ulang langsung lolos; itu flakiness RPC yang sudah dikenal, bukan regresi. `scripts/pwa-check.mjs` lolos (manifest ok, service worker aktif konekta-v2, 0 page error).

### Keamanan

- Sweep secret: bersih — tidak ada API key, private key, atau seed phrase di proyek. Satu-satunya kemunculan frasa "seed phrase" di file baru adalah komentar di `lib/phantom.js` yang MENEGASKAN bahwa yang disimpan bukan seed phrase.
- Tidak ada push ke GitHub / deploy — parent yang mem-publish. File teks baru yang perlu di-push: `lib/phantom.js`, `index.html`, `app.js`, `sw.js`, `test/pay.test.js`, `scripts/phantom-check.mjs`, `README.md`, `BUILD.md`, `package.json`, `package-lock.json` (opsional, untuk test). File biner (upload terpisah via browser): `docs/screenshots/8-phantom-connect.png`, `9-phantom-connected.png`, `10-phantom-sign.png`. `node_modules/` JANGAN di-push.

### Yang belum selesai / batasan (tambahan)

- **Round-trip sungguhan ke aplikasi Phantom BELUM PERNAH diuji**: connect + sign end-to-end di HP fisik dengan Phantom terpasang belum dicoba — butuh HP + Phantom. Yang terverifikasi: URL keluar (bentuk + param), enkripsi/dekripsi respons (simulasi dengan tweetnacl asli), dan alur kembalian di browser. Risiko yang tersisa: perilaku Phantom asli (mis. format error, blockhash kedaluwarsa bila user lama di Phantom, sessionStorage dihapus browser saat pindah aplikasi) hanya bisa diketahui dari HP sungguhan.
- **Peringatan "identitas tidak dapat diverifikasi"** akan muncul di Phantom untuk demo GitHub Pages ini (aplikasi belum terverifikasi) — normal, bukan bug; didokumentasikan di README.
- **Sesi deep link tidak bertahan antar tab**: sessionStorage hanya hidup di tab yang sama; buka tab baru → hubungkan lagi.
- **Kirim USDC + bayar-dari-link lewat deep link** memakai jalur `doSend` yang sama (transaksi dibangun identik, lalu dienkripsi) — tapi baru diuji untuk SOL di check; USDC end-to-end lewat deep link belum dicoba (sama seperti jalur injected: butuh USDC devnet + wallet sungguhan).

## Redesign UI (fintech modern) — 5 Des 2026 ~23:40 WIB

Redesign visual saja — tidak ada perilaku, alur, teks, atau logika bisnis yang berubah.

### Yang ditambah/diubah

- `index.html`: font Plus Jakarta Sans (Google Fonts CDN + preconnect); logo header "◎" → "K" (sesuai ikon PWA); tab memakai segmented control (elemen `.tab-slider` + ikon SVG inline di tiap tab: dompet/kirim/QR/toko/jam); tab Saldo direstruktur — hero saldo (`#balance-list` jadi `.balance-hero`) di atas, kotak harga SOL di bawahnya dengan titik "live"; tombol aksi (salin, muat ulang, perbarui rate, install) memakai ikon SVG; h2 "Dompet" memakai ikon dompet. Semua id/class yang dipakai `app.js` dan script verifikasi dipertahankan.
- `styles.css` (tulis ulang): gradasi header navy → hijau (diawali `#101c2e`, `theme_color` manifest tidak berubah); kartu berbayangan lembut, radius 18px; tombol utama bergradasi hijau + efek tekan; input dengan focus ring hijau; pil status berlatar lembut; transisi 150–200ms; animasi masuk panel (dimatikan oleh `prefers-reduced-motion`); target sentuh minimal 44px.
- `app.js`: satu perubahan kecil — `copyText` menyimpan `innerHTML` (bukan `textContent`) supaya ikon SVG di tombol salin kembali setelah feedback "Disalin ✓". Perilaku identik.
- `sw.js`: `CACHE_VERSION` naik `konekta-v2` → `konekta-v3` supaya pengguna yang sudah meng-install mendapat desain baru (bukan styles.css lama dari cache).
- `test/pay.test.js`: 7 test desain baru (font, gradasi header, slider + `:has` per tab, hero saldo, ikon tombol aksi, `copyText` innerHTML).

### Test

```
# tests 82, pass 82, fail 0 (21 suite; sebelumnya 75)
```

### Verifikasi Playwright (scripts/screenshot.mjs + pwa-check + phantom-check)

- `scripts/screenshot.mjs`: 6/6, 0 page error (21 respons 429 RPC devnet / CoinGecko, di-retry dan pulih).
- `scripts/pwa-check.mjs`: lolos (manifest ok, service worker aktif, 0 page error). `scripts/phantom-check.mjs`: 6/6 kasus lolos, 0 page error.
- Semua screenshot diambil ulang dan dibaca langsung: header gradasi + logo K, tab segmented dengan pil bergeser (dicek di Saldo dan Merchant), hero saldo, kotak harga dengan titik live, Merchant + QR, struk "Lunas", tampilan deep link Phantom — layout rapi, tidak ada teks terpotong atau tumpang tindih.
- Dua masalah layout ditemukan lewat screenshot dan diperbaiki: (1) baris saldo berdampingan membuat angka SOL panjang terlipat aneh ("Solana · devnet" terpotong jadi "Solana / . / devnet") — baris saldo diubah jadi tumpukan vertikal (label di atas, angka di bawah) dan angka hero diturunkan 32px → 26px supaya "12688.191695678 SOL" muat satu baris; (2) alamat terpotong di status Dompet terlipat di tengah karakter ("…gQ25Y" + "b" menggantung) — `#wallet-status .mono` diberi `white-space: nowrap`.

### Keamanan

- Sweep secret: bersih — tidak ada API key, private key, atau seed phrase di proyek. Satu-satunya hit adalah test yang memastikan URL CoinGecko tidak mengandung key.
- Tidak ada push ke GitHub / deploy — parent yang mem-publish. File teks yang perlu di-push: `index.html`, `styles.css`, `app.js`, `sw.js`, `test/pay.test.js`, `README.md`, `BUILD.md`. File biner (upload terpisah via browser): `docs/screenshots/` (1–10, semuanya diambil ulang).

### Yang belum selesai / batasan (tambahan)

- **Font bergantung pada Google Fonts CDN**: bila CDN tidak terjangkau, aplikasi memakai fallback font sistem (tetap tampil normal, hanya bukan Plus Jakarta Sans). Sudah terverifikasi termuat (HTTP 200) dari VM ini.
- **Render di perangkat sungguhan belum diuji**: desain baru baru diverifikasi di headless Chromium lebar 390px — tampilan di HP fisik (termasuk slider `:has` di Safari lama) belum dicoba.

## Perbaikan deep link Phantom: sesi bertahan saat tab dibuang (Android) — 6 Des 2026 ~00:10 WIB

Bug dilaporkan user dari HP Android sungguhan (screenshot 6 Des 00:00 WIB): setelah ketuk "Hubungkan Wallet", Phantom terbuka dan user menyetujui, tapi saat kembali Konekta menampilkan "Sesi koneksi tidak ditemukan — tab mungkin tertutup saat membuka Phantom. Coba hubungkan lagi." Ini bug kami, bukan kesalahan user.

### Akar masalah (jujur)

Kunci ephemeral dapp (X25519, dibutuhkan untuk mendekripsi balasan Phantom) dan seluruh state deep link disimpan di **sessionStorage, yang hanya hidup di SATU tab**. Di HP Android, membuka aplikasi Phantom sering membuat Chrome membuang tab asal, atau redirect kembali membuka tab baru — di kedua kasus sessionStorage hilang dan kembalian Phantom tidak bisa didekripsi. Bug ini sudah sempat dicatat sebagai risiko di log build deep link ("sessionStorage dihapus browser saat pindah aplikasi"), tapi tidak ditangani sampai user mengalaminya langsung.

Gejala kedua di screenshot yang sama: seluruh halaman tampil gelap (auto-dark oleh browser HP) — desain terang kami di-invert. Juga diperbaiki di sini (bukan dark theme, hanya menghentikan auto-darkening).

### Yang diubah

- `lib/phantom.js`: penyimpanan deep link pindah ke **localStorage ber-TTL** — amplop JSON `{ v, exp }` per nilai, lewat helper `packStoredValue` / `unpackStoredValue` / `writePhantomStore` / `readPhantomStore` / `removePhantomStore` / `clearPhantomStores` (murni, storage di-inject supaya bisa di-test). TTL: pending connect 10 menit (`PHANTOM_PENDING_CONNECT_TTL_MS`), draft kirim tetap 15 menit, sesi terhubung 24 jam (`PHANTOM_SESSION_TTL_MS`). `readPhantomStore` membaca localStorage dulu, lalu sessionStorage sebagai fallback lama (nilai mentah tanpa amplop, ditulis sebelum perbaikan). Secret key ephemeral dapp dihapus dari kedua penyimpanan begitu shared secret terbentuk. Disconnect (`clearPhantomStores`) menghapus semua kunci dari kedua penyimpanan.
- `app.js`: `savePhantomSession` / `readPhantomSession` / `clearPhantomSession` / `savePendingSend` / `readPendingSend` / `clearPendingSend` / `startPhantomDeeplinkConnect` / `handlePhantomReturn` memakai helper baru. Pesan error bila pending state kedaluwarsa tetap sama seperti sebelumnya ("Sesi koneksi tidak ditemukan — …"). Jalur injected-provider tidak berubah; URL deep link, cluster devnet, dan enkripsi NaCl box tidak berubah.
- `index.html`: `<meta name="color-scheme" content="light">`.
- `styles.css`: `color-scheme: light` di `:root` (tanpa dark theme).
- `sw.js`: `CACHE_VERSION` naik `konekta-v3` → `konekta-v4` supaya pengguna yang sudah meng-install mendapat perbaikan, bukan shell lama dari cache.
- `test/pay.test.js`: 13 test baru (amplop TTL, fallback sessionStorage, expiry per TTL, hapus dari kedua storage, store diblokir, meta + CSS color-scheme) + perbaikan assertion wiring lama yang masih mengasumsikan sessionStorage saja.
- `scripts/phantom-check.mjs`: kasus 1/1b/2/3 pindah ke localStorage (amplop TTL); kasus 5 tetap (tidak ada secret di mana pun → error ramah); **kasus 6 baru** — simulasi kegagalan HP sungguhan: secret di-seed ke localStorage lalu `sessionStorage.clear()` (tab dibuang) → kembalian connect tetap terdekripsi dan wallet terhubung.
- `README.md`: seksi deep link diperbarui (localStorage + TTL, batas baru).

### Test

```
# tests 95, pass 95, fail 0 (sebelumnya 82)
```

### Verifikasi Playwright

- `scripts/phantom-check.mjs`: **7/7 kasus lolos, 0 page error** — termasuk kasus 6 baru (tab dibuang, sessionStorage kosong, connect tetap berhasil dari localStorage) dan kasus 5 (tanpa secret di mana pun, error ramah tetap muncul).
- `scripts/screenshot.mjs`: 6/6, 0 page error (28 respons 429 RPC devnet / CoinGecko, di-retry dan pulih).
- `scripts/pwa-check.mjs`: lolos (manifest ok, service worker konekta-v4 aktif, 0 page error).
- Screenshot dibaca langsung: `1-home.png` byte-identik dengan versi redesign (color-scheme fix tidak mengubah render terang); `9-phantom-connected.png` tampil terhubung lewat deep link dengan layout rapi. Karena tidak ada perubahan visual, screenshot 1–7 tidak perlu diunggah ulang; 8/9/10 diambil ulang oleh phantom-check.

### Keamanan

- Sweep secret: bersih — tidak ada API key, private key, atau seed phrase di proyek. Yang disimpan di localStorage hanya keypair X25519 ephemeral milik dapp + token sesi opaque Phantom, semuanya ber-TTL; secret key ephemeral dihapus begitu koneksi berhasil.
- Tidak ada push ke GitHub / deploy — parent yang mem-publish. File teks yang perlu di-push: `lib/phantom.js`, `app.js`, `index.html`, `styles.css`, `sw.js`, `test/pay.test.js`, `scripts/phantom-check.mjs`, `README.md`, `BUILD.md`. File biner (upload terpisah via browser): `docs/screenshots/8-phantom-connect.png`, `9-phantom-connected.png`, `10-phantom-sign.png` (diambil ulang). `node_modules/` JANGAN di-push.

### Yang belum selesai / batasan (tambahan)

- **Round-trip sungguhan ke aplikasi Phantom di HP user tetap belum teruji end-to-end** — yang terverifikasi adalah simulasi kegagalan yang sama persis (tab dibuang + kembalian terenkripsi) di headless Chromium. Perlu user mencoba lagi dari HP-nya: ketuk "Hubungkan Wallet" → approve di Phantom → kembali terhubung. Bila masih gagal, kemungkinan penyebab lain (mis. Phantom tidak kembali ke redirect link, atau browser menghapus localStorage) perlu diselidiki dari HP tersebut.
- **localStorage bisa dihapus browser** dalam mode privat / penyimpanan penuh — bila itu terjadi, error ramah yang sama muncul dan user hubungkan lagi. Tidak ada jalan lain tanpa server.
- **Sesi terhubung kini bertahan 24 jam** di perangkat yang sama — bila HP dipakai bersama, orang lain yang membuka Konekta dalam 24 jam akan melihat wallet terhubung. Disconnect ("Putuskan") menghapusnya segera.

## Filter jaringan Devnet / Testnet / Mainnet — 6 Des 2026 ~01:00 WIB

User meminta header dirapikan dengan filter jaringan (Devnet / Testnet / Mainnet) dan memilih opsi 2: **sertakan Mainnet dengan pengamanan kuat**.

### Keputusan USDC Testnet (diverifikasi, bukan ditebak)

Circle **tidak menerbitkan USDC di cluster Solana Testnet**. Dua sumber independen, dicek 6 Des 2026:

- Daftar resmi Circle (developers.circle.com/stablecoins/usdc-contract-addresses, diperbarui 11 Nov 2026): di bawah Testnet hanya ada "Solana Devnet" — tidak ada entri Solana Testnet.
- RPC testnet langsung: `getTokenSupply` untuk mint devnet `4zMMC9…` di `https://api.testnet.solana.com` mengembalikan error `{"code":-32602,"message":"Invalid param: not a Token mint"}` — mint itu tidak ada di Testnet.

Maka **Testnet di aplikasi ini SOL-only**: `usdcMint: null`, `usdcSupported: false`, opsi USDC dinonaktifkan di semua form dengan catatan jelas. Mint mainnet `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` terverifikasi di RPC mainnet (6 desimal, supply ~8,02 miliar USDC). RPC testnet sendiri sehat (`getHealth` ok).

### Yang diubah

- `lib/pay.js`: config jaringan `NETWORKS` (satu-satunya sumber kebenaran) + `NETWORK_IDS`, `DEFAULT_NETWORK_ID = 'devnet'`, `getNetwork()` (fallback ke devnet untuk id tidak dikenal — tidak pernah mainnet), `isValidNetworkId()`, `MAINNET_USDC_MINT`. Per jaringan: RPC, cluster Phantom, cluster Explorer, mint USDC, `usdcSupported`, `isMainnet`, `faucetUrl`/`faucetHint`. `explorerTxUrl`/`explorerAddressUrl` dan `parseBillLink` kini menerima `networkId` (default devnet — kompatibel mundur). `buildReceipt` kini menyimpan field `network` (default `'devnet'` untuk struk lama).
- `index.html`: badge statis "DEVNET · BUKAN UANG ASLI" diganti **filter segmented Devnet / Testnet / Mainnet** + pill status jaringan aktif (`#network-pill`); kotak peringatan jadi dinamis (`#warn-box`/`#warn-title`/`#warn-text`, varian merah untuk mainnet); **panel konfirmasi ekstra mainnet** `#send-confirm-mainnet` (token, jumlah, penerima + peringatan "Transaksi ini memakai UANG ASLI dan tidak bisa dibatalkan" + tombol merah "Ya, Kirim dengan Uang Asli" / "Batal"); petunjuk faucet `#faucet-hint`; footer dinamis (`#footer-network`, `#footer-usdc`); `#cf-warn` dan `#bill-network-note` dinamis; label hero saldo (`#sol-sub`, `#usdc-sub`); judul jadi "Konekta" (jaringan tampil dinamis).
- `styles.css`: `.network-box`, `.network-filter`, `.net-btn` (aktif: devnet hijau `#19a974`, testnet kuning `#f59e0b`, mainnet merah `#dc2626`), `.network-pill.pill-devnet/.pill-testnet/.pill-mainnet`, `.card.warn.mainnet` (merah), `.confirm.danger` + `.btn.danger` (merah), layout responsif (<420px: filter selebar layar). Juga `[hidden] { display: none !important; }` — perbaikan bug lama (lihat bawah).
- `app.js`: `state.networkId` (dimuat dari localStorage `konekta:network:v1`, default devnet); `currentNetwork()`, `loadStoredNetwork()`, `renderNetwork()` (filter, pill, kotak peringatan, footer, faucet, opsi token, label saldo, struk jaringan aktif), `renderTokenOptions()` (USDC dinonaktifkan di testnet, pilihan kembali ke SOL), `switchNetwork()` (**ganti jaringan selalu memutus wallet dulu**, lalu simpan pilihan). Semua pemakaian RPC/mint/cluster/Explorer mengikuti jaringan aktif: `rpc()`, `buildSendTransaction`, `loadBalances` (USDC dilewati di testnet), `renderWallet`, `renderHistory`, `renderSendReceipt`, `renderReceipts` (struk difilter per jaringan), `currentPayUrl`, `buildQuote`, `createBill`, `parseBillLinkUI`, `reviewSend` (menolak USDC di testnet), `confirmSend` (**gerbang mainnet**: bila `isMainnet` dan draft belum `mainnetConfirmed`, tampilkan panel ekstra dan jangan kirim; tombol merah menandai draft lalu memanggil `confirmSend` lagi), `handleSentSignature` (teks hasil + struk ber-field `network`), `startPhantomDeeplinkConnect` (cluster mengikuti jaringan). `disconnectWallet` kini juga membersihkan draft + menyembunyikan panel mainnet.
- `sw.js`: `CACHE_VERSION` naik `konekta-v4` → `konekta-v5` (file shell berubah).
- `test/pay.test.js`: **23 test baru** (95 → 118): config 3 jaringan (RPC, cluster, Explorer, mint incl. keputusan testnet SOL-only, faucet), fallback default devnet, Explorer URL per jaringan, `parseBillLink` per jaringan (USDC devnet hanya di devnet, USDC mainnet hanya di mainnet, USDC ditolak di testnet, SOL diterima di semua jaringan), struk ber-field network + penolakan network tidak dikenal, dan wiring UI (filter header, warna per jaringan, gerbang konfirmasi mainnet, USDC dinonaktifkan di testnet, struk difilter per jaringan, `renderBalances` ada, `[hidden]` menang). Satu test lama diperbarui: deepEqual `buildReceipt` kini menyertakan `network: 'devnet'`.
- `scripts/screenshot.mjs`: **3 shot baru** — `7-testnet.png` (pindah jaringan memutus wallet + pill kuning + USDC dinonaktifkan), `8-mainnet.png` (pill + kotak peringatan merah), `9-mainnet-confirm.png` (panel konfirmasi ekstra mainnet, 0.01 SOL). Shot 9 memakai wallet mock dengan alamat fee payer mainnet asli + data RPC asli (saldo/akun token/supply/riwayat) yang diambil dari sisi Node dan di-route ke browser — lihat "Batasan lingkungan" di bawah. Seed shot 6 kini menoleransi transaksi berversi (`maxSupportedTransactionVersion: 1` + lewati tx yang gagal diambil).
- `scripts/phantom-check.mjs`: **kasus 7 baru** — cluster deep link connect mengikuti jaringan aktif (testnet → `cluster=testnet`, mainnet → `cluster=mainnet-beta`; devnet sudah dicek kasus 1).
- `README.md`: seksi baru "Filter jaringan" + tabel jaringan/USDC + "Keamanan Mainnet", faucet per jaringan, "Cara pakai" dan "Catatan teknis" diperbarui per jaringan, struktur proyek + hitungan test/screenshot diperbarui.

### Dua bug lama yang ditemukan & diperbaiki (bukan bagian dari brief, tapi wajib)

1. **`renderBalances()` tidak pernah didefinisikan** — `disconnectWallet()` memanggilnya, jadi tombol **"Putuskan" melempar `ReferenceError`** dan riwayat/QR lama tidak ikut direset. Ditemukan saat wiring `switchNetwork` (yang memanggil `disconnectWallet`). Kini didefinisikan: mengembalikan tampilan saldo ke keadaan kosong bila tidak ada alamat.
2. **`[hidden]` tidak bekerja pada tombol** — `.btn { display: inline-flex; }` mengalahkan aturan UA `[hidden] { display: none }`, sehingga tombol "Putuskan" dan "Install Aplikasi" **tetap tampil walau `hidden=true`** (terlihat di screenshot 7/8 sebelum perbaikan: "Putuskan" tampil saat wallet sudah putus, "Install Aplikasi" tampil padahal `beforeinstallprompt` tidak pernah fire di headless). Diperbaiki dengan `[hidden] { display: none !important; }` di `styles.css`. Perilaku yang benar kini terverifikasi di screenshot (tombol Install hilang, Putuskan hilang saat putus).

### Test

```
# tests 118, pass 118, fail 0 (sebelumnya 95)
```

### Verifikasi Playwright

- `scripts/screenshot.mjs`: **9/9, 0 page errors** (38 respons 429 dari RPC / CoinGecko, di-retry dan pulih). Screenshot dibaca langsung:
  - `1-home.png` — header rapi: logo + "Konekta" kiri, filter Devnet aktif (hijau) + pill hijau "DEVNET · BUKAN UANG ASLI" kanan; kotak peringatan kuning; tombol "Install Aplikasi" kini benar-benar tersembunyi.
  - `7-testnet.png` — filter "Testnet" aktif kuning, pill kuning "TESTNET · BUKAN UANG ASLI", kotak kuning "Hanya jaringan testnet (testnet)…", wallet "Belum terhubung" (terputus saat pindah jaringan — sesuai assert script).
  - `8-mainnet.png` — filter "Mainnet" aktif merah, pill merah "MAINNET · UANG ASLI", kotak peringatan **jelas merah** ("MAINNET — UANG ASLI. Semua transaksi di jaringan ini memakai dana sungguhan dan tidak bisa dibatalkan…").
  - `9-mainnet-confirm.png` — panel merah "⚠ Konfirmasi terakhir — MAINNET (uang asli)": Token SOL, Jumlah 0.01 SOL, Ke `dv3qDFk1…` (penerima asli dari form), peringatan "Transaksi ini memakai UANG ASLI dan tidak bisa dibatalkan…", tombol merah "Ya, Kirim dengan Uang Asli" + "Batal". Footer: "Jaringan: Solana Mainnet · RPC publik api.mainnet-beta.solana.com", "USDC mainnet (Circle): EPjFWd…wyTDt1v · 6 desimal". Saldo yang tampil (8.955634462 SOL) adalah saldo mainnet asli alamat fee payer tersebut.
  - `2-kirim`, `3-terima`, `4-riwayat`, `5-merchant`, `6-struk` diambil ulang dan tetap benar (tidak ada regresi visual; hanya header yang berubah).
- `scripts/pwa-check.mjs`: lolos (manifest ok, service worker konekta-v5 aktif, 0 page error; `beforeinstallprompt` tetap tidak fire di headless — normal).
- `scripts/phantom-check.mjs`: **7/7 kasus lolos, 0 page error** — termasuk kasus 7 baru (cluster mengikuti jaringan) dan kasus 6 (tab dibuang).

### Keamanan

- Sweep secret: bersih — tidak ada API key, private key, atau seed phrase di proyek.
- **Tidak ada transaksi sungguhan yang dikirim** selama build/verifikasi (wallet mock saja; tombol merah "Ya, Kirim dengan Uang Asli" tidak pernah ditekan; panel konfirmasi mainnet hanya di-render).
- Tidak ada push ke GitHub / deploy — parent yang mem-publish. File teks yang perlu di-push: `lib/pay.js`, `app.js`, `index.html`, `styles.css`, `sw.js`, `test/pay.test.js`, `scripts/screenshot.mjs`, `scripts/phantom-check.mjs`, `README.md`, `BUILD.md`. File biner (upload terpisah via browser): `docs/screenshots/1-home.png`, `2-kirim.png`, `3-terima.png`, `4-riwayat.png`, `5-merchant.png`, `6-struk.png`, `7-testnet.png`, `8-mainnet.png`, `9-mainnet-confirm.png`, `7-pwa.png`, `8-phantom-connect.png`, `9-phantom-connected.png`, `10-phantom-sign.png` (semua diambil ulang; yang berubah isinya: 1–9; 7-pwa/8/9/10 phantom diambil ulang oleh check). `node_modules/` JANGAN di-push.

### Batasan lingkungan (jujur — soal VM ini, bukan aplikasi)

- **`api.mainnet-beta.solana.com` tidak dapat dijangkau dari headless Chromium di VM ini**: `fetch` langsung melempar "Failed to fetch" (diuji berulang, 3x); devnet/testnet lewat jalur yang sama OK, dan `curl` ke mainnet-beta OK (getSlot 477862873). Diduga pemblokiran traffic browser dari IP egress bersama. Karena itu shot 9 memakai jalan memutar yang didokumentasikan di `scripts/screenshot.mjs`: alamat fee payer + saldo + akun token + supply USDC + riwayat diambil dari **sisi Node** (Playwright APIRequestContext lewat forwarder yang sama — berhasil), lalu panggilan RPC mainnet di browser di-`page.route` ke data asli tersebut. **Tidak ada angka karangan** di screenshot (saldo 8.955634462 SOL adalah saldo on-chain asli alamat itu). Preflight CORS OPTIONS ke mainnet-beta tidak di-intercept Playwright lama ini, sehingga 5 respons 403 tercatat di log — dimaafkan secara eksplisit di filter `fatalResponses` (POST RPC-nya sendiri di-route, jadi 403 itu bukan kegagalan aplikasi). Di browser pengguna biasa (bukan VM ini), mainnet-beta dapat dijangkau normal.
- **Kirim Mainnet belum pernah diuji dengan dana sungguhan** — panel konfirmasi ekstra hanya di-render (mock), tidak pernah dikirim. Pengiriman Mainnet pertama harus dilakukan sendiri oleh pengguna, dengan jumlah kecil dulu. Sama seperti sebelumnya: kirim devnet/testnet dengan wallet sungguhan + round-trip Phantom di HP juga masih belum teruji end-to-end.
- Cosmetic kecil: teks footer "RPC publik api.mainnet-beta.solana.com" membungkus di tengah kata pada layar 390px (mono span panjang). Tidak diperbaiki — hanya footer.
- Seed shot 6 kini toleran terhadap transaksi berversi (v1) — bila 25 transaksi terakhir alamat demo semuanya gagal diambil, shot 6 tetap bisa gagal; saat ini lolos.

---

## English UI (6 Dec 2026, ~01:50 WIB)

Full replacement of the UI language from Indonesian to English — **not** a language toggle. No id, class, logic, or behavior changed (strings only); devnet stays the default; all Mainnet safeguards unchanged.

### What changed

- **Files**: `index.html`, `app.js`, `lib/pay.js`, `lib/phantom.js`, `manifest.webmanifest` (description), `sw.js` (`CACHE_VERSION` bumped `konekta-v5` → `konekta-v6`), `test/pay.test.js`, `scripts/screenshot.mjs`, `scripts/phantom-check.mjs`, `README.md` (rewritten in English), `BUILD.md` (this section). `styles.css` and `scripts/pwa-check.mjs` needed no changes.
- **Tabs**: Balance / Send / Receive / Merchant / History. Pills: "DEVNET · NOT REAL MONEY", "TESTNET · NOT REAL MONEY", "MAINNET · REAL MONEY".
- **Wallet**: "Connect Wallet", "Disconnect", "Not connected.", "View Balance & History", "Install App", deep-link hints and session errors in English.
- **Balance**: "SOL Price", "Loading price…", "price unavailable", "Updated … · Data by CoinGecko".
- **Send / Receive / Merchant / History**: all labels, placeholders, validation errors, confirmation panels, bill details, and receipts in English. Receipt statuses: Settled / Pending / Failed. History kinds: Send / Receive / Transaction.
- **Mainnet safety copy** (wording kept strong and unmistakable): warning box "⚠ MAINNET — REAL MONEY. All transactions on this network use real money and cannot be reversed…", extra panel "⚠ Final confirmation — MAINNET (real money)", "This transaction uses REAL MONEY and cannot be reversed…", button "Yes, Send with Real Money".
- **Numbers kept as-is**: IDR/Rp amounts still use Indonesian formatting (`Rp18.377,85`, `200.000`); USD prices and dates now use `en-US` (`$54.97`, `Dec 5, 06:47 PM`); SOL fee amounts now use a dot decimal separator (`±0.000005 SOL`).
- **Internal enums translated** (behavior identical, values now English): receipt statuses `settled`/`pending`/`failed` (was `lunas`/`menunggu`/`gagal`), tx summary `success`/`failed` + `send`/`receive`/`other` (was `berhasil`/`gagal` + `kirim`/`terima`/`lainnya`), countdown `59s` (was `59 dtk`). `loadReceipts()` migrates receipts stored with the old Indonesian statuses to the new values (and persists the migration) so existing users' receipts keep rendering.
- **Deliberately unchanged**: the `?alamat=` URL parameter name, `data-tab`/`data-network` ids, the "Konekta" name, network names (Devnet/Testnet/Mainnet), and code comments (still mostly Indonesian — developer-facing only).

### Test

```
# tests 118, pass 118, fail 0
```

Two test bugs found and fixed while updating assertions: (1) the blanket `'kirim'` → `'send'` replacement had also hit the tab-id array in the `:has` test — reverted to `['saldo', 'kirim', 'terima', 'merchant', 'riwayat']` (ids, not UI strings); (2) `/Amount/` → `/amount/` (the message is "Invalid amount: …", lowercase).

### Playwright verification

- `scripts/screenshot.mjs`: **9/9, 0 page errors** (23–59 respons 429 dari RPC / CoinGecko, di-retry dan pulih). All 9 screenshots re-taken with the English UI and read directly:
  - `1-home.png` — "Send & receive SOL and USDC", pill "DEVNET · NOT REAL MONEY", warning "Devnet only (test network)…", "Connect Wallet" / "Disconnect", "View Balance & History", tabs Balance/Send/Receive/Merchant/History.
  - `2-kirim.png` — "Paste the seller's Solana Pay URL", "View Bill", "or send manually", "Recipient address", "Amount (balance … SOL)", "Review Send", "Confirm Send", "TESTNET — not real money…", "Confirm & Send" / "Cancel".
  - `3-terima.png` — "Copy address", "Amount (optional)", "Label (store / your name)", "Message (optional)", "Solana Pay URL", "Copy URL".
  - `4-riwayat.png` — "Transaction History", "Reload", "Payment Receipt", "No receipts yet — receipts appear here after you send a payment.", "Send Success", "Transaction Success".
  - `5-merchant.png` — "Paid with", "Note (optional)", "Create Bill & Lock Rate", "Rate locked Rp18.377,85/USDC · 60s left", "Copy link", "Refresh rate".
  - `6-struk.png` — "Receipt Settled", "To: …" (recipient line), "on-chain history", "No transactions for this address on devnet."
  - `7-testnet.png` — pill "TESTNET · NOT REAL MONEY", "Testnet only (test network)…", "Not connected."
  - `8-mainnet.png` — pill "MAINNET · REAL MONEY", red warning box "⚠ MAINNET — REAL MONEY. All transactions on this network use real money and cannot be reversed…"
  - `9-mainnet-confirm.png` — "⚠ Final confirmation — MAINNET (real money)", "This transaction uses REAL MONEY and cannot be reversed…", red button "Yes, Send with Real Money" (fits on one line) + "Cancel".
  - **No clipping/overflow at 390px** on any button, pill, or countdown line. Two cosmetic notes: the address input placeholder ("Paste a wallet address (44 base58 characters)") truncates mid-word in the narrow field (normal placeholder clipping, layout unaffected); the footer RPC text still wraps mid-word at 390px (pre-existing, see below).
- `scripts/pwa-check.mjs`: pass (manifest ok, service worker `konekta-v6` activated, 0 page errors; `beforeinstallprompt` still does not fire in headless — normal). `7-pwa.png` re-taken.
- `scripts/phantom-check.mjs`: **7/7 cases pass, 0 page errors** — including case 7 (cluster follows the active network) and case 6 (tab discarded). `8-phantom-connect.png` re-taken and read: "Opening Phantom…" button + "Opening the Phantom app… approve the connection there, then you will return here." `9-phantom-connected.png` / `10-phantom-sign.png` re-taken.

### Environment note (screenshot script only, not the app)

`mainnetRpc` in `scripts/screenshot.mjs` now falls back to `curl` when the Playwright request route fails: the route resets (`ECONNRESET`) while reading large chunked bodies — `getBlock` (~1.1 MB) failed 6/6 retries twice, while the same endpoint answers `curl` fine (verified: full block, 225 txs, 1.3 s). The fallback uses the same endpoint and the same real data; only the transport differs. Small calls (`getSlot`) still go through Playwright first.

### Security

- Secret sweep: clean — no API key, private key, or seed phrase in the project.
- **No real transaction was sent** during this work (wallet mock only; the red "Yes, Send with Real Money" button was never pressed).
- No push to GitHub / deploy — parent publishes. Text files to push: `index.html`, `app.js`, `lib/pay.js`, `lib/phantom.js`, `manifest.webmanifest`, `sw.js`, `test/pay.test.js`, `scripts/screenshot.mjs`, `scripts/phantom-check.mjs`, `README.md`, `BUILD.md`. Binary files (upload separately via browser): all 13 screenshots in `docs/screenshots/` (re-taken: 1-home, 2-kirim, 3-terima, 4-riwayat, 5-merchant, 6-struk, 7-testnet, 8-mainnet, 9-mainnet-confirm, 7-pwa, 8-phantom-connect, 9-phantom-connected, 10-phantom-sign). `node_modules/` must NOT be pushed.
