import type { ReportStatus, RiskLevel, ShelterStatus, StationStatus, UserRole } from '../types/gis';

export const RISK_CONFIG: Record<
  RiskLevel,
  { label: string; color: string; fillOpacity: number; textClass: string; surfaceClass: string }
> = {
  LOW: {
    label: 'LOW · Rendah',
    color: '#16A34A',
    fillOpacity: 0.22,
    textClass: 'text-emerald-700',
    surfaceClass: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  },
  MEDIUM: {
    label: 'MEDIUM · Sedang',
    color: '#D97706',
    fillOpacity: 0.26,
    textClass: 'text-amber-700',
    surfaceClass: 'bg-amber-50 border-amber-200 text-amber-800',
  },
  HIGH: {
    label: 'HIGH · Tinggi',
    color: '#EA580C',
    fillOpacity: 0.3,
    textClass: 'text-orange-700',
    surfaceClass: 'bg-orange-50 border-orange-200 text-orange-800',
  },
  CRITICAL: {
    label: 'CRITICAL · Kritis',
    color: '#DC2626',
    fillOpacity: 0.36,
    textClass: 'text-red-700',
    surfaceClass: 'bg-red-50 border-red-200 text-red-800',
  },
};

export const STATION_STATUS_CONFIG: Record<
  StationStatus,
  { label: string; color: string; textClass: string; dotColor: string }
> = {
  NORMAL: {
    label: 'NORMAL',
    color: '#16A34A',
    textClass: 'text-emerald-700',
    dotColor: '#16A34A',
  },
  ALERT: {
    label: 'ALERT · Siaga',
    color: '#D97706',
    textClass: 'text-amber-700',
    dotColor: '#D97706',
  },
  DANGER: {
    label: 'DANGER · Bahaya',
    color: '#DC2626',
    textClass: 'text-red-700',
    dotColor: '#DC2626',
  },
};

export const SHELTER_STATUS_CONFIG: Record<
  ShelterStatus,
  { label: string; color: string; textClass: string }
> = {
  OPEN: {
    label: 'OPEN · Tersedia',
    color: '#16A34A',
    textClass: 'text-emerald-700',
  },
  FULL: {
    label: 'FULL · Penuh',
    color: '#D97706',
    textClass: 'text-amber-700',
  },
  CLOSED: {
    label: 'CLOSED · Tutup',
    color: '#64748B',
    textClass: 'text-slate-600',
  },
};

export const REPORT_STATUS_CONFIG: Record<
  ReportStatus,
  { label: string; textClass: string }
> = {
  PENDING: {
    label: 'PENDING · Menunggu Verifikasi',
    textClass: 'text-amber-700',
  },
  VERIFIED: {
    label: 'VERIFIED · Terverifikasi Lapangan',
    textClass: 'text-blue-700',
  },
  IN_PROGRESS: {
    label: 'IN_PROGRESS · Penanganan Aktif',
    textClass: 'text-orange-700',
  },
  RESOLVED: {
    label: 'RESOLVED · Surut / Selesai',
    textClass: 'text-emerald-700',
  },
};

export const ROLE_LABELS: Record<UserRole, string> = {
  CITIZEN: 'Citizen (Warga)',
  OFFICER: 'Officer (Petugas Lapangan)',
  ADMIN: 'Admin (Pengelola Sistem)',
};

export function formatTimestampId(value: string | null | undefined): string {
  if (!value) return 'Belum tersedia';
  const normalized = value.includes('T') ? value : value.replace(' ', 'T') + 'Z';
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }).format(date) + ' WIB';
}

export function haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatDistanceId(km: number): string {
  if (!Number.isFinite(km)) return '-';
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(1)} km`;
}

export function getFloodSeverity(depthCm: number): {
  level: 'LOW' | 'MEDIUM' | 'HIGH';
  label: string;
  textClass: string;
} {
  if (depthCm >= 70) {
    return { level: 'HIGH', label: 'Parah (>= 70 cm)', textClass: 'text-red-700' };
  }
  if (depthCm >= 30) {
    return { level: 'MEDIUM', label: 'Sedang (30-69 cm)', textClass: 'text-orange-700' };
  }
  return { level: 'LOW', label: 'Genangan Ringan (< 30 cm)', textClass: 'text-blue-700' };
}
