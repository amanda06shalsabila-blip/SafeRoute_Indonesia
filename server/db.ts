import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import mysql from 'mysql2/promise';
import type {
  EvacuationShelterRecord,
  FloodZoneRecord,
  IncidentReportRecord,
  ReportStatus,
  RiskLevel,
  ShelterStatus,
  StationStatus,
  UserRecord,
  UserRole,
  WaterStationRecord,
} from './types.ts';

export type ActiveDriver = 'mysql' | 'sqlite';

let activeDriver: ActiveDriver = 'sqlite';
let sqliteDb: Database.Database | null = null;
let mysqlPool: mysql.Pool | null = null;

function toPolygonWkt(coords: [number, number][]): string {
  const closed = [...coords];
  const first = closed[0];
  const last = closed[closed.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    closed.push([first[0], first[1]]);
  }
  const pairs = closed.map(([lat, lon]) => `${lon} ${lat}`).join(', ');
  return `POLYGON((${pairs}))`;
}

function toPointWkt(lat: number, lon: number): string {
  return `POINT(${lon} ${lat})`;
}

export function pointInRing(lat: number, lon: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > lon !== yj > lon && lat < ((xj - xi) * (lon - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function parseGeoJsonRing(geojsonRaw: unknown): [number, number][] {
  const parsed = typeof geojsonRaw === 'string' ? JSON.parse(geojsonRaw) : geojsonRaw;
  const ring: number[][] = parsed?.coordinates?.[0] ?? [];
  return ring.map(([lon, lat]) => [Number(lat), Number(lon)]);
}

function parseGeoJsonPoint(geojsonRaw: unknown): { lat: number; lon: number } {
  const parsed = typeof geojsonRaw === 'string' ? JSON.parse(geojsonRaw) : geojsonRaw;
  const [lon, lat] = parsed?.coordinates ?? [106.8456, -6.2088];
  return { lat: Number(lat), lon: Number(lon) };
}

function initSqlite(): Database.Database {
  const dataDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const dbPath = path.join(dataDir, 'saferoute_gis.db');
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      user_id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      phone_number TEXT NOT NULL UNIQUE,
      password_hash TEXT DEFAULT NULL,
      role TEXT NOT NULL DEFAULT 'CITIZEN' CHECK (role IN ('CITIZEN', 'OFFICER', 'ADMIN')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS flood_zones (
      zone_id INTEGER PRIMARY KEY AUTOINCREMENT,
      zone_name TEXT NOT NULL,
      risk_level TEXT NOT NULL DEFAULT 'LOW' CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
      boundary_geojson TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS water_stations (
      station_id INTEGER PRIMARY KEY AUTOINCREMENT,
      zone_id INTEGER NOT NULL,
      station_name TEXT NOT NULL,
      water_level_cm INTEGER NOT NULL DEFAULT 0 CHECK (water_level_cm >= 0),
      status TEXT NOT NULL DEFAULT 'NORMAL' CHECK (status IN ('NORMAL', 'ALERT', 'DANGER')),
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (zone_id) REFERENCES flood_zones(zone_id) ON DELETE CASCADE ON UPDATE CASCADE
    );

    CREATE TABLE IF NOT EXISTS evacuation_shelters (
      shelter_id INTEGER PRIMARY KEY AUTOINCREMENT,
      zone_id INTEGER DEFAULT NULL,
      shelter_name TEXT NOT NULL,
      capacity INTEGER NOT NULL CHECK (capacity > 0),
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'FULL', 'CLOSED')),
      FOREIGN KEY (zone_id) REFERENCES flood_zones(zone_id) ON DELETE SET NULL ON UPDATE CASCADE
    );

    CREATE TABLE IF NOT EXISTS incident_reports (
      report_id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      zone_id INTEGER NOT NULL,
      area_name TEXT DEFAULT NULL,
      description TEXT NOT NULL,
      water_depth_cm INTEGER NOT NULL CHECK (water_depth_cm >= 0),
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'VERIFIED', 'IN_PROGRESS', 'RESOLVED')),
      verified_by INTEGER DEFAULT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      reported_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE ON UPDATE CASCADE,
      FOREIGN KEY (zone_id) REFERENCES flood_zones(zone_id) ON DELETE CASCADE ON UPDATE CASCADE,
      FOREIGN KEY (verified_by) REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE
    );
  `);

  // Safe migration if existing SQLite DB was created before area_name existed
  const repCols = db.prepare('PRAGMA table_info(incident_reports)').all() as Array<{ name: string }>;
  if (!repCols.some((c) => c.name === 'area_name')) {
    db.exec('ALTER TABLE incident_reports ADD COLUMN area_name TEXT DEFAULT NULL');
  }

  const userCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  if (userCountRow.cnt === 0) {
    const seedUsers = db.prepare(
      'INSERT OR IGNORE INTO users (user_id, full_name, phone_number, password_hash, role, created_at) VALUES (?, ?, ?, NULL, ?, ?)'
    );
    seedUsers.run(1, 'Filzah Hamda Sakhia', '081234567890', 'CITIZEN', '2026-11-02 15:29:53');
    seedUsers.run(2, 'Aulia', '081298765432', 'OFFICER', '2026-11-02 15:29:53');
    seedUsers.run(3, 'Amanda Shalsabila', '081388991122', 'ADMIN', '2026-11-02 15:29:53');
  }

  const zoneCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM flood_zones').get() as { cnt: number };
  const bangkaZoneRow = db.prepare('SELECT COUNT(*) AS cnt FROM flood_zones WHERE zone_id IN (5, 6)').get() as { cnt: number };
  const seedZones = db.prepare(
    'INSERT OR IGNORE INTO flood_zones (zone_id, zone_name, risk_level, boundary_geojson, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  if (zoneCountRow.cnt === 0) {
    seedZones.run(
      1,
      'Kawasan Perkotaan - Kampung Melayu Jakarta Timur',
      'HIGH',
      JSON.stringify([
        [-6.225, 106.86],
        [-6.225, 106.87],
        [-6.235, 106.87],
        [-6.235, 106.86],
        [-6.225, 106.86],
      ]),
      '2026-11-02 15:29:53'
    );
    seedZones.run(
      2,
      'Kawasan Pedesaan - Desa Cileungsi Bogor',
      'MEDIUM',
      JSON.stringify([
        [-6.4, 106.98],
        [-6.4, 106.99],
        [-6.41, 106.99],
        [-6.41, 106.98],
        [-6.4, 106.98],
      ]),
      '2026-11-02 15:29:53'
    );
    seedZones.run(
      3,
      'Kawasan Bantaran Ciliwung - Bidara Cina Jakarta Timur',
      'CRITICAL',
      JSON.stringify([
        [-6.236, 106.862],
        [-6.236, 106.872],
        [-6.246, 106.872],
        [-6.246, 106.862],
        [-6.236, 106.862],
      ]),
      '2026-11-03 08:15:00'
    );
    seedZones.run(
      4,
      'Kawasan Permukiman - Cibubur Hilir Jakarta Timur',
      'LOW',
      JSON.stringify([
        [-6.345, 106.885],
        [-6.345, 106.898],
        [-6.357, 106.898],
        [-6.357, 106.885],
        [-6.345, 106.885],
      ]),
      '2026-11-03 09:00:00'
    );
  }
  if (zoneCountRow.cnt <= 4 && bangkaZoneRow.cnt === 0) {
    seedZones.run(
      5,
      'Kawasan Perkotaan - Sungailiat Kabupaten Bangka',
      'HIGH',
      JSON.stringify([
        [-1.85, 106.108],
        [-1.85, 106.124],
        [-1.864, 106.124],
        [-1.864, 106.108],
        [-1.85, 106.108],
      ]),
      '2026-11-04 08:00:00'
    );
    seedZones.run(
      6,
      'Kawasan Pesisir & Sungai - Pangkalpinang Bangka Belitung',
      'CRITICAL',
      JSON.stringify([
        [-2.12, 106.105],
        [-2.12, 106.122],
        [-2.138, 106.122],
        [-2.138, 106.105],
        [-2.12, 106.105],
      ]),
      '2026-11-04 08:30:00'
    );
  }

  const stationCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM water_stations').get() as { cnt: number };
  const bangkaStationRow = db.prepare('SELECT COUNT(*) AS cnt FROM water_stations WHERE station_id IN (5, 6)').get() as { cnt: number };
  const seedStations = db.prepare(
    'INSERT OR IGNORE INTO water_stations (station_id, zone_id, station_name, water_level_cm, status, lat, lon, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  if (stationCountRow.cnt === 0) {
    seedStations.run(1, 1, 'Pos Pantau Pintu Air Jatinegara / Kampung Melayu', 185, 'ALERT', -6.228, 106.865, '2026-11-02 15:29:53');
    seedStations.run(2, 2, 'Pos Pantau Sungai Desa Cileungsi', 120, 'NORMAL', -6.405, 106.985, '2026-11-02 15:29:53');
    seedStations.run(3, 3, 'Pos Pantau Bendung Bidara Cina', 245, 'DANGER', -6.241, 106.867, '2026-11-03 08:30:00');
    seedStations.run(4, 4, 'Pos Pantau Saluran Cibubur Hilir', 65, 'NORMAL', -6.351, 106.891, '2026-11-03 09:10:00');
  }
  if (stationCountRow.cnt <= 4 && bangkaStationRow.cnt === 0) {
    seedStations.run(5, 5, 'Pos Pantau Sungai Sungailiat', 165, 'ALERT', -1.8565, 106.116, '2026-11-04 08:15:00');
    seedStations.run(6, 6, 'Pos Pantau Jembatan 12 Pangkalpinang', 215, 'DANGER', -2.1285, 106.1125, '2026-11-04 08:40:00');
  }

  const shelterCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM evacuation_shelters').get() as { cnt: number };
  const bangkaShelterRow = db.prepare('SELECT COUNT(*) AS cnt FROM evacuation_shelters WHERE shelter_id IN (5, 6)').get() as { cnt: number };
  const seedShelters = db.prepare(
    'INSERT OR IGNORE INTO evacuation_shelters (shelter_id, zone_id, shelter_name, capacity, lat, lon, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  if (shelterCountRow.cnt === 0) {
    seedShelters.run(1, 1, 'Gedung Kantor Kelurahan Kampung Melayu (Perkotaan)', 400, -6.222, 106.862, 'OPEN');
    seedShelters.run(2, 2, 'Balai Desa & Lapangan Utama Cileungsi (Pedesaan)', 250, -6.395, 106.978, 'OPEN');
    seedShelters.run(3, 3, 'GOR Gelanggang Remaja Bidara Cina', 320, -6.238, 106.869, 'FULL');
    seedShelters.run(4, 4, 'Balai RW 04 Cibubur Hilir', 150, -6.348, 106.889, 'CLOSED');
  }
  if (shelterCountRow.cnt <= 4 && bangkaShelterRow.cnt === 0) {
    seedShelters.run(5, 5, 'Balai Rakyat & GOR Sungailiat', 300, -1.8535, 106.112, 'OPEN');
    seedShelters.run(6, 6, 'GOR Depati Amir Pangkalpinang', 450, -2.1255, 106.118, 'OPEN');
  }

  const reportCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM incident_reports').get() as { cnt: number };
  const bangkaReportRow = db.prepare('SELECT COUNT(*) AS cnt FROM incident_reports WHERE report_id = 4').get() as { cnt: number };
  const seedReports = db.prepare(
    'INSERT OR IGNORE INTO incident_reports (report_id, user_id, zone_id, area_name, description, water_depth_cm, status, verified_by, lat, lon, reported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  if (reportCountRow.cnt === 0) {
    seedReports.run(
      1,
      1,
      1,
      'Kampung Melayu, Jatinegara, Jakarta Timur',
      'Genangan air rob/kiriman mulai masuk ke jalan perkampungan padat penduduk setinggi mata kaki.',
      35,
      'VERIFIED',
      2,
      -6.23,
      106.867,
      '2026-11-02 15:29:53'
    );
    seedReports.run(
      2,
      2,
      2,
      'Cileungsi, Kabupaten Bogor, Jawa Barat',
      'Akses jembatan penghubung antar dusun tergenang air luapan sungai.',
      45,
      'IN_PROGRESS',
      2,
      -6.402,
      106.982,
      '2026-11-02 15:29:53'
    );
    seedReports.run(
      3,
      1,
      3,
      'Bidara Cina, Jatinegara, Jakarta Timur',
      'Luapan Kali Ciliwung merendam gang pemukiman RT 05/03 hingga setinggi pinggang orang dewasa.',
      95,
      'PENDING',
      null,
      -6.24,
      106.866,
      '2026-11-03 08:45:00'
    );
  }
  if (reportCountRow.cnt <= 3 && bangkaReportRow.cnt === 0) {
    seedReports.run(
      4,
      1,
      5,
      'Jl. Jenderal Sudirman, Sungailiat, Kabupaten Bangka',
      'Genangan air hujan deras merendam sebagian badan Jalan Jenderal Sudirman depan kawasan perkantoran.',
      45,
      'VERIFIED',
      2,
      -1.8558,
      106.1152,
      '2026-11-04 09:00:00'
    );
  }

  return db;
}

export async function initDatabase(): Promise<ActiveDriver> {
  const mode = (process.env.DB_DRIVER || 'auto').toLowerCase();
  const host = process.env.DB_HOST?.trim();

  if (mode === 'mysql' || (mode === 'auto' && host && host !== 'disabled')) {
    try {
      const pool = mysql.createPool({
        host: host || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'saferoute_gis',
        waitForConnections: true,
        connectionLimit: 10,
      });
      await pool.query('SELECT 1');
      mysqlPool = pool;
      activeDriver = 'mysql';
      return activeDriver;
    } catch {
      if (mode === 'mysql') {
        throw new Error('Gagal terhubung ke MySQL 8.4.3. Periksa konfigurasi DB_HOST dan database saferoute_gis.');
      }
    }
  }

  sqliteDb = initSqlite();
  activeDriver = 'sqlite';
  return activeDriver;
}

export function getActiveDriver(): ActiveDriver {
  return activeDriver;
}

function sqlDb(): Database.Database {
  if (!sqliteDb) {
    sqliteDb = initSqlite();
  }
  return sqliteDb;
}

// ============================================================================
// Repository Operations (Parameterized Queries Across MySQL 8.4.3 & SQLite)
// ============================================================================

export const dbRepo = {
  async findUserByPhone(phoneNumber: string): Promise<(UserRecord & { password_hash: string | null }) | null> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [rows] = await mysqlPool.execute<mysql.RowDataPacket[]>(
        'SELECT user_id, full_name, phone_number, password_hash, role, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at FROM users WHERE phone_number = ? LIMIT 1',
        [phoneNumber]
      );
      if (!rows.length) return null;
      return rows[0] as UserRecord & { password_hash: string | null };
    }
    const row = sqlDb()
      .prepare('SELECT user_id, full_name, phone_number, password_hash, role, created_at FROM users WHERE phone_number = ? LIMIT 1')
      .get(phoneNumber) as (UserRecord & { password_hash: string | null }) | undefined;
    return row ?? null;
  },

  async findUserById(userId: number): Promise<UserRecord | null> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [rows] = await mysqlPool.execute<mysql.RowDataPacket[]>(
        'SELECT user_id, full_name, phone_number, role, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at, (password_hash IS NOT NULL) AS has_password FROM users WHERE user_id = ? LIMIT 1',
        [userId]
      );
      if (!rows.length) return null;
      const r = rows[0];
      return { ...r, has_password: Boolean(r.has_password) } as UserRecord;
    }
    const row = sqlDb()
      .prepare('SELECT user_id, full_name, phone_number, role, created_at, (password_hash IS NOT NULL) AS has_password FROM users WHERE user_id = ? LIMIT 1')
      .get(userId) as (Omit<UserRecord, 'has_password'> & { has_password: number }) | undefined;
    return row ? { ...row, has_password: Boolean(row.has_password) } : null;
  },

  async createUser(fullName: string, phoneNumber: string, passwordHash: string, role: UserRole = 'CITIZEN'): Promise<UserRecord> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>(
        'INSERT INTO users (full_name, phone_number, password_hash, role) VALUES (?, ?, ?, ?)',
        [fullName, phoneNumber, passwordHash, role]
      );
      const created = await this.findUserById(res.insertId);
      if (!created) throw new Error('Gagal membaca user baru');
      return created;
    }
    const info = sqlDb()
      .prepare('INSERT INTO users (full_name, phone_number, password_hash, role) VALUES (?, ?, ?, ?)')
      .run(fullName, phoneNumber, passwordHash, role);
    const created = await this.findUserById(Number(info.lastInsertRowid));
    if (!created) throw new Error('Gagal membaca user baru');
    return created;
  },

  async claimAccountPassword(phoneNumber: string, passwordHash: string): Promise<boolean> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>(
        'UPDATE users SET password_hash = ? WHERE phone_number = ? AND password_hash IS NULL',
        [passwordHash, phoneNumber]
      );
      return res.affectedRows > 0;
    }
    const info = sqlDb()
      .prepare('UPDATE users SET password_hash = ? WHERE phone_number = ? AND password_hash IS NULL')
      .run(passwordHash, phoneNumber);
    return info.changes > 0;
  },

  async listUsers(): Promise<UserRecord[]> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [rows] = await mysqlPool.execute<mysql.RowDataPacket[]>(
        'SELECT user_id, full_name, phone_number, role, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at, (password_hash IS NOT NULL) AS has_password FROM users ORDER BY user_id ASC'
      );
      return rows.map((r) => ({ ...r, has_password: Boolean(r.has_password) })) as UserRecord[];
    }
    const rows = sqlDb()
      .prepare('SELECT user_id, full_name, phone_number, role, created_at, (password_hash IS NOT NULL) AS has_password FROM users ORDER BY user_id ASC')
      .all() as (Omit<UserRecord, 'has_password'> & { has_password: number })[];
    return rows.map((r) => ({ ...r, has_password: Boolean(r.has_password) }));
  },

  async updateUserRole(userId: number, role: UserRole): Promise<UserRecord | null> {
    if (activeDriver === 'mysql' && mysqlPool) {
      await mysqlPool.execute('UPDATE users SET role = ? WHERE user_id = ?', [role, userId]);
      return this.findUserById(userId);
    }
    sqlDb().prepare('UPDATE users SET role = ? WHERE user_id = ?').run(role, userId);
    return this.findUserById(userId);
  },

  async deleteUser(userId: number): Promise<boolean> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>('DELETE FROM users WHERE user_id = ?', [userId]);
      return res.affectedRows > 0;
    }
    const info = sqlDb().prepare('DELETE FROM users WHERE user_id = ?').run(userId);
    return info.changes > 0;
  },

  async listZones(): Promise<FloodZoneRecord[]> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [rows] = await mysqlPool.execute<mysql.RowDataPacket[]>(
        'SELECT zone_id, zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at FROM flood_zones ORDER BY zone_id ASC'
      );
      return rows.map((r) => ({
        zone_id: Number(r.zone_id),
        zone_name: String(r.zone_name),
        risk_level: r.risk_level as RiskLevel,
        coordinates: parseGeoJsonRing(r.boundary_geojson),
        created_at: String(r.created_at),
      }));
    }
    const rows = sqlDb()
      .prepare('SELECT zone_id, zone_name, risk_level, boundary_geojson, created_at FROM flood_zones ORDER BY zone_id ASC')
      .all() as { zone_id: number; zone_name: string; risk_level: RiskLevel; boundary_geojson: string; created_at: string }[];
    return rows.map((r) => ({
      zone_id: r.zone_id,
      zone_name: r.zone_name,
      risk_level: r.risk_level,
      coordinates: JSON.parse(r.boundary_geojson) as [number, number][],
      created_at: r.created_at,
    }));
  },

  async createZone(zoneName: string, riskLevel: RiskLevel, coordinates: [number, number][]): Promise<FloodZoneRecord> {
    const closed = [...coordinates];
    if (closed[0][0] !== closed[closed.length - 1][0] || closed[0][1] !== closed[closed.length - 1][1]) {
      closed.push([closed[0][0], closed[0][1]]);
    }
    if (activeDriver === 'mysql' && mysqlPool) {
      const wkt = toPolygonWkt(closed);
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>(
        "INSERT INTO flood_zones (zone_name, risk_level, boundary) VALUES (?, ?, ST_GeomFromText(?, 4326, 'axis-order=long-lat'))",
        [zoneName, riskLevel, wkt]
      );
      const zones = await this.listZones();
      const found = zones.find((z) => z.zone_id === res.insertId);
      if (!found) throw new Error('Gagal menyimpan zona banjir');
      return found;
    }
    const info = sqlDb()
      .prepare('INSERT INTO flood_zones (zone_name, risk_level, boundary_geojson) VALUES (?, ?, ?)')
      .run(zoneName, riskLevel, JSON.stringify(closed));
    const zones = await this.listZones();
    const found = zones.find((z) => z.zone_id === Number(info.lastInsertRowid));
    if (!found) throw new Error('Gagal menyimpan zona banjir');
    return found;
  },

  async updateZone(zoneId: number, zoneName: string, riskLevel: RiskLevel, coordinates: [number, number][]): Promise<FloodZoneRecord | null> {
    const closed = [...coordinates];
    if (closed[0][0] !== closed[closed.length - 1][0] || closed[0][1] !== closed[closed.length - 1][1]) {
      closed.push([closed[0][0], closed[0][1]]);
    }
    if (activeDriver === 'mysql' && mysqlPool) {
      const wkt = toPolygonWkt(closed);
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>(
        "UPDATE flood_zones SET zone_name = ?, risk_level = ?, boundary = ST_GeomFromText(?, 4326, 'axis-order=long-lat') WHERE zone_id = ?",
        [zoneName, riskLevel, wkt, zoneId]
      );
      if (res.affectedRows === 0) return null;
      const zones = await this.listZones();
      return zones.find((z) => z.zone_id === zoneId) ?? null;
    }
    const info = sqlDb()
      .prepare('UPDATE flood_zones SET zone_name = ?, risk_level = ?, boundary_geojson = ? WHERE zone_id = ?')
      .run(zoneName, riskLevel, JSON.stringify(closed), zoneId);
    if (info.changes === 0) return null;
    const zones = await this.listZones();
    return zones.find((z) => z.zone_id === zoneId) ?? null;
  },

  async deleteZone(zoneId: number): Promise<boolean> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>('DELETE FROM flood_zones WHERE zone_id = ?', [zoneId]);
      return res.affectedRows > 0;
    }
    const info = sqlDb().prepare('DELETE FROM flood_zones WHERE zone_id = ?').run(zoneId);
    return info.changes > 0;
  },

  async detectZoneForPoint(lat: number, lon: number): Promise<{ zone: FloodZoneRecord | null; matchedBy: 'CONTAINS' | 'NEAREST' | 'NONE' }> {
    const zones = await this.listZones();
    if (!zones.length) return { zone: null, matchedBy: 'NONE' };

    for (const z of zones) {
      if (z.coordinates.length >= 3 && pointInRing(lat, lon, z.coordinates)) {
        return { zone: z, matchedBy: 'CONTAINS' };
      }
    }

    let nearest: FloodZoneRecord | null = null;
    let minKm = Infinity;
    for (const z of zones) {
      if (!z.coordinates.length) continue;
      const avgLat = z.coordinates.reduce((acc, p) => acc + p[0], 0) / z.coordinates.length;
      const avgLon = z.coordinates.reduce((acc, p) => acc + p[1], 0) / z.coordinates.length;
      let zoneMinKm = haversineDistanceKm(lat, lon, avgLat, avgLon);
      for (const pt of z.coordinates) {
        const dPt = haversineDistanceKm(lat, lon, pt[0], pt[1]);
        if (dPt < zoneMinKm) zoneMinKm = dPt;
      }
      if (zoneMinKm < minKm) {
        minKm = zoneMinKm;
        nearest = z;
      }
    }

    if (nearest && minKm <= 5) {
      return { zone: nearest, matchedBy: 'NEAREST' };
    }
    return { zone: null, matchedBy: 'NONE' };
  },

  async listStations(): Promise<WaterStationRecord[]> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [rows] = await mysqlPool.execute<mysql.RowDataPacket[]>(
        `SELECT ws.station_id, ws.zone_id, fz.zone_name, ws.station_name, ws.water_level_cm, ws.status,
                ST_AsGeoJSON(ws.location) AS loc_geojson,
                DATE_FORMAT(ws.updated_at, "%Y-%m-%d %H:%i:%s") AS updated_at
         FROM water_stations ws
         LEFT JOIN flood_zones fz ON fz.zone_id = ws.zone_id
         ORDER BY ws.station_id ASC`
      );
      return rows.map((r) => {
        const pt = parseGeoJsonPoint(r.loc_geojson);
        return {
          station_id: Number(r.station_id),
          zone_id: Number(r.zone_id),
          zone_name: r.zone_name ? String(r.zone_name) : undefined,
          station_name: String(r.station_name),
          water_level_cm: Number(r.water_level_cm),
          status: r.status as StationStatus,
          lat: pt.lat,
          lon: pt.lon,
          updated_at: String(r.updated_at),
        };
      });
    }
    return sqlDb()
      .prepare(
        `SELECT ws.station_id, ws.zone_id, fz.zone_name, ws.station_name, ws.water_level_cm, ws.status, ws.lat, ws.lon, ws.updated_at
         FROM water_stations ws
         LEFT JOIN flood_zones fz ON fz.zone_id = ws.zone_id
         ORDER BY ws.station_id ASC`
      )
      .all() as WaterStationRecord[];
  },

  async createStation(
    zoneId: number,
    stationName: string,
    waterLevelCm: number,
    status: StationStatus,
    lat: number,
    lon: number
  ): Promise<WaterStationRecord> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const wkt = toPointWkt(lat, lon);
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>(
        "INSERT INTO water_stations (zone_id, station_name, water_level_cm, status, location) VALUES (?, ?, ?, ?, ST_GeomFromText(?, 4326, 'axis-order=long-lat'))",
        [zoneId, stationName, waterLevelCm, status, wkt]
      );
      const stations = await this.listStations();
      const found = stations.find((s) => s.station_id === res.insertId);
      if (!found) throw new Error('Gagal membuat pos pantau');
      return found;
    }
    const info = sqlDb()
      .prepare(
        "INSERT INTO water_stations (zone_id, station_name, water_level_cm, status, lat, lon, updated_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))"
      )
      .run(zoneId, stationName, waterLevelCm, status, lat, lon);
    const stations = await this.listStations();
    const found = stations.find((s) => s.station_id === Number(info.lastInsertRowid));
    if (!found) throw new Error('Gagal membuat pos pantau');
    return found;
  },

  async updateStation(
    stationId: number,
    fields: { zone_id?: number; station_name?: string; water_level_cm: number; status: StationStatus; lat?: number; lon?: number }
  ): Promise<WaterStationRecord | null> {
    const existing = (await this.listStations()).find((s) => s.station_id === stationId);
    if (!existing) return null;
    const zoneId = fields.zone_id ?? existing.zone_id;
    const stationName = fields.station_name ?? existing.station_name;
    const lat = fields.lat ?? existing.lat;
    const lon = fields.lon ?? existing.lon;

    if (activeDriver === 'mysql' && mysqlPool) {
      const wkt = toPointWkt(lat, lon);
      await mysqlPool.execute(
        "UPDATE water_stations SET zone_id = ?, station_name = ?, water_level_cm = ?, status = ?, location = ST_GeomFromText(?, 4326, 'axis-order=long-lat'), updated_at = CURRENT_TIMESTAMP WHERE station_id = ?",
        [zoneId, stationName, fields.water_level_cm, fields.status, wkt, stationId]
      );
      const stations = await this.listStations();
      return stations.find((s) => s.station_id === stationId) ?? null;
    }
    sqlDb()
      .prepare(
        "UPDATE water_stations SET zone_id = ?, station_name = ?, water_level_cm = ?, status = ?, lat = ?, lon = ?, updated_at = datetime('now') WHERE station_id = ?"
      )
      .run(zoneId, stationName, fields.water_level_cm, fields.status, lat, lon, stationId);
    const stations = await this.listStations();
    return stations.find((s) => s.station_id === stationId) ?? null;
  },

  async deleteStation(stationId: number): Promise<boolean> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>('DELETE FROM water_stations WHERE station_id = ?', [stationId]);
      return res.affectedRows > 0;
    }
    const info = sqlDb().prepare('DELETE FROM water_stations WHERE station_id = ?').run(stationId);
    return info.changes > 0;
  },

  async listShelters(): Promise<EvacuationShelterRecord[]> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [rows] = await mysqlPool.execute<mysql.RowDataPacket[]>(
        `SELECT es.shelter_id, es.zone_id, fz.zone_name, es.shelter_name, es.capacity, es.status,
                ST_AsGeoJSON(es.location) AS loc_geojson
         FROM evacuation_shelters es
         LEFT JOIN flood_zones fz ON fz.zone_id = es.zone_id
         ORDER BY es.shelter_id ASC`
      );
      return rows.map((r) => {
        const pt = parseGeoJsonPoint(r.loc_geojson);
        return {
          shelter_id: Number(r.shelter_id),
          zone_id: r.zone_id !== null ? Number(r.zone_id) : null,
          zone_name: r.zone_name ? String(r.zone_name) : null,
          shelter_name: String(r.shelter_name),
          capacity: Number(r.capacity),
          status: r.status as ShelterStatus,
          lat: pt.lat,
          lon: pt.lon,
        };
      });
    }
    return sqlDb()
      .prepare(
        `SELECT es.shelter_id, es.zone_id, fz.zone_name, es.shelter_name, es.capacity, es.status, es.lat, es.lon
         FROM evacuation_shelters es
         LEFT JOIN flood_zones fz ON fz.zone_id = es.zone_id
         ORDER BY es.shelter_id ASC`
      )
      .all() as EvacuationShelterRecord[];
  },

  async createShelter(
    zoneId: number | null,
    shelterName: string,
    capacity: number,
    status: ShelterStatus,
    lat: number,
    lon: number
  ): Promise<EvacuationShelterRecord> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const wkt = toPointWkt(lat, lon);
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>(
        "INSERT INTO evacuation_shelters (zone_id, shelter_name, capacity, status, location) VALUES (?, ?, ?, ?, ST_GeomFromText(?, 4326, 'axis-order=long-lat'))",
        [zoneId, shelterName, capacity, status, wkt]
      );
      const list = await this.listShelters();
      const found = list.find((s) => s.shelter_id === res.insertId);
      if (!found) throw new Error('Gagal membuat tempat evakuasi');
      return found;
    }
    const info = sqlDb()
      .prepare('INSERT INTO evacuation_shelters (zone_id, shelter_name, capacity, status, lat, lon) VALUES (?, ?, ?, ?, ?, ?)')
      .run(zoneId, shelterName, capacity, status, lat, lon);
    const list = await this.listShelters();
    const found = list.find((s) => s.shelter_id === Number(info.lastInsertRowid));
    if (!found) throw new Error('Gagal membuat tempat evakuasi');
    return found;
  },

  async updateShelter(
    shelterId: number,
    fields: { zone_id?: number | null; shelter_name?: string; capacity?: number; status: ShelterStatus; lat?: number; lon?: number }
  ): Promise<EvacuationShelterRecord | null> {
    const existing = (await this.listShelters()).find((s) => s.shelter_id === shelterId);
    if (!existing) return null;
    const zoneId = fields.zone_id !== undefined ? fields.zone_id : existing.zone_id;
    const shelterName = fields.shelter_name ?? existing.shelter_name;
    const capacity = fields.capacity ?? existing.capacity;
    const lat = fields.lat ?? existing.lat;
    const lon = fields.lon ?? existing.lon;

    if (activeDriver === 'mysql' && mysqlPool) {
      const wkt = toPointWkt(lat, lon);
      await mysqlPool.execute(
        "UPDATE evacuation_shelters SET zone_id = ?, shelter_name = ?, capacity = ?, status = ?, location = ST_GeomFromText(?, 4326, 'axis-order=long-lat') WHERE shelter_id = ?",
        [zoneId, shelterName, capacity, fields.status, wkt, shelterId]
      );
      const list = await this.listShelters();
      return list.find((s) => s.shelter_id === shelterId) ?? null;
    }
    sqlDb()
      .prepare('UPDATE evacuation_shelters SET zone_id = ?, shelter_name = ?, capacity = ?, status = ?, lat = ?, lon = ? WHERE shelter_id = ?')
      .run(zoneId, shelterName, capacity, fields.status, lat, lon, shelterId);
    const list = await this.listShelters();
    return list.find((s) => s.shelter_id === shelterId) ?? null;
  },

  async deleteShelter(shelterId: number): Promise<boolean> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>('DELETE FROM evacuation_shelters WHERE shelter_id = ?', [shelterId]);
      return res.affectedRows > 0;
    }
    const info = sqlDb().prepare('DELETE FROM evacuation_shelters WHERE shelter_id = ?').run(shelterId);
    return info.changes > 0;
  },

  async listReports(): Promise<IncidentReportRecord[]> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [rows] = await mysqlPool.execute<mysql.RowDataPacket[]>(
        `SELECT ir.report_id, ir.user_id, u.full_name AS reporter_name, u.phone_number AS reporter_phone,
                ir.zone_id, fz.zone_name, ir.area_name, ir.description, ir.water_depth_cm, ir.status, ir.verified_by,
                v.full_name AS verifier_name, ST_AsGeoJSON(ir.location) AS loc_geojson,
                DATE_FORMAT(ir.reported_at, "%Y-%m-%d %H:%i:%s") AS reported_at
         FROM incident_reports ir
         JOIN users u ON u.user_id = ir.user_id
         JOIN flood_zones fz ON fz.zone_id = ir.zone_id
         LEFT JOIN users v ON v.user_id = ir.verified_by
         ORDER BY ir.reported_at DESC, ir.report_id DESC`
      );
      return rows.map((r) => {
        const pt = parseGeoJsonPoint(r.loc_geojson);
        return {
          report_id: Number(r.report_id),
          user_id: Number(r.user_id),
          reporter_name: String(r.reporter_name),
          reporter_phone: String(r.reporter_phone),
          zone_id: Number(r.zone_id),
          zone_name: String(r.zone_name),
          area_name: r.area_name ? String(r.area_name) : null,
          description: String(r.description),
          water_depth_cm: Number(r.water_depth_cm),
          status: r.status as ReportStatus,
          verified_by: r.verified_by !== null ? Number(r.verified_by) : null,
          verifier_name: r.verifier_name ? String(r.verifier_name) : null,
          lat: pt.lat,
          lon: pt.lon,
          reported_at: String(r.reported_at),
        };
      });
    }
    return sqlDb()
      .prepare(
        `SELECT ir.report_id, ir.user_id, u.full_name AS reporter_name, u.phone_number AS reporter_phone,
                ir.zone_id, fz.zone_name, ir.area_name, ir.description, ir.water_depth_cm, ir.status, ir.verified_by,
                v.full_name AS verifier_name, ir.lat, ir.lon, ir.reported_at
         FROM incident_reports ir
         JOIN users u ON u.user_id = ir.user_id
         JOIN flood_zones fz ON fz.zone_id = ir.zone_id
         LEFT JOIN users v ON v.user_id = ir.verified_by
         ORDER BY ir.reported_at DESC, ir.report_id DESC`
      )
      .all() as IncidentReportRecord[];
  },

  async createReport(
    userId: number,
    zoneId: number,
    description: string,
    waterDepthCm: number,
    lat: number,
    lon: number,
    areaName?: string | null
  ): Promise<IncidentReportRecord> {
    const cleanArea = areaName ? areaName.trim().slice(0, 150) : null;
    if (activeDriver === 'mysql' && mysqlPool) {
      const wkt = toPointWkt(lat, lon);
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>(
        "INSERT INTO incident_reports (user_id, zone_id, area_name, description, water_depth_cm, status, location) VALUES (?, ?, ?, ?, ?, 'PENDING', ST_GeomFromText(?, 4326, 'axis-order=long-lat'))",
        [userId, zoneId, cleanArea, description, waterDepthCm, wkt]
      );
      const list = await this.listReports();
      const found = list.find((r) => r.report_id === res.insertId);
      if (!found) throw new Error('Gagal menyimpan laporan');
      return found;
    }
    const info = sqlDb()
      .prepare(
        "INSERT INTO incident_reports (user_id, zone_id, area_name, description, water_depth_cm, status, lat, lon, reported_at) VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?, datetime('now'))"
      )
      .run(userId, zoneId, cleanArea, description, waterDepthCm, lat, lon);
    const list = await this.listReports();
    const found = list.find((r) => r.report_id === Number(info.lastInsertRowid));
    if (!found) throw new Error('Gagal menyimpan laporan');
    return found;
  },

  async updateReportStatus(
    reportId: number,
    status: ReportStatus,
    verifierId: number,
    waterDepthCm?: number
  ): Promise<IncidentReportRecord | null> {
    const existing = (await this.listReports()).find((r) => r.report_id === reportId);
    if (!existing) return null;
    const nextDepth = waterDepthCm !== undefined ? waterDepthCm : existing.water_depth_cm;

    if (activeDriver === 'mysql' && mysqlPool) {
      await mysqlPool.execute(
        'UPDATE incident_reports SET status = ?, verified_by = ?, water_depth_cm = ? WHERE report_id = ?',
        [status, verifierId, nextDepth, reportId]
      );
      const list = await this.listReports();
      return list.find((r) => r.report_id === reportId) ?? null;
    }
    sqlDb()
      .prepare('UPDATE incident_reports SET status = ?, verified_by = ?, water_depth_cm = ? WHERE report_id = ?')
      .run(status, verifierId, nextDepth, reportId);
    const list = await this.listReports();
    return list.find((r) => r.report_id === reportId) ?? null;
  },

  async deleteReport(reportId: number): Promise<boolean> {
    if (activeDriver === 'mysql' && mysqlPool) {
      const [res] = await mysqlPool.execute<mysql.ResultSetHeader>('DELETE FROM incident_reports WHERE report_id = ?', [reportId]);
      return res.affectedRows > 0;
    }
    const info = sqlDb().prepare('DELETE FROM incident_reports WHERE report_id = ?').run(reportId);
    return info.changes > 0;
  },
};
