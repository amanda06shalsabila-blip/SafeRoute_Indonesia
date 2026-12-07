-- phpMyAdmin SQL Dump
-- version 6.0.0-dev+20261121.291fcadb42
-- https://www.phpmyadmin.net/
--
-- Host: localhost:3306
-- Generation Time: Dec 07, 2026 at 09:12 AM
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
-- Table structure for table `flood_zones`
--
CREATE TABLE `flood_zones` (
  `zone_id` int NOT NULL,
  `zone_name` varchar(100) NOT NULL,
  `risk_level` enum('LOW','MEDIUM','HIGH','CRITICAL') NOT NULL DEFAULT 'LOW',
  `boundary` polygon NOT NULL SRID 4326,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

--
-- Dumping data for table `flood_zones`
--

INSERT INTO `flood_zones` (`zone_id`, `zone_name`, `risk_level`, `boundary`, `created_at`) VALUES
(1, 'Kawasan Perkotaan - Kampung Melayu Jakarta Timur', 'HIGH', 0xe610000001030000000100000005000000d7a3703d0ab75a406666666666e618c048e17a14aeb75a406666666666e618c048e17a14aeb75a40713d0ad7a3f018c0d7a3703d0ab75a40713d0ad7a3f018c0d7a3703d0ab75a406666666666e618c0, '2026-11-02 15:29:53'),
(2, 'Kawasan Pedesaan - Desa Cileungsi Bogor', 'MEDIUM', 0xe6100000010300000001000000050000001f85eb51b8be5a409a999999999919c08fc2f5285cbf5a409a999999999919c08fc2f5285cbf5a40a4703d0ad7a319c01f85eb51b8be5a40a4703d0ad7a319c01f85eb51b8be5a409a999999999919c0, '2026-11-02 15:29:53'),
(3, 'Kawasan Bantaran Ciliwung - Bidara Cina Jakarta Timur', 'CRITICAL', 0xe610000001030000000100000005000000ba490c022bb75a408b6ce7fba9f118c02b8716d9ceb75a408b6ce7fba9f118c02b8716d9ceb75a4096438b6ce7fb18c0ba490c022bb75a4096438b6ce7fb18c0ba490c022bb75a408b6ce7fba9f118c0, '2026-11-03 08:15:00'),
(4, 'Kawasan Permukiman - Cibubur Hilir Jakarta Timur', 'LOW', 0xe610000001030000000100000005000000713d0ad7a3b85a40e17a14ae476119c0b6f3fdd478b95a40e17a14ae476119c0b6f3fdd478b95a4021b07268916d19c0713d0ad7a3b85a4021b07268916d19c0713d0ad7a3b85a40e17a14ae476119c0, '2026-11-03 09:00:00');

--
-- Indexes for dumped tables
--

--
-- Indexes for table `flood_zones`
--
ALTER TABLE `flood_zones`
  ADD PRIMARY KEY (`zone_id`),
  ADD SPATIAL KEY `spx_flood_zones_boundary` (`boundary`);

--
-- AUTO_INCREMENT for dumped tables
--

--
-- AUTO_INCREMENT for table `flood_zones`
--
ALTER TABLE `flood_zones`
  MODIFY `zone_id` int NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=5;
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
