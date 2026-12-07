-- phpMyAdmin SQL Dump
-- version 6.0.0-dev+20261121.291fcadb42
-- https://www.phpmyadmin.net/
--
-- Host: localhost:3306
-- Generation Time: Dec 06, 2026 at 09:51 AM
-- Server version: 8.4.3
-- PHP Version: 8.3.37

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;

--
-- Database: `db_saferoute`
--

-- --------------------------------------------------------

--
-- Table structure for table `evacuation_shelters`
--
CREATE TABLE `evacuation_shelters` (
  `shelter_id` int NOT NULL,
  `zone_id` int DEFAULT NULL,
  `shelter_name` varchar(100) NOT NULL,
  `capacity` int NOT NULL,
  `location` point NOT NULL,
  `status` enum('OPEN','FULL','CLOSED') DEFAULT 'OPEN'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

--
-- Dumping data for table `evacuation_shelters`
--

INSERT INTO `evacuation_shelters` (`shelter_id`, `zone_id`, `shelter_name`, `capacity`, `location`, `status`) VALUES
(1, 1, 'Gedung Kantor Kelurahan Kampung Melayu (Perkotaan)', 400, 0x000000000101000000ba490c022bb75a4017d9cef753e318c0, 'OPEN'),
(2, 2, 'Balai Desa & Lapangan Utama Cileungsi (Pedesaan)', 250, 0x0000000001010000003bdf4f8d97be5a4014ae47e17a9419c0, 'OPEN');

-- --------------------------------------------------------

--
-- Table structure for table `incident_reports`
--
CREATE TABLE `incident_reports` (
  `report_id` int NOT NULL,
  `user_id` int NOT NULL,
  `zone_id` int NOT NULL,
  `description` text,
  `water_depth_cm` int NOT NULL,
  `location` point NOT NULL,
  `reported_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

--
-- Dumping data for table `incident_reports`
--

INSERT INTO `incident_reports` (`report_id`, `user_id`, `zone_id`, `description`, `water_depth_cm`, `location`, `reported_at`) VALUES
(1, 1, 1, 'Genangan air rob/kiriman mulai masuk ke jalan perkampungan padat penduduk setinggi mata kaki.', 35, 0x000000000101000000736891ed7cb75a40ec51b81e85eb18c0, '2026-11-02 15:29:53'),
(2, 2, 2, 'Akses jembatan penghubung antar dusun tergenang air luapan sungai.', 45, 0x000000000101000000022b8716d9be5a40cff753e3a59b19c0, '2026-11-02 15:29:53');

-- --------------------------------------------------------

--
-- Table structure for table `region_zones`
--
CREATE TABLE `region_zones` (
  `zone_id` int NOT NULL,
  `area_name` varchar(100) NOT NULL,
  `risk_level` enum('LOW','MEDIUM','HIGH','CRITICAL') DEFAULT 'LOW',
  `boundary` polygon NOT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

--
-- Dumping data for table `region_zones`
--

INSERT INTO `region_zones` (`zone_id`, `area_name`, `risk_level`, `boundary`, `created_at`) VALUES
(1, 'Kawasan Perkotaan - Kampung Melayu Jakarta Timur', 'HIGH', 0x0000000001030000000100000005000000d7a3703d0ab75a406666666666e618c048e17a14aeb75a406666666666e618c048e17a14aeb75a40713d0ad7a3f018c0d7a3703d0ab75a40713d0ad7a3f018c0d7a3703d0ab75a406666666666e618c0, '2026-11-02 15:29:53'),
(2, 'Kawasan Pedesaan - Desa Cileungsi Bogor', 'MEDIUM', 0x00000000010300000001000000050000001f85eb51b8be5a409a999999999919c08fc2f5285cbf5a409a999999999919c08fc2f5285cbf5a40a4703d0ad7a319c01f85eb51b8be5a40a4703d0ad7a319c01f85eb51b8be5a409a999999999919c0, '2026-11-02 15:29:53');

-- --------------------------------------------------------

--
-- Table structure for table `users`
--
CREATE TABLE `users` (
  `user_id` int NOT NULL,
  `full_name` varchar(100) NOT NULL,
  `phone_number` varchar(15) NOT NULL,
  `role` enum('CITIZEN','OFFICER','ADMIN') DEFAULT 'CITIZEN',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

--
-- Dumping data for table `users`
--

INSERT INTO `users` (`user_id`, `full_name`, `phone_number`, `role`, `created_at`) VALUES
(1, 'Filzah Hamda Sakhia', '081234567890', 'CITIZEN', '2026-11-02 15:29:53'),
(2, 'Aulia', '081298765432', 'OFFICER', '2026-11-02 15:29:53'),
(3, 'Amanda Shalsabila', '081388991122', 'ADMIN', '2026-11-02 15:29:53');

-- --------------------------------------------------------

--
-- Table structure for table `water_stations`
--
CREATE TABLE `water_stations` (
  `station_id` int NOT NULL,
  `zone_id` int NOT NULL,
  `station_name` varchar(100) NOT NULL,
  `water_level_cm` int NOT NULL DEFAULT '0',
  `status` enum('NORMAL','ALERT','DANGER') DEFAULT 'NORMAL',
  `location` point NOT NULL,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

--
-- Dumping data for table `water_stations`
--

INSERT INTO `water_stations` (`station_id`, `zone_id`, `station_name`, `water_level_cm`, `status`, `location`, `updated_at`) VALUES
(1, 1, 'Pos Pantau Pintu Air Jatinegara / Kampung Melayu', 185, 'ALERT', 0x0000000001010000008fc2f5285cb75a40b6f3fdd478e918c0, '2026-11-02 15:29:53'),
(2, 2, 'Pos Pantau Sungai Desa Cileungsi', 120, 'NORMAL', 0x000000000101000000d7a3703d0abf5a401f85eb51b89e19c0, '2026-11-02 15:29:53');

--
-- Indexes for dumped tables
--

--
-- Indexes for table `evacuation_shelters`
--
ALTER TABLE `evacuation_shelters`
  ADD PRIMARY KEY (`shelter_id`),
  ADD KEY `fk_shelter_zone` (`zone_id`);

--
-- Indexes for table `incident_reports`
--
ALTER TABLE `incident_reports`
  ADD PRIMARY KEY (`report_id`),
  ADD KEY `user_id` (`user_id`),
  ADD KEY `zone_id` (`zone_id`);

--
-- Indexes for table `region_zones`
--
ALTER TABLE `region_zones`
  ADD PRIMARY KEY (`zone_id`);

--
-- Indexes for table `users`
--
ALTER TABLE `users`
  ADD PRIMARY KEY (`user_id`);

--
-- Indexes for table `water_stations`
--
ALTER TABLE `water_stations`
  ADD PRIMARY KEY (`station_id`),
  ADD KEY `zone_id` (`zone_id`);

--
-- AUTO_INCREMENT for dumped tables
--

--
-- AUTO_INCREMENT for table `evacuation_shelters`
--
ALTER TABLE `evacuation_shelters`
  MODIFY `shelter_id` int NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=3;

--
-- AUTO_INCREMENT for table `incident_reports`
--
ALTER TABLE `incident_reports`
  MODIFY `report_id` int NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=3;

--
-- AUTO_INCREMENT for table `region_zones`
--
ALTER TABLE `region_zones`
  MODIFY `zone_id` int NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=3;

--
-- AUTO_INCREMENT for table `users`
--
ALTER TABLE `users`
  MODIFY `user_id` int NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=4;

--
-- AUTO_INCREMENT for table `water_stations`
--
ALTER TABLE `water_stations`
  MODIFY `station_id` int NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=3;

--
-- Constraints for dumped tables
--

--
-- Constraints for table `evacuation_shelters`
--
ALTER TABLE `evacuation_shelters`
  ADD CONSTRAINT `fk_shelter_zone` FOREIGN KEY (`zone_id`) REFERENCES `region_zones` (`zone_id`) ON DELETE CASCADE;

--
-- Constraints for table `incident_reports`
--
ALTER TABLE `incident_reports`
  ADD CONSTRAINT `incident_reports_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`) ON DELETE CASCADE,
  ADD CONSTRAINT `incident_reports_ibfk_2` FOREIGN KEY (`zone_id`) REFERENCES `region_zones` (`zone_id`) ON DELETE CASCADE;

--
-- Constraints for table `water_stations`
--
ALTER TABLE `water_stations`
  ADD CONSTRAINT `water_stations_ibfk_1` FOREIGN KEY (`zone_id`) REFERENCES `region_zones` (`zone_id`) ON DELETE CASCADE;
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
