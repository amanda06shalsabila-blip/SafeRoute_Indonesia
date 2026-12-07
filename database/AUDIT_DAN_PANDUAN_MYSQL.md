# Laporan Audit SQL & Panduan Instalasi SafeRoute Indonesia

## 1. Evaluasi & Audit File SQL (`db_saferoute_4d11add5.sql` vs Proposal)

| Aspek Pemeriksaan | Temuan pada SQL Lampiran | Rekomendasi Perbaikan (Diterapkan di `saferoute_gis.sql`) |
|---|---|---|
| **Nama Database & Tabel** | SQL memakai `db_saferoute` dan tabel `region_zones` (`area_name`), sedangkan proposal menyebut `saferoute_gis` dan `flood_zones` (`zone_name`). | Menstandarkan database `saferoute_gis` dan tabel `flood_zones` (`zone_name`), serta menyediakan `VIEW region_zones` untuk kompatibilitas mundur. |
| **Autentikasi & Keamanan `users`** | Belum tersedia kolom kata sandi (`password_hash`) dan belum ada `UNIQUE` constraint pada `phone_number`. | Menambahkan `password_hash VARCHAR(255)` (bcrypt) dan `UNIQUE KEY` pada `phone_number` agar tidak terjadi duplikasi akun. |
| **Spasial `POINT` & `POLYGON` (MySQL 8.4.3)** | Kolom spasial belum menetapkan `SRID 4326` (WGS 84) dan belum memiliki `SPATIAL INDEX`. Data WKB hex mentah berisiko tertukar urutan `lat`/`lon`. | Menetapkan `SRID 4326` pada seluruh kolom `POINT` dan `POLYGON`, menambahkan `SPATIAL INDEX`, serta memakai `ST_GeomFromText(..., 4326, 'axis-order=long-lat')`. |
| **Relasi Foreign Key `evacuation_shelters`** | `zone_id` bernilai `DEFAULT NULL`, tetapi memakai `ON DELETE CASCADE` yang bisa menghapus posko evakuasi saat poligon zona dihapus. | Mengubah menjadi `ON DELETE SET NULL` agar posko tetap aman dan tersedia meskipun batas zona berubah. |
| **Alur Verifikasi Laporan (`incident_reports`)** | Belum ada status tindak lanjut petugas (`PENDING`, `VERIFIED`, `IN_PROGRESS`, `RESOLVED`) dan referensi petugas pemeriksa (`verified_by`). | Menambahkan kolom `status`, `verified_by` (FK ke `users`), serta `CHECK` constraint agar ketinggian air dan kapasitas bernilai valid. |

---

## 2. Konfigurasi Database MySQL 8.4.3 di Laragon & phpMyAdmin

1. Jalankan **Laragon** dan pastikan service **MySQL 8.4.3** (dan **Apache** bila menjalankan versi PHP) berstatus aktif.
2. Buka **phpMyAdmin** (`http://localhost/phpmyadmin`).
3. Pilih tab **Import**, pilih file `database/saferoute_gis.sql`, lalu klik **Go / Import**.
4. Pastikan database `saferoute_gis` terbentuk dengan 5 tabel utama (`users`, `flood_zones`, `water_stations`, `evacuation_shelters`, `incident_reports`) beserta data awal Kampung Melayu, Cileungsi, Bidara Cina, dan Cibubur.

---

## 3. Cara Menjalankan Versi React.js + Node.js/Express (Dua Terminal Terpisah)

### Terminal 1 — Back-end (`saferoute-backend`)
```bash
cd saferoute-backend
cp .env.example .env
# Sesuaikan DB_HOST=127.0.0.1, DB_USER=root, DB_PASSWORD=, DB_NAME=saferoute_gis, JWT_SECRET=...
npm install
npm run dev
# Server berjalan di http://localhost:5000
```

### Terminal 2 — Front-end (`saferoute-frontend`)
```bash
cd saferoute-frontend
cp .env.example .env
# Pastikan VITE_API_URL=http://localhost:5000/api
npm install
npm run dev
# Aplikasi web berjalan di http://localhost:5173
```

---

## 4. Cara Menjalankan Versi HTML, CSS, JavaScript & PHP di Laragon

1. Salin folder `saferoute-php` ke direktori web Laragon, misalnya `C:\laragon\www\saferoute-php`.
2. Pastikan file `saferoute-php/config/database.php` atau variabel environment Laragon mengarah ke database `saferoute_gis` (`127.0.0.1`, user `root`).
3. Buka browser dan akses `http://localhost/saferoute-php`.
