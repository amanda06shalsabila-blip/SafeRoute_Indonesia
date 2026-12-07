import { useState, type FormEvent } from 'react';
import { MapPin, Pencil, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { formatTimestampId, RISK_CONFIG } from '../lib/gisStyles';
import type { EvacuationShelter, FloodZone, IncidentReport, RiskLevel, User, WaterStation } from '../types/gis';

interface ZonesViewProps {
  zones: FloodZone[];
  stations?: WaterStation[];
  shelters?: EvacuationShelter[];
  reports?: IncidentReport[];
  currentUser: User | null;
  draftPolygonVertices: [number, number][];
  onRequestPolygonDraw: () => void;
  onClearPolygonDraw: () => void;
  onFocusMap: (lat: number, lon: number) => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, kind?: 'success' | 'error') => void;
}

export function ZonesView({
  zones,
  stations = [],
  shelters = [],
  reports = [],
  currentUser,
  draftPolygonVertices,
  onRequestPolygonDraw,
  onClearPolygonDraw,
  onFocusMap,
  onRefresh,
  onNotify,
}: ZonesViewProps) {
  const isAdmin = currentUser?.role === 'ADMIN';
  const [riskFilter, setRiskFilter] = useState<'ALL' | RiskLevel>('ALL');
  const [showForm, setShowForm] = useState(false);
  const [editingZoneId, setEditingZoneId] = useState<number | null>(null);
  const [zoneName, setZoneName] = useState('');
  const [riskLevel, setRiskLevel] = useState<RiskLevel>('MEDIUM');
  const [coordsText, setCoordsText] = useState(
    '-6.210, 106.845\n-6.210, 106.855\n-6.220, 106.855\n-6.220, 106.845'
  );
  const [submitting, setSubmitting] = useState(false);

  const effectiveCoordsText =
    draftPolygonVertices.length > 0
      ? draftPolygonVertices.map(([lat, lon]) => `${lat}, ${lon}`).join('\n')
      : coordsText;

  const filtered = zones.filter((z) => riskFilter === 'ALL' || z.risk_level === riskFilter);

  function parseCoordinates(text: string): [number, number][] | null {
    const lines = text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 3) return null;
    const pts: [number, number][] = [];
    for (const line of lines) {
      const parts = line.split(/[,\s]+/).map(Number);
      if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
        return null;
      }
      pts.push([parts[0], parts[1]]);
    }
    return pts;
  }

  function startEdit(z: FloodZone) {
    setEditingZoneId(z.zone_id);
    setZoneName(z.zone_name);
    setRiskLevel(z.risk_level);
    onClearPolygonDraw();
    setCoordsText(z.coordinates.map(([lat, lon]) => `${lat}, ${lon}`).join('\n'));
    setShowForm(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseCoordinates(effectiveCoordsText);
    if (!parsed) {
      onNotify('Format koordinat poligon harus minimal 3 baris "latitude, longitude".', 'error');
      return;
    }

    setSubmitting(true);
    try {
      if (editingZoneId) {
        await api.updateZone(editingZoneId, {
          zone_name: zoneName,
          risk_level: riskLevel,
          coordinates: parsed,
        });
        onNotify('Wilayah rawan banjir (POLYGON) berhasil diperbarui.');
      } else {
        await api.createZone({
          zone_name: zoneName,
          risk_level: riskLevel,
          coordinates: parsed,
        });
        onNotify('Wilayah rawan banjir baru berhasil ditambahkan.');
      }
      await onRefresh();
      onClearPolygonDraw();
      setEditingZoneId(null);
      setZoneName('');
      setShowForm(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan zona banjir.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(zoneId: number) {
    setSubmitting(true);
    try {
      await api.deleteZone(zoneId);
      await onRefresh();
      onNotify('Wilayah rawan banjir berhasil dihapus.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus zona banjir.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Wilayah Rawan Banjir (POLYGON)</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Pemetaan poligon batas wilayah rawan banjir beserta pos pantau, posko evakuasi, dan laporan kejadian terkait.
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              setEditingZoneId(null);
              setZoneName('');
              onClearPolygonDraw();
              setShowForm((v) => !v);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#163A5C]"
          >
            <Plus className="h-4 w-4" />
            {showForm ? 'Tutup Editor Zona' : 'Tambah Zona Poligon'}
          </button>
        )}
      </div>

      {isAdmin && showForm && (
        <form onSubmit={handleSubmit} className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            {editingZoneId ? `Edit Zona #${editingZoneId}` : 'Buat Zona Rawan Banjir Baru'}
          </h3>
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Nama Wilayah / Kawasan</label>
                <input
                  type="text"
                  required
                  value={zoneName}
                  onChange={(e) => setZoneName(e.target.value)}
                  placeholder="Kawasan Bukit Duri Tebet Jakarta Selatan"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Tingkat Risiko Banjir</label>
                <select
                  value={riskLevel}
                  onChange={(e) => setRiskLevel(e.target.value as RiskLevel)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0F2942] focus:outline-none"
                >
                  <option value="LOW">LOW (Rendah)</option>
                  <option value="MEDIUM">MEDIUM (Sedang)</option>
                  <option value="HIGH">HIGH (Tinggi)</option>
                  <option value="CRITICAL">CRITICAL (Kritis)</option>
                </select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-700">
                  Titik Poligon (1 baris = latitude, longitude)
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onRequestPolygonDraw}
                    className="rounded-md border border-[#0F2942] px-2.5 py-1 text-[11px] font-semibold text-[#0F2942] hover:bg-slate-50"
                  >
                    Gambar di Peta
                  </button>
                  {draftPolygonVertices.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearPolygonDraw}
                      className="rounded-md border border-slate-300 px-2 py-1 text-[11px] text-slate-600"
                    >
                      Reset Titik
                    </button>
                  )}
                </div>
              </div>
              <textarea
                rows={4}
                required
                value={effectiveCoordsText}
                onChange={(e) => {
                  onClearPolygonDraw();
                  setCoordsText(e.target.value);
                }}
                className="font-mono-tabular mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-[#0F2942] focus:outline-none"
              />
              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C] disabled:opacity-50"
                >
                  {editingZoneId ? 'Perbarui Zona Poligon' : 'Simpan Zona Poligon'}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      <div className="flex items-center justify-end">
        <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          {(['ALL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const).map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => setRiskFilter(lvl)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                riskFilter === lvl ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lvl === 'ALL' ? 'Semua Risiko' : lvl}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3">Nama Wilayah Rawan Banjir</th>
                <th className="px-4 py-3">Tingkat Risiko</th>
                <th className="px-4 py-3">Aset &amp; Kejadian Terkait</th>
                <th className="px-4 py-3 text-right">Simpul Poligon</th>
                <th className="px-4 py-3">Terdaftar</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((z) => {
                const cfg = RISK_CONFIG[z.risk_level];
                const centerLat = z.coordinates.reduce((a, p) => a + p[0], 0) / z.coordinates.length;
                const centerLon = z.coordinates.reduce((a, p) => a + p[1], 0) / z.coordinates.length;
                const stationCount = stations.filter((s) => s.zone_id === z.zone_id).length;
                const activeReportCount = reports.filter(
                  (r) => r.zone_id === z.zone_id && r.status !== 'RESOLVED'
                ).length;
                const shelterCount = shelters.filter((sh) => sh.zone_id === z.zone_id).length;

                return (
                  <tr key={z.zone_id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 font-medium text-slate-900">
                        <ShieldAlert className="h-4 w-4 shrink-0" style={{ color: cfg.color }} />
                        <span>{z.zone_name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span className={`text-xs font-bold ${cfg.textClass}`}>{cfg.label}</span>
                    </td>
                    <td className="font-mono-tabular px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                      {stationCount} pos pantau · {activeReportCount} laporan aktif · {shelterCount} posko
                    </td>
                    <td className="font-mono-tabular px-4 py-3.5 text-right text-xs text-slate-600 whitespace-nowrap">
                      {z.coordinates.length} titik
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                      {formatTimestampId(z.created_at)}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onFocusMap(centerLat, centerLon)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-100"
                        >
                          <MapPin className="h-3.5 w-3.5" />
                          Peta
                        </button>
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => startEdit(z)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-100"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(z.zone_id)}
                              aria-label="Hapus zona"
                              className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
