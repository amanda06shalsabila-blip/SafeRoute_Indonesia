import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { ensureMysqlSchema, parseGeoJsonPoint, parseGeoJsonRing, pool, toPointWkt, toPolygonWkt } from '../config/db.js';
import {
  createCaptchaChallenge,
  signToken,
  verifyCaptchaChallenge,
  type AuthenticatedRequest,
  type UserRole,
} from '../middleware/auth.js';

const BUILTIN_PHONES = ['081388991122', '081298765432', '081234567890'];
const VALID_ROLES: UserRole[] = ['CITIZEN', 'OFFICER', 'ADMIN'];
const VALID_RISKS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
const VALID_STATION_STATUS = ['NORMAL', 'ALERT', 'DANGER'] as const;
const VALID_SHELTER_STATUS = ['OPEN', 'FULL', 'CLOSED'] as const;
const VALID_REPORT_STATUS = ['PENDING', 'VERIFIED', 'IN_PROGRESS', 'RESOLVED'] as const;

function normalizePhone(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/[\s-]/g, '').trim() : '';
}

function isValidLatLon(lat: unknown, lon: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

function validatePolygon(raw: unknown): [number, number][] | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const pts: [number, number][] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 2) return null;
    const lat = Number(item[0]);
    const lon = Number(item[1]);
    if (!isValidLatLon(lat, lon)) return null;
    pts.push([lat, lon]);
  }
  return pts;
}

function pointInRing(lat: number, lon: number, ring: [number, number][]): boolean {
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

function buildAutoZoneName(areaName: string | null, lat: number, lon: number): string {
  const clean = (areaName || '').trim();
  if (!clean) {
    return `Zona Pantau (${lat.toFixed(3)}, ${lon.toFixed(3)})`;
  }
  const parts = clean
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const summary = parts.length >= 2 ? parts.slice(-2).join(', ') : clean;
  const prefixed = summary.toLowerCase().startsWith('zona') ? summary : `Zona Pantau - ${summary}`;
  return prefixed.slice(0, 100);
}

function inferRiskLevelFromDepth(depthCm: number): 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' {
  if (depthCm >= 70) return 'CRITICAL';
  if (depthCm >= 40) return 'HIGH';
  if (depthCm >= 20) return 'MEDIUM';
  return 'LOW';
}

function buildBoundingPolygon(lat: number, lon: number, delta = 0.003): [number, number][] {
  const minLat = Number((lat - delta).toFixed(6));
  const maxLat = Number((lat + delta).toFixed(6));
  const minLon = Number((lon - delta).toFixed(6));
  const maxLon = Number((lon + delta).toFixed(6));
  return [
    [maxLat, minLon],
    [maxLat, maxLon],
    [minLat, maxLon],
    [minLat, minLon],
    [maxLat, minLon],
  ];
}

function parseIndonesianOsmAddress(data: { display_name?: string; address?: Record<string, string> }) {
  const addr = data.address || {};
  const road =
    addr.road || addr.pedestrian || addr.footway || addr.path || addr.street || addr.residential || '';
  let subdistrict =
    addr.village || addr.quarter || addr.neighbourhood || addr.hamlet || addr.suburb_part || '';
  let district = '';
  let city = '';

  if (!subdistrict && addr.suburb && addr.city_district && addr.suburb !== addr.city_district) {
    subdistrict = addr.suburb;
    district = addr.city_district;
  } else {
    district = addr.city_district || addr.suburb || addr.district || addr.subdistrict || addr.municipality || '';
  }

  const rawTown = addr.town || '';
  const rawCity = addr.city || '';
  const rawCounty = addr.county || addr.regency || addr.state_district || '';

  if (!district && rawTown && rawCounty) {
    district = rawTown;
    city = rawCity || rawCounty;
  } else {
    city = rawCity || rawTown || rawCounty || addr.municipality || '';
  }

  const province = addr.state || '';
  const displayName = data.display_name || '';
  return { road, subdistrict, district, city, province, displayName };
}

interface DetectedZoneInfo {
  zone_id: number;
  zone_name: string;
  risk_level: string;
  coordinates: [number, number][];
  created_at: string;
}

