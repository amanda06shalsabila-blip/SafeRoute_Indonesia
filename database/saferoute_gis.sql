-- ============================================================================
-- SafeRoute Indonesia — Basis Data Geospasial MySQL 8.4.3
-- Database: saferoute_gis
-- Hasil Audit & Penyempurnaan dari db_saferoute_4d11add5.sql & Proposal Proyek
-- ============================================================================
-- Ringkasan Perbaikan Audit:
-- 1. Menstandarkan nama database menjadi `saferoute_gis` dan tabel `flood_zones`
--    (`zone_name`) sesuai proposal, serta menyediakan VIEW `region_zones` untuk
--    kompatibilitas mundur dengan file SQL dump awal.
-- 2. Menambahkan `password_hash` (bcrypt) dan `UNIQUE KEY` pada `phone_number`
--    di tabel `users` untuk autentikasi aman.
-- 3. Menambahkan `SRID 4326` (WGS 84) dan `SPATIAL INDEX` pada seluruh kolom
--    `POINT` dan `POLYGON` (menggunakan `axis-order=long-lat` saat insert WKT).
-- 4. Mengubah `evacuation_shelters.zone_id` menjadi `ON DELETE SET NULL` agar
--    data posko tidak terhapus permanen bila poligon zona diperbarui/dihapus.
-- 5. Menambahkan status verifikasi petugas (`PENDING`, `VERIFIED`,
--    `IN_PROGRESS`, `RESOLVED`) dan `verified_by` pada `incident_reports`, serta
--    CHECK constraint pada angka ketinggian air dan kapasitas.
-- ============================================================================

CREATE DATABASE IF NOT EXISTS `saferoute_gis`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

USE `saferoute_gis`;

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
SET time_zone = "+00:00";

