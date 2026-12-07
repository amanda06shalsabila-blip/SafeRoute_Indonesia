export type UserRole = 'CITIZEN' | 'OFFICER' | 'ADMIN';
export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type StationStatus = 'NORMAL' | 'ALERT' | 'DANGER';
export type ShelterStatus = 'OPEN' | 'FULL' | 'CLOSED';
export type ReportStatus = 'PENDING' | 'VERIFIED' | 'IN_PROGRESS' | 'RESOLVED';

export type NavSection =
  | 'overview'
  | 'stations'
  | 'reports'
  | 'shelters'
  | 'zones'
  | 'users';

export interface User {
  user_id: number;
  full_name: string;
  phone_number: string;
  role: UserRole;
  created_at: string;
  has_password?: boolean;
}

export interface FloodZone {
  zone_id: number;
  zone_name: string;
  risk_level: RiskLevel;
  coordinates: [number, number][];
  created_at: string;
}

export interface WaterStation {
  station_id: number;
  zone_id: number;
  zone_name?: string;
  station_name: string;
  water_level_cm: number;
  status: StationStatus;
  lat: number;
  lon: number;
  updated_at: string;
}

export interface EvacuationShelter {
  shelter_id: number;
  zone_id: number | null;
  zone_name?: string | null;
  shelter_name: string;
  capacity: number;
  lat: number;
  lon: number;
  status: ShelterStatus;
}

export interface IncidentReport {
  report_id: number;
  user_id: number;
  reporter_name?: string;
  reporter_phone?: string;
  zone_id: number;
  zone_name?: string;
  area_name?: string | null;
  description: string;
  water_depth_cm: number;
  status: ReportStatus;
  verified_by: number | null;
  verifier_name?: string | null;
  lat: number;
  lon: number;
  reported_at: string;
}

export interface GisStats {
  totalZones: number;
  highOrCriticalZones: number;
  totalStations: number;
  alertOrDangerStations: number;
  totalReports: number;
  pendingReports: number;
  totalShelters: number;
  openShelters: number;
  openCapacity: number;
}

export interface GisOverviewData {
  stats: GisStats;
  zones: FloodZone[];
  stations: WaterStation[];
  shelters: EvacuationShelter[];
  reports: IncidentReport[];
  databaseEngine: 'mysql' | 'sqlite';
}

export type MapPickMode =
  | { kind: 'none' }
  | { kind: 'point'; purpose: 'report' | 'station' | 'shelter' }
  | { kind: 'polygon'; vertices: [number, number][] };
