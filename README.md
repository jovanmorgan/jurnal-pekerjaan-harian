# RKH VoiceFlow — Jovan (GST Denpasar)

Aplikasi jurnal pekerjaan harian berbasis suara yang berjalan **100% lokal di Python** (tanpa Vercel/hosting publik), dilengkapi **QR Code untuk akses langsung dari HP** serta koneksi **langsung ke Google Sheet tab `Jovan` tanpa perlu menulis kode apa pun di Google Sheet milik bos**.

---

## Fitur Utama

1. **Berjalan Lokal di Python + QR Code HP (HTTPS Lokal, Port Unik)**
   - Menjalankan server laptop (`http://127.0.0.1:38420`) sekaligus endpoint HTTPS lokal (`https://<IP-WiFi>:38443`) dengan port unik & fallback port otomatis agar tidak bentrok dengan server lain.
   - Mendukung **Rekam Suara Live (Web Speech API)** dan **Rekam Audio HP (AI)** yang mengirim suara langsung ke Gemini 2.5 Flash untuk ditranskripsi & disusun otomatis.
2. **Tanpa Kode di Google Sheet Bos (Direct Google Sheets API via OAuth2)**
   - Menghubungkan langsung ke Google Sheet `RKH GST Denpasar` (khusus tab **`Jovan`**) memakai akun Google Anda sendiri yang sudah punya akses Editor — **tidak meninggalkan skrip `Code.gs` di spreadsheet bos**.
   - *(Opsional)* Tetap menyediakan dukungan cadangan Apps Script jika belum sempat membuat `credentials.json`.
3. **Deteksi Otomatis Shift Jovan (WITA)**
   - **Senin – Rabu**: `SHIFT 2` (`15.00 - 23.00`, ISOMA `18.00 - 19.00`)
   - **Kamis – Sabtu**: `SHIFT 1` (`08.00 - 16.00`, ISOMA `12.00 - 13.00`)
   - **Minggu**: `LIBUR` (bisa di-override manual jika masuk lembur)

---

## Cara Pakai Mode Lokal Python (Tanpa Hosting & Tanpa Kode di Sheet)

### 1. Instalasi (Cukup 1x)
Pastikan Python 3.10+ sudah terpasang, lalu jalankan:
```bash
pip install -r requirements.txt
```

### 2. Menjalankan Aplikasi & QR Code HP
Klik ganda **`start_rkh.bat`** atau jalankan di terminal:
```bash
python server.py
```
- Di terminal dan di halaman Laptop (`http://127.0.0.1:38420`) akan muncul **QR Code HP** (`https://<IP-WiFi-Anda>:38443`).
- Scan QR Code dari kamera HP (pastikan Laptop & HP di Wi-Fi yang sama).
- Jika di Chrome HP muncul peringatan sertifikat lokal, ketuk **Lanjutan (Advanced) → Lanjutkan ke situs (Proceed)**.

### 3. Hubungkan Akun Google Anda (Tanpa Menulis Kode di Sheet Bos)
1. Buka [Google Cloud Console](https://console.cloud.google.com/) menggunakan **akun Google pribadi Anda** (yang sudah bisa edit tab `Jovan`).
2. Buat project baru → aktifkan **Google Sheets API**.
3. Masuk ke **APIs & Services → OAuth consent screen** (External, tambahkan email Anda di **Test users**).
4. Masuk ke **Credentials → Create Credentials → OAuth client ID → Desktop app** → klik **Download JSON** → simpan ke folder proyek ini dengan nama **`credentials.json`**.
5. Di aplikasi web tab **Atur**, klik **Login Akun Google (OAuth)** → izinkan akses sekali. File `token.json` tersimpan lokal di laptop Anda.
   *(Anda dapat menghapus skrip `Code.gs` di Google Sheet bos jika tidak ingin ada kode di spreadsheet tersebut.)*

### 4. Pasang Gemini API Key (Opsional untuk AI Penghalus Suara & Audio HP)
- Buka tab **Atur** di aplikasi → masukkan **Gemini API Key** Anda → klik **Simpan Semua Pengaturan**.
- Key disimpan di `local_config.json` di laptop Anda (sudah masuk `.gitignore`, aman tidak ikut ke GitHub) dan otomatis berlaku juga saat Anda mengakses dari HP!
