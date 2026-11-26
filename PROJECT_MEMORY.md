# PROJECT MEMORY — RKH VoiceFlow (Jovan - GST Denpasar)

## 1. Identitas & Batasan Kritis Proyek
- **PIC / Pengguna:** Jovan (`PIC = Jovan`)
- **Spreadsheet Target:** `RKH GST Denpasar` (`1OjPVHwbHFZ87wUo0qhcoHV3NEepKE0ON4dsuBVxRZBo`)
- **Sheet Diizinkan (Strict Isolation):** **HANYA** tab `Jovan` (`gid=1338471299`). Tab lain (`Omi`, `Felix`, `Novi`, `Elga`, `Amin`) dilarang keras disentuh/dimodifikasi.
- **Spreadsheet Jadwal Shift (Read-Only):** `jadwal shift` (`1Qj4IsihWPU-jHHf75NzazLtV9STKITStc-EW0I8lo-s`).

## 2. Skema Kolom Sheet `Jovan`
- Baris 1: Banner biru `GST`
- Baris 2: Header (`A2:J2`)
  - `A`: `No`
  - `B`: `Tanggal` (format `dd-MMM-yy`, mis. `26-Nov-26`, di-merge vertikal per tanggal dengan fill biru `#9bc2e6`)
  - `C`: `Jam` (format titik `HH.MM-HH.MM`, mis. `08.00-10.30`)
  - `D`: `Aktivitas` (judul singkat 2-6 kata)
  - `E`: `Uraian` (1 kalimat operasional singkat & natural)
  - `F`: `PIC` (`Jovan`)
  - `G`: `Target` (`100%`, atau `ISOMA` pada baris istirahat)
  - `H`: `Realisasi` (`Selesai`, atau kosong saat ISOMA)
  - `I`: `Status` (`Done` hijau `#00b050`, `In Progress` kuning, `Pending` merah)
  - `J`: `Catatan`
- Baris `ISOMA`: Kolom `D..J` fill abu-abu `#bfbfbf`, `ISOMA` di kolom `G`.

## 3. Aturan Jadwal Shift Jovan (WITA / Asia/Makassar)
- Senin, Selasa, Rabu: `SHIFT 2` (`15:00 - 23:00`, default ISOMA `18:00 - 19:00`)
- Kamis, Jum'at, Sabtu: `SHIFT 1` (`08:00 - 16:00`, default ISOMA `12:00 - 13:00`)
- Minggu: `LIBUR` (dapat di-override manual di UI)

## 4. Arsitektur File & Stack
- **Frontend (GitHub Pages Zero-Build):**
  - `index.html`, `manifest.json`, `css/styles.css`
  - `js/config.js`: Konstanta, manajemen `localStorage`, quick-setup link (`#setup=...`).
  - `js/shift-engine.js`: Deteksi shift otomatis WITA, format tanggal/jam sheet, distribusi waktu + ISOMA.
  - `js/voice-engine.js`: Web Speech API (`id-ID`) continuous + interim preview.
  - `js/ai-refiner.js`: Prompt anti-klise AI ala ketikan lapangan Jovan + Gemini Direct / Apps Script Proxy + Parser Lokal Cerdas fallback.
  - `js/sheets-client.js`: Client komunikasi Apps Script (`text/plain;charset=utf-8` POST anti-CORS preflight).
  - `js/app.js`: Controller UI, editor tabel inline, salin ringkasan WA, live view & update status sheet `Jovan`.
- **Backend Bridge:**
  - `apps-script/Code.gs`: `doGet`/`doPost` dengan `LockService`, `APP_TOKEN`, isolasi ketat sheet `Jovan`, styling otomatis, dan proxy opsional Gemini API.
- **Deployment:**
  - `vercel.json`: Konfigurasi static hosting Vercel (`cleanUrls: true`, header keamanan) untuk deploy instan dari GitHub atau Vercel CLI.
  - `.github/workflows/pages.yml` untuk GitHub Pages otomatis pada branch `main`.

## 5. Riwayat Keputusan & Pembaruan
- **2026-11-27:** Inisialisasi arsitektur penuh RKH VoiceFlow v1.0 (Zero-build GitHub Pages + Apps Script `Code.gs` strictly isolated to `Jovan`).
- **2026-11-27 (Audit & Hardening):**
  - Perbaikan `Code.gs`: pembacaan tanggal memakai `getDisplayValues()` untuk mencegah pergeseran hari akibat timezone spreadsheet, serta pembersihan sel sekunder sebelum `mergeVertically()`.
  - Perbaikan `app.js`: draft beda hari otomatis me-reset tanggal ke hari ini (WITA) dan mode `AUTO`; validasi jam & isi baris sebelum kirim ke sheet.
  - Perbaikan `shift-engine.js` & `ai-refiner.js`: perhitungan durasi dinamis agar tidak pernah melewati batas jam selesai shift, dukungan frasa `"jam setengah X"` di awal maupun akhir rentang, serta preservasi jam eksplisit parsial.
  - Perbaikan `voice-engine.js`: guard anti-duplikasi chunk final pada Web Speech API Chrome Android.
