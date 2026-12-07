import bcrypt from 'bcryptjs';
import { Router, type Response } from 'express';
import { dbRepo, getActiveDriver } from '../db.ts';
import {
  createCaptchaChallenge,
  requireAuth,
  requireRole,
  signToken,
  verifyCaptchaChallenge,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import type { ReportStatus, RiskLevel, ShelterStatus, StationStatus, UserRole } from '../types.ts';

const BUILTIN_PHONES = ['081388991122', '081298765432', '081234567890'];
const VALID_ROLES: UserRole[] = ['CITIZEN', 'OFFICER', 'ADMIN'];
const VALID_RISKS: RiskLevel[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const VALID_STATION_STATUS: StationStatus[] = ['NORMAL', 'ALERT', 'DANGER'];
const VALID_SHELTER_STATUS: ShelterStatus[] = ['OPEN', 'FULL', 'CLOSED'];
const VALID_REPORT_STATUS: ReportStatus[] = ['PENDING', 'VERIFIED', 'IN_PROGRESS', 'RESOLVED'];

function normalizePhone(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\s-]/g, '').trim();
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

function validatePolygonCoords(raw: unknown): [number, number][] | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const parsed: [number, number][] = [];
  for (const pt of raw) {
    if (!Array.isArray(pt) || pt.length < 2) return null;
    const lat = Number(pt[0]);
    const lon = Number(pt[1]);
    if (!isValidLatLon(lat, lon)) return null;
    parsed.push([lat, lon]);
  }
  return parsed;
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

function inferRiskLevelFromDepth(depthCm: number): RiskLevel {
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

export function createApiRouter(): Router {
  const router = Router();

  // Health & Database Engine Info
  router.get('/health', (_req, res: Response) => {
    res.json({ ok: true, databaseEngine: getActiveDriver() });
  });

  // ============================================================================
  // AUTHENTICATION ROUTES
  // ============================================================================
  router.get('/auth/captcha', (_req, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(createCaptchaChallenge());
  });

  router.post('/auth/register', async (req, res: Response) => {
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

      if (fullName.length < 2 || fullName.length > 100) {
        res.status(400).json({ error: 'Nama lengkap harus antara 2 hingga 100 karakter.' });
        return;
      }
      if (!/^[0-9+]{8,15}$/.test(phone)) {
        res.status(400).json({ error: 'Nomor telepon harus terdiri dari 8 hingga 15 digit angka.' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'Kata sandi minimal 6 karakter.' });
        return;
      }

      const existing = await dbRepo.findUserByPhone(phone);
      if (existing) {
        res.status(409).json({ error: 'Nomor telepon sudah terdaftar.' });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const user = await dbRepo.createUser(fullName, phone, passwordHash, 'CITIZEN');
      const token = signToken({
        user_id: user.user_id,
        full_name: user.full_name,
        phone_number: user.phone_number,
        role: user.role,
      });

      res.status(201).json({ user, token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mendaftarkan pengguna.' });
    }
  });

  // One-click passwordless login strictly for built-in Admin, Officer & Citizen accounts
  router.post('/auth/builtin-login', async (req, res: Response) => {
    try {
      const phone = normalizePhone(req.body?.phone_number);
      if (!BUILTIN_PHONES.includes(phone)) {
        res.status(403).json({ error: 'Login tanpa kata sandi hanya tersedia untuk akun bawaan website.' });
        return;
      }

      const user = await dbRepo.findUserByPhone(phone);
      if (!user) {
        res.status(404).json({ error: 'Akun bawaan tidak ditemukan di basis data.' });
        return;
      }

      const safeUser = {
        user_id: user.user_id,
        full_name: user.full_name,
        phone_number: user.phone_number,
        role: user.role,
        created_at: user.created_at,
      };
      const token = signToken({
        user_id: user.user_id,
        full_name: user.full_name,
        phone_number: user.phone_number,
        role: user.role,
      });

      res.json({ user: safeUser, token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memproses login akun bawaan.' });
    }
  });

  router.post('/auth/login', async (req, res: Response) => {
    try {
      const phone = normalizePhone(req.body?.phone_number);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!phone || !password) {
        res.status(400).json({ error: 'Nomor telepon dan kata sandi wajib diisi.' });
        return;
      }

      const user = await dbRepo.findUserByPhone(phone);
      if (!user) {
        res.status(401).json({ error: 'Nomor telepon atau kata sandi tidak valid.' });
        return;
      }

      if (!user.password_hash) {
        res.status(409).json({
          error: 'Akun awal ini belum memiliki kata sandi. Silakan buat kata sandi aktivasi.',
          requiresActivation: true,
          accountPreview: {
            full_name: user.full_name,
            phone_number: user.phone_number,
            role: user.role,
          },
        });
        return;
      }

      const match = await bcrypt.compare(password, user.password_hash);
      if (!match) {
        res.status(401).json({ error: 'Nomor telepon atau kata sandi tidak valid.' });
        return;
      }

      const safeUser = {
        user_id: user.user_id,
        full_name: user.full_name,
        phone_number: user.phone_number,
        role: user.role,
        created_at: user.created_at,
      };
      const token = signToken({
        user_id: user.user_id,
        full_name: user.full_name,
        phone_number: user.phone_number,
        role: user.role,
      });

      res.json({ user: safeUser, token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memproses login.' });
    }
  });

  // One-time activation for seeded proposal accounts that had NULL password_hash in SQL dump
  router.post('/auth/claim-account', async (req, res: Response) => {
    try {
      const phone = normalizePhone(req.body?.phone_number);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!phone || password.length < 6) {
        res.status(400).json({ error: 'Nomor telepon dan kata sandi baru (minimal 6 karakter) wajib diisi.' });
        return;
      }

      const user = await dbRepo.findUserByPhone(phone);
      if (!user) {
        res.status(404).json({ error: 'Akun dengan nomor telepon tersebut tidak ditemukan.' });
        return;
      }
      if (user.password_hash) {
        res.status(403).json({ error: 'Akun ini sudah diaktifkan. Silakan login menggunakan kata sandi Anda.' });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const claimed = await dbRepo.claimAccountPassword(phone, passwordHash);
      if (!claimed) {
        res.status(409).json({ error: 'Aktivasi akun gagal atau akun sudah aktif sebelumnya.' });
        return;
      }

      const safeUser = {
        user_id: user.user_id,
        full_name: user.full_name,
        phone_number: user.phone_number,
        role: user.role,
        created_at: user.created_at,
      };
      const token = signToken({
        user_id: user.user_id,
        full_name: user.full_name,
        phone_number: user.phone_number,
        role: user.role,
      });

      res.json({ user: safeUser, token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mengaktifkan akun.' });
    }
  });

  // Public directory of built-in proposal accounts (phone, name, role, activation state — never passwords)
  router.get('/auth/unclaimed-accounts', async (_req, res: Response) => {
    try {
      const users = await dbRepo.listUsers();
      const unclaimed = users
        .filter((u) => !u.has_password)
        .map((u) => ({ full_name: u.full_name, phone_number: u.phone_number, role: u.role }));
      res.json({ accounts: unclaimed });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memuat daftar aktivasi.' });
    }
  });

  router.get('/auth/builtin-roles', async (_req, res: Response) => {
    try {
      const users = await dbRepo.listUsers();
      const accounts = BUILTIN_PHONES.map((phone) => users.find((u) => u.phone_number === phone))
        .filter((u): u is NonNullable<typeof u> => Boolean(u))
        .map((u) => ({
          user_id: u.user_id,
          full_name: u.full_name,
          phone_number: u.phone_number,
          role: u.role,
          is_activated: Boolean(u.has_password),
        }));
      res.json({ accounts });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memuat akun bawaan.' });
    }
  });

  router.get('/auth/me', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = await dbRepo.findUserById(req.user!.user_id);
    if (!user) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }
    res.json({ user });
  });

  // ============================================================================
  // GIS OVERVIEW, GEOCODING & SPATIAL DETECTION
  // ============================================================================
  router.get('/gis/geocode', async (req, res: Response) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      if (q.length < 2 || q.length > 100) {
        res.status(400).json({ error: 'Kata kunci pencarian lokasi minimal 2 karakter.' });
        return;
      }

      const results: Array<{ display_name: string; lat: number; lon: number; source: 'database' | 'osm' }> = [];
      const lower = q.toLowerCase();

      // 1. Match local database zones, stations, and shelters first
      const [zones, stations, shelters] = await Promise.all([
        dbRepo.listZones(),
        dbRepo.listStations(),
        dbRepo.listShelters(),
      ]);

      for (const z of zones) {
        if (z.zone_name.toLowerCase().includes(lower) && z.coordinates.length > 0) {
          const avgLat = z.coordinates.reduce((s, p) => s + p[0], 0) / z.coordinates.length;
          const avgLon = z.coordinates.reduce((s, p) => s + p[1], 0) / z.coordinates.length;
          results.push({
            display_name: `${z.zone_name} (Zona Risiko ${z.risk_level})`,
            lat: Number(avgLat.toFixed(6)),
            lon: Number(avgLon.toFixed(6)),
            source: 'database',
          });
        }
      }
      for (const st of stations) {
        if (st.station_name.toLowerCase().includes(lower)) {
          results.push({
            display_name: st.station_name,
            lat: st.lat,
            lon: st.lon,
            source: 'database',
          });
        }
      }
      for (const sh of shelters) {
        if (sh.shelter_name.toLowerCase().includes(lower)) {
          results.push({
            display_name: sh.shelter_name,
            lat: sh.lat,
            lon: sh.lon,
            source: 'database',
          });
        }
      }

      // 2. Query official Nominatim OpenStreetMap endpoint (allowlisted HTTPS host only)
      try {
        const url = new URL('https://nominatim.openstreetmap.org/search');
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('countrycodes', 'id');
        url.searchParams.set('limit', '5');
        url.searchParams.set('q', q);

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000);
        const osmRes = await fetch(url.toString(), {
          signal: controller.signal,
          headers: {
            'User-Agent': 'SafeRouteIndonesiaGIS/1.0',
            'Accept-Language': 'id,en',
          },
        });
        clearTimeout(timeout);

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
        // Fallback smoothly to database results if external network is unavailable
      }

      res.json({ results: results.slice(0, 8) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mencari lokasi.' });
    }
  });
  router.get('/gis/overview', async (_req, res: Response) => {
    try {
      const [zones, stations, shelters, reports] = await Promise.all([
        dbRepo.listZones(),
        dbRepo.listStations(),
        dbRepo.listShelters(),
        dbRepo.listReports(),
      ]);

      const stats = {
        totalZones: zones.length,
        highOrCriticalZones: zones.filter((z) => z.risk_level === 'HIGH' || z.risk_level === 'CRITICAL').length,
        totalStations: stations.length,
        alertOrDangerStations: stations.filter((s) => s.status === 'ALERT' || s.status === 'DANGER').length,
        totalReports: reports.length,
        pendingReports: reports.filter((r) => r.status === 'PENDING').length,
        totalShelters: shelters.length,
        openShelters: shelters.filter((s) => s.status === 'OPEN').length,
        openCapacity: shelters.filter((s) => s.status === 'OPEN').reduce((sum, s) => sum + s.capacity, 0),
      };

      res.json({
        stats,
        zones,
        stations,
        shelters,
        reports,
        databaseEngine: getActiveDriver(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memuat data GIS.' });
    }
  });

  router.get('/gis/reverse-geocode', async (req, res: Response) => {
    try {
      const lat = Number(req.query.lat);
      const lon = Number(req.query.lon);
      if (!isValidLatLon(lat, lon)) {
        res.status(400).json({ error: 'Koordinat lintang/bujur tidak valid.' });
        return;
      }

      const detected = await dbRepo.detectZoneForPoint(lat, lon);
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
          headers: {
            'User-Agent': 'SafeRouteIndonesiaGIS/1.0',
            'Accept-Language': 'id,en',
          },
        });
        clearTimeout(timeout);

        if (osmRes.ok) {
          const data = (await osmRes.json()) as {
            display_name?: string;
            address?: Record<string, string>;
          };
          const parsedAddr = parseIndonesianOsmAddress(data);
          road = parsedAddr.road;
          subdistrict = parsedAddr.subdistrict;
          district = parsedAddr.district;
          city = parsedAddr.city;
          province = parsedAddr.province;
          displayName = parsedAddr.displayName;
        }
      } catch {
        // Graceful fallback to spatial zone & coordinates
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
        address_parts: {
          road,
          subdistrict,
          district,
          city,
          province,
          display_name: displayName || areaName,
        },
        zone: detected.zone,
        matchedBy: detected.matchedBy,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mendeteksi nama daerah.' });
    }
  });

  router.post('/gis/detect-zone', async (req, res: Response) => {
    try {
      const lat = Number(req.body?.lat);
      const lon = Number(req.body?.lon);
      if (!isValidLatLon(lat, lon)) {
        res.status(400).json({ error: 'Koordinat lintang/bujur tidak valid.' });
        return;
      }
      const result = await dbRepo.detectZoneForPoint(lat, lon);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mendeteksi zona spasial.' });
    }
  });

  // ============================================================================
  // FLOOD ZONES (POLYGON) — Admin CRUD
  // ============================================================================
  router.get('/zones', async (_req, res: Response) => {
    res.json({ zones: await dbRepo.listZones() });
  });

  router.post('/zones', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const zoneName = typeof req.body?.zone_name === 'string' ? req.body.zone_name.trim() : '';
      const riskLevel = req.body?.risk_level as RiskLevel;
      const coords = validatePolygonCoords(req.body?.coordinates);

      if (zoneName.length < 3 || zoneName.length > 100) {
        res.status(400).json({ error: 'Nama zona harus 3–100 karakter.' });
        return;
      }
      if (!VALID_RISKS.includes(riskLevel)) {
        res.status(400).json({ error: 'Kategori risiko tidak valid (LOW, MEDIUM, HIGH, CRITICAL).' });
        return;
      }
      if (!coords) {
        res.status(400).json({ error: 'Poligon zona minimal memiliki 3 titik koordinat valid.' });
        return;
      }

      const zone = await dbRepo.createZone(zoneName, riskLevel, coords);
      res.status(201).json({ zone });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal menambahkan zona banjir.' });
    }
  });

  router.put('/zones/:id', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const zoneId = Number(req.params.id);
      const zoneName = typeof req.body?.zone_name === 'string' ? req.body.zone_name.trim() : '';
      const riskLevel = req.body?.risk_level as RiskLevel;
      const coords = validatePolygonCoords(req.body?.coordinates);

      if (!Number.isInteger(zoneId) || zoneId <= 0) {
        res.status(400).json({ error: 'ID zona tidak valid.' });
        return;
      }
      if (zoneName.length < 3 || zoneName.length > 100 || !VALID_RISKS.includes(riskLevel) || !coords) {
        res.status(400).json({ error: 'Data pembaruan zona atau koordinat poligon tidak valid.' });
        return;
      }

      const zone = await dbRepo.updateZone(zoneId, zoneName, riskLevel, coords);
      if (!zone) {
        res.status(404).json({ error: 'Zona banjir tidak ditemukan.' });
        return;
      }
      res.json({ zone });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memperbarui zona banjir.' });
    }
  });

  router.delete('/zones/:id', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    const zoneId = Number(req.params.id);
    if (!Number.isInteger(zoneId) || zoneId <= 0) {
      res.status(400).json({ error: 'ID zona tidak valid.' });
      return;
    }
    const deleted = await dbRepo.deleteZone(zoneId);
    if (!deleted) {
      res.status(404).json({ error: 'Zona banjir tidak ditemukan.' });
      return;
    }
    res.json({ deleted: true });
  });

  // ============================================================================
  // WATER STATIONS (POINT) — Admin CRUD + Officer Status/Level Updates
  // ============================================================================
  router.get('/stations', async (_req, res: Response) => {
    res.json({ stations: await dbRepo.listStations() });
  });

  router.post('/stations', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const zoneId = Number(req.body?.zone_id);
      const stationName = typeof req.body?.station_name === 'string' ? req.body.station_name.trim() : '';
      const waterLevel = Number(req.body?.water_level_cm);
      const status = req.body?.status as StationStatus;
      const lat = Number(req.body?.lat);
      const lon = Number(req.body?.lon);

      if (!Number.isInteger(zoneId) || zoneId <= 0 || stationName.length < 3 || stationName.length > 100) {
        res.status(400).json({ error: 'Zona dan nama pos pantau wajib diisi dengan benar.' });
        return;
      }
      if (!Number.isFinite(waterLevel) || waterLevel < 0 || !VALID_STATION_STATUS.includes(status) || !isValidLatLon(lat, lon)) {
        res.status(400).json({ error: 'Ketinggian air (cm), status, atau koordinat lokasi tidak valid.' });
        return;
      }

      const station = await dbRepo.createStation(zoneId, stationName, Math.round(waterLevel), status, lat, lon);
      res.status(201).json({ station });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal menambah pos pantau air.' });
    }
  });

  router.put('/stations/:id', requireAuth, requireRole('OFFICER', 'ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const stationId = Number(req.params.id);
      const waterLevel = Number(req.body?.water_level_cm);
      const status = req.body?.status as StationStatus;

      if (!Number.isInteger(stationId) || stationId <= 0) {
        res.status(400).json({ error: 'ID pos pantau tidak valid.' });
        return;
      }
      if (!Number.isFinite(waterLevel) || waterLevel < 0 || !VALID_STATION_STATUS.includes(status)) {
        res.status(400).json({ error: 'Ketinggian air (cm) dan status (NORMAL/ALERT/DANGER) wajib valid.' });
        return;
      }

      const isAdmin = req.user!.role === 'ADMIN';
      const payload: {
        zone_id?: number;
        station_name?: string;
        water_level_cm: number;
        status: StationStatus;
        lat?: number;
        lon?: number;
      } = {
        water_level_cm: Math.round(waterLevel),
        status,
      };

      if (isAdmin) {
        if (req.body?.zone_id !== undefined) payload.zone_id = Number(req.body.zone_id);
        if (typeof req.body?.station_name === 'string' && req.body.station_name.trim().length >= 3) {
          payload.station_name = req.body.station_name.trim();
        }
        if (isValidLatLon(Number(req.body?.lat), Number(req.body?.lon))) {
          payload.lat = Number(req.body.lat);
          payload.lon = Number(req.body.lon);
        }
      }

      const station = await dbRepo.updateStation(stationId, payload);
      if (!station) {
        res.status(404).json({ error: 'Pos pantau tidak ditemukan.' });
        return;
      }
      res.json({ station });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memperbarui pos pantau.' });
    }
  });

  router.delete('/stations/:id', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    const stationId = Number(req.params.id);
    if (!Number.isInteger(stationId) || stationId <= 0) {
      res.status(400).json({ error: 'ID pos pantau tidak valid.' });
      return;
    }
    const deleted = await dbRepo.deleteStation(stationId);
    if (!deleted) {
      res.status(404).json({ error: 'Pos pantau tidak ditemukan.' });
      return;
    }
    res.json({ deleted: true });
  });

  // ============================================================================
  // EVACUATION SHELTERS (POINT) — Admin CRUD + Officer Status Update
  // ============================================================================
  router.get('/shelters', async (_req, res: Response) => {
    res.json({ shelters: await dbRepo.listShelters() });
  });

  router.post('/shelters', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const zoneIdRaw = req.body?.zone_id;
      const zoneId = zoneIdRaw === null || zoneIdRaw === '' || zoneIdRaw === undefined ? null : Number(zoneIdRaw);
      const shelterName = typeof req.body?.shelter_name === 'string' ? req.body.shelter_name.trim() : '';
      const capacity = Number(req.body?.capacity);
      const status = req.body?.status as ShelterStatus;
      const lat = Number(req.body?.lat);
      const lon = Number(req.body?.lon);

      if (shelterName.length < 3 || shelterName.length > 100 || !Number.isInteger(capacity) || capacity <= 0) {
        res.status(400).json({ error: 'Nama posko dan kapasitas (> 0) wajib diisi.' });
        return;
      }
      if (!VALID_SHELTER_STATUS.includes(status) || !isValidLatLon(lat, lon)) {
        res.status(400).json({ error: 'Status posko (OPEN/FULL/CLOSED) atau koordinat tidak valid.' });
        return;
      }

      const shelter = await dbRepo.createShelter(zoneId, shelterName, capacity, status, lat, lon);
      res.status(201).json({ shelter });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal menambah tempat evakuasi.' });
    }
  });

  router.put('/shelters/:id', requireAuth, requireRole('OFFICER', 'ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const shelterId = Number(req.params.id);
      const status = req.body?.status as ShelterStatus;

      if (!Number.isInteger(shelterId) || shelterId <= 0 || !VALID_SHELTER_STATUS.includes(status)) {
        res.status(400).json({ error: 'ID posko dan status (OPEN/FULL/CLOSED) wajib valid.' });
        return;
      }

      const isAdmin = req.user!.role === 'ADMIN';
      const payload: {
        zone_id?: number | null;
        shelter_name?: string;
        capacity?: number;
        status: ShelterStatus;
        lat?: number;
        lon?: number;
      } = { status };

      if (isAdmin) {
        if (req.body?.zone_id !== undefined) {
          payload.zone_id = req.body.zone_id === null || req.body.zone_id === '' ? null : Number(req.body.zone_id);
        }
        if (typeof req.body?.shelter_name === 'string' && req.body.shelter_name.trim().length >= 3) {
          payload.shelter_name = req.body.shelter_name.trim();
        }
        if (Number.isInteger(Number(req.body?.capacity)) && Number(req.body?.capacity) > 0) {
          payload.capacity = Number(req.body.capacity);
        }
        if (isValidLatLon(Number(req.body?.lat), Number(req.body?.lon))) {
          payload.lat = Number(req.body.lat);
          payload.lon = Number(req.body.lon);
        }
      }

      const shelter = await dbRepo.updateShelter(shelterId, payload);
      if (!shelter) {
        res.status(404).json({ error: 'Tempat evakuasi tidak ditemukan.' });
        return;
      }
      res.json({ shelter });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memperbarui tempat evakuasi.' });
    }
  });

  router.delete('/shelters/:id', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    const shelterId = Number(req.params.id);
    if (!Number.isInteger(shelterId) || shelterId <= 0) {
      res.status(400).json({ error: 'ID posko tidak valid.' });
      return;
    }
    const deleted = await dbRepo.deleteShelter(shelterId);
    if (!deleted) {
      res.status(404).json({ error: 'Tempat evakuasi tidak ditemukan.' });
      return;
    }
    res.json({ deleted: true });
  });

  // ============================================================================
  // INCIDENT REPORTS (POINT) — Citizen Create, Officer Verify, Admin Manage
  // ============================================================================
  router.get('/reports', async (_req, res: Response) => {
    res.json({ reports: await dbRepo.listReports() });
  });

  router.post('/reports', requireAuth, requireRole('CITIZEN', 'OFFICER', 'ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const areaName = typeof req.body?.area_name === 'string' ? req.body.area_name.trim() : null;
      const waterDepthCm = Number(req.body?.water_depth_cm);
      const lat = Number(req.body?.lat);
      const lon = Number(req.body?.lon);
      let zoneId = req.body?.zone_id ? Number(req.body.zone_id) : 0;

      if (description.length < 5) {
        res.status(400).json({ error: 'Deskripsi kejadian minimal 5 karakter.' });
        return;
      }
      if (!Number.isFinite(waterDepthCm) || waterDepthCm < 0 || !isValidLatLon(lat, lon)) {
        res.status(400).json({ error: 'Ketinggian genangan (cm) dan koordinat lokasi pada peta wajib valid.' });
        return;
      }

      if (Number.isInteger(zoneId) && zoneId > 0) {
        const existingZones = await dbRepo.listZones();
        if (!existingZones.some((z) => z.zone_id === zoneId)) {
          zoneId = 0;
        }
      }

      if (!Number.isInteger(zoneId) || zoneId <= 0) {
        const detected = await dbRepo.detectZoneForPoint(lat, lon);
        if (detected.zone) {
          zoneId = detected.zone.zone_id;
        } else {
          const createdZone = await dbRepo.createZone(
            buildAutoZoneName(areaName, lat, lon),
            inferRiskLevelFromDepth(waterDepthCm),
            buildBoundingPolygon(lat, lon)
          );
          zoneId = createdZone.zone_id;
        }
      }

      const report = await dbRepo.createReport(
        req.user!.user_id,
        zoneId,
        description,
        Math.round(waterDepthCm),
        lat,
        lon,
        areaName
      );
      res.status(201).json({ report });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mengirim laporan banjir.' });
    }
  });

  router.patch('/reports/:id/status', requireAuth, requireRole('OFFICER', 'ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const reportId = Number(req.params.id);
      const status = req.body?.status as ReportStatus;
      const waterDepth = req.body?.water_depth_cm !== undefined ? Number(req.body.water_depth_cm) : undefined;

      if (!Number.isInteger(reportId) || reportId <= 0 || !VALID_REPORT_STATUS.includes(status)) {
        res.status(400).json({ error: 'ID laporan atau status verifikasi tidak valid.' });
        return;
      }
      if (waterDepth !== undefined && (!Number.isFinite(waterDepth) || waterDepth < 0)) {
        res.status(400).json({ error: 'Ketinggian genangan harus >= 0 cm.' });
        return;
      }

      const report = await dbRepo.updateReportStatus(
        reportId,
        status,
        req.user!.user_id,
        waterDepth !== undefined ? Math.round(waterDepth) : undefined
      );
      if (!report) {
        res.status(404).json({ error: 'Laporan tidak ditemukan.' });
        return;
      }
      res.json({ report });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memperbarui status laporan.' });
    }
  });

  router.delete('/reports/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const reportId = Number(req.params.id);
    if (!Number.isInteger(reportId) || reportId <= 0) {
      res.status(400).json({ error: 'ID laporan tidak valid.' });
      return;
    }
    const reports = await dbRepo.listReports();
    const target = reports.find((r) => r.report_id === reportId);
    if (!target) {
      res.status(404).json({ error: 'Laporan tidak ditemukan.' });
      return;
    }
    const isAdmin = req.user!.role === 'ADMIN';
    const isOwnPending = target.user_id === req.user!.user_id && target.status === 'PENDING';
    if (!isAdmin && !isOwnPending) {
      res.status(403).json({ error: 'Anda hanya dapat menghapus laporan milik sendiri yang masih berstatus PENDING.' });
      return;
    }
    await dbRepo.deleteReport(reportId);
    res.json({ deleted: true });
  });

  // ============================================================================
  // USER & ROLE MANAGEMENT — Admin Only
  // ============================================================================
  router.get('/users', requireAuth, requireRole('ADMIN'), async (_req, res: Response) => {
    res.json({ users: await dbRepo.listUsers() });
  });

  router.patch('/users/:id/role', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    const targetUserId = Number(req.params.id);
    const role = req.body?.role as UserRole;
    if (!Number.isInteger(targetUserId) || targetUserId <= 0 || !VALID_ROLES.includes(role)) {
      res.status(400).json({ error: 'ID pengguna atau peran (CITIZEN, OFFICER, ADMIN) tidak valid.' });
      return;
    }
    if (targetUserId === req.user!.user_id && role !== 'ADMIN') {
      res.status(400).json({ error: 'Admin tidak dapat menurunkan perannya sendiri untuk mencegah terkuncinya akses sistem.' });
      return;
    }
    const updated = await dbRepo.updateUserRole(targetUserId, role);
    if (!updated) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }
    res.json({ user: updated });
  });

  router.delete('/users/:id', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
    const targetUserId = Number(req.params.id);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      res.status(400).json({ error: 'ID pengguna tidak valid.' });
      return;
    }
    if (targetUserId === req.user!.user_id) {
      res.status(400).json({ error: 'Admin tidak dapat menghapus akunnya sendiri yang sedang aktif.' });
      return;
    }
    const deleted = await dbRepo.deleteUser(targetUserId);
    if (!deleted) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }
    res.json({ deleted: true });
  });

  return router;
}
