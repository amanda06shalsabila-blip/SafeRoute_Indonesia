import type {
  EvacuationShelter,
  FloodZone,
  GisOverviewData,
  IncidentReport,
  ReportStatus,
  RiskLevel,
  ShelterStatus,
  StationStatus,
  User,
  UserRole,
  WaterStation,
} from '../types/gis';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '/api';

// In-memory JWT token storage (kept out of localStorage for stronger XSS resilience)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (memoryToken) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }

  const res = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || 'Terjadi kesalahan pada server.') as Error & {
      status?: number;
      payload?: unknown;
    };
    error.status = res.status;
    error.payload = data;
    throw error;
  }
  return data as T;
}

export const api = {
  getOverview(): Promise<GisOverviewData> {
    return request<GisOverviewData>('/gis/overview');
  },

  detectZone(lat: number, lon: number): Promise<{ zone: FloodZone | null; matchedBy: 'CONTAINS' | 'NEAREST' | 'NONE' }> {
    return request('/gis/detect-zone', {
      method: 'POST',
      body: JSON.stringify({ lat, lon }),
    });
  },

  geocodeLocation(query: string): Promise<{
    results: Array<{ display_name: string; lat: number; lon: number; source: 'database' | 'osm' }>;
  }> {
    return request(`/gis/geocode?q=${encodeURIComponent(query)}`);
  },

  reverseGeocode(
    lat: number,
    lon: number
  ): Promise<{
    area_name: string;
    address_parts: {
      road: string;
      subdistrict: string;
      district: string;
      city: string;
      province: string;
      display_name: string;
    };
    zone: FloodZone | null;
    matchedBy: 'CONTAINS' | 'NEAREST' | 'NONE';
  }> {
    return request(`/gis/reverse-geocode?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`);
  },

  getUnclaimedAccounts(): Promise<{ accounts: Array<{ full_name: string; phone_number: string; role: UserRole }> }> {
    return request('/auth/unclaimed-accounts');
  },

  getBuiltinRoles(): Promise<{
    accounts: Array<{ user_id: number; full_name: string; phone_number: string; role: UserRole; is_activated: boolean }>;
  }> {
    return request('/auth/builtin-roles');
  },

  getCaptcha(): Promise<{ captchaToken: string; challengeText: string }> {
    return request('/auth/captcha');
  },

  builtinLogin(phone_number: string): Promise<{ user: User; token: string }> {
    return request('/auth/builtin-login', {
      method: 'POST',
      body: JSON.stringify({ phone_number }),
    });
  },

  register(
    full_name: string,
    phone_number: string,
    password: string,
    captchaToken: string,
    captchaCode: string
  ): Promise<{ user: User; token: string }> {
    return request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ full_name, phone_number, password, captchaToken, captchaCode }),
    });
  },

  login(phone_number: string, password: string): Promise<{ user: User; token: string }> {
    return request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone_number, password }),
    });
  },

  claimAccount(phone_number: string, password: string): Promise<{ user: User; token: string }> {
    return request('/auth/claim-account', {
      method: 'POST',
      body: JSON.stringify({ phone_number, password }),
    });
  },

  createZone(payload: { zone_name: string; risk_level: RiskLevel; coordinates: [number, number][] }): Promise<{ zone: FloodZone }> {
    return request('/zones', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateZone(
    zoneId: number,
    payload: { zone_name: string; risk_level: RiskLevel; coordinates: [number, number][] }
  ): Promise<{ zone: FloodZone }> {
    return request(`/zones/${zoneId}`, { method: 'PUT', body: JSON.stringify(payload) });
  },

  deleteZone(zoneId: number): Promise<{ deleted: boolean }> {
    return request(`/zones/${zoneId}`, { method: 'DELETE' });
  },

  createStation(payload: {
    zone_id: number;
    station_name: string;
    water_level_cm: number;
    status: StationStatus;
    lat: number;
    lon: number;
  }): Promise<{ station: WaterStation }> {
    return request('/stations', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateStation(
    stationId: number,
    payload: {
      zone_id?: number;
      station_name?: string;
      water_level_cm: number;
      status: StationStatus;
      lat?: number;
      lon?: number;
    }
  ): Promise<{ station: WaterStation }> {
    return request(`/stations/${stationId}`, { method: 'PUT', body: JSON.stringify(payload) });
  },

  deleteStation(stationId: number): Promise<{ deleted: boolean }> {
    return request(`/stations/${stationId}`, { method: 'DELETE' });
  },

  createShelter(payload: {
    zone_id: number | null;
    shelter_name: string;
    capacity: number;
    status: ShelterStatus;
    lat: number;
    lon: number;
  }): Promise<{ shelter: EvacuationShelter }> {
    return request('/shelters', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateShelter(
    shelterId: number,
    payload: {
      zone_id?: number | null;
      shelter_name?: string;
      capacity?: number;
      status: ShelterStatus;
      lat?: number;
      lon?: number;
    }
  ): Promise<{ shelter: EvacuationShelter }> {
    return request(`/shelters/${shelterId}`, { method: 'PUT', body: JSON.stringify(payload) });
  },

  deleteShelter(shelterId: number): Promise<{ deleted: boolean }> {
    return request(`/shelters/${shelterId}`, { method: 'DELETE' });
  },

  createReport(payload: {
    zone_id?: number;
    area_name?: string | null;
    description: string;
    water_depth_cm: number;
    lat: number;
    lon: number;
  }): Promise<{ report: IncidentReport }> {
    return request('/reports', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateReportStatus(
    reportId: number,
    payload: { status: ReportStatus; water_depth_cm?: number }
  ): Promise<{ report: IncidentReport }> {
    return request(`/reports/${reportId}/status`, { method: 'PATCH', body: JSON.stringify(payload) });
  },

  deleteReport(reportId: number): Promise<{ deleted: boolean }> {
    return request(`/reports/${reportId}`, { method: 'DELETE' });
  },

  listUsers(): Promise<{ users: User[] }> {
    return request('/users');
  },

  updateUserRole(userId: number, role: UserRole): Promise<{ user: User }> {
    return request(`/users/${userId}/role`, { method: 'PATCH', body: JSON.stringify({ role }) });
  },

  deleteUser(userId: number): Promise<{ deleted: boolean }> {
    return request(`/users/${userId}`, { method: 'DELETE' });
  },
};
