import { useMemo, useState } from 'react';
import { AlertTriangle, Building2, Droplets, MapPin, ShieldAlert, Waves } from 'lucide-react';
import { api } from '../lib/api';
import {
  formatDistanceId,
  formatTimestampId,
  haversineDistanceKm,
  REPORT_STATUS_CONFIG,
  RISK_CONFIG,
  SHELTER_STATUS_CONFIG,
  STATION_STATUS_CONFIG,
} from '../lib/gisStyles';
import type { GisOverviewData, MapPickMode, NavSection, User } from '../types/gis';
import { GisMap, type SelectedFeature } from './GisMap';

interface OverviewAndMapViewProps {
  data: GisOverviewData;
  currentUser: User | null;
  selectedFeature: SelectedFeature;
  focusTarget: { lat: number; lon: number; zoom?: number; key?: number } | null;
  pickMode: MapPickMode;
  pickedPoint: { lat: number; lon: number } | null;
  onSelectFeature: (feature: SelectedFeature) => void;
  onPointPicked: (lat: number, lon: number) => void;
  onPolygonVertexAdded: (lat: number, lon: number) => void;
  onNavigate: (section: NavSection) => void;
  onStartReportFromMap: (prefill?: { lat: number; lon: number; areaName?: string }) => void;
  onOpenAuth: () => void;
}