-- ----------------------------------------------------------------------------
-- 1. Tabel `users`
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `users` (
  `user_id` INT NOT NULL AUTO_INCREMENT,
  `full_name` VARCHAR(100) NOT NULL,
  `phone_number` VARCHAR(15) NOT NULL,
  `password_hash` VARCHAR(255) DEFAULT NULL,
  `role` ENUM('CITIZEN', 'OFFICER', 'ADMIN') NOT NULL DEFAULT 'CITIZEN',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`),
  UNIQUE KEY `uq_users_phone_number` (`phone_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 2. Tabel `flood_zones` (Poligon Wilayah Rawan Banjir)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `flood_zones` (
  `zone_id` INT NOT NULL AUTO_INCREMENT,
  `zone_name` VARCHAR(100) NOT NULL,
  `risk_level` ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL') NOT NULL DEFAULT 'LOW',
  `boundary` POLYGON NOT NULL SRID 4326,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`zone_id`),
  SPATIAL INDEX `spx_flood_zones_boundary` (`boundary`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- View kompatibilitas untuk nama tabel lama `region_zones`
CREATE OR REPLACE VIEW `region_zones` AS
SELECT
  `zone_id`,
  `zone_name` AS `area_name`,
  `risk_level`,
  `boundary`,
  `created_at`
FROM `flood_zones`;

-- ----------------------------------------------------------------------------
-- 3. Tabel `water_stations` (Pos Pantau Ketinggian Air)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `water_stations` (
  `station_id` INT NOT NULL AUTO_INCREMENT,
  `zone_id` INT NOT NULL,
  `station_name` VARCHAR(100) NOT NULL,
  `water_level_cm` INT NOT NULL DEFAULT 0,
  `status` ENUM('NORMAL', 'ALERT', 'DANGER') NOT NULL DEFAULT 'NORMAL',
  `location` POINT NOT NULL SRID 4326,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`station_id`),
  KEY `idx_water_stations_zone_id` (`zone_id`),
  SPATIAL INDEX `spx_water_stations_location` (`location`),
  CONSTRAINT `chk_water_level_non_negative` CHECK (`water_level_cm` >= 0),
  CONSTRAINT `fk_water_stations_zone`
    FOREIGN KEY (`zone_id`) REFERENCES `flood_zones` (`zone_id`)
    ON DELETE CASCADE
    ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 4. Tabel `evacuation_shelters` (Lokasi Tempat Evakuasi)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `evacuation_shelters` (
  `shelter_id` INT NOT NULL AUTO_INCREMENT,
  `zone_id` INT DEFAULT NULL,
  `shelter_name` VARCHAR(100) NOT NULL,
  `capacity` INT NOT NULL,
  `location` POINT NOT NULL SRID 4326,
  `status` ENUM('OPEN', 'FULL', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  PRIMARY KEY (`shelter_id`),
  KEY `idx_shelters_zone_id` (`zone_id`),
  SPATIAL INDEX `spx_shelters_location` (`location`),
  CONSTRAINT `chk_shelter_capacity_positive` CHECK (`capacity` > 0),
  CONSTRAINT `fk_shelters_zone`
    FOREIGN KEY (`zone_id`) REFERENCES `flood_zones` (`zone_id`)
    ON DELETE SET NULL
    ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 5. Tabel `incident_reports` (Laporan Genangan / Banjir Masyarakat)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `incident_reports` (
  `report_id` INT NOT NULL AUTO_INCREMENT,
  `user_id` INT NOT NULL,
  `zone_id` INT NOT NULL,
  `area_name` VARCHAR(150) DEFAULT NULL,
  `description` TEXT NOT NULL,
  `water_depth_cm` INT NOT NULL,
  `status` ENUM('PENDING', 'VERIFIED', 'IN_PROGRESS', 'RESOLVED') NOT NULL DEFAULT 'PENDING',
  `verified_by` INT DEFAULT NULL,
  `location` POINT NOT NULL SRID 4326,
  `reported_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`report_id`),
  KEY `idx_reports_user_id` (`user_id`),
  KEY `idx_reports_zone_id` (`zone_id`),
  KEY `idx_reports_verified_by` (`verified_by`),
  SPATIAL INDEX `spx_reports_location` (`location`),
  CONSTRAINT `chk_report_depth_non_negative` CHECK (`water_depth_cm` >= 0),
  CONSTRAINT `fk_reports_user`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`)
    ON DELETE CASCADE
    ON UPDATE CASCADE,
  CONSTRAINT `fk_reports_zone`
    FOREIGN KEY (`zone_id`) REFERENCES `flood_zones` (`zone_id`)
    ON DELETE CASCADE
    ON UPDATE CASCADE,
  CONSTRAINT `fk_reports_verifier`
    FOREIGN KEY (`verified_by`) REFERENCES `users` (`user_id`)
    ON DELETE SET NULL
    ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ============================================================================
-- Data Awal (Mempertahankan Data Proposal & Menambahkan Representasi Lengkap)
-- Catatan: Akun bawaan mendukung login langsung satu klik tanpa kata sandi.
-- ============================================================================

INSERT IGNORE INTO `users` (`user_id`, `full_name`, `phone_number`, `password_hash`, `role`, `created_at`) VALUES
(1, 'Filzah Hamda Sakhia', '081234567890', NULL, 'CITIZEN', '2026-11-02 15:29:53'),
(2, 'Aulia', '081298765432', NULL, 'OFFICER', '2026-11-02 15:29:53'),
(3, 'Amanda Shalsabila', '081388991122', NULL, 'ADMIN', '2026-11-02 15:29:53');

INSERT IGNORE INTO `flood_zones` (`zone_id`, `zone_name`, `risk_level`, `boundary`, `created_at`) VALUES
(1, 'Kawasan Perkotaan - Kampung Melayu Jakarta Timur', 'HIGH', ST_GeomFromText('POLYGON((106.860 -6.225, 106.870 -6.225, 106.870 -6.235, 106.860 -6.235, 106.860 -6.225))', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
(2, 'Kawasan Pedesaan - Desa Cileungsi Bogor', 'MEDIUM', ST_GeomFromText('POLYGON((106.980 -6.400, 106.990 -6.400, 106.990 -6.410, 106.980 -6.410, 106.980 -6.400))', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
(3, 'Kawasan Bantaran Ciliwung - Bidara Cina Jakarta Timur', 'CRITICAL', ST_GeomFromText('POLYGON((106.862 -6.236, 106.872 -6.236, 106.872 -6.246, 106.862 -6.246, 106.862 -6.236))', 4326, 'axis-order=long-lat'), '2026-11-03 08:15:00'),
(4, 'Kawasan Permukiman - Cibubur Hilir Jakarta Timur', 'LOW', ST_GeomFromText('POLYGON((106.885 -6.345, 106.898 -6.345, 106.898 -6.357, 106.885 -6.357, 106.885 -6.345))', 4326, 'axis-order=long-lat'), '2026-11-03 09:00:00'),
(5, 'Kawasan Perkotaan - Sungailiat Kabupaten Bangka', 'HIGH', ST_GeomFromText('POLYGON((106.108 -1.850, 106.124 -1.850, 106.124 -1.864, 106.108 -1.864, 106.108 -1.850))', 4326, 'axis-order=long-lat'), '2026-11-04 08:00:00'),
(6, 'Kawasan Pesisir & Sungai - Pangkalpinang Bangka Belitung', 'CRITICAL', ST_GeomFromText('POLYGON((106.105 -2.120, 106.122 -2.120, 106.122 -2.138, 106.105 -2.138, 106.105 -2.120))', 4326, 'axis-order=long-lat'), '2026-11-04 08:30:00');

INSERT IGNORE INTO `water_stations` (`station_id`, `zone_id`, `station_name`, `water_level_cm`, `status`, `location`, `updated_at`) VALUES
(1, 1, 'Pos Pantau Pintu Air Jatinegara / Kampung Melayu', 185, 'ALERT', ST_GeomFromText('POINT(106.865 -6.228)', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
(2, 2, 'Pos Pantau Sungai Desa Cileungsi', 120, 'NORMAL', ST_GeomFromText('POINT(106.985 -6.405)', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
(3, 3, 'Pos Pantau Bendung Bidara Cina', 245, 'DANGER', ST_GeomFromText('POINT(106.867 -6.241)', 4326, 'axis-order=long-lat'), '2026-11-03 08:30:00'),
(4, 4, 'Pos Pantau Saluran Cibubur Hilir', 65, 'NORMAL', ST_GeomFromText('POINT(106.891 -6.351)', 4326, 'axis-order=long-lat'), '2026-11-03 09:10:00'),
(5, 5, 'Pos Pantau Sungai Sungailiat', 165, 'ALERT', ST_GeomFromText('POINT(106.116 -1.8565)', 4326, 'axis-order=long-lat'), '2026-11-04 08:15:00'),
(6, 6, 'Pos Pantau Jembatan 12 Pangkalpinang', 215, 'DANGER', ST_GeomFromText('POINT(106.1125 -2.1285)', 4326, 'axis-order=long-lat'), '2026-11-04 08:40:00');

INSERT IGNORE INTO `evacuation_shelters` (`shelter_id`, `zone_id`, `shelter_name`, `capacity`, `location`, `status`) VALUES
(1, 1, 'Gedung Kantor Kelurahan Kampung Melayu (Perkotaan)', 400, ST_GeomFromText('POINT(106.862 -6.222)', 4326, 'axis-order=long-lat'), 'OPEN'),
(2, 2, 'Balai Desa & Lapangan Utama Cileungsi (Pedesaan)', 250, ST_GeomFromText('POINT(106.978 -6.395)', 4326, 'axis-order=long-lat'), 'OPEN'),
(3, 3, 'GOR Gelanggang Remaja Bidara Cina', 320, ST_GeomFromText('POINT(106.869 -6.238)', 4326, 'axis-order=long-lat'), 'FULL'),
(4, 4, 'Balai RW 04 Cibubur Hilir', 150, ST_GeomFromText('POINT(106.889 -6.348)', 4326, 'axis-order=long-lat'), 'CLOSED'),
(5, 5, 'Balai Rakyat & GOR Sungailiat', 300, ST_GeomFromText('POINT(106.112 -1.8535)', 4326, 'axis-order=long-lat'), 'OPEN'),
(6, 6, 'GOR Depati Amir Pangkalpinang', 450, ST_GeomFromText('POINT(106.118 -2.1255)', 4326, 'axis-order=long-lat'), 'OPEN');

INSERT IGNORE INTO `incident_reports` (`report_id`, `user_id`, `zone_id`, `area_name`, `description`, `water_depth_cm`, `status`, `verified_by`, `location`, `reported_at`) VALUES
(1, 1, 1, 'Kampung Melayu, Jatinegara, Jakarta Timur', 'Genangan air rob/kiriman mulai masuk ke jalan perkampungan padat penduduk setinggi mata kaki.', 35, 'VERIFIED', 2, ST_GeomFromText('POINT(106.867 -6.230)', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
(2, 2, 2, 'Cileungsi, Kabupaten Bogor, Jawa Barat', 'Akses jembatan penghubung antar dusun tergenang air luapan sungai.', 45, 'IN_PROGRESS', 2, ST_GeomFromText('POINT(106.982 -6.402)', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
(3, 1, 3, 'Bidara Cina, Jatinegara, Jakarta Timur', 'Luapan Kali Ciliwung merendam gang pemukiman RT 05/03 hingga setinggi pinggang orang dewasa.', 95, 'PENDING', NULL, ST_GeomFromText('POINT(106.866 -6.240)', 4326, 'axis-order=long-lat'), '2026-11-03 08:45:00'),
(4, 1, 5, 'Jl. Jenderal Sudirman, Sungailiat, Kabupaten Bangka', 'Genangan air hujan deras merendam sebagian badan Jalan Jenderal Sudirman depan kawasan perkantoran.', 45, 'VERIFIED', 2, ST_GeomFromText('POINT(106.1152 -1.8558)', 4326, 'axis-order=long-lat'), '2026-11-04 09:00:00');
