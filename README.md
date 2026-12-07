# SafeRoute Indonesia — Sistem Informasi Geografis (SIG) Pemantauan Banjir & Evakuasi

Aplikasi web **SafeRoute Indonesia** untuk pemantauan genangan air, pemetaan wilayah rawan banjir (`POLYGON`), monitoring ketinggian air pos pantau (`cm`), pelaporan kejadian banjir masyarakat (`POINT` + auto-detect lokasi reverse geocoding), serta informasi tempat evakuasi (`OPEN` / `FULL` / `CLOSED`) dengan kontrol akses tiga peran (**Citizen**, **Officer**, dan **Admin**).

---

## Struktur Proyek

```text
saferoute-indonesia/
├── database/
│   ├── saferoute_gis.sql             # Skema database MySQL 8.4.3 (SRID 4326 + data awal)
│   └── AUDIT_DAN_PANDUAN_MYSQL.md    # Laporan audit SQL & catatan skema
├── saferoute-backend/                # REST API Node.js + Express + MySQL2
├── saferoute-frontend/               # Aplikasi React.js + Tailwind CSS + Leaflet
└── saferoute-php/                    # Paket alternatif HTML/CSS/JS + PHP untuk Laragon Apache
```

---

## A. Menghubungkan ke Localhost (Laragon + MySQL 8.4.3 + VS Code)

### 1. Impor Database MySQL 8.4.3 di phpMyAdmin (Laragon)
1. Buka aplikasi **Laragon**, klik **Start All** dan pastikan layanan **MySQL 8.4.3** berjalan.
2. Buka browser ke **`http://localhost/phpmyadmin`**.
3. Login ke phpMyAdmin (default Laragon: username `root`, password kosong).
4. Buka tab **Import**, pilih file `database/saferoute_gis.sql`, lalu klik **Import / Go**.
5. Pastikan database `saferoute_gis` berhasil dibuat dengan 5 tabel utama: `users`, `flood_zones`, `water_stations`, `evacuation_shelters`, dan `incident_reports`.

### 2. Menjalankan Back-end & Front-end di Visual Studio Code (2 Terminal Terpisah)
Buka folder proyek di **Visual Studio Code**, lalu buka dua terminal terpisah (`Ctrl + Shift + ~`).

**Terminal 1 — Jalankan Back-end (`saferoute-backend`):**
```bash
cd saferoute-backend
cp .env.example .env
npm install
npm run dev
```
> Server REST API berjalan di `http://localhost:5000` (ubah nilai `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME=saferoute_gis`, dan `JWT_SECRET` di `saferoute-backend/.env` bila perlu).

**Terminal 2 — Jalankan Front-end (`saferoute-frontend`):**
```bash
cd saferoute-frontend
cp .env.example .env
npm install
npm run dev
```
> Aplikasi web React terbuka di **`http://localhost:5173`** dan otomatis terhubung ke REST API di `http://localhost:5000/api`.

### 3. Opsi Alternatif: Menjalankan Versi PHP di Laragon Apache
1. Salin folder `saferoute-php` ke `C:\laragon\www\saferoute-php`.
2. Pastikan kredensial di `saferoute-php/config/database.php` sesuai MySQL Laragon Anda (`127.0.0.1`, database `saferoute_gis`, user `root`).
3. Akses di browser: **`http://localhost/saferoute-php`**.

---

## B. Menghubungkan & Mengunggah Proyek ke GitHub

File `.gitignore` sudah disiapkan agar file sensitif dan berat (`node_modules/`, `.env`, `dist/`, `data/`) tidak ikut terunggah ke GitHub.

### Langkah Melalui Terminal VS Code
1. Buat repository baru (kosong, tanpa centang README/gitignore) di akun GitHub Anda, lalu salin URL repository-nya (contoh: `https://github.com/username/saferoute-indonesia.git`).
2. Di terminal root proyek (`saferoute-indonesia`), jalankan perintah berikut secara berurutan:
```bash
git init
git add .
git commit -m "Initial commit: SafeRoute Indonesia SIG Pemantauan Banjir"
git branch -M main
git remote add origin https://github.com/USERNAME/NAMA-REPO.git
git push -u origin main
```
3. Jika diminta login oleh Git Credential Manager, masuk dengan akun GitHub Anda.
4. Untuk pembaruan kode berikutnya, cukup jalankan:
```bash
git add .
git commit -m "Deskripsi perubahan"
git push
```
