import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Building2, CheckCircle2, MapPin, Navigation, Search, Send, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import {
  formatDistanceId,
  formatTimestampId,
  getFloodSeverity,
  haversineDistanceKm,
  REPORT_STATUS_CONFIG,
  RISK_CONFIG,
} from '../lib/gisStyles';
import type { EvacuationShelter, FloodZone, IncidentReport, ReportStatus, User } from '../types/gis';
import { ReportMapPicker } from './ReportMapPicker';

interface AddressParts {
  road: string;
  subdistrict: string;
  district: string;
  city: string;
  province: string;
}

interface ReportsViewProps {
  reports: IncidentReport[];
  zones: FloodZone[];
  shelters?: EvacuationShelter[];
  currentUser: User | null;
  pickedCoords: { lat: number; lon: number; areaName?: string } | null;
  onRequestMapPick: () => void;
  onFocusMap: (lat: number, lon: number) => void;
  onOpenAuth: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, kind?: 'success' | 'error') => void;
}

function getZoneCentroid(zone: FloodZone): { lat: number; lon: number } {
  const pts = zone.coordinates;
  if (!pts || pts.length === 0) return { lat: -6.228, lon: 106.865 };
  const uniquePts =
    pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
      ? pts.slice(0, -1)
      : pts;
  const avgLat = uniquePts.reduce((acc, p) => acc + p[0], 0) / uniquePts.length;
  const avgLon = uniquePts.reduce((acc, p) => acc + p[1], 0) / uniquePts.length;
  return {
    lat: Number(avgLat.toFixed(6)),
    lon: Number(avgLon.toFixed(6)),
  };
}

