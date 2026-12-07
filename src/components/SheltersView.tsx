import { useMemo, useState, type FormEvent } from 'react';
import { Building2, Crosshair, LocateFixed, MapPin, Plus, Search, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { formatDistanceId, haversineDistanceKm, SHELTER_STATUS_CONFIG } from '../lib/gisStyles';
import type { EvacuationShelter, FloodZone, ShelterStatus, User } from '../types/gis';

interface SheltersViewProps {
  shelters: EvacuationShelter[];
  zones: FloodZone[];
  currentUser: User | null;
  pickedCoords: { lat: number; lon: number } | null;
  onRequestMapPick: () => void;
  onFocusMap: (lat: number, lon: number) => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, kind?: 'success' | 'error') => void;
}

export function SheltersView({
  shelters,
  zones,
  currentUser,
  pickedCoords,
  onRequestMapPick,
  onFocusMap,
  onRefresh,
  onNotify,
}: SheltersViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ShelterStatus>('ALL');
  const [refCoords, setRefCoords] = useState<{ lat: number; lon: number; label: string } | null>(
    pickedCoords ? { lat: pickedCoords.lat, lon: pickedCoords.lon, label: 'Titik Peta Terpilih' } : null
  );
  const [showCreate, setShowCreate] = useState(false);

  const [newName, setNewName] = useState('');
  const [newZoneId, setNewZoneId] = useState<string>(zones[0] ? String(zones[0].zone_id) : '');
  const [newCapacity, setNewCapacity] = useState<number>(200);
  const [newStatus, setNewStatus] = useState<ShelterStatus>('OPEN');
  const [newLat, setNewLat] = useState('-6.2220');
  const [newLon, setNewLon] = useState('106.8620');

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editStatus, setEditStatus] = useState<ShelterStatus>('OPEN');
  const [editCapacity, setEditCapacity] = useState<number>(100);
  const [submitting, setSubmitting] = useState(false);

  const effectiveLat = pickedCoords ? String(pickedCoords.lat) : newLat;
  const effectiveLon = pickedCoords ? String(pickedCoords.lon) : newLon;

  const canUpdate = currentUser?.role === 'OFFICER' || currentUser?.role === 'ADMIN';
  const isAdmin = currentUser?.role === 'ADMIN';

  const openStats = useMemo(() => {
    const openOnes = shelters.filter((s) => s.status === 'OPEN');
    return {
      count: openOnes.length,
      capacity: openOnes.reduce((sum, s) => sum + s.capacity, 0),
    };
  }, [shelters]);

  const filteredWithDistance = useMemo(() => {
    const base = shelters
      .filter((sh) => {
        const matchStatus = statusFilter === 'ALL' || sh.status === statusFilter;
        const q = search.trim().toLowerCase();
        const matchText =
          !q ||
          sh.shelter_name.toLowerCase().includes(q) ||
          (sh.zone_name || '').toLowerCase().includes(q);
        return matchStatus && matchText;
      })
      .map((sh) => ({
        shelter: sh,
        distanceKm: refCoords ? haversineDistanceKm(refCoords.lat, refCoords.lon, sh.lat, sh.lon) : null,
      }));

    if (refCoords) {
      base.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
    }
    return base;
  }, [shelters, statusFilter, search, refCoords]);

  function handleSortByGps() {
    if (!navigator.geolocation) {
      onNotify('Browser tidak mendukung geolokasi perangkat.', 'error');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setRefCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lon: Number(pos.coords.longitude.toFixed(6)),
          label: 'Lokasi GPS Anda',
        });
        onNotify('Daftar posko diurutkan berdasarkan jarak terdekat dari lokasi Anda.');
      },
      () => {
        onNotify('Gagal membaca GPS perangkat. Anda bisa memilih titik di peta terlebih dahulu.', 'error');
      }
    );
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.createShelter({
        zone_id: newZoneId ? Number(newZoneId) : null,
        shelter_name: newName,
        capacity: Number(newCapacity),
        status: newStatus,
        lat: Number(effectiveLat),
        lon: Number(effectiveLon),
      });
      await onRefresh();
      setNewName('');
      setShowCreate(false);
      onNotify('Tempat evakuasi baru berhasil ditambahkan.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah tempat evakuasi.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveUpdate(shelterId: number) {
    setSubmitting(true);
    try {
      await api.updateShelter(shelterId, {
        status: editStatus,
        ...(isAdmin ? { capacity: Number(editCapacity) } : {}),
      });
      await onRefresh();
      setEditingId(null);
      onNotify('Status tempat evakuasi berhasil diperbarui.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui tempat evakuasi.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(shelterId: number) {
    setSubmitting(true);
    try {
      await api.deleteShelter(shelterId);
      await onRefresh();
      onNotify('Tempat evakuasi berhasil dihapus.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus tempat evakuasi.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Informasi Tempat Evakuasi Bencana</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Daftar posko pengungsian ·{' '}
            <span className="font-mono-tabular font-semibold text-emerald-700">
              {openStats.count} posko OPEN
            </span>{' '}
            dengan total daya tampung{' '}
            <span className="font-mono-tabular font-semibold text-slate-800">{openStats.capacity} jiwa</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSortByGps}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 whitespace-nowrap hover:bg-slate-50"
          >
            <LocateFixed className="h-3.5 w-3.5 text-[#0F2942]" />
            Urutkan Terdekat (GPS)
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#163A5C]"
            >
              <Plus className="h-4 w-4" />
              {showCreate ? 'Tutup Form' : 'Tambah Tempat Evakuasi'}
            </button>
          )}
        </div>
      </div>

      {refCoords && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs text-blue-950">
          <span>
            Jarak dihitung dari <strong>{refCoords.label}</strong> (
            <span className="font-mono-tabular">
              {refCoords.lat.toFixed(4)}, {refCoords.lon.toFixed(4)}
            </span>
            ) dan diurutkan dari posko paling dekat.
          </span>
          <button
            type="button"
            onClick={() => setRefCoords(null)}
            className="rounded border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-900 hover:bg-blue-100"
          >
            Reset Urutan
          </button>
        </div>
      )}

      {isAdmin && showCreate && (
        <form onSubmit={handleCreate} className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900">Tambah Lokasi Evakuasi Baru</h3>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">Nama Tempat Evakuasi</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="GOR Kecamatan Jatinegara"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Wilayah Terkait (Opsional)</label>
              <select
                value={newZoneId}
                onChange={(e) => setNewZoneId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
              >
                <option value="">Lintas Wilayah (Umum)</option>
                {zones.map((z) => (
                  <option key={z.zone_id} value={z.zone_id}>
                    {z.zone_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Kapasitas (Jiwa)</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={newCapacity}
                  onChange={(e) => setNewCapacity(Number(e.target.value))}
                  className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Status</label>
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value as ShelterStatus)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
                >
                  <option value="OPEN">OPEN</option>
                  <option value="FULL">FULL</option>
                  <option value="CLOSED">CLOSED</option>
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
                Simpan Posko
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama tempat evakuasi..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-[#0F2942] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          {(['ALL', 'OPEN', 'FULL', 'CLOSED'] as const).map((st) => (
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

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3">Nama Tempat Evakuasi</th>
                <th className="px-4 py-3">Wilayah</th>
                {refCoords && <th className="px-4 py-3 text-right">Jarak</th>}
                <th className="px-4 py-3 text-right">Kapasitas</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Koordinat</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredWithDistance.length === 0 ? (
                <tr>
                  <td colSpan={refCoords ? 7 : 6} className="px-4 py-10 text-center text-sm text-slate-500">
                    Tidak ada lokasi evakuasi yang sesuai filter.
                  </td>
                </tr>
              ) : (
                filteredWithDistance.map(({ shelter: sh, distanceKm }) => {
                  const cfg = SHELTER_STATUS_CONFIG[sh.status];
                  const isEditing = editingId === sh.shelter_id;
                  return (
                    <tr key={sh.shelter_id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 font-medium text-slate-900">
                          <Building2 className="h-4 w-4 shrink-0 text-[#0F2942]" />
                          <span>{sh.shelter_name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600">{sh.zone_name || 'Lintas Wilayah'}</td>
                      {refCoords && (
                        <td className="font-mono-tabular px-4 py-3.5 text-right text-xs font-semibold text-[#0F2942] whitespace-nowrap">
                          {distanceKm !== null ? formatDistanceId(distanceKm) : '-'}
                        </td>
                      )}
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        {isEditing && isAdmin ? (
                          <input
                            type="number"
                            min={1}
                            value={editCapacity}
                            onChange={(e) => setEditCapacity(Number(e.target.value))}
                            className="font-mono-tabular w-24 rounded border border-slate-300 px-2 py-1 text-right text-sm"
                          />
                        ) : (
                          <span className="font-mono-tabular font-semibold text-slate-900">
                            {sh.capacity} jiwa
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        {isEditing ? (
                          <select
                            value={editStatus}
                            onChange={(e) => setEditStatus(e.target.value as ShelterStatus)}
                            className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold"
                          >
                            <option value="OPEN">OPEN</option>
                            <option value="FULL">FULL</option>
                            <option value="CLOSED">CLOSED</option>
                          </select>
                        ) : (
                          <span className={`text-xs font-bold ${cfg.textClass}`}>{cfg.label}</span>
                        )}
                      </td>
                      <td className="font-mono-tabular px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                        {sh.lat.toFixed(4)}, {sh.lon.toFixed(4)}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => onFocusMap(sh.lat, sh.lon)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-100"
                          >
                            <MapPin className="h-3.5 w-3.5" />
                            Peta
                          </button>

                          {canUpdate && !isEditing && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(sh.shelter_id);
                                setEditStatus(sh.status);
                                setEditCapacity(sh.capacity);
                              }}
                              className="rounded-md bg-[#0F2942] px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#163A5C]"
                            >
                              Ubah Status
                            </button>
                          )}

                          {canUpdate && isEditing && (
                            <>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => handleSaveUpdate(sh.shelter_id)}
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
                              onClick={() => handleDelete(sh.shelter_id)}
                              aria-label="Hapus tempat evakuasi"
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