async function detectZoneSpatial(
  lat: number,
  lon: number
): Promise<{ zone: DetectedZoneInfo | null; matchedBy: 'CONTAINS' | 'NEAREST' | 'NONE' }> {
  const [zoneRows] = await pool.execute<RowDataPacket[]>(
    'SELECT zone_id, zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at FROM flood_zones ORDER BY zone_id ASC'
  );
  const zones: DetectedZoneInfo[] = zoneRows.map((z) => ({
    zone_id: Number(z.zone_id),
    zone_name: String(z.zone_name),
    risk_level: String(z.risk_level),
    coordinates: parseGeoJsonRing(z.boundary_geojson),
    created_at: String(z.created_at),
  }));

  if (!zones.length) return { zone: null, matchedBy: 'NONE' };

  const pointWkt = toPointWkt(lat, lon);
  try {
    const [contained] = await pool.execute<RowDataPacket[]>(
      "SELECT zone_id, zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at FROM flood_zones WHERE ST_Contains(boundary, ST_GeomFromText(?, 4326, 'axis-order=long-lat')) LIMIT 1",
      [pointWkt]
    );
    if (contained.length > 0) {
      const z = contained[0];
      return {
        matchedBy: 'CONTAINS',
        zone: {
          zone_id: Number(z.zone_id),
          zone_name: String(z.zone_name),
          risk_level: String(z.risk_level),
          coordinates: parseGeoJsonRing(z.boundary_geojson),
          created_at: String(z.created_at),
        },
      };
    }
  } catch {
    // Fallback cleanly to JS pointInRing below if legacy SRID differs
  }

  for (const z of zones) {
    if (z.coordinates.length >= 3 && pointInRing(lat, lon, z.coordinates)) {
      return { zone: z, matchedBy: 'CONTAINS' };
    }
  }

  let nearest: DetectedZoneInfo | null = null;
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
}

export async function health(_req: Request, res: Response): Promise<void> {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, databaseEngine: 'mysql' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Koneksi MySQL gagal.' });
  }
}

export function getCaptcha(_req: Request, res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.json(createCaptchaChallenge());
}

export async function builtinLogin(req: Request, res: Response): Promise<void> {
  try {
    const phone = normalizePhone(req.body?.phone_number);
    if (!BUILTIN_PHONES.includes(phone)) {
      res.status(403).json({ error: 'Login tanpa kata sandi hanya tersedia untuk akun bawaan website.' });
      return;
    }
    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT user_id, full_name, phone_number, role, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at FROM users WHERE phone_number = ? LIMIT 1',
      [phone]
    );
    if (!rows.length) {
      res.status(404).json({ error: 'Akun bawaan tidak ditemukan di basis data.' });
      return;
    }
    const user = rows[0] as { user_id: number; full_name: string; phone_number: string; role: UserRole; created_at: string };
    const token = signToken(user);
    res.json({ user, token });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Login akun bawaan gagal.' });
  }
}

export async function register(req: Request, res: Response): Promise<void> {
  try {
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const phone = normalizePhone(req.body?.phone_number);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const captchaToken = typeof req.body?.captchaToken === 'string' ? req.body.captchaToken : '';
    const captchaCode = typeof req.body?.captchaCode === 'string' ? req.body.captchaCode : '';

    if (!verifyCaptchaChallenge(captchaToken, captchaCode)) {
      res.status(400).json({ error: 'Kode CAPTCHA tidak cocok atau sudah kedaluwarsa. Silakan muat ulang CAPTCHA.' });
      return;
    }

    if (fullName.length < 2 || fullName.length > 100 || !/^[0-9+]{8,15}$/.test(phone) || password.length < 6) {
      res.status(400).json({ error: 'Nama (2-100), nomor telepon (8-15 digit), dan kata sandi (min 6) wajib valid.' });
      return;
    }

    const [existing] = await pool.execute<RowDataPacket[]>('SELECT user_id FROM users WHERE phone_number = ? LIMIT 1', [phone]);
    if (existing.length > 0) {
      res.status(409).json({ error: 'Nomor telepon sudah terdaftar.' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await pool.execute<ResultSetHeader>(
      'INSERT INTO users (full_name, phone_number, password_hash, role) VALUES (?, ?, ?, ?)',
      [fullName, phone, passwordHash, 'CITIZEN']
    );

    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT user_id, full_name, phone_number, role, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at FROM users WHERE user_id = ?',
      [result.insertId]
    );
    const user = rows[0] as { user_id: number; full_name: string; phone_number: string; role: UserRole; created_at: string };
    const token = signToken(user);
    res.status(201).json({ user, token });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Registrasi gagal.' });
  }
}

export async function login(req: Request, res: Response): Promise<void> {
  try {
    const phone = normalizePhone(req.body?.phone_number);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!phone || !password) {
      res.status(400).json({ error: 'Nomor telepon dan kata sandi wajib diisi.' });
      return;
    }

    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT user_id, full_name, phone_number, password_hash, role, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at FROM users WHERE phone_number = ? LIMIT 1',
      [phone]
    );
    if (!rows.length) {
      res.status(401).json({ error: 'Nomor telepon atau kata sandi salah.' });
      return;
    }

    const user = rows[0];
    if (!user.password_hash) {
      res.status(409).json({
        error: 'Akun awal belum memiliki kata sandi. Silakan lakukan aktivasi awal.',
        requiresActivation: true,
        accountPreview: { full_name: user.full_name, phone_number: user.phone_number, role: user.role },
      });
      return;
    }

    const valid = await bcrypt.compare(password, String(user.password_hash));
    if (!valid) {
      res.status(401).json({ error: 'Nomor telepon atau kata sandi salah.' });
      return;
    }

    const safeUser = {
      user_id: Number(user.user_id),
      full_name: String(user.full_name),
      phone_number: String(user.phone_number),
      role: user.role as UserRole,
      created_at: String(user.created_at),
    };
    const token = signToken(safeUser);
    res.json({ user: safeUser, token });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Login gagal.' });
  }
}