export function OverviewAndMapView({
  data,
  currentUser,
  selectedFeature,
  focusTarget,
  pickMode,
  pickedPoint,
  onSelectFeature,
  onPointPicked,
  onPolygonVertexAdded,
  onNavigate,
  onStartReportFromMap,
  onOpenAuth,
}: OverviewAndMapViewProps) {
  const { stats, zones, stations, shelters, reports } = data;
  const [localFocus, setLocalFocus] = useState<{ lat: number; lon: number; zoom?: number; key: number } | null>(null);
  const [quickSpot, setQuickSpot] = useState<{
    lat: number;
    lon: number;
    areaName: string;
    addressParts: { road: string; subdistrict: string; district: string; city: string; province: string } | null;
    loading: boolean;
  } | null>(null);

  const effectiveFocusTarget =
    localFocus && (!focusTarget || localFocus.key > (focusTarget.key ?? 0)) ? localFocus : focusTarget;

  const alertStations = useMemo(
    () => stations.filter((s) => s.status === 'DANGER' || s.status === 'ALERT'),
    [stations]
  );
  const criticalZones = useMemo(
    () => zones.filter((z) => z.risk_level === 'CRITICAL'),
    [zones]
  );
  const dangerCount = useMemo(
    () => stations.filter((s) => s.status === 'DANGER').length,
    [stations]
  );

  const primaryHotspot = useMemo(() => {
    const dangerStation = stations.find((s) => s.status === 'DANGER') ?? alertStations[0];
    if (dangerStation) {
      return { lat: dangerStation.lat, lon: dangerStation.lon, label: dangerStation.station_name };
    }
    const critZone = criticalZones[0];
    if (critZone && critZone.coordinates.length > 0) {
      const avgLat = critZone.coordinates.reduce((a, p) => a + p[0], 0) / critZone.coordinates.length;
      const avgLon = critZone.coordinates.reduce((a, p) => a + p[1], 0) / critZone.coordinates.length;
      return { lat: avgLat, lon: avgLon, label: critZone.zone_name };
    }
    return null;
  }, [stations, alertStations, criticalZones]);

  const nearestShelterForQuickSpot = useMemo(() => {
    if (!quickSpot) return null;
    const openOnes = shelters.filter((s) => s.status === 'OPEN');
    if (openOnes.length === 0) return null;
    let best: { shelter_name: string; distanceKm: number; capacity: number } | null = null;
    for (const sh of openOnes) {
      const d = haversineDistanceKm(quickSpot.lat, quickSpot.lon, sh.lat, sh.lon);
      if (!best || d < best.distanceKm) {
        best = { shelter_name: sh.shelter_name, distanceKm: d, capacity: sh.capacity };
      }
    }
    return best;
  }, [quickSpot, shelters]);

  async function handleQuickMapClick(lat: number, lon: number) {
    setQuickSpot({
      lat,
      lon,
      areaName: 'Mendeteksi jalan, kelurahan, kecamatan, dan kota...',
      addressParts: null,
      loading: true,
    });
    try {
      const res = await api.reverseGeocode(lat, lon);
      setQuickSpot({
        lat,
        lon,
        areaName: res.area_name,
        addressParts: res.address_parts,
        loading: false,
      });
    } catch {
      setQuickSpot({
        lat,
        lon,
        areaName: `Titik (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
        addressParts: null,
        loading: false,
      });
    }
  }

  return (
    <div className="space-y-6">
      {/* Active Flood Alert Strip */}
      {(alertStations.length > 0 || criticalZones.length > 0) && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            dangerCount > 0 || criticalZones.length > 0
              ? 'border-red-200 bg-red-50/85 text-red-950'
              : 'border-amber-200 bg-amber-50/85 text-amber-950'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <AlertTriangle
              className={`h-4 w-4 shrink-0 ${
                dangerCount > 0 || criticalZones.length > 0 ? 'text-red-600' : 'text-amber-600'
              }`}
            />
            <div className="min-w-0">
              <span className="font-semibold">Peringatan Siaga Banjir Aktif: </span>
              <span>
                {alertStations.length} pos pantau berstatus ALERT/DANGER · {criticalZones.length} zona berstatus CRITICAL
                {primaryHotspot ? ` · Fokus utama: ${primaryHotspot.label}` : ''}
              </span>
            </div>
          </div>
          {primaryHotspot && (
            <button
              type="button"
              onClick={() =>
                setLocalFocus({ lat: primaryHotspot.lat, lon: primaryHotspot.lon, zoom: 14, key: Date.now() })
              }
              className="shrink-0 rounded-lg border border-current/25 bg-white px-3 py-1.5 text-xs font-semibold whitespace-nowrap hover:bg-slate-50"
            >
              Fokus Titik Kritis
            </button>
          )}
        </div>
      )}

      {/* 4 Summary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Wilayah Rawan Banjir</span>
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#0F2942]" />
          </div>
          <div className="font-mono-tabular mt-2 text-3xl font-bold text-slate-900">{stats.totalZones}</div>
          <p className="mt-1 text-xs text-slate-600">
            {stats.highOrCriticalZones} wilayah berstatus HIGH atau CRITICAL
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Pos Pantau Ketinggian Air</span>
            <Waves className="h-4 w-4 shrink-0 text-[#0F2942]" />
          </div>
          <div className="font-mono-tabular mt-2 text-3xl font-bold text-slate-900">{stats.totalStations}</div>
          <p className="mt-1 text-xs text-slate-600">
            {stats.alertOrDangerStations} pos berstatus ALERT / DANGER
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Laporan Kejadian Banjir</span>
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#0F2942]" />
          </div>
          <div className="font-mono-tabular mt-2 text-3xl font-bold text-slate-900">{stats.totalReports}</div>
          <p className="mt-1 text-xs text-slate-600">
            {stats.pendingReports} laporan menunggu verifikasi petugas
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Tempat Evakuasi Tersedia</span>
            <Building2 className="h-4 w-4 shrink-0 text-[#0F2942]" />
          </div>
          <div className="font-mono-tabular mt-2 text-3xl font-bold text-slate-900">
            {stats.openShelters} <span className="text-base font-medium text-slate-500">/ {stats.totalShelters}</span>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Total kapasitas posko OPEN: <span className="font-mono-tabular font-semibold">{stats.openCapacity}</span> jiwa
          </p>
        </div>
      </div>

      {/* Primary GIS Map & Inspector Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <GisMap
            zones={zones}
            stations={stations}
            shelters={shelters}
            reports={reports}
            pickMode={pickMode}
            pickedPoint={pickedPoint}
            quickPoint={quickSpot ? { lat: quickSpot.lat, lon: quickSpot.lon } : null}
            focusTarget={effectiveFocusTarget}
            onPointPicked={onPointPicked}
            onQuickPointSelect={handleQuickMapClick}
            onPolygonVertexAdded={onPolygonVertexAdded}
            onSelectFeature={onSelectFeature}
          />
        </div>

        <div className="flex flex-col gap-4 lg:col-span-4">
          {quickSpot && pickMode.kind === 'none' && (
            <div className="rounded-xl border border-[#0F2942]/30 bg-white p-4 shadow-sm">
              <div className="text-[11px] font-bold text-[#0F2942]">TITIK LOKASI DIPILIH DARI PETA</div>
              <div className="mt-1 text-sm font-semibold text-slate-900">{quickSpot.areaName}</div>
              {quickSpot.addressParts && (
                <div className="mt-1 text-[11px] text-slate-600">
                  {[
                    quickSpot.addressParts.road && `Jl: ${quickSpot.addressParts.road}`,
                    quickSpot.addressParts.subdistrict && `Kel: ${quickSpot.addressParts.subdistrict}`,
                    quickSpot.addressParts.district && `Kec: ${quickSpot.addressParts.district}`,
                    quickSpot.addressParts.city,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              )}
              <div className="font-mono-tabular mt-1 text-xs text-slate-500">
                {quickSpot.lat.toFixed(6)}, {quickSpot.lon.toFixed(6)}
              </div>
              {nearestShelterForQuickSpot && (
                <div className="mt-2 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                  Posko evakuasi OPEN terdekat:{' '}
                  <strong className="text-slate-900">{nearestShelterForQuickSpot.shelter_name}</strong> (
                  <span className="font-mono-tabular font-semibold text-emerald-700">
                    {formatDistanceId(nearestShelterForQuickSpot.distanceKm)}
                  </span>
                  )
                </div>
              )}
              <button
                type="button"
                disabled={quickSpot.loading}
                onClick={() =>
                  onStartReportFromMap({
                    lat: quickSpot.lat,
                    lon: quickSpot.lon,
                    areaName: quickSpot.loading ? undefined : quickSpot.areaName,
                  })
                }
                className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F2942] px-3 py-2 text-xs font-semibold text-white hover:bg-[#163A5C] disabled:opacity-60"
              >
                <MapPin className="h-3.5 w-3.5" />
                Laporkan Genangan di Titik Ini
              </button>
            </div>
          )}

          {/* Feature Inspector Panel */}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="text-base font-semibold text-slate-900">Inspeksi Fitur Geospasial</h3>
            <p className="mt-1 text-xs text-slate-500">
              Klik poligon zona, pos pantau, posko evakuasi, atau titik laporan di peta untuk memeriksa rincian data.
            </p>

            {!selectedFeature && (
              <div className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-600">
                Belum ada titik atau poligon yang dipilih. Gunakan peta di samping atau buka daftar tabel di bawah.
              </div>
            )}

            {selectedFeature?.kind === 'zone' && (
              <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-sm">
                <div className="text-xs font-semibold text-slate-500">ZONA RAWAN BANJIR (POLYGON)</div>
                <div className="font-semibold text-slate-900">{selectedFeature.item.zone_name}</div>
                <div className={`text-xs font-bold ${RISK_CONFIG[selectedFeature.item.risk_level].textClass}`}>
                  Tingkat Risiko: {RISK_CONFIG[selectedFeature.item.risk_level].label}
                </div>
                <div className="font-mono-tabular text-xs text-slate-500">
                  Jumlah Titik Batas: {selectedFeature.item.coordinates.length} simpul · Dibuat{' '}
                  {formatTimestampId(selectedFeature.item.created_at)}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('zones')}
                  className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Lihat Daftar Zona Banjir
                </button>
              </div>
            )}

            {selectedFeature?.kind === 'station' && (
              <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-sm">
                <div className="text-xs font-semibold text-slate-500">POS PANTAU AIR (POINT)</div>
                <div className="font-semibold text-slate-900">{selectedFeature.item.station_name}</div>
                <div className="flex items-baseline gap-3">
                  <span className="font-mono-tabular text-2xl font-bold text-[#0F2942]">
                    {selectedFeature.item.water_level_cm} cm
                  </span>
                  <span className={`text-xs font-bold ${STATION_STATUS_CONFIG[selectedFeature.item.status].textClass}`}>
                    {STATION_STATUS_CONFIG[selectedFeature.item.status].label}
                  </span>
                </div>
                <div className="text-xs text-slate-600">
                  Zona: {selectedFeature.item.zone_name || `#${selectedFeature.item.zone_id}`}
                </div>
                <div className="font-mono-tabular text-xs text-slate-500">
                  Koordinat: {selectedFeature.item.lat.toFixed(5)}, {selectedFeature.item.lon.toFixed(5)}
                </div>
                <div className="text-xs text-slate-500">
                  Pembaruan Terakhir: {formatTimestampId(selectedFeature.item.updated_at)}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('stations')}
                  className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Kelola / Pantau Pos Air
                </button>
              </div>
            )}

            {selectedFeature?.kind === 'shelter' && (
              <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-sm">
                <div className="text-xs font-semibold text-slate-500">TEMPAT EVAKUASI (POINT)</div>
                <div className="font-semibold text-slate-900">{selectedFeature.item.shelter_name}</div>
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-sm font-semibold text-slate-800">
                    Kapasitas: {selectedFeature.item.capacity} jiwa
                  </span>
                  <span className={`text-xs font-bold ${SHELTER_STATUS_CONFIG[selectedFeature.item.status].textClass}`}>
                    {SHELTER_STATUS_CONFIG[selectedFeature.item.status].label}
                  </span>
                </div>
                <div className="text-xs text-slate-600">
                  Wilayah: {selectedFeature.item.zone_name || 'Lintas Wilayah'}
                </div>
                <div className="font-mono-tabular text-xs text-slate-500">
                  Koordinat: {selectedFeature.item.lat.toFixed(5)}, {selectedFeature.item.lon.toFixed(5)}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('shelters')}
                  className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Lihat Daftar Evakuasi
                </button>
              </div>
            )}

            {selectedFeature?.kind === 'report' && (
              <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-sm">
                <div className="text-xs font-semibold text-slate-500">
                  LAPORAN KEJADIAN #{selectedFeature.item.report_id}
                </div>
                {selectedFeature.item.area_name && (
                  <div className="text-xs font-semibold text-[#0F2942]">{selectedFeature.item.area_name}</div>
                )}
                <p className="text-sm text-slate-800">{selectedFeature.item.description}</p>
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-sm font-bold text-[#0F2942]">
                    Tinggi Genangan: {selectedFeature.item.water_depth_cm} cm
                  </span>
                </div>
                <div className={`text-xs font-semibold ${REPORT_STATUS_CONFIG[selectedFeature.item.status].textClass}`}>
                  {REPORT_STATUS_CONFIG[selectedFeature.item.status].label}
                </div>
                <div className="text-xs text-slate-500">
                  Pelapor: {selectedFeature.item.reporter_name} · {formatTimestampId(selectedFeature.item.reported_at)}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('reports')}
                  className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Buka Halaman Laporan Banjir
                </button>
              </div>
            )}
          </div>

          {/* Role-Specific Operational Summary Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="text-base font-semibold text-slate-900">Akses &amp; Tugas Peran Anda</h3>
            {!currentUser ? (
              <div className="mt-2 space-y-3">
                <p className="text-xs leading-relaxed text-slate-600">
                  Anda sedang mengakses mode publik (baca peta &amp; lokasi evakuasi). Masuk sebagai Citizen, Officer, atau Admin untuk mengirim laporan banjir, memverifikasi lapangan, atau mengelola data spasial.
                </p>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="w-full rounded-lg bg-[#0F2942] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#163A5C]"
                >
                  Masuk / Daftar Sekarang
                </button>
              </div>
            ) : (
              <div className="mt-2 space-y-3">
                <div className="text-xs text-slate-600">
                  Masuk sebagai <strong className="text-slate-900">{currentUser.full_name}</strong> ({currentUser.role})
                </div>
                {currentUser.role === 'CITIZEN' && (
                  <p className="text-xs leading-relaxed text-slate-600">
                    Anda dapat memantau wilayah rawan banjir, mengecek posko evakuasi berstatus OPEN, serta mengirimkan laporan genangan beserta titik koordinat dari peta.
                  </p>
                )}
                {currentUser.role === 'OFFICER' && (
                  <p className="text-xs leading-relaxed text-slate-600">
                    Dashboard Petugas aktif: Anda dapat memverifikasi laporan masyarakat yang masuk, memperbarui ketinggian air (cm) &amp; status pos pantau, serta memperbarui status kapasitas tempat evakuasi.
                  </p>
                )}
                {currentUser.role === 'ADMIN' && (
                  <p className="text-xs leading-relaxed text-slate-600">
                    Akses Penuh Admin aktif: Anda dapat mengelola pengguna &amp; peran, menggambar poligon wilayah rawan banjir, menambah pos pantau air, serta mengelola posko evakuasi.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onStartReportFromMap()}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0F2942] px-3 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#163A5C]"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    Kirim Laporan Banjir
                  </button>
                  {currentUser.role !== 'CITIZEN' && (
                    <button
                      type="button"
                      onClick={() => onNavigate('stations')}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 whitespace-nowrap hover:bg-slate-50"
                    >
                      <Droplets className="h-3.5 w-3.5" />
                      Update Pos Air
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Quick Live Snapshot of Stations & Active Reports */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Pemantauan Pos Air Terkini</h3>
              <p className="text-xs text-slate-500">Data tercatat dari pembaruan petugas lapangan (bukan sensor IoT otomatis)</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('stations')}
              className="text-xs font-semibold text-[#1D4ED8] hover:underline"
            >
              Semua Pos
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {stations.slice(0, 4).map((st) => {
              const cfg = STATION_STATUS_CONFIG[st.status];
              return (
                <div key={st.station_id} className="flex items-center justify-between gap-4 px-5 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-900">{st.station_name}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {st.zone_name} · Diperbarui {formatTimestampId(st.updated_at)}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-mono-tabular text-sm font-bold text-slate-900">{st.water_level_cm} cm</div>
                    <div className={`text-xs font-semibold ${cfg.textClass}`}>{cfg.label}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Laporan Kejadian Terbaru</h3>
              <p className="text-xs text-slate-500">Laporan genangan masyarakat dan hasil verifikasi petugas</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs font-semibold text-[#1D4ED8] hover:underline"
            >
              Semua Laporan
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {reports.slice(0, 4).map((rep) => (
              <div key={rep.report_id} className="flex items-start justify-between gap-4 px-5 py-3">
                <div className="min-w-0">
                  <div className="line-clamp-1 text-sm font-medium text-slate-900">{rep.description}</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {rep.reporter_name} · {rep.area_name || rep.zone_name} · {formatTimestampId(rep.reported_at)}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-mono-tabular text-sm font-bold text-slate-900">{rep.water_depth_cm} cm</div>
                  <div className={`text-[11px] font-semibold ${REPORT_STATUS_CONFIG[rep.status].textClass}`}>
                    {rep.status}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
