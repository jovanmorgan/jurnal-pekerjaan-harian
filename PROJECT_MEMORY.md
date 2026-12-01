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
- **Backend Lokal Python (Utama — Tanpa Hosting & Tanpa Kode di Sheet Bos):**
  - `server.py` + `start_rkh.bat` + `requirements.txt`: FastAPI + Uvicorn dual-listener port unik (`http://127.0.0.1:38420` untuk laptop & `https://<LAN-IP>:38443` untuk HP via QR Code, dengan auto-fallback jika terpakai).
  - `py_backend/config_store.py`: Deteksi IP LAN, pembuat sertifikat SSL self-signed `.certs/` (via `cryptography`), penyimpanan konfigurasi lokal `local_config.json`.
  - `py_backend/sheets_api.py`: Google Sheets API v4 (`google-api-python-client` + OAuth2 `credentials.json`/`token.json`) terkunci ketat pada tab `Jovan`, lengkap dengan styling merge tanggal biru, ISOMA abu-abu, dropdown hijau, dan fallback opsional ke Apps Script.
  - `py_backend/ai_service.py`: Gemini API untuk perbaikan teks & transkripsi langsung audio rekaman HP (`/api/ai/audio`).
- **Backend Bridge Opsional:**
  - `apps-script/Code.gs`: Cadangan opsional jika user memilih memakai Apps Script Web App.
- **2026-11-27 (Migrasi ke Python Lokal + QR HP + Zero-Sheet-Code OAuth):** Menambahkan server Python lokal, QR Code HP HTTPS self-signed, perekam audio HP ke Gemini, dan Google Sheets API OAuth langsung tanpa menyentuh atau menaruh kode di Google Sheet bos.
- **2026-11-27 (1-Take Long Voice + Click-to-Edit Jam Modal):** Menambahkan auto-keepalive `VoiceEngine` untuk bicara 1 kali panjang, pemecah cerita panjang menjadi slot jam kronologis tanpa tumpang tindih, serta modal klik-untuk-edit jam per baris (`applyRowTimeEdit` dengan jangkar ISOMA + tombol `-15m`/`+15m` + fitur pecah baris).
- **2026-11-27 (Mode 7 Slot Jam RKH Baku):** Menambahkan `getSevenSlotTemplate()` (Shift 1: 7 slot kerja persis seperti template sheet Jovan + ISOMA; Shift 2: 7 slot kerja + ISOMA) dan `expandIntoSevenSlots()` + prompt AI agar 1 kalimat singkat otomatis dipecah rapi ke 7 waktu kerja sesuai shift aktif.

## 5. Riwayat Keputusan & Pembaruan
- **2026-11-27:** Inisialisasi arsitektur penuh RKH VoiceFlow v1.0 (Zero-build GitHub Pages + Apps Script `Code.gs` strictly isolated to `Jovan`).
- **2026-11-27 (Audit & Hardening):**
  - Perbaikan `Code.gs`: pembacaan tanggal memakai `getDisplayValues()` untuk mencegah pergeseran hari akibat timezone spreadsheet, serta pembersihan sel sekunder sebelum `mergeVertically()`.
  - Perbaikan `app.js`: draft beda hari otomatis me-reset tanggal ke hari ini (WITA) dan mode `AUTO`; validasi jam & isi baris sebelum kirim ke sheet.
  - Perbaikan `shift-engine.js` & `ai-refiner.js`: perhitungan durasi dinamis agar tidak pernah melewati batas jam selesai shift, dukungan frasa `"jam setengah X"` di awal maupun akhir rentang, serta preservasi jam eksplisit parsial.
  - Perbaikan `voice-engine.js`: guard anti-duplikasi chunk final pada Web Speech API Chrome Android.

## 6. Pengetahuan Domain Operasional Jovan (Bali SIM Bank & uCloudlink BMS)
- **Lokasi Penempatan:** Bali (`GST Denpasar`), platform utama `https://bms.ucloudlink.com/` (uCloudlink BMS).
- **4 Unit SIM Bank Bali:**
  - `Rak 1 Bali`: `B3IDDCM006` (Tujuan: Sukabumi — backup aktif utama)
  - `Rak 2 Bali`: `B3IDDCM007` (Tujuan: Sukabumi)
  - `Rak 3 Bali`: `B3IDDCM008` (Tujuan: Sukabumi)
  - `Rak 4 Bali`: `B3IDDCM010` (Tujuan: Boyolali)