export function ReportsView({
  reports,
  zones,
  shelters = [],
  currentUser,
  pickedCoords,
  onFocusMap,
  onOpenAuth,
  onRefresh,
  onNotify,
}: ReportsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ReportStatus>('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | 'LOW' | 'MEDIUM' | 'HIGH'>('ALL');

  const [description, setDescription] = useState('');
  const [waterDepthCm, setWaterDepthCm] = useState<number>(40);
  const [latStr, setLatStr] = useState<string>(pickedCoords ? String(pickedCoords.lat) : '-6.230000');
  const [lonStr, setLonStr] = useState<string>(pickedCoords ? String(pickedCoords.lon) : '106.867000');
  const [areaName, setAreaName] = useState<string>(
    pickedCoords?.areaName || 'Jl. Jatinegara Barat, Kampung Melayu, Jatinegara, Jakarta Timur'
  );
  const [addressParts, setAddressParts] = useState<AddressParts | null>({
    road: 'Jl. Jatinegara Barat',
    subdistrict: 'Kampung Melayu',
    district: 'Jatinegara',
    city: 'Jakarta Timur',
    province: 'DKI Jakarta',
  });
  const [geocodeSource, setGeocodeSource] = useState<'osm' | 'zone_fallback' | 'manual' | null>(null);
  const [detectedZone, setDetectedZone] = useState<FloodZone | null>(zones[0] ?? null);
  const [matchMode, setMatchMode] = useState<'CONTAINS' | 'NEAREST' | 'MANUAL_ZONE' | 'NONE'>('CONTAINS');
  const [detectingArea, setDetectingArea] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [verifyingId, setVerifyingId] = useState<number | null>(null);
  const [nextStatus, setNextStatus] = useState<ReportStatus>('VERIFIED');
  const [nextDepth, setNextDepth] = useState<number>(0);

  const suppressNextAutoDetectRef = useRef(false);
  const geocodeReqIdRef = useRef(0);

  const canVerify = currentUser?.role === 'OFFICER' || currentUser?.role === 'ADMIN';
  const isAdmin = currentUser?.role === 'ADMIN';

  const runReverseGeocodeAndZone = useCallback(async (latNum: number, lonNum: number, keepManualZone = false) => {
    if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) return;
    if (latNum < -90 || latNum > 90 || lonNum < -180 || lonNum > 180) return;

    const reqId = ++geocodeReqIdRef.current;
    setDetectingArea(true);
    try {
      const res = await api.reverseGeocode(latNum, lonNum);
      if (reqId !== geocodeReqIdRef.current) return;
      setAreaName(res.area_name);
      setAddressParts(res.address_parts);
      const hasAddressParts = Boolean(
        res.address_parts.road ||
          res.address_parts.subdistrict ||
          res.address_parts.district ||
          res.address_parts.city
      );
      setGeocodeSource(hasAddressParts ? 'osm' : 'zone_fallback');
      if (!keepManualZone) {
        setDetectedZone(res.zone);
        setMatchMode(res.matchedBy);
      }
    } catch {
      try {
        const fallback = await api.detectZone(latNum, lonNum);
        if (reqId !== geocodeReqIdRef.current) return;
        setAddressParts(null);
        setGeocodeSource('zone_fallback');
        if (!keepManualZone) {
          setDetectedZone(fallback.zone);
          setMatchMode(fallback.matchedBy);
        }
        if (fallback.zone) {
          setAreaName(fallback.zone.zone_name);
        }
      } catch {
        // ignore transient error
      }
    } finally {
      if (reqId === geocodeReqIdRef.current) {
        setDetectingArea(false);
      }
    }
  }, []);

  // Sync from global map pick if user clicked a spot on Overview map
  useEffect(() => {
    if (!pickedCoords) return;
    suppressNextAutoDetectRef.current = true;
    setLatStr(String(pickedCoords.lat));
    setLonStr(String(pickedCoords.lon));
    if (pickedCoords.areaName) {
      setAreaName(pickedCoords.areaName);
    }
    runReverseGeocodeAndZone(pickedCoords.lat, pickedCoords.lon);
  }, [pickedCoords, runReverseGeocodeAndZone]);

  // Trigger initial street-level reverse geocoding once when first opening without pickedCoords
  useEffect(() => {
    if (pickedCoords) return;
    runReverseGeocodeAndZone(-6.23, 106.867);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Direction 1: When user types Latitude or Longitude -> auto-detect street/kelurahan/kecamatan/city & zone
  useEffect(() => {
    if (suppressNextAutoDetectRef.current) {
      suppressNextAutoDetectRef.current = false;
      return;
    }
    const latNum = Number(latStr);
    const lonNum = Number(lonStr);
    if (!latStr.trim() || !lonStr.trim() || !Number.isFinite(latNum) || !Number.isFinite(lonNum)) return;

    const timer = setTimeout(() => {
      runReverseGeocodeAndZone(latNum, lonNum);
    }, 280);
    return () => clearTimeout(timer);
  }, [latStr, lonStr, runReverseGeocodeAndZone]);

  // Map click / drag / search handler -> updates Lat/Lon and immediately reverse-geocodes region name
  function handleEmbeddedMapPick(nextLat: number, nextLon: number, _source: 'map' | 'search', suggestedArea?: string) {
    suppressNextAutoDetectRef.current = true;
    setLatStr(String(nextLat));
    setLonStr(String(nextLon));
    if (suggestedArea) {
      setAreaName(suggestedArea.split(',').slice(0, 4).map((s) => s.trim()).join(', '));
    }
    runReverseGeocodeAndZone(nextLat, nextLon);
  }

  // Direction 2: Selecting a Flood Zone fills Lat/Lon centroid AND reverse-geocodes its area label
  function handleSelectZoneToFillCoords(zoneIdValue: string) {
    if (!zoneIdValue) {
      setDetectedZone(null);
      setMatchMode('NONE');
      return;
    }
    const id = Number(zoneIdValue);
    const chosen = zones.find((z) => z.zone_id === id);
    if (!chosen) return;

    const centroid = getZoneCentroid(chosen);
    suppressNextAutoDetectRef.current = true;
    setDetectedZone(chosen);
    setMatchMode('MANUAL_ZONE');
    setLatStr(String(centroid.lat));
    setLonStr(String(centroid.lon));
    setAreaName(chosen.zone_name);
    runReverseGeocodeAndZone(centroid.lat, centroid.lon, true);
  }

  const numericLat = Number.isFinite(Number(latStr)) ? Number(latStr) : -6.23;
  const numericLon = Number.isFinite(Number(lonStr)) ? Number(lonStr) : 106.867;
  const currentSeverity = getFloodSeverity(Number.isFinite(waterDepthCm) ? waterDepthCm : 0);

  const nearestOpenShelter = useMemo(() => {
    const openOnes = shelters.filter((s) => s.status === 'OPEN');
    if (openOnes.length === 0) return null;
    let best: { shelter: EvacuationShelter; distanceKm: number } | null = null;
    for (const sh of openOnes) {
      const dist = haversineDistanceKm(numericLat, numericLon, sh.lat, sh.lon);
      if (!best || dist < best.distanceKm) {
        best = { shelter: sh, distanceKm: dist };
      }
    }
    return best;
  }, [shelters, numericLat, numericLon]);

  const filtered = reports.filter((r) => {
    const matchStatus = statusFilter === 'ALL' || r.status === statusFilter;
    const sev = getFloodSeverity(r.water_depth_cm).level;
    const matchSeverity = severityFilter === 'ALL' || sev === severityFilter;
    const q = search.trim().toLowerCase();
    const matchText =
      !q ||
      r.description.toLowerCase().includes(q) ||
      (r.area_name || '').toLowerCase().includes(q) ||
      (r.zone_name || '').toLowerCase().includes(q) ||
      (r.reporter_name || '').toLowerCase().includes(q);
    return matchStatus && matchSeverity && matchText;
  });

  async function handleSubmitReport(e: FormEvent) {
    e.preventDefault();
    if (!currentUser) {
      onOpenAuth();
      return;
    }
    const latVal = Number(latStr);
    const lonVal = Number(lonStr);
    if (!Number.isFinite(latVal) || !Number.isFinite(lonVal) || latVal < -90 || latVal > 90 || lonVal < -180 || lonVal > 180) {
      onNotify('Koordinat Latitude dan Longitude wajib valid.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await api.createReport({
        zone_id: detectedZone?.zone_id,
        area_name: areaName.trim() || null,
        description,
        water_depth_cm: Number(waterDepthCm),
        lat: latVal,
        lon: lonVal,
      });
      await onRefresh();
      await runReverseGeocodeAndZone(latVal, lonVal);
      setDescription('');
      onNotify('Laporan kejadian banjir berhasil disimpan dan ditautkan ke zona pantau pada database.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengirim laporan.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveVerification(reportId: number) {
    setSubmitting(true);
    try {
      await api.updateReportStatus(reportId, {
        status: nextStatus,
        water_depth_cm: nextDepth,
      });
      await onRefresh();
      setVerifyingId(null);
      onNotify('Status verifikasi laporan lapangan berhasil diperbarui.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui status laporan.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteReport(reportId: number) {
    setSubmitting(true);
    try {
      await api.deleteReport(reportId);
      await onRefresh();
      onNotify('Laporan berhasil dihapus.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus laporan.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Embedded Left Interactive Map + Right Flood Report Form */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Laporkan Kejadian Genangan / Banjir</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Klik titik lokasi pada peta di sebelah kiri—Jalan, Kelurahan/Desa, Kecamatan, Kota/Kabupaten, dan posko evakuasi terdekat terisi otomatis di formulir kanan.
            </p>
          </div>
          {!currentUser && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#163A5C]"
            >
              Masuk untuk Melapor
            </button>
          )}
        </div>

        <form onSubmit={handleSubmitReport} className="mt-5 grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
          {/* LEFT: Interactive Map Column */}
          <div className="lg:col-span-7">
            <ReportMapPicker
              zones={zones}
              lat={numericLat}
              lon={numericLon}
              areaName={areaName}
              detectingArea={detectingArea}
              onCoordinateChange={handleEmbeddedMapPick}
            />
          </div>

          {/* RIGHT: Structured Flood Report Form Column */}
          <div className="flex flex-col justify-between space-y-4 lg:col-span-5">
            <div className="space-y-4">
              <div>
                <label htmlFor="report-area" className="flex items-center justify-between text-xs font-semibold text-slate-700">
                  <span>Alamat / Daerah Lokasi (Jalan, Kel/Desa, Kec, Kota)</span>
                  {detectingArea && <span className="text-[11px] font-medium text-blue-700">Mendeteksi lokasi...</span>}
                </label>
                <input
                  id="report-area"
                  type="text"
                  required
                  value={areaName}
                  onChange={(e) => {
                    setAreaName(e.target.value);
                    setGeocodeSource('manual');
                  }}
                  placeholder="Klik peta untuk mengisi nama jalan, kelurahan, kecamatan, dan kota"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:border-[#0F2942] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F2942]/15"
                />

                {/* Structured Administrative Breakdown */}
                <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-[11px]">
                  <div>
                    <span className="text-slate-500">Jalan / Ruas:</span>
                    <div className="truncate font-semibold text-slate-800">{addressParts?.road || '-'}</div>
                  </div>
                  <div>
                    <span className="text-slate-500">Kelurahan / Desa:</span>
                    <div className="truncate font-semibold text-slate-800">{addressParts?.subdistrict || '-'}</div>
                  </div>
                  <div>
                    <span className="text-slate-500">Kecamatan:</span>
                    <div className="truncate font-semibold text-slate-800">{addressParts?.district || '-'}</div>
                  </div>
                  <div>
                    <span className="text-slate-500">Kota / Kabupaten:</span>
                    <div className="truncate font-semibold text-slate-800">{addressParts?.city || '-'}</div>
                  </div>
                </div>
                {geocodeSource === 'zone_fallback' && (
                  <p className="mt-1 text-[11px] text-amber-700">
                    Koneksi geocoder jalan tidak tersedia; menampilkan zona pantau terdekat. Anda dapat melengkapi nama jalan di kolom atas.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="report-desc" className="block text-xs font-semibold text-slate-700">
                  Deskripsi Kejadian &amp; Patokan Lokasi
                </label>
                <textarea
                  id="report-desc"
                  required
                  rows={3}
                  minLength={5}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Contoh: Genangan setinggi lutut di depan masjid akibat luapan saluran."
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0F2942] focus:outline-none focus:ring-2 focus:ring-[#0F2942]/15"
                />
              </div>

              <div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="report-depth" className="block text-xs font-semibold text-slate-700">
                      Tinggi Air (cm)
                    </label>
                    <input
                      id="report-depth"
                      type="number"
                      min={0}
                      max={1000}
                      required
                      value={waterDepthCm}
                      onChange={(e) => setWaterDepthCm(Number(e.target.value))}
                      className="font-mono-tabular mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0F2942] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="report-lat" className="block text-xs font-semibold text-slate-700">
                      Latitude
                    </label>
                    <input
                      id="report-lat"
                      type="number"
                      step="any"
                      required
                      value={latStr}
                      onChange={(e) => setLatStr(e.target.value)}
                      className="font-mono-tabular mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0F2942] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="report-lon" className="block text-xs font-semibold text-slate-700">
                      Longitude
                    </label>
                    <input
                      id="report-lon"
                      type="number"
                      step="any"
                      required
                      value={lonStr}
                      onChange={(e) => setLonStr(e.target.value)}
                      className="font-mono-tabular mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0F2942] focus:outline-none"
                    />
                  </div>
                </div>
                <div className="mt-1.5 text-[11px] text-slate-600">
                  Indikasi keparahan: <span className={`font-bold ${currentSeverity.textClass}`}>{currentSeverity.label}</span>
                </div>
              </div>

              {/* Flood Zone Spatial Match & Nearest Open Shelter */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
                  <div>
                    <span className="text-[11px] font-semibold text-slate-700">Zona Rawan Banjir Terkait</span>
                    {detectedZone ? (
                      <div className="mt-1 text-xs">
                        <div className="font-semibold text-slate-900">{detectedZone.zone_name}</div>
                        <div className="mt-0.5 text-[11px]">
                          <span className={`font-bold ${RISK_CONFIG[detectedZone.risk_level].textClass}`}>
                            Risiko {detectedZone.risk_level}
                          </span>
                          <span className="text-slate-400"> · </span>
                          <span className="text-slate-500">
                            {matchMode === 'CONTAINS' && 'Di dalam poligon'}
                            {matchMode === 'NEAREST' && 'Zona terdekat'}
                            {matchMode === 'MANUAL_ZONE' && 'Pusat zona dipilih'}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-1 text-[11px] leading-relaxed text-amber-800">
                        {zones.length > 0
                          ? 'Lokasi di luar poligon zona terdaftar — zona pantau baru untuk daerah ini akan dibuat & ditautkan ke database otomatis saat laporan dikirim.'
                          : 'Belum ada zona terdaftar — zona pantau baru akan dibuat & ditautkan ke database otomatis saat laporan dikirim.'}
                      </div>
                    )}
                  </div>

                  <div className="border-t border-slate-200 pt-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                      <Building2 className="h-3.5 w-3.5 text-emerald-700" />
                      <span>Posko Evakuasi Terdekat (OPEN)</span>
                    </div>
                    {nearestOpenShelter ? (
                      <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-900">
                            {nearestOpenShelter.shelter.shelter_name}
                          </div>
                          <div className="font-mono-tabular text-[11px] text-slate-600">
                            Jarak {formatDistanceId(nearestOpenShelter.distanceKm)} · Kapasitas {nearestOpenShelter.shelter.capacity} jiwa
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onFocusMap(nearestOpenShelter.shelter.lat, nearestOpenShelter.shelter.lon)}
                          className="shrink-0 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Lihat
                        </button>
                      </div>
                    ) : (
                      <div className="mt-1 text-[11px] text-slate-500">Belum ada posko berstatus OPEN.</div>
                    )}
                  </div>
                </div>

                <div>
                  <label htmlFor="report-zone-jump" className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                    <Navigation className="h-3.5 w-3.5 text-[#0F2942]" />
                    <span>Lompat cepat ke wilayah rawan banjir:</span>
                  </label>
                  <select
                    id="report-zone-jump"
                    value={detectedZone?.zone_id ?? ''}
                    onChange={(e) => handleSelectZoneToFillCoords(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-[#0F2942] focus:outline-none"
                  >
                    <option value="">-- Otomatis buat / sesuaikan dari titik peta --</option>
                    {zones.map((z) => (
                      <option key={z.zone_id} value={z.zone_id}>
                        {z.zone_name} ({z.risk_level})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F2942] px-4 py-3 text-xs font-semibold text-white transition-colors hover:bg-[#163A5C] disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              {currentUser ? 'Kirim Laporan Kejadian' : 'Masuk & Kirim Laporan'}
            </button>
          </div>
        </form>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari laporan, jalan, kelurahan, pelapor..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-[#0F2942] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
            {(
              [
                { id: 'ALL', label: 'Semua Tinggi' },
                { id: 'LOW', label: '<30 cm' },
                { id: 'MEDIUM', label: '30-69 cm' },
                { id: 'HIGH', label: '>=70 cm' },
              ] as const
            ).map((sv) => (
              <button
                key={sv.id}
                type="button"
                onClick={() => setSeverityFilter(sv.id)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  severityFilter === sv.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {sv.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
            {(['ALL', 'PENDING', 'VERIFIED', 'IN_PROGRESS', 'RESOLVED'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'ALL' ? 'Semua Status' : st}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Reports Data Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3">Laporan &amp; Alamat Daerah</th>
                <th className="px-4 py-3 text-right">Tinggi Air</th>
                <th className="px-4 py-3">Status &amp; Verifikator</th>
                <th className="px-4 py-3">Waktu Lapor</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-500">
                    Belum ada laporan yang sesuai dengan filter.
                  </td>
                </tr>
              ) : (
                filtered.map((rep) => {
                  const stCfg = REPORT_STATUS_CONFIG[rep.status];
                  const repSeverity = getFloodSeverity(rep.water_depth_cm);
                  const isVerifying = verifyingId === rep.report_id;
                  const canDeleteOwn =
                    currentUser && rep.user_id === currentUser.user_id && rep.status === 'PENDING';

                  return (
                    <tr key={rep.report_id} className="align-top hover:bg-slate-50/70">
                      <td className="px-4 py-3.5">
                        {rep.area_name && (
                          <div className="mb-0.5 text-xs font-semibold text-[#0F2942]">{rep.area_name}</div>
                        )}
                        <div className="font-medium text-slate-900">{rep.description}</div>
                        <div className="mt-1 text-xs text-slate-500">
                          Pelapor: {rep.reporter_name || `User #${rep.user_id}`} · {rep.zone_name || `Zona #${rep.zone_id}`}
                        </div>
                        <div className="font-mono-tabular mt-0.5 text-[11px] text-slate-400">
                          {rep.lat.toFixed(5)}, {rep.lon.toFixed(5)}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        {isVerifying ? (
                          <input
                            type="number"
                            min={0}
                            value={nextDepth}
                            onChange={(e) => setNextDepth(Number(e.target.value))}
                            className="font-mono-tabular w-20 rounded border border-slate-300 px-2 py-1 text-right text-sm"
                          />
                        ) : (
                          <div>
                            <span className="font-mono-tabular font-bold text-slate-900">
                              {rep.water_depth_cm} cm
                            </span>
                            <div className={`mt-0.5 text-[11px] font-semibold ${repSeverity.textClass}`}>
                              {repSeverity.level === 'HIGH' ? 'Parah' : repSeverity.level === 'MEDIUM' ? 'Sedang' : 'Ringan'}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        {isVerifying ? (
                          <select
                            value={nextStatus}
                            onChange={(e) => setNextStatus(e.target.value as ReportStatus)}
                            className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold"
                          >
                            <option value="PENDING">PENDING</option>
                            <option value="VERIFIED">VERIFIED</option>
                            <option value="IN_PROGRESS">IN_PROGRESS</option>
                            <option value="RESOLVED">RESOLVED</option>
                          </select>
                        ) : (
                          <div>
                            <div className={`text-xs font-bold ${stCfg.textClass}`}>{stCfg.label}</div>
                            {rep.verifier_name && (
                              <div className="mt-0.5 text-[11px] text-slate-500">
                                Diperiksa oleh: {rep.verifier_name}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                        {formatTimestampId(rep.reported_at)}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => onFocusMap(rep.lat, rep.lon)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-100"
                          >
                            <MapPin className="h-3.5 w-3.5" />
                            Peta
                          </button>

                          {canVerify && !isVerifying && (
                            <button
                              type="button"
                              onClick={() => {
                                setVerifyingId(rep.report_id);
                                setNextStatus(rep.status === 'PENDING' ? 'VERIFIED' : rep.status);
                                setNextDepth(rep.water_depth_cm);
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-[#0F2942] px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#163A5C]"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Periksa
                            </button>
                          )}

                          {canVerify && isVerifying && (
                            <>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => handleSaveVerification(rep.report_id)}
                                className="rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-emerald-700"
                              >
                                Simpan
                              </button>
                              <button
                                type="button"
                                onClick={() => setVerifyingId(null)}
                                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-600 whitespace-nowrap"
                              >
                                Batal
                              </button>
                            </>
                          )}

                          {(isAdmin || canDeleteOwn) && !isVerifying && (
                            <button
                              type="button"
                              onClick={() => handleDeleteReport(rep.report_id)}
                              aria-label="Hapus laporan"
                              className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