export async function claimAccount(req: Request, res: Response): Promise<void> {
  try {
    const phone = normalizePhone(req.body?.phone_number);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!phone || password.length < 6) {
      res.status(400).json({ error: 'Nomor telepon dan kata sandi baru minimal 6 karakter wajib diisi.' });
      return;
    }

    const hash = await bcrypt.hash(password, 10);
    const [result] = await pool.execute<ResultSetHeader>(
      'UPDATE users SET password_hash = ? WHERE phone_number = ? AND password_hash IS NULL',
      [hash, phone]
    );
    if (result.affectedRows === 0) {
      res.status(403).json({ error: 'Akun tidak ditemukan atau sudah diaktifkan sebelumnya.' });
      return;
    }

    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT user_id, full_name, phone_number, role, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at FROM users WHERE phone_number = ? LIMIT 1',
      [phone]
    );
    const user = rows[0] as { user_id: number; full_name: string; phone_number: string; role: UserRole; created_at: string };
    const token = signToken(user);
    res.json({ user, token });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Aktivasi akun gagal.' });
  }
}

export async function getUnclaimedAccounts(_req: Request, res: Response): Promise<void> {
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT full_name, phone_number, role FROM users WHERE password_hash IS NULL ORDER BY user_id ASC'
  );
  res.json({ accounts: rows });
}

export async function getBuiltinRoles(_req: Request, res: Response): Promise<void> {
  const [rows] = await pool.execute<RowDataPacket[]>(
    "SELECT user_id, full_name, phone_number, role, (password_hash IS NOT NULL) AS is_activated FROM users WHERE phone_number IN ('081388991122', '081298765432', '081234567890') OR role IN ('ADMIN', 'OFFICER') ORDER BY FIELD(role, 'ADMIN', 'OFFICER', 'CITIZEN'), user_id ASC LIMIT 6"
  );
  res.json({ accounts: rows.map((r) => ({ ...r, is_activated: Boolean(r.is_activated) })) });
}

export async function geocodeLocation(req: Request, res: Response): Promise<void> {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2 || q.length > 100) {
      res.status(400).json({ error: 'Kata kunci pencarian lokasi minimal 2 karakter.' });
      return;
    }
    const results: Array<{ display_name: string; lat: number; lon: number; source: 'database' | 'osm' }> = [];
    const like = `%${q}%`;

    const [zoneRows] = await pool.execute<RowDataPacket[]>(
      'SELECT zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson FROM flood_zones WHERE zone_name LIKE ? LIMIT 5',
      [like]
    );
    for (const z of zoneRows) {
      const ring = parseGeoJsonRing(z.boundary_geojson);
      if (ring.length > 0) {
        const avgLat = ring.reduce((s, p) => s + p[0], 0) / ring.length;
        const avgLon = ring.reduce((s, p) => s + p[1], 0) / ring.length;
        results.push({
          display_name: `${z.zone_name} (Zona Risiko ${z.risk_level})`,
          lat: Number(avgLat.toFixed(6)),
          lon: Number(avgLon.toFixed(6)),
          source: 'database',
        });
      }
    }

    try {
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('countrycodes', 'id');
      url.searchParams.set('limit', '5');
      url.searchParams.set('q', q);
      const osmRes = await fetch(url.toString(), {
        headers: { 'User-Agent': 'SafeRouteIndonesiaGIS/1.0', 'Accept-Language': 'id,en' },
      });
      if (osmRes.ok) {
        const osmJson = (await osmRes.json()) as Array<{ display_name?: string; lat?: string; lon?: string }>;
        for (const item of osmJson) {
          const lat = Number(item.lat);
          const lon = Number(item.lon);
          if (item.display_name && Number.isFinite(lat) && Number.isFinite(lon)) {
            results.push({
              display_name: item.display_name,
              lat: Number(lat.toFixed(6)),
              lon: Number(lon.toFixed(6)),
              source: 'osm',
            });
          }
        }
      }
    } catch {
      // Fallback smoothly to DB results
    }

    res.json({ results: results.slice(0, 8) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mencari lokasi.' });
  }
}

