# RKH VoiceFlow — Jovan (GST Denpasar)

Aplikasi web mobile-first untuk mencatat aktivitas kerja harian menggunakan **suara (Speech-to-Text Bahasa Indonesia)**, menyusunnya menjadi **alur kerja harian yang rapi, singkat, dan natural** sesuai jadwal shift **Jovan**, lalu mengirimnya **langsung ke Google Sheet tab `Jovan`** tanpa menyentuh tab shift milik rekan lain (`Omi`, `Felix`, `Novi`, `Elga`, `Amin`).

---

## Fitur Utama

1. **Deteksi Otomatis Shift Jovan (WITA)**
   - **Senin – Rabu**: `SHIFT 2` (`15.00 - 23.00`, ISOMA default `18.00 - 19.00`)
   - **Kamis – Sabtu**: `SHIFT 1` (`08.00 - 16.00`, ISOMA `12.00 - 13.00`)
   - **Minggu**: `LIBUR` (bisa di-override manual jika masuk lembur/tukar shift)
2. **Input Suara ke Alur Kerja (Voice-to-Workflow)**
   - Rekam langsung dengan suara bahasa Indonesia sehari-hari (`id-ID`).
   - AI Gemini (atau Parser Lokal Cerdas jika tanpa API key) merapikan ejaan, menyusun jam berurutan + menyisipkan `ISOMA`, dengan gaya bahasa singkat & natural (tidak kaku seperti buatan AI).
3. **Isolasi Ketat Khusus Sheet `Jovan`**
   - Backend Google Apps Script mengunci target penulisan **hanya pada sheet bernama `Jovan`** di spreadsheet `RKH GST Denpasar`.
   - Format tabel mengikuti template asli: merge kolom `Tanggal` berwarna biru, kolom `Jam` (`08.00-10.30`), baris `ISOMA` abu-abu, dropdown `Status` (`Done` hijau), serta `PIC` otomatis `Jovan`.
4. **Siap Hosting Gratis di GitHub Pages**
   - Tanpa build step (`zero-build`), cukup push ke GitHub dan aktifkan GitHub Pages!

---

## Langkah 1: Pasang Backend di Google Sheets (`Code.gs`)

1. Buka Google Sheet **RKH GST Denpasar**:
   `https://docs.google.com/spreadsheets/d/1OjPVHwbHFZ87wUo0qhcoHV3NEepKE0ON4dsuBVxRZBo/edit?gid=1338471299#gid=1338471299`
2. Klik menu **Ekstensi** → **Apps Script**.
3. Hapus kode bawaan di `Code.gs`, lalu salin & tempel seluruh isi file [`apps-script/Code.gs`](apps-script/Code.gs). Klik **Simpan** (`Ctrl + S`).
4. Pilih fungsi **`setupAwal`** pada dropdown di toolbar atas lalu klik **Jalankan** (*Run*).
   - Saat diminta izin (*Review permissions*), pilih akun Google Anda → **Lanjutan (Advanced)** → **Buka ... (unsafe)** → **Izinkan**.
5. Lihat **Execution Log** di bawah: salin kode **`APP_TOKEN`** yang muncul (misalnya `jovan-rkh-xxxxxxxx`).
6. *(Opsional tapi disarankan untuk AI yang lebih rapi & aman)*:
   - Buka **Project Settings** (ikon roda gigi di kiri Apps Script) → **Script Properties** → **Add script property**:
     - Property: `GEMINI_API_KEY`
     - Value: API key Gemini gratis dari Google AI Studio (`aistudio.google.com`).
7. Klik tombol biru **Terapkan (Deploy)** → **Deployment baru (New deployment)**:
   - Jenis: **Aplikasi web (Web app)**
   - Jalankan sebagai (*Execute as*): **Saya (Me)**
   - Yang memiliki akses (*Who has access*): **Siapa saja (Anyone)**
   - Klik **Terapkan**, lalu salin **URL Aplikasi Web** (`https://script.google.com/macros/s/.../exec`).

---

## Langkah 2: Hosting ke Vercel (atau GitHub Pages)

### Opsi A: Hosting di Vercel *(Direkomendasikan)*
1. Push folder proyek ini ke repository GitHub Anda (`main`).
2. Login ke [vercel.com](https://vercel.com) → klik **Add New... → Project** → pilih repository GitHub tersebut.
3. Pada pengaturan deploy:
   - **Framework Preset:** `Other`
   - **Build Command:** *(biarkan kosong)*
   - **Output Directory:** `.` *(atau biarkan default, `vercel.json` sudah disiapkan)*
4. Klik **Deploy**. Dalam ±30 detik aplikasi langsung live dengan HTTPS (misalnya `https://rkh-jovan.vercel.app`), siap untuk Speech-to-Text di laptop maupun HP!

*(Alternatif lewat terminal tanpa GitHub: `npx vercel --prod` dari folder proyek ini).*

### Opsi B: Hosting di GitHub Pages
1. Buka repository di GitHub → **Settings** → **Pages**.
2. Pada **Build and deployment**, pilih **Source: Deploy from a branch** (`main` / `/root`) atau **GitHub Actions** (`.github/workflows/pages.yml` sudah tersedia).

---

## Langkah 3: Hubungkan Aplikasi ke Google Sheet (`Code.gs`)

1. Buka URL **Vercel** (atau GitHub Pages) Anda di browser Chrome Desktop / Chrome Android.
2. Masuk ke tab **Atur (Pengaturan)**.
3. Masukkan:
   - **URL Web App Google Apps Script**
   - **APP_TOKEN**
4. Klik **Simpan & Tes Koneksi Sheet**. Pastikan muncul notifikasi sukses: *Terhubung ke sheet "Jovan" pada RKH GST Denpasar*.
5. *(Opsional)* Klik **Salin Link Setup HP** lalu kirim ke WhatsApp pribadi untuk membuka pengaturan yang sama secara instan di HP.
