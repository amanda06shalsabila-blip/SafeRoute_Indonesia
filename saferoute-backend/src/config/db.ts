import mysql from 'mysql2/promise';

const DB_HOST = process.env.DB_HOST || '127.0.0.1';
const DB_PORT = Number(process.env.DB_PORT || 3306);
const DB_USER = process.env.DB_USER || 'root';
const DB_PASSWORD = process.env.DB_PASSWORD || '';
const RAW_DB_NAME = (process.env.DB_NAME || 'saferoute_gis').trim();
const DB_NAME = /^[a-zA-Z0-9_]+$/.test(RAW_DB_NAME) ? RAW_DB_NAME : 'saferoute_gis';

export const pool = mysql.createPool({
  host: DB_HOST,
  port: DB_PORT,
  user: DB_USER,
  password: DB_PASSWORD,
  database: DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
});

export async function ensureMysqlSchema(): Promise<void> {
  const bootstrapConn = await mysql.createConnection({
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    password: DB_PASSWORD,
    multipleStatements: false,
  });

  try {
    await bootstrapConn.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    await bootstrapConn.query(`USE \`${DB_NAME}\``);

    await bootstrapConn.query(`
      CREATE TABLE IF NOT EXISTS users (
        user_id INT NOT NULL AUTO_INCREMENT,
        full_name VARCHAR(100) NOT NULL,
        phone_number VARCHAR(15) NOT NULL,
        password_hash VARCHAR(255) DEFAULT NULL,
        role ENUM('CITIZEN', 'OFFICER', 'ADMIN') NOT NULL DEFAULT 'CITIZEN',
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id),
        UNIQUE KEY uq_users_phone_number (phone_number)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);

    await bootstrapConn.query(`
      CREATE TABLE IF NOT EXISTS flood_zones (
        zone_id INT NOT NULL AUTO_INCREMENT,
        zone_name VARCHAR(100) NOT NULL,
        risk_level ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL') NOT NULL DEFAULT 'LOW',
        boundary POLYGON NOT NULL SRID 4326,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (zone_id),
        SPATIAL INDEX spx_flood_zones_boundary (boundary)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);

    await bootstrapConn.query(`
      CREATE TABLE IF NOT EXISTS water_stations (
        station_id INT NOT NULL AUTO_INCREMENT,
        zone_id INT NOT NULL,
        station_name VARCHAR(100) NOT NULL,
        water_level_cm INT NOT NULL DEFAULT 0,
        status ENUM('NORMAL', 'ALERT', 'DANGER') NOT NULL DEFAULT 'NORMAL',
        location POINT NOT NULL SRID 4326,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (station_id),
        KEY idx_water_stations_zone_id (zone_id),
        SPATIAL INDEX spx_water_stations_location (location),
        CONSTRAINT fk_water_stations_zone FOREIGN KEY (zone_id) REFERENCES flood_zones (zone_id) ON DELETE CASCADE ON UPDATE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);

    await bootstrapConn.query(`
      CREATE TABLE IF NOT EXISTS evacuation_shelters (
        shelter_id INT NOT NULL AUTO_INCREMENT,
        zone_id INT DEFAULT NULL,
        shelter_name VARCHAR(100) NOT NULL,
        capacity INT NOT NULL,
        location POINT NOT NULL SRID 4326,
        status ENUM('OPEN', 'FULL', 'CLOSED') NOT NULL DEFAULT 'OPEN',
        PRIMARY KEY (shelter_id),
        KEY idx_shelters_zone_id (zone_id),
        SPATIAL INDEX spx_shelters_location (location),
        CONSTRAINT fk_shelters_zone FOREIGN KEY (zone_id) REFERENCES flood_zones (zone_id) ON DELETE SET NULL ON UPDATE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);

    await bootstrapConn.query(`
      CREATE TABLE IF NOT EXISTS incident_reports (
        report_id INT NOT NULL AUTO_INCREMENT,
        user_id INT NOT NULL,
        zone_id INT NOT NULL,
        area_name VARCHAR(150) DEFAULT NULL,
        description TEXT NOT NULL,
        water_depth_cm INT NOT NULL,
        status ENUM('PENDING', 'VERIFIED', 'IN_PROGRESS', 'RESOLVED') NOT NULL DEFAULT 'PENDING',
        verified_by INT DEFAULT NULL,
        location POINT NOT NULL SRID 4326,
        reported_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (report_id),
        KEY idx_reports_user_id (user_id),
        KEY idx_reports_zone_id (zone_id),
        KEY idx_reports_verified_by (verified_by),
        SPATIAL INDEX spx_reports_location (location),
        CONSTRAINT fk_reports_user FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT fk_reports_zone FOREIGN KEY (zone_id) REFERENCES flood_zones (zone_id) ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT fk_reports_verifier FOREIGN KEY (verified_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);

    const [passCols] = await bootstrapConn.query<mysql.RowDataPacket[]>("SHOW COLUMNS FROM users LIKE 'password_hash'");
    if (passCols.length === 0) {
      await bootstrapConn.query('ALTER TABLE users ADD COLUMN password_hash VARCHAR(255) DEFAULT NULL AFTER phone_number');
    } else if (String(passCols[0].Null).toUpperCase() === 'NO') {
      await bootstrapConn.query('ALTER TABLE users MODIFY COLUMN password_hash VARCHAR(255) DEFAULT NULL');
    }

    const [areaCols] = await bootstrapConn.query<mysql.RowDataPacket[]>("SHOW COLUMNS FROM incident_reports LIKE 'area_name'");
    if (areaCols.length === 0) {
      await bootstrapConn.query('ALTER TABLE incident_reports ADD COLUMN area_name VARCHAR(150) DEFAULT NULL AFTER zone_id');
    }

    const [statusCols] = await bootstrapConn.query<mysql.RowDataPacket[]>("SHOW COLUMNS FROM incident_reports LIKE 'status'");
    if (statusCols.length === 0) {
      await bootstrapConn.query(
        "ALTER TABLE incident_reports ADD COLUMN status ENUM('PENDING', 'VERIFIED', 'IN_PROGRESS', 'RESOLVED') NOT NULL DEFAULT 'PENDING' AFTER water_depth_cm"
      );
    }

    const [verifiedCols] = await bootstrapConn.query<mysql.RowDataPacket[]>("SHOW COLUMNS FROM incident_reports LIKE 'verified_by'");
    if (verifiedCols.length === 0) {
      await bootstrapConn.query('ALTER TABLE incident_reports ADD COLUMN verified_by INT DEFAULT NULL AFTER status');
    }

    // Migrate any legacy foreign keys referencing `region_zones` so inserts into `flood_zones` work everywhere
    const [legacyRegionFks] = await bootstrapConn.query<mysql.RowDataPacket[]>(
      `SELECT DISTINCT TABLE_NAME, CONSTRAINT_NAME
       FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
       WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME = 'region_zones'`,
      [DB_NAME]
    );
    for (const fk of legacyRegionFks) {
      const tbl = String(fk.TABLE_NAME);
      const fkName = String(fk.CONSTRAINT_NAME);
      if (/^[a-zA-Z0-9_]+$/.test(tbl) && /^[a-zA-Z0-9_]+$/.test(fkName)) {
        try {
          await bootstrapConn.query(`ALTER TABLE \`${tbl}\` DROP FOREIGN KEY \`${fkName}\``);
        } catch {
          // Ignore if already dropped
        }
      }
    }

    const [regionTbls] = await bootstrapConn.query<mysql.RowDataPacket[]>("SHOW FULL TABLES LIKE 'region_zones'");
    const regionType =
      regionTbls.length > 0
        ? String(regionTbls[0].Table_type ?? Object.values(regionTbls[0])[1] ?? '').toUpperCase()
        : '';

    if (regionType === 'BASE TABLE') {
      try {
        const [rzCols] = await bootstrapConn.query<mysql.RowDataPacket[]>('SHOW COLUMNS FROM region_zones');
        const colNames = new Set(rzCols.map((c) => String(c.Field)));
        const nameCol = colNames.has('zone_name') ? 'zone_name' : colNames.has('area_name') ? 'area_name' : null;
        if (nameCol && colNames.has('zone_id') && colNames.has('risk_level') && colNames.has('boundary')) {
          const createdExpr = colNames.has('created_at') ? 'COALESCE(created_at, CURRENT_TIMESTAMP)' : 'CURRENT_TIMESTAMP';
          await bootstrapConn.query(`
            INSERT IGNORE INTO flood_zones (zone_id, zone_name, risk_level, boundary, created_at)
            SELECT zone_id, \`${nameCol}\`, risk_level, ST_SRID(boundary, 4326), ${createdExpr}
            FROM region_zones
          `);
        }
        await bootstrapConn.query('DROP TABLE region_zones');
      } catch {
        // Keep moving if permissions or constraints differ
      }
    }

    const [regionTblsAfter] = await bootstrapConn.query<mysql.RowDataPacket[]>("SHOW FULL TABLES LIKE 'region_zones'");
    const regionTypeAfter =
      regionTblsAfter.length > 0
        ? String(regionTblsAfter[0].Table_type ?? Object.values(regionTblsAfter[0])[1] ?? '').toUpperCase()
        : '';
    if (regionTblsAfter.length === 0 || regionTypeAfter === 'VIEW') {
      await bootstrapConn.query(`
        CREATE OR REPLACE VIEW region_zones AS
        SELECT zone_id, zone_name AS area_name, risk_level, boundary, created_at
        FROM flood_zones
      `);
    }

    // Ensure child tables reference flood_zones(zone_id) rather than a legacy region_zones table
    const zoneFkTargets: Array<{ table: string; fkName: string; onDelete: 'CASCADE' | 'SET NULL' }> = [
      { table: 'water_stations', fkName: 'fk_water_stations_zone', onDelete: 'CASCADE' },
      { table: 'evacuation_shelters', fkName: 'fk_shelters_zone', onDelete: 'SET NULL' },
      { table: 'incident_reports', fkName: 'fk_reports_zone', onDelete: 'CASCADE' },
    ];
    for (const target of zoneFkTargets) {
      try {
        const [existingFk] = await bootstrapConn.query<mysql.RowDataPacket[]>(
          `SELECT CONSTRAINT_NAME
           FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
           WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = 'zone_id' AND REFERENCED_TABLE_NAME = 'flood_zones'
           LIMIT 1`,
          [DB_NAME, target.table]
        );
        if (existingFk.length === 0) {
          await bootstrapConn.query(
            `ALTER TABLE \`${target.table}\` ADD CONSTRAINT \`${target.fkName}\` FOREIGN KEY (zone_id) REFERENCES flood_zones (zone_id) ON DELETE ${target.onDelete} ON UPDATE CASCADE`
          );
        }
      } catch {
        // Ignore if orphan rows prevent FK creation; inserts will still succeed cleanly
      }
    }

    // Normalize legacy spatial columns created without SRID 4326 so ST_Contains/ST_Distance & inserts never fail
    const spatialChecks: Array<{ table: string; column: string; typeDef: string; indexName: string }> = [
      { table: 'flood_zones', column: 'boundary', typeDef: 'POLYGON NOT NULL SRID 4326', indexName: 'spx_flood_zones_boundary' },
      { table: 'water_stations', column: 'location', typeDef: 'POINT NOT NULL SRID 4326', indexName: 'spx_water_stations_location' },
      { table: 'evacuation_shelters', column: 'location', typeDef: 'POINT NOT NULL SRID 4326', indexName: 'spx_shelters_location' },
      { table: 'incident_reports', column: 'location', typeDef: 'POINT NOT NULL SRID 4326', indexName: 'spx_reports_location' },
    ];
    for (const sc of spatialChecks) {
      try {
        const [colInfo] = await bootstrapConn.query<mysql.RowDataPacket[]>(
          `SELECT SRS_ID FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
          [DB_NAME, sc.table, sc.column]
        );
        if (colInfo.length > 0 && (colInfo[0].SRS_ID === null || Number(colInfo[0].SRS_ID) !== 4326)) {
          try {
            await bootstrapConn.query(`ALTER TABLE \`${sc.table}\` DROP INDEX \`${sc.indexName}\``);
          } catch {
            // Index might have a different name or not exist
          }
          await bootstrapConn.query(`UPDATE \`${sc.table}\` SET \`${sc.column}\` = ST_SRID(\`${sc.column}\`, 4326) WHERE ST_SRID(\`${sc.column}\`) <> 4326`);
          await bootstrapConn.query(`ALTER TABLE \`${sc.table}\` MODIFY COLUMN \`${sc.column}\` ${sc.typeDef}`);
          try {
            await bootstrapConn.query(`ALTER TABLE \`${sc.table}\` ADD SPATIAL INDEX \`${sc.indexName}\` (\`${sc.column}\`)`);
          } catch {
            // Ignore if spatial index already exists
          }
        }
      } catch {
        // Keep boot resilient even on restricted MySQL permissions
      }
    }

    const [userCnt] = await bootstrapConn.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM users');
    if (Number(userCnt[0]?.cnt || 0) === 0) {
      await bootstrapConn.query(`
        INSERT IGNORE INTO users (user_id, full_name, phone_number, password_hash, role, created_at) VALUES
        (1, 'Filzah Hamda Sakhia', '081234567890', NULL, 'CITIZEN', '2026-11-02 15:29:53'),
        (2, 'Aulia', '081298765432', NULL, 'OFFICER', '2026-11-02 15:29:53'),
        (3, 'Amanda Shalsabila', '081388991122', NULL, 'ADMIN', '2026-11-02 15:29:53')
      `);
    }

    const [zoneCnt] = await bootstrapConn.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM flood_zones');
    const [bangkaZoneRows] = await bootstrapConn.query<mysql.RowDataPacket[]>(
      'SELECT COUNT(*) AS cnt FROM flood_zones WHERE zone_id IN (5, 6)'
    );
    const totalZoneCount = Number(zoneCnt[0]?.cnt || 0);
    const bangkaZoneCount = Number(bangkaZoneRows[0]?.cnt || 0);

    if (totalZoneCount === 0) {
      await bootstrapConn.query(`
        INSERT IGNORE INTO flood_zones (zone_id, zone_name, risk_level, boundary, created_at) VALUES
        (1, 'Kawasan Perkotaan - Kampung Melayu Jakarta Timur', 'HIGH', ST_GeomFromText('POLYGON((106.860 -6.225, 106.870 -6.225, 106.870 -6.235, 106.860 -6.235, 106.860 -6.225))', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
        (2, 'Kawasan Pedesaan - Desa Cileungsi Bogor', 'MEDIUM', ST_GeomFromText('POLYGON((106.980 -6.400, 106.990 -6.400, 106.990 -6.410, 106.980 -6.410, 106.980 -6.400))', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
        (3, 'Kawasan Bantaran Ciliwung - Bidara Cina Jakarta Timur', 'CRITICAL', ST_GeomFromText('POLYGON((106.862 -6.236, 106.872 -6.236, 106.872 -6.246, 106.862 -6.246, 106.862 -6.236))', 4326, 'axis-order=long-lat'), '2026-11-03 08:15:00'),
        (4, 'Kawasan Permukiman - Cibubur Hilir Jakarta Timur', 'LOW', ST_GeomFromText('POLYGON((106.885 -6.345, 106.898 -6.345, 106.898 -6.357, 106.885 -6.357, 106.885 -6.345))', 4326, 'axis-order=long-lat'), '2026-11-03 09:00:00')
      `);
    }
    if (totalZoneCount <= 4 && bangkaZoneCount === 0) {
      await bootstrapConn.query(`
        INSERT IGNORE INTO flood_zones (zone_id, zone_name, risk_level, boundary, created_at) VALUES
        (5, 'Kawasan Perkotaan - Sungailiat Kabupaten Bangka', 'HIGH', ST_GeomFromText('POLYGON((106.108 -1.850, 106.124 -1.850, 106.124 -1.864, 106.108 -1.864, 106.108 -1.850))', 4326, 'axis-order=long-lat'), '2026-11-04 08:00:00'),
        (6, 'Kawasan Pesisir & Sungai - Pangkalpinang Bangka Belitung', 'CRITICAL', ST_GeomFromText('POLYGON((106.105 -2.120, 106.122 -2.120, 106.122 -2.138, 106.105 -2.138, 106.105 -2.120))', 4326, 'axis-order=long-lat'), '2026-11-04 08:30:00')
      `);
    }

    const [stationCnt] = await bootstrapConn.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM water_stations');
    const [bangkaStationRows] = await bootstrapConn.query<mysql.RowDataPacket[]>(
      'SELECT COUNT(*) AS cnt FROM water_stations WHERE station_id IN (5, 6)'
    );
    const totalStationCount = Number(stationCnt[0]?.cnt || 0);
    if (totalStationCount === 0) {
      await bootstrapConn.query(`
        INSERT IGNORE INTO water_stations (station_id, zone_id, station_name, water_level_cm, status, location, updated_at) VALUES
        (1, 1, 'Pos Pantau Pintu Air Jatinegara / Kampung Melayu', 185, 'ALERT', ST_GeomFromText('POINT(106.865 -6.228)', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
        (2, 2, 'Pos Pantau Sungai Desa Cileungsi', 120, 'NORMAL', ST_GeomFromText('POINT(106.985 -6.405)', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
        (3, 3, 'Pos Pantau Bendung Bidara Cina', 245, 'DANGER', ST_GeomFromText('POINT(106.867 -6.241)', 4326, 'axis-order=long-lat'), '2026-11-03 08:30:00'),
        (4, 4, 'Pos Pantau Saluran Cibubur Hilir', 65, 'NORMAL', ST_GeomFromText('POINT(106.891 -6.351)', 4326, 'axis-order=long-lat'), '2026-11-03 09:10:00')
      `);
    }
    if (totalStationCount <= 4 && Number(bangkaStationRows[0]?.cnt || 0) === 0) {
      await bootstrapConn.query(`
        INSERT IGNORE INTO water_stations (station_id, zone_id, station_name, water_level_cm, status, location, updated_at) VALUES
        (5, 5, 'Pos Pantau Sungai Sungailiat', 165, 'ALERT', ST_GeomFromText('POINT(106.116 -1.8565)', 4326, 'axis-order=long-lat'), '2026-11-04 08:15:00'),
        (6, 6, 'Pos Pantau Jembatan 12 Pangkalpinang', 215, 'DANGER', ST_GeomFromText('POINT(106.1125 -2.1285)', 4326, 'axis-order=long-lat'), '2026-11-04 08:40:00')
      `);
    }

    const [shelterCnt] = await bootstrapConn.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM evacuation_shelters');
    const [bangkaShelterRows] = await bootstrapConn.query<mysql.RowDataPacket[]>(
      'SELECT COUNT(*) AS cnt FROM evacuation_shelters WHERE shelter_id IN (5, 6)'
    );
    const totalShelterCount = Number(shelterCnt[0]?.cnt || 0);
    if (totalShelterCount === 0) {
      await bootstrapConn.query(`
        INSERT IGNORE INTO evacuation_shelters (shelter_id, zone_id, shelter_name, capacity, location, status) VALUES
        (1, 1, 'Gedung Kantor Kelurahan Kampung Melayu (Perkotaan)', 400, ST_GeomFromText('POINT(106.862 -6.222)', 4326, 'axis-order=long-lat'), 'OPEN'),
        (2, 2, 'Balai Desa & Lapangan Utama Cileungsi (Pedesaan)', 250, ST_GeomFromText('POINT(106.978 -6.395)', 4326, 'axis-order=long-lat'), 'OPEN'),
        (3, 3, 'GOR Gelanggang Remaja Bidara Cina', 320, ST_GeomFromText('POINT(106.869 -6.238)', 4326, 'axis-order=long-lat'), 'FULL'),
        (4, 4, 'Balai RW 04 Cibubur Hilir', 150, ST_GeomFromText('POINT(106.889 -6.348)', 4326, 'axis-order=long-lat'), 'CLOSED')
      `);
    }
    if (totalShelterCount <= 4 && Number(bangkaShelterRows[0]?.cnt || 0) === 0) {
      await bootstrapConn.query(`
        INSERT IGNORE INTO evacuation_shelters (shelter_id, zone_id, shelter_name, capacity, location, status) VALUES
        (5, 5, 'Balai Rakyat & GOR Sungailiat', 300, ST_GeomFromText('POINT(106.112 -1.8535)', 4326, 'axis-order=long-lat'), 'OPEN'),
        (6, 6, 'GOR Depati Amir Pangkalpinang', 450, ST_GeomFromText('POINT(106.118 -2.1255)', 4326, 'axis-order=long-lat'), 'OPEN')
      `);
    }

    const [reportCnt] = await bootstrapConn.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM incident_reports');
    const [bangkaReportRows] = await bootstrapConn.query<mysql.RowDataPacket[]>(
      'SELECT COUNT(*) AS cnt FROM incident_reports WHERE report_id = 4'
    );
    const totalReportCount = Number(reportCnt[0]?.cnt || 0);
    if (totalReportCount === 0) {
      await bootstrapConn.query(`
        INSERT IGNORE INTO incident_reports (report_id, user_id, zone_id, area_name, description, water_depth_cm, status, verified_by, location, reported_at) VALUES
        (1, 1, 1, 'Kampung Melayu, Jatinegara, Jakarta Timur', 'Genangan air rob/kiriman mulai masuk ke jalan perkampungan padat penduduk setinggi mata kaki.', 35, 'VERIFIED', 2, ST_GeomFromText('POINT(106.867 -6.230)', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
        (2, 2, 2, 'Cileungsi, Kabupaten Bogor, Jawa Barat', 'Akses jembatan penghubung antar dusun tergenang air luapan sungai.', 45, 'IN_PROGRESS', 2, ST_GeomFromText('POINT(106.982 -6.402)', 4326, 'axis-order=long-lat'), '2026-11-02 15:29:53'),
        (3, 1, 3, 'Bidara Cina, Jatinegara, Jakarta Timur', 'Luapan Kali Ciliwung merendam gang pemukiman RT 05/03 hingga setinggi pinggang orang dewasa.', 95, 'PENDING', NULL, ST_GeomFromText('POINT(106.866 -6.240)', 4326, 'axis-order=long-lat'), '2026-11-03 08:45:00')
      `);
    }
    if (totalReportCount <= 3 && Number(bangkaReportRows[0]?.cnt || 0) === 0) {
      await bootstrapConn.query(`
        INSERT IGNORE INTO incident_reports (report_id, user_id, zone_id, area_name, description, water_depth_cm, status, verified_by, location, reported_at) VALUES
        (4, 1, 5, 'Jl. Jenderal Sudirman, Sungailiat, Kabupaten Bangka', 'Genangan air hujan deras merendam sebagian badan Jalan Jenderal Sudirman depan kawasan perkantoran.', 45, 'VERIFIED', 2, ST_GeomFromText('POINT(106.1152 -1.8558)', 4326, 'axis-order=long-lat'), '2026-11-04 09:00:00')
      `);
    }
  } finally {
    await bootstrapConn.end();
  }
}

export function toPointWkt(lat: number, lon: number): string {
  return `POINT(${lon} ${lat})`;
}

export function toPolygonWkt(coords: [number, number][]): string {
  const closed = [...coords];
  const first = closed[0];
  const last = closed[closed.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    closed.push([first[0], first[1]]);
  }
  return `POLYGON((${closed.map(([lat, lon]) => `${lon} ${lat}`).join(', ')}))`;
}

export function parseGeoJsonRing(geojsonRaw: unknown): [number, number][] {
  const parsed = typeof geojsonRaw === 'string' ? JSON.parse(geojsonRaw) : geojsonRaw;
  const ring: number[][] = parsed?.coordinates?.[0] ?? [];
  return ring.map(([lon, lat]) => [Number(lat), Number(lon)]);
}

export function parseGeoJsonPoint(geojsonRaw: unknown): { lat: number; lon: number } {
  const parsed = typeof geojsonRaw === 'string' ? JSON.parse(geojsonRaw) : geojsonRaw;
  const [lon, lat] = parsed?.coordinates ?? [106.8456, -6.2088];
  return { lat: Number(lat), lon: Number(lon) };
}