export async function reverseGeocode(req: Request, res: Response): Promise<void> {
  try {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!isValidLatLon(lat, lon)) {
      res.status(400).json({ error: 'Koordinat lintang/bujur tidak valid.' });
      return;
    }

    let detected: { zone: DetectedZoneInfo | null; matchedBy: 'CONTAINS' | 'NEAREST' | 'NONE' };
    try {
      detected = await detectZoneSpatial(lat, lon);
    } catch (err) {
      if (isMissingSchemaError(err)) {
        await ensureMysqlSchema();
        detected = await detectZoneSpatial(lat, lon);
      } else {
        throw err;
      }
    }

    let road = '';
    let subdistrict = '';
    let district = '';
    let city = '';
    let province = '';
    let displayName = '';

    try {
      const url = new URL('https://nominatim.openstreetmap.org/reverse');
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('lat', String(lat));
      url.searchParams.set('lon', String(lon));
      url.searchParams.set('zoom', '18');
      url.searchParams.set('addressdetails', '1');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      const osmRes = await fetch(url.toString(), {
        signal: controller.signal,
        headers: { 'User-Agent': 'SafeRouteIndonesiaGIS/1.0', 'Accept-Language': 'id,en' },
      });
      clearTimeout(timeout);
      if (osmRes.ok) {
        const data = (await osmRes.json()) as { display_name?: string; address?: Record<string, string> };
        const parsedAddr = parseIndonesianOsmAddress(data);
        road = parsedAddr.road;
        subdistrict = parsedAddr.subdistrict;
        district = parsedAddr.district;
        city = parsedAddr.city;
        province = parsedAddr.province;
        displayName = parsedAddr.displayName;
      }
    } catch {
      // fallback gracefully
    }

    const uniqueParts: string[] = [];
    for (const part of [road, subdistrict, district, city]) {
      const clean = part.trim();
      if (clean && !uniqueParts.some((p) => p.toLowerCase() === clean.toLowerCase())) {
        uniqueParts.push(clean);
      }
    }
    if (uniqueParts.length <= 1 && province.trim()) {
      const cleanProv = province.trim();
      if (!uniqueParts.some((p) => p.toLowerCase() === cleanProv.toLowerCase())) {
        uniqueParts.push(cleanProv);
      }
    }

    const areaName =
      uniqueParts.length > 0
        ? uniqueParts.join(', ')
        : displayName
        ? displayName.split(',').slice(0, 4).map((s) => s.trim()).join(', ')
        : detected.matchedBy === 'CONTAINS' && detected.zone
        ? detected.zone.zone_name
        : `Titik (${lat.toFixed(4)}, ${lon.toFixed(4)})`;

    res.json({
      area_name: areaName,
      address_parts: { road, subdistrict, district, city, province, display_name: displayName || areaName },
      zone: detected.zone,
      matchedBy: detected.matchedBy,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mendeteksi nama daerah.' });
  }
}

function isMissingSchemaError(err: unknown): boolean {
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const msg = err instanceof Error ? err.message : '';
  return (
    code === 'ER_NO_SUCH_TABLE' ||
    code === 'ER_BAD_DB_ERROR' ||
    code === 'ER_BAD_FIELD_ERROR' ||
    code === 'ER_NO_REFERENCED_ROW_2' ||
    msg.includes("doesn't exist") ||
    msg.includes('Unknown database') ||
    msg.includes('Unknown column') ||
    msg.includes('foreign key constraint fails') ||
    msg.includes('region_zones')
  );
}

async function queryOverviewPayload() {
  const [zoneRows] = await pool.execute<RowDataPacket[]>(
    'SELECT zone_id, zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at FROM flood_zones ORDER BY zone_id ASC'
  );
  const [stationRows] = await pool.execute<RowDataPacket[]>(
    `SELECT ws.station_id, ws.zone_id, fz.zone_name, ws.station_name, ws.water_level_cm, ws.status,
            ST_AsGeoJSON(ws.location) AS loc_geojson, DATE_FORMAT(ws.updated_at, "%Y-%m-%d %H:%i:%s") AS updated_at
     FROM water_stations ws LEFT JOIN flood_zones fz ON fz.zone_id = ws.zone_id ORDER BY ws.station_id ASC`
  );
  const [shelterRows] = await pool.execute<RowDataPacket[]>(
    `SELECT es.shelter_id, es.zone_id, fz.zone_name, es.shelter_name, es.capacity, es.status,
            ST_AsGeoJSON(es.location) AS loc_geojson
     FROM evacuation_shelters es LEFT JOIN flood_zones fz ON fz.zone_id = es.zone_id ORDER BY es.shelter_id ASC`
  );
  const [reportRows] = await pool.execute<RowDataPacket[]>(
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

  const zones = zoneRows.map((r) => ({
    zone_id: Number(r.zone_id),
    zone_name: String(r.zone_name),
    risk_level: r.risk_level,
    coordinates: parseGeoJsonRing(r.boundary_geojson),
    created_at: String(r.created_at),
  }));
  const stations = stationRows.map((r) => ({
    ...r,
    ...parseGeoJsonPoint(r.loc_geojson),
  }));
  const shelters = shelterRows.map((r) => ({
    ...r,
    ...parseGeoJsonPoint(r.loc_geojson),
  }));
  const reports = reportRows.map((r) => ({
    ...r,
    ...parseGeoJsonPoint(r.loc_geojson),
  }));

  const stats = {
    totalZones: zones.length,
    highOrCriticalZones: zones.filter((z) => z.risk_level === 'HIGH' || z.risk_level === 'CRITICAL').length,
    totalStations: stations.length,
    alertOrDangerStations: stations.filter((s: any) => s.status === 'ALERT' || s.status === 'DANGER').length,
    totalReports: reports.length,
    pendingReports: reports.filter((r: any) => r.status === 'PENDING').length,
    totalShelters: shelters.length,
    openShelters: shelters.filter((s: any) => s.status === 'OPEN').length,
    openCapacity: shelters.filter((s: any) => s.status === 'OPEN').reduce((acc: number, s: any) => acc + Number(s.capacity), 0),
  };

  return { stats, zones, stations, shelters, reports, databaseEngine: 'mysql' as const };
}

export async function getOverview(_req: Request, res: Response): Promise<void> {
  try {
    const payload = await queryOverviewPayload();
    res.json(payload);
  } catch (err) {
    if (isMissingSchemaError(err)) {
      try {
        await ensureMysqlSchema();
        const recovered = await queryOverviewPayload();
        res.json(recovered);
        return;
      } catch (retryErr) {
        res.status(500).json({ error: retryErr instanceof Error ? retryErr.message : 'Gagal menyiapkan skema MySQL.' });
        return;
      }
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memuat overview GIS.' });
  }
}

export async function detectZone(req: Request, res: Response): Promise<void> {
  try {
    const lat = Number(req.body?.lat);
    const lon = Number(req.body?.lon);
    if (!isValidLatLon(lat, lon)) {
      res.status(400).json({ error: 'Koordinat tidak valid.' });
      return;
    }

    let result: { zone: DetectedZoneInfo | null; matchedBy: 'CONTAINS' | 'NEAREST' | 'NONE' };
    try {
      result = await detectZoneSpatial(lat, lon);
    } catch (err) {
      if (isMissingSchemaError(err)) {
        await ensureMysqlSchema();
        result = await detectZoneSpatial(lat, lon);
      } else {
        throw err;
      }
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mendeteksi zona spasial.' });
  }
}

export async function createZone(req: Request, res: Response): Promise<void> {
  try {
    const zoneName = typeof req.body?.zone_name === 'string' ? req.body.zone_name.trim() : '';
    const riskLevel = req.body?.risk_level;
    const coords = validatePolygon(req.body?.coordinates);
    if (zoneName.length < 3 || zoneName.length > 100 || !VALID_RISKS.includes(riskLevel) || !coords) {
      res.status(400).json({ error: 'Nama zona, level risiko, dan minimal 3 koordinat poligon wajib valid.' });
      return;
    }
    const wkt = toPolygonWkt(coords);
    const [result] = await pool.execute<ResultSetHeader>(
      "INSERT INTO flood_zones (zone_name, risk_level, boundary) VALUES (?, ?, ST_GeomFromText(?, 4326, 'axis-order=long-lat'))",
      [zoneName, riskLevel, wkt]
    );
    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT zone_id, zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at FROM flood_zones WHERE zone_id = ? LIMIT 1',
      [result.insertId]
    );
    const z = rows[0];
    res.status(201).json({
      zone: {
        zone_id: Number(z.zone_id),
        zone_name: String(z.zone_name),
        risk_level: z.risk_level,
        coordinates: parseGeoJsonRing(z.boundary_geojson),
        created_at: String(z.created_at),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal menambahkan zona banjir.' });
  }
}

export async function updateZone(req: Request, res: Response): Promise<void> {
  try {
    const zoneId = Number(req.params.id);
    const zoneName = typeof req.body?.zone_name === 'string' ? req.body.zone_name.trim() : '';
    const riskLevel = req.body?.risk_level;
    const coords = validatePolygon(req.body?.coordinates);
    if (!Number.isInteger(zoneId) || zoneName.length < 3 || zoneName.length > 100 || !VALID_RISKS.includes(riskLevel) || !coords) {
      res.status(400).json({ error: 'Data zona tidak valid.' });
      return;
    }
    const wkt = toPolygonWkt(coords);
    const [result] = await pool.execute<ResultSetHeader>(
      "UPDATE flood_zones SET zone_name = ?, risk_level = ?, boundary = ST_GeomFromText(?, 4326, 'axis-order=long-lat') WHERE zone_id = ?",
      [zoneName, riskLevel, wkt, zoneId]
    );
    if (result.affectedRows === 0) {
      res.status(404).json({ error: 'Zona banjir tidak ditemukan.' });
      return;
    }
    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT zone_id, zone_name, risk_level, ST_AsGeoJSON(boundary) AS boundary_geojson, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at FROM flood_zones WHERE zone_id = ? LIMIT 1',
      [zoneId]
    );
    const z = rows[0];
    res.json({
      zone: {
        zone_id: Number(z.zone_id),
        zone_name: String(z.zone_name),
        risk_level: z.risk_level,
        coordinates: parseGeoJsonRing(z.boundary_geojson),
        created_at: String(z.created_at),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memperbarui zona banjir.' });
  }
}

export async function deleteZone(req: Request, res: Response): Promise<void> {
  await pool.execute('DELETE FROM flood_zones WHERE zone_id = ?', [Number(req.params.id)]);
  res.json({ deleted: true });
}

export async function createStation(req: Request, res: Response): Promise<void> {
  try {
    const zoneId = Number(req.body?.zone_id);
    const stationName = typeof req.body?.station_name === 'string' ? req.body.station_name.trim() : '';
    const waterLevel = Number(req.body?.water_level_cm);
    const status = req.body?.status;
    const lat = Number(req.body?.lat);
    const lon = Number(req.body?.lon);
    if (!Number.isInteger(zoneId) || stationName.length < 3 || waterLevel < 0 || !VALID_STATION_STATUS.includes(status) || !isValidLatLon(lat, lon)) {
      res.status(400).json({ error: 'Data pos pantau tidak valid.' });
      return;
    }
    const [result] = await pool.execute<ResultSetHeader>(
      "INSERT INTO water_stations (zone_id, station_name, water_level_cm, status, location) VALUES (?, ?, ?, ?, ST_GeomFromText(?, 4326, 'axis-order=long-lat'))",
      [zoneId, stationName, Math.round(waterLevel), status, toPointWkt(lat, lon)]
    );
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT ws.station_id, ws.zone_id, fz.zone_name, ws.station_name, ws.water_level_cm, ws.status,
              ST_AsGeoJSON(ws.location) AS loc_geojson, DATE_FORMAT(ws.updated_at, "%Y-%m-%d %H:%i:%s") AS updated_at
       FROM water_stations ws LEFT JOIN flood_zones fz ON fz.zone_id = ws.zone_id WHERE ws.station_id = ? LIMIT 1`,
      [result.insertId]
    );
    const r = rows[0];
    res.status(201).json({ station: { ...r, ...parseGeoJsonPoint(r.loc_geojson) } });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal menambah pos pantau air.' });
  }
}

export async function updateStation(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const stationId = Number(req.params.id);
    const waterLevel = Number(req.body?.water_level_cm);
    const status = req.body?.status;
    if (!Number.isInteger(stationId) || waterLevel < 0 || !VALID_STATION_STATUS.includes(status)) {
      res.status(400).json({ error: 'Ketinggian air dan status tidak valid.' });
      return;
    }
    await pool.execute(
      'UPDATE water_stations SET water_level_cm = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE station_id = ?',
      [Math.round(waterLevel), status, stationId]
    );
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT ws.station_id, ws.zone_id, fz.zone_name, ws.station_name, ws.water_level_cm, ws.status,
              ST_AsGeoJSON(ws.location) AS loc_geojson, DATE_FORMAT(ws.updated_at, "%Y-%m-%d %H:%i:%s") AS updated_at
       FROM water_stations ws LEFT JOIN flood_zones fz ON fz.zone_id = ws.zone_id WHERE ws.station_id = ? LIMIT 1`,
      [stationId]
    );
    if (!rows.length) {
      res.status(404).json({ error: 'Pos pantau tidak ditemukan.' });
      return;
    }
    const r = rows[0];
    res.json({ station: { ...r, ...parseGeoJsonPoint(r.loc_geojson) } });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memperbarui pos pantau.' });
  }
}

export async function deleteStation(req: Request, res: Response): Promise<void> {
  await pool.execute('DELETE FROM water_stations WHERE station_id = ?', [Number(req.params.id)]);
  res.json({ deleted: true });
}

export async function createShelter(req: Request, res: Response): Promise<void> {
  try {
    const zoneId = req.body?.zone_id ? Number(req.body.zone_id) : null;
    const shelterName = typeof req.body?.shelter_name === 'string' ? req.body.shelter_name.trim() : '';
    const capacity = Number(req.body?.capacity);
    const status = req.body?.status;
    const lat = Number(req.body?.lat);
    const lon = Number(req.body?.lon);
    if (shelterName.length < 3 || capacity <= 0 || !VALID_SHELTER_STATUS.includes(status) || !isValidLatLon(lat, lon)) {
      res.status(400).json({ error: 'Data tempat evakuasi tidak valid.' });
      return;
    }
    const [result] = await pool.execute<ResultSetHeader>(
      "INSERT INTO evacuation_shelters (zone_id, shelter_name, capacity, status, location) VALUES (?, ?, ?, ?, ST_GeomFromText(?, 4326, 'axis-order=long-lat'))",
      [zoneId, shelterName, Math.round(capacity), status, toPointWkt(lat, lon)]
    );
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT es.shelter_id, es.zone_id, fz.zone_name, es.shelter_name, es.capacity, es.status,
              ST_AsGeoJSON(es.location) AS loc_geojson
       FROM evacuation_shelters es LEFT JOIN flood_zones fz ON fz.zone_id = es.zone_id WHERE es.shelter_id = ? LIMIT 1`,
      [result.insertId]
    );
    const r = rows[0];
    res.status(201).json({ shelter: { ...r, ...parseGeoJsonPoint(r.loc_geojson) } });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal menambah tempat evakuasi.' });
  }
}

export async function updateShelter(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const shelterId = Number(req.params.id);
    const status = req.body?.status;
    if (!Number.isInteger(shelterId) || !VALID_SHELTER_STATUS.includes(status)) {
      res.status(400).json({ error: 'Status tempat evakuasi tidak valid.' });
      return;
    }
    if (req.user?.role === 'ADMIN' && req.body?.capacity) {
      await pool.execute('UPDATE evacuation_shelters SET status = ?, capacity = ? WHERE shelter_id = ?', [
        status,
        Number(req.body.capacity),
        shelterId,
      ]);
    } else {
      await pool.execute('UPDATE evacuation_shelters SET status = ? WHERE shelter_id = ?', [status, shelterId]);
    }
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT es.shelter_id, es.zone_id, fz.zone_name, es.shelter_name, es.capacity, es.status,
              ST_AsGeoJSON(es.location) AS loc_geojson
       FROM evacuation_shelters es LEFT JOIN flood_zones fz ON fz.zone_id = es.zone_id WHERE es.shelter_id = ? LIMIT 1`,
      [shelterId]
    );
    if (!rows.length) {
      res.status(404).json({ error: 'Tempat evakuasi tidak ditemukan.' });
      return;
    }
    const r = rows[0];
    res.json({ shelter: { ...r, ...parseGeoJsonPoint(r.loc_geojson) } });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memperbarui tempat evakuasi.' });
  }
}

export async function deleteShelter(req: Request, res: Response): Promise<void> {
  await pool.execute('DELETE FROM evacuation_shelters WHERE shelter_id = ?', [Number(req.params.id)]);
  res.json({ deleted: true });
}

export async function createReport(req: AuthenticatedRequest, res: Response): Promise<void> {
  const executeInsert = async () => {
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const areaName = typeof req.body?.area_name === 'string' ? req.body.area_name.trim().slice(0, 150) : null;
    const waterDepth = Number(req.body?.water_depth_cm);
    const lat = Number(req.body?.lat);
    const lon = Number(req.body?.lon);
    let zoneId = req.body?.zone_id ? Number(req.body.zone_id) : 0;

    if (description.length < 5 || !Number.isFinite(waterDepth) || waterDepth < 0 || !isValidLatLon(lat, lon)) {
      res.status(400).json({ error: 'Deskripsi, ketinggian genangan, dan koordinat wajib valid.' });
      return;
    }

    if (Number.isInteger(zoneId) && zoneId > 0) {
      const [existsRows] = await pool.execute<RowDataPacket[]>(
        'SELECT zone_id FROM flood_zones WHERE zone_id = ? LIMIT 1',
        [zoneId]
      );
      if (!existsRows.length) {
        zoneId = 0;
      }
    }

    if (!Number.isInteger(zoneId) || zoneId <= 0) {
      const detected = await detectZoneSpatial(lat, lon);
      if (detected.zone) {
        zoneId = detected.zone.zone_id;
      } else {
        const autoZoneName = buildAutoZoneName(areaName, lat, lon);
        const autoRisk = inferRiskLevelFromDepth(waterDepth);
        const autoPolyWkt = toPolygonWkt(buildBoundingPolygon(lat, lon));
        const [zoneInsert] = await pool.execute<ResultSetHeader>(
          "INSERT INTO flood_zones (zone_name, risk_level, boundary) VALUES (?, ?, ST_GeomFromText(?, 4326, 'axis-order=long-lat'))",
          [autoZoneName, autoRisk, autoPolyWkt]
        );
        zoneId = zoneInsert.insertId;
      }
    }

    const pointWkt = toPointWkt(lat, lon);
    const [result] = await pool.execute<ResultSetHeader>(
      "INSERT INTO incident_reports (user_id, zone_id, area_name, description, water_depth_cm, status, location) VALUES (?, ?, ?, ?, ?, 'PENDING', ST_GeomFromText(?, 4326, 'axis-order=long-lat'))",
      [req.user!.user_id, zoneId, areaName, description, Math.round(waterDepth), pointWkt]
    );
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT ir.report_id, ir.user_id, u.full_name AS reporter_name, u.phone_number AS reporter_phone,
              ir.zone_id, fz.zone_name, ir.area_name, ir.description, ir.water_depth_cm, ir.status, ir.verified_by,
              v.full_name AS verifier_name, ST_AsGeoJSON(ir.location) AS loc_geojson,
              DATE_FORMAT(ir.reported_at, "%Y-%m-%d %H:%i:%s") AS reported_at
       FROM incident_reports ir
       JOIN users u ON u.user_id = ir.user_id
       JOIN flood_zones fz ON fz.zone_id = ir.zone_id
       LEFT JOIN users v ON v.user_id = ir.verified_by
       WHERE ir.report_id = ? LIMIT 1`,
      [result.insertId]
    );
    const r = rows[0];
    res.status(201).json({ report: { ...r, ...parseGeoJsonPoint(r.loc_geojson) } });
  };

  try {
    await executeInsert();
  } catch (err) {
    if (isMissingSchemaError(err)) {
      try {
        await ensureMysqlSchema();
        await executeInsert();
        return;
      } catch (retryErr) {
        res.status(500).json({ error: retryErr instanceof Error ? retryErr.message : 'Gagal mengirim laporan banjir.' });
        return;
      }
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mengirim laporan banjir.' });
  }
}

export async function updateReportStatus(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const reportId = Number(req.params.id);
    const status = req.body?.status;
    if (!Number.isInteger(reportId) || !VALID_REPORT_STATUS.includes(status)) {
      res.status(400).json({ error: 'Status verifikasi laporan tidak valid.' });
      return;
    }
    if (req.body?.water_depth_cm !== undefined) {
      await pool.execute(
        'UPDATE incident_reports SET status = ?, verified_by = ?, water_depth_cm = ? WHERE report_id = ?',
        [status, req.user!.user_id, Math.round(Number(req.body.water_depth_cm)), reportId]
      );
    } else {
      await pool.execute('UPDATE incident_reports SET status = ?, verified_by = ? WHERE report_id = ?', [
        status,
        req.user!.user_id,
        reportId,
      ]);
    }
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT ir.report_id, ir.user_id, u.full_name AS reporter_name, u.phone_number AS reporter_phone,
              ir.zone_id, fz.zone_name, ir.area_name, ir.description, ir.water_depth_cm, ir.status, ir.verified_by,
              v.full_name AS verifier_name, ST_AsGeoJSON(ir.location) AS loc_geojson,
              DATE_FORMAT(ir.reported_at, "%Y-%m-%d %H:%i:%s") AS reported_at
       FROM incident_reports ir
       JOIN users u ON u.user_id = ir.user_id
       JOIN flood_zones fz ON fz.zone_id = ir.zone_id
       LEFT JOIN users v ON v.user_id = ir.verified_by
       WHERE ir.report_id = ? LIMIT 1`,
      [reportId]
    );
    if (!rows.length) {
      res.status(404).json({ error: 'Laporan tidak ditemukan.' });
      return;
    }
    const r = rows[0];
    res.json({ report: { ...r, ...parseGeoJsonPoint(r.loc_geojson) } });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memperbarui status laporan.' });
  }
}

export async function deleteReport(req: AuthenticatedRequest, res: Response): Promise<void> {
  const reportId = Number(req.params.id);
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT user_id, status FROM incident_reports WHERE report_id = ? LIMIT 1',
    [reportId]
  );
  if (!rows.length) {
    res.status(404).json({ error: 'Laporan tidak ditemukan.' });
    return;
  }
  const target = rows[0];
  if (req.user!.role !== 'ADMIN' && (Number(target.user_id) !== req.user!.user_id || target.status !== 'PENDING')) {
    res.status(403).json({ error: 'Tidak diizinkan menghapus laporan ini.' });
    return;
  }
  await pool.execute('DELETE FROM incident_reports WHERE report_id = ?', [reportId]);
  res.json({ deleted: true });
}

export async function listUsers(_req: Request, res: Response): Promise<void> {
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT user_id, full_name, phone_number, role, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at, (password_hash IS NOT NULL) AS has_password FROM users ORDER BY user_id ASC'
  );
  res.json({ users: rows.map((r) => ({ ...r, has_password: Boolean(r.has_password) })) });
}

export async function updateUserRole(req: AuthenticatedRequest, res: Response): Promise<void> {
  const userId = Number(req.params.id);
  const role = req.body?.role as UserRole;
  if (!Number.isInteger(userId) || !VALID_ROLES.includes(role)) {
    res.status(400).json({ error: 'ID pengguna atau role tidak valid.' });
    return;
  }
  if (userId === req.user!.user_id && role !== 'ADMIN') {
    res.status(400).json({ error: 'Admin tidak dapat menurunkan perannya sendiri.' });
    return;
  }
  await pool.execute('UPDATE users SET role = ? WHERE user_id = ?', [role, userId]);
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT user_id, full_name, phone_number, role, DATE_FORMAT(created_at, "%Y-%m-%d %H:%i:%s") AS created_at, (password_hash IS NOT NULL) AS has_password FROM users WHERE user_id = ? LIMIT 1',
    [userId]
  );
  if (!rows.length) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }
  const r = rows[0];
  res.json({ user: { ...r, has_password: Boolean(r.has_password) } });
}

export async function deleteUser(req: AuthenticatedRequest, res: Response): Promise<void> {
  const userId = Number(req.params.id);
  if (userId === req.user!.user_id) {
    res.status(400).json({ error: 'Tidak dapat menghapus akun sendiri.' });
    return;
  }
  await pool.execute('DELETE FROM users WHERE user_id = ?', [userId]);
  res.json({ deleted: true });
}