- **Siklus Kerja:** Penyiapan stok/kopek cangkang Telkomsel, pendataan MSISDN/ICCID & slot sheet, list top up harian, unmounting & sortir ke cangkang asli sesuai ICCID/MSISDN, mounting sesuai slot (0-299 & 299-700), cross-check fisik vs sheet, validasi kuota pasca top up, monitoring BMS real-time (batas kritis `< 10` kartu enable, switching backup agar zero downtime), troubleshooting chip `undetected` (contact cleaner/bersihkan kuningan/uji slot), housekeeping 5R ruang SIM Bank.
- **2026-11-27 (Domain Knowledge + Catatan + Chip Dropdown Done):** Memperkaya prompt AI & parser lokal dengan peta Rak 1-4 Bali & istilah uCloudlink BMS, menambahkan kolom `Catatan` di tabel Preview + auto-generate catatan singkat pada poin penting, menyesuaikan tombol pill `Done` hijau (`#00b050`), serta menyalin `PASTE_DATA_VALIDATION` dari sel `I3` pada `sheets_api.py` agar chip dropdown Google Sheet identik dengan baris di atas.
- **2026-11-27 (Anti-Halusinasi, Generate AI ke Input 2-Tahap & Tabel Auto-Expand):** Menghapus template paksa `hasSimcardOps` di `js/ai-refiner.js` yang sebelumnya menimpa tulisan user, memperbaiki pemetaan kode rak Bali per-klausa (`annotateBaliRacksInText`) agar Rak 2/Rak 3 tidak tertukar, mengubah default `slotMode` ke `flexible` ("Sesuai Input"), menambahkan alur **1. Generate AI ke Input (`refineInputText`)** yang memasukkan hasil poin penting kembali ke `#transcriptInput` (dengan tombol `↺ Teks Asli`) sebelum **2. Buat Tabel RKH**, serta mengubah sel `Aktivitas`, `Uraian`, dan `Catatan` pada tabel menjadi `<textarea>` auto-grow (`autoResizeWorkflowInputs`) agar terbaca utuh tanpa terpotong.
- **2026-11-27 (Jarak 1 Baris Antar Blok Penginputan Data Baru):** Memperbarui `save_entries` di `py_backend/sheets_api.py` dan `saveJovanEntries_` di `apps-script/Code.gs` agar setiap penginputan blok data/tanggal baru di bawah data yang sudah ada otomatis diberi jarak 1 baris kosong bersih (`spacer_row = last_filled_row + 1`, `start_row = last_filled_row + 2`), sementara `append` pada tanggal yang sama di baris terbawah tetap menyambung rapat dalam satu blok tanggal ter-merge.
- **2026-11-27 (Sistem Kategori Aktivitas Berbasis Subjek & Penyimpanan Rapi):**
  - Menambahkan `py_backend/category_store.py` (persisten ke `activity_categories.json`) dan `js/category-engine.js` (persisten ke `localStorage` + sinkron API `/api/categories*` di `server.py`).
  - Kolom `Aktivitas` kini berperan sebagai **Kategori** yang fokus pada **subjek inti** (tindakan + objek utama, bebas kata sambung seperti `"Setelah melakukan..."` dan bebas nomor rak/slot insidental). Jika subjek aktivitas sama/mirip dengan kategori tersimpan, otomatis memakai kategori lama; jika subjeknya berbeda, otomatis membuat dan menyimpan kategori baru yang rapi.
  - Mengintegrasikan daftar kategori tersimpan ke prompt Gemini teks (`js/ai-refiner.js`), Gemini Audio (`py_backend/ai_service.py`), dan parser lokal setia (`deriveFaithfulTitle` + `resolveItemsWithCategories`), serta menambahkan tab **Kategori** (`#panel-categories`), tombol **Pelajari dari Sheet Jovan**, dan dropdown pilih cepat kategori pada tabel **Alur**.
- **2026-11-28 (Auto-Fit Tinggi Baris & Dukungan Teks Panjang/Enter di Aktivitas, Uraian, Catatan):**
  - Memperbarui `_sanitize_text(..., preserve_newlines=True)` di `py_backend/sheets_api.py` dan `sanitizeText_(..., preserveNewlines)` di `apps-script/Code.gs` agar Enter (`\n`) pada `Aktivitas` (batas 300), `Uraian` (batas 1500), dan `Catatan` (batas 1000) tidak dihapus menjadi spasi.
  - Mengganti tinggi baris statis `24px` dengan `autoResizeDimensions` (Google Sheets API) / `autoResizeRows` (Apps Script) disertai pengaman estimasi tinggi baris berbasis lebar kolom aktual (`_estimate_row_height_px` / `adjustRowHeightsForWrap_`) agar sel `Aktivitas`, `Uraian`, dan `Catatan` yang panjang atau multi-baris otomatis memanjang ke bawah dan seluruh teksnya terlihat utuh (minimal `24px` untuk baris 1 baris / ISOMA).
  - Menambahkan kolom `Catatan` dan class `whitespace-pre-line break-words align-top` pada Live View Sheet (`index.html` & `js/app.js`).
