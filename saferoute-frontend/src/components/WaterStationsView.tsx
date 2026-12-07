import { useState, type FormEvent } from 'react';
import { Crosshair, MapPin, Plus, Search, Trash2, Waves } from 'lucide-react';
import { api } from '../lib/api';
import { formatTimestampId, STATION_STATUS_CONFIG } from '../lib/gisStyles';
import type { FloodZone, StationStatus, User, WaterStation } from '../types/gis';

interface WaterStationsViewProps {
  stations: WaterStation[];
  zones: FloodZone[];
  currentUser: User | null;
  pickedCoords: { lat: number; lon: number } | null;
  onRequestMapPick: () => void;
  onFocusMap: (lat: number, lon: number) => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, kind?: 'success' | 'error') => void;
}

export function WaterStationsView({
  stations,
  zones,
  currentUser,
  pickedCoords,
  onRequestMapPick,
  onFocusMap,
  onRefresh,
  onNotify,
}: WaterStationsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | StationStatus>('ALL');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editLevel, setEditLevel] = useState<number>(0);
  const [editStatus, setEditStatus] = useState<StationStatus>('NORMAL');
  const [submitting, setSubmitting] = useState(false);

  // Admin add station state
  const [showCreate, setShowCreate] = useState(false);
  const [newZoneId, setNewZoneId] = useState<number>(zones[0]?.zone_id ?? 1);
  const [newName, setNewName] = useState('');
  const [newLevel, setNewLevel] = useState<number>(100);
  const [newStatus, setNewStatus] = useState<StationStatus>('NORMAL');
  const [newLat, setNewLat] = useState<string>(pickedCoords ? String(pickedCoords.lat) : '-6.2280');
  const [newLon, setNewLon] = useState<string>(pickedCoords ? String(pickedCoords.lon) : '106.8650');

  const effectiveLat = pickedCoords ? String(pickedCoords.lat) : newLat;
  const effectiveLon = pickedCoords ? String(pickedCoords.lon) : newLon;

  const canUpdate = currentUser?.role === 'OFFICER' || currentUser?.role === 'ADMIN';
  const isAdmin = currentUser?.role === 'ADMIN';

  const filtered = stations.filter((st) => {
    const matchStatus = statusFilter === 'ALL' || st.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchText =
      !q ||
      st.station_name.toLowerCase().includes(q) ||
      (st.zone_name || '').toLowerCase().includes(q);
    return matchStatus && matchText;
  });

  function startEdit(st: WaterStation) {
    setEditingId(st.station_id);
    setEditLevel(st.water_level_cm);
    setEditStatus(st.status);
  }

  async function handleSaveUpdate(stationId: number) {
    setSubmitting(true);
    try {
      await api.updateStation(stationId, {
        water_level_cm: editLevel,
        status: editStatus,
      });
      await onRefresh();
      setEditingId(null);
      onNotify('Ketinggian air dan status pos pantau berhasil diperbarui.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui pos pantau.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateStation(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.createStation({
        zone_id: Number(newZoneId),
        station_name: newName,
        water_level_cm: Number(newLevel),
        status: newStatus,
        lat: Number(effectiveLat),
        lon: Number(effectiveLon),
      });
      await onRefresh();
      setNewName('');
      setShowCreate(false);
      onNotify('Pos pantau air baru berhasil ditambahkan ke database.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah pos pantau.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(stationId: number) {
    setSubmitting(true);
    try {
      await api.deleteStation(stationId);
      await onRefresh();
      onNotify('Pos pantau berhasil dihapus.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus pos pantau.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Pemantauan Ketinggian Air (Pos Pantau)</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Data tinggi muka air (cm) dan waktu pembaruan terakhir berdasarkan catatan petugas pos pantau.
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#163A5C]"
          >
            <Plus className="h-4 w-4" />
            {showCreate ? 'Tutup Form' : 'Tambah Pos Pantau'}
          </button>
        )}
      </div>

      {/* Flood Water-Level Threshold Reference */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-xs text-slate-600">
        <span className="font-semibold text-slate-800">Ambang Siaga Tinggi Muka Air:</span>
        <span className="font-mono-tabular">
          <strong className="text-emerald-700">NORMAL</strong> &lt; 100 cm
        </span>
        <span className="text-slate-300" aria-hidden="true">·</span>
        <span className="font-mono-tabular">
          <strong className="text-amber-700">ALERT (Siaga)</strong> 100–199 cm
        </span>
        <span className="text-slate-300" aria-hidden="true">·</span>
        <span className="font-mono-tabular">
          <strong className="text-red-700">DANGER (Bahaya)</strong> &gt;= 200 cm
        </span>
      </div>

      {/* Admin Create Station Form */}
      {isAdmin && showCreate && (
        <form onSubmit={handleCreateStation} className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900">Tambah Pos Pantau Baru</h3>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">Nama Pos Pantau</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Pos Pantau Pintu Air Manggarai"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Wilayah / Zona Banjir</label>
              <select
                value={newZoneId}
                onChange={(e) => setNewZoneId(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
              >
                {zones.map((z) => (
                  <option key={z.zone_id} value={z.zone_id}>
                    {z.zone_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Tinggi Air (cm)</label>
                <input
                  type="number"
                  min={0}
                  required
                  value={newLevel}
                  onChange={(e) => setNewLevel(Number(e.target.value))}
                  className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Status</label>
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value as StationStatus)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
                >
                  <option value="NORMAL">NORMAL</option>
                  <option value="ALERT">ALERT</option>
                  <option value="DANGER">DANGER</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Latitude</label>
              <input
                type="number"
                step="any"
                required
                value={effectiveLat}
                onChange={(e) => setNewLat(e.target.value)}
                className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Longitude</label>
              <input
                type="number"
                step="any"
                required
                value={effectiveLon}
                onChange={(e) => setNewLon(e.target.value)}
                className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={onRequestMapPick}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Crosshair className="h-3.5 w-3.5" />
                Pilih di Peta
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C] disabled:opacity-50"
              >
                Simpan Pos Pantau
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Search & Segmented Status Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama pos atau zona..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-[#0F2942] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          {(['ALL', 'NORMAL', 'ALERT', 'DANGER'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'ALL' ? 'Semua' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Stations Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3">Pos Pantau &amp; Zona</th>
                <th className="px-4 py-3 text-right">Ketinggian Air</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Koordinat</th>
                <th className="px-4 py-3">Pembaruan Terakhir</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">
                    Tidak ada pos pantau yang sesuai dengan filter saat ini.
                  </td>
                </tr>
              ) : (
                filtered.map((st) => {
                  const cfg = STATION_STATUS_CONFIG[st.status];
                  const isEditing = editingId === st.station_id;
                  const gaugePct = Math.min(100, Math.max(4, Math.round((st.water_level_cm / 300) * 100)));
                  return (
                    <tr key={st.station_id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 font-medium text-slate-900">
                          <Waves className="h-4 w-4 shrink-0 text-[#0F2942]" />
                          <span>{st.station_name}</span>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {st.zone_name || `Zona #${st.zone_id}`}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        {isEditing ? (
                          <input
                            type="number"
                            min={0}
                            value={editLevel}
                            onChange={(e) => setEditLevel(Number(e.target.value))}
                            className="font-mono-tabular w-24 rounded border border-slate-300 px-2 py-1 text-right text-sm"
                          />
                        ) : (
                          <div className="inline-flex flex-col items-end gap-1">
                            <span className="font-mono-tabular text-base font-bold text-slate-900">
                              {st.water_level_cm} cm
                            </span>
                            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{ width: `${gaugePct}%`, backgroundColor: cfg.color }}
                              />
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        {isEditing ? (
                          <select
                            value={editStatus}
                            onChange={(e) => setEditStatus(e.target.value as StationStatus)}
                            className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold"
                          >
                            <option value="NORMAL">NORMAL</option>
                            <option value="ALERT">ALERT</option>
                            <option value="DANGER">DANGER</option>
                          </select>
                        ) : (
                          <span className={`text-xs font-bold ${cfg.textClass}`}>{cfg.label}</span>
                        )}
                      </td>
                      <td className="font-mono-tabular px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                        {st.lat.toFixed(4)}, {st.lon.toFixed(4)}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                        {formatTimestampId(st.updated_at)}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => onFocusMap(st.lat, st.lon)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-100"
                          >
                            <MapPin className="h-3.5 w-3.5" />
                            Peta
                          </button>

                          {canUpdate && !isEditing && (
                            <button
                              type="button"
                              onClick={() => startEdit(st)}
                              className="rounded-md bg-[#0F2942] px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#163A5C]"
                            >
                              Update
                            </button>
                          )}

                          {canUpdate && isEditing && (
                            <>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => handleSaveUpdate(st.station_id)}
                                className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-emerald-700"
                              >
                                Simpan
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 whitespace-nowrap"
                              >
                                Batal
                              </button>
                            </>
                          )}

                          {isAdmin && !isEditing && (
                            <button
                              type="button"
                              onClick={() => handleDelete(st.station_id)}
                              aria-label="Hapus pos pantau"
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
