import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, Layers, LocateFixed } from 'lucide-react';
import {
  formatTimestampId,
  REPORT_STATUS_CONFIG,
  RISK_CONFIG,
  SHELTER_STATUS_CONFIG,
  STATION_STATUS_CONFIG,
} from '../lib/gisStyles';
import type {
  EvacuationShelter,
  FloodZone,
  IncidentReport,
  MapPickMode,
  RiskLevel,
  WaterStation,
} from '../types/gis';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type SelectedFeature =
  | { kind: 'zone'; item: FloodZone }
  | { kind: 'station'; item: WaterStation }
  | { kind: 'shelter'; item: EvacuationShelter }
  | { kind: 'report'; item: IncidentReport }
  | null;

interface GisMapProps {
  zones: FloodZone[];
  stations: WaterStation[];
  shelters: EvacuationShelter[];
  reports: IncidentReport[];
  pickMode: MapPickMode;
  pickedPoint?: { lat: number; lon: number } | null;
  quickPoint?: { lat: number; lon: number } | null;
  focusTarget?: { lat: number; lon: number; zoom?: number; key?: number } | null;
  onPointPicked?: (lat: number, lon: number) => void;
  onQuickPointSelect?: (lat: number, lon: number) => void;
  onPolygonVertexAdded?: (lat: number, lon: number) => void;
  onSelectFeature?: (feature: SelectedFeature) => void;
  heightClass?: string;
}

export function GisMap({
  zones,
  stations,
  shelters,
  reports,
  pickMode,
  pickedPoint,
  quickPoint,
  focusTarget,
  onPointPicked,
  onQuickPointSelect,
  onPolygonVertexAdded,
  onSelectFeature,
  heightClass = 'h-[520px] lg:h-[580px]',
}: GisMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const zonesLayerRef = useRef<L.LayerGroup | null>(null);
  const stationsLayerRef = useRef<L.LayerGroup | null>(null);
  const sheltersLayerRef = useRef<L.LayerGroup | null>(null);
  const reportsLayerRef = useRef<L.LayerGroup | null>(null);
  const draftLayerRef = useRef<L.LayerGroup | null>(null);

  const [showZones, setShowZones] = useState(true);
  const [showStations, setShowStations] = useState(true);
  const [showShelters, setShowShelters] = useState(true);
  const [showReports, setShowReports] = useState(true);
  const [riskFilter, setRiskFilter] = useState<'ALL' | RiskLevel>('ALL');
  const [basemap, setBasemap] = useState<'osm' | 'light' | 'grid'>('osm');
  const tileLayerRef = useRef<L.TileLayer | null>(null);

  const pickModeRef = useRef(pickMode);
  const onPointPickedRef = useRef(onPointPicked);
  const onQuickPointSelectRef = useRef(onQuickPointSelect);
  const onPolygonVertexAddedRef = useRef(onPolygonVertexAdded);

  pickModeRef.current = pickMode;
  onPointPickedRef.current = onPointPicked;
  onQuickPointSelectRef.current = onQuickPointSelect;
  onPolygonVertexAddedRef.current = onPolygonVertexAdded;

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [-6.31, 106.91],
      zoom: 11,
      zoomControl: true,
    });

    zonesLayerRef.current = L.layerGroup().addTo(map);
    stationsLayerRef.current = L.layerGroup().addTo(map);
    sheltersLayerRef.current = L.layerGroup().addTo(map);
    reportsLayerRef.current = L.layerGroup().addTo(map);
    draftLayerRef.current = L.layerGroup().addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      const mode = pickModeRef.current;
      const lat = Number(e.latlng.lat.toFixed(6));
      const lon = Number(e.latlng.lng.toFixed(6));
      if (mode.kind === 'point') {
        onPointPickedRef.current?.(lat, lon);
      } else if (mode.kind === 'polygon') {
        onPolygonVertexAddedRef.current?.(lat, lon);
      } else {
        onQuickPointSelectRef.current?.(lat, lon);
      }
    });

    mapRef.current = map;

    const timer = window.setTimeout(() => map.invalidateSize(), 150);
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      resizeObserver = new ResizeObserver(() => {
        map.invalidateSize();
      });
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      window.clearTimeout(timer);
      resizeObserver?.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Manage basemap tiles with automatic offline/slow-tile fallback
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    if (basemap === 'grid') return;

    let errorCount = 0;
    const url =
      basemap === 'osm'
        ? 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
        : 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
    const attribution =
      basemap === 'osm'
        ? '&copy; OpenStreetMap contributors'
        : '&copy; OpenStreetMap &copy; CARTO';

    const layer = L.tileLayer(url, { attribution, maxZoom: 19 });
    layer.on('tileerror', () => {
      errorCount += 1;
      if (errorCount >= 4) {
        setBasemap((current) => (current === 'osm' ? 'light' : current === 'light' ? 'grid' : 'grid'));
      }
    });
    layer.addTo(map);
    layer.bringToBack();
    tileLayerRef.current = layer;
  }, [basemap]);

  // Update cursor when in coordinate pick mode
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.style.cursor = pickMode.kind !== 'none' ? 'crosshair' : '';
  }, [pickMode]);

  // Focus specific coordinate when requested
  useEffect(() => {
    if (!focusTarget || !mapRef.current) return;
    mapRef.current.flyTo([focusTarget.lat, focusTarget.lon], focusTarget.zoom ?? 15, {
      duration: 0.6,
    });
  }, [focusTarget]);

  // Render GIS layers whenever data or filters change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const zGroup = zonesLayerRef.current!;
    const sGroup = stationsLayerRef.current!;
    const shGroup = sheltersLayerRef.current!;
    const rGroup = reportsLayerRef.current!;

    zGroup.clearLayers();
    sGroup.clearLayers();
    shGroup.clearLayers();
    rGroup.clearLayers();

    if (showZones) {
      const filteredZones = riskFilter === 'ALL' ? zones : zones.filter((z) => z.risk_level === riskFilter);
      for (const zone of filteredZones) {
        if (!zone.coordinates || zone.coordinates.length < 3) continue;
        const cfg = RISK_CONFIG[zone.risk_level];
        const poly = L.polygon(zone.coordinates, {
          color: cfg.color,
          weight: 2.5,
          fillColor: cfg.color,
          fillOpacity: cfg.fillOpacity,
        });
        poly.bindPopup(
          `<div style="min-width:210px">
            <div style="font-weight:700;color:#0F2942;margin-bottom:4px">${escapeHtml(zone.zone_name)}</div>
            <div style="font-size:12px;color:${cfg.color};font-weight:600">Risiko: ${escapeHtml(cfg.label)}</div>
            <div style="font-size:11px;color:#475569;margin-top:4px">Dibuat: ${escapeHtml(formatTimestampId(zone.created_at))}</div>
          </div>`
        );
        poly.on('click', () => onSelectFeature?.({ kind: 'zone', item: zone }));
        poly.addTo(zGroup);
      }
    }

    if (showStations) {
      for (const st of stations) {
        const cfg = STATION_STATUS_CONFIG[st.status];
        const icon = L.divIcon({
          className: 'saferoute-marker-icon',
          iconSize: [34, 34],
          iconAnchor: [17, 17],
          html: `<div style="width:34px;height:34px;border-radius:10px;background:#0F2942;border:2px solid #FFFFFF;box-shadow:0 3px 10px rgba(15,23,42,0.35);display:flex;flex-direction:column;align-items:center;justify-content:center;color:#FFFFFF;font-family:'JetBrains Mono',monospace;">
            <span style="font-size:10px;font-weight:700;line-height:1">${st.water_level_cm}</span>
            <span style="width:18px;height:3px;border-radius:2px;margin-top:2px;background:${cfg.color}"></span>
          </div>`,
        });
        const marker = L.marker([st.lat, st.lon], { icon });
        marker.bindPopup(
          `<div style="min-width:220px">
            <div style="font-size:11px;font-weight:600;color:#475569">POS PANTAU AIR</div>
            <div style="font-weight:700;color:#0F2942;margin:2px 0 4px">${escapeHtml(st.station_name)}</div>
            <div style="font-size:12px">Tinggi Air: <strong style="font-family:'JetBrains Mono',monospace">${st.water_level_cm} cm</strong> · <span style="color:${cfg.color};font-weight:700">${escapeHtml(cfg.label)}</span></div>
            <div style="font-size:11px;color:#64748B;margin-top:4px">Pembaruan: ${escapeHtml(formatTimestampId(st.updated_at))}</div>
          </div>`
        );
        marker.on('click', () => onSelectFeature?.({ kind: 'station', item: st }));
        marker.addTo(sGroup);
      }
    }

    if (showShelters) {
      for (const sh of shelters) {
        const cfg = SHELTER_STATUS_CONFIG[sh.status];
        const icon = L.divIcon({
          className: 'saferoute-marker-icon',
          iconSize: [30, 30],
          iconAnchor: [15, 15],
          html: `<div style="width:30px;height:30px;border-radius:9999px;background:${cfg.color};border:2.5px solid #FFFFFF;box-shadow:0 3px 10px rgba(15,23,42,0.32);display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-size:12px;font-weight:700;">E</div>`,
        });
        const marker = L.marker([sh.lat, sh.lon], { icon });
        marker.bindPopup(
          `<div style="min-width:210px">
            <div style="font-size:11px;font-weight:600;color:#475569">TEMPAT EVAKUASI</div>
            <div style="font-weight:700;color:#0F2942;margin:2px 0 4px">${escapeHtml(sh.shelter_name)}</div>
            <div style="font-size:12px">Kapasitas: <strong>${sh.capacity} orang</strong> · <span style="color:${cfg.color};font-weight:700">${escapeHtml(cfg.label)}</span></div>
          </div>`
        );
        marker.on('click', () => onSelectFeature?.({ kind: 'shelter', item: sh }));
        marker.addTo(shGroup);
      }
    }

    if (showReports) {
      for (const rep of reports) {
        const stCfg = REPORT_STATUS_CONFIG[rep.status];
        const pinColor = rep.water_depth_cm >= 70 ? '#DC2626' : rep.water_depth_cm >= 30 ? '#EA580C' : '#1D4ED8';
        const icon = L.divIcon({
          className: 'saferoute-marker-icon',
          iconSize: [26, 26],
          iconAnchor: [13, 13],
          html: `<div style="width:26px;height:26px;border-radius:6px;background:${pinColor};border:2px solid #FFFFFF;box-shadow:0 2px 8px rgba(15,23,42,0.3);display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-size:10px;font-weight:700;font-family:'JetBrains Mono',monospace;">${rep.water_depth_cm}</div>`,
        });
        const marker = L.marker([rep.lat, rep.lon], { icon });
        const areaLine = rep.area_name
          ? `<div style="font-size:11px;color:#0F2942;font-weight:600;margin-top:2px">${escapeHtml(rep.area_name)}</div>`
          : '';
        marker.bindPopup(
          `<div style="min-width:220px">
            <div style="font-size:11px;font-weight:600;color:#475569">LAPORAN GENANGAN #${rep.report_id}</div>
            ${areaLine}
            <div style="font-weight:600;color:#0F2942;margin:3px 0">${escapeHtml(rep.description)}</div>
            <div style="font-size:12px">Tinggi Genangan: <strong>${rep.water_depth_cm} cm</strong></div>
            <div style="font-size:11px;color:#475569;margin-top:3px">${escapeHtml(stCfg.label)}</div>
            <div style="font-size:11px;color:#64748B;margin-top:2px">Pelapor: ${escapeHtml(rep.reporter_name || 'Warga')} · ${escapeHtml(formatTimestampId(rep.reported_at))}</div>
          </div>`
        );
        marker.on('click', () => onSelectFeature?.({ kind: 'report', item: rep }));
        marker.addTo(rGroup);
      }
    }
  }, [zones, stations, shelters, reports, showZones, showStations, showShelters, showReports, riskFilter, onSelectFeature]);

  // Render temporary picked marker / draft polygon vertices / quick map click pin
  useEffect(() => {
    const dGroup = draftLayerRef.current;
    if (!dGroup) return;
    dGroup.clearLayers();

    if (pickedPoint && pickMode.kind === 'point') {
      const marker = L.circleMarker([pickedPoint.lat, pickedPoint.lon], {
        radius: 9,
        color: '#0F2942',
        weight: 3,
        fillColor: '#38BDF8',
        fillOpacity: 0.9,
      });
      marker.addTo(dGroup);
    }

    if (quickPoint && pickMode.kind === 'none') {
      L.circleMarker([quickPoint.lat, quickPoint.lon], {
        radius: 8,
        color: '#0F2942',
        weight: 3,
        fillColor: '#38BDF8',
        fillOpacity: 0.9,
      }).addTo(dGroup);
    }

    if (pickMode.kind === 'polygon' && pickMode.vertices.length > 0) {
      for (const [lat, lon] of pickMode.vertices) {
        L.circleMarker([lat, lon], {
          radius: 5,
          color: '#0F2942',
          weight: 2,
          fillColor: '#FFFFFF',
          fillOpacity: 1,
        }).addTo(dGroup);
      }
      if (pickMode.vertices.length >= 2) {
        L.polygon(pickMode.vertices, {
          color: '#1D4ED8',
          weight: 2,
          dashArray: '5, 5',
          fillColor: '#3B82F6',
          fillOpacity: 0.2,
        }).addTo(dGroup);
      }
    }
  }, [pickMode, pickedPoint, quickPoint]);

  function handleFitAll() {
    const map = mapRef.current;
    if (!map) return;
    const points: [number, number][] = [];
    for (const z of zones) points.push(...z.coordinates);
    for (const s of stations) points.push([s.lat, s.lon]);
    for (const sh of shelters) points.push([sh.lat, sh.lon]);
    for (const r of reports) points.push([r.lat, r.lon]);
    if (points.length > 0) {
      map.fitBounds(L.latLngBounds(points), { padding: [36, 36] });
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      {/* Map Layer & Risk Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Layers className="h-4 w-4 text-[#0F2942]" />
            Lapisan Peta:
          </span>
          <button
            type="button"
            onClick={() => setShowZones((v) => !v)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
              showZones
                ? 'border-[#0F2942] bg-[#0F2942] text-white'
                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            Poligon Zona ({zones.length})
          </button>
          <button
            type="button"
            onClick={() => setShowStations((v) => !v)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
              showStations
                ? 'border-[#0F2942] bg-[#0F2942] text-white'
                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            Pos Pantau ({stations.length})
          </button>
          <button
            type="button"
            onClick={() => setShowShelters((v) => !v)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
              showShelters
                ? 'border-[#0F2942] bg-[#0F2942] text-white'
                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            Evakuasi ({shelters.length})
          </button>
          <button
            type="button"
            onClick={() => setShowReports((v) => !v)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
              showReports
                ? 'border-[#0F2942] bg-[#0F2942] text-white'
                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            Laporan ({reports.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5">
            {(['ALL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setRiskFilter(lvl)}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  riskFilter === lvl ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lvl === 'ALL' ? 'Semua Risiko' : lvl}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5">
            {(
              [
                { id: 'osm', label: 'OSM' },
                { id: 'light', label: 'Terang' },
                { id: 'grid', label: 'Grid' },
              ] as const
            ).map((bm) => (
              <button
                key={bm.id}
                type="button"
                onClick={() => setBasemap(bm.id)}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  basemap === bm.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {bm.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleFitAll}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 whitespace-nowrap transition-colors hover:bg-slate-100"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            Fokus Semua
          </button>
        </div>
      </div>

      {/* Coordinate Picking Guidance Banner */}
      {pickMode.kind !== 'none' && (
        <div className="flex items-center justify-between gap-3 border-b border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-900">
          <div className="flex items-center gap-2 font-medium">
            <Crosshair className="h-4 w-4 shrink-0 text-blue-700" />
            {pickMode.kind === 'point'
              ? 'Mode Pilih Titik Aktif: Klik langsung area pada peta untuk menentukan koordinat lokasi.'
              : `Mode Gambar Poligon Aktif: Klik minimal 3 titik pada peta untuk membentuk batas zona (${pickMode.vertices.length} titik dipilih).`}
          </div>
          {pickedPoint && pickMode.kind === 'point' && (
            <span className="font-mono-tabular shrink-0 font-semibold text-blue-800">
              {pickedPoint.lat.toFixed(5)}, {pickedPoint.lon.toFixed(5)}
            </span>
          )}
        </div>
      )}

      {/* Map Canvas */}
      <div ref={containerRef} className={`w-full ${heightClass}`} />

      {/* Explicit GIS Legend Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-semibold text-slate-800">Legenda Risiko:</span>
          {(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const).map((lvl) => (
            <span key={lvl} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-3 w-3 rounded-sm border border-black/15"
                style={{ backgroundColor: RISK_CONFIG[lvl].color }}
              />
              <span>{lvl}</span>
            </span>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded bg-[#0F2942]" />
            <span>Pos Pantau (cm)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-full bg-[#16A34A]" />
            <span>Evakuasi OPEN</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded bg-[#EA580C]" />
            <span>Laporan Genangan</span>
          </span>
        </div>
      </div>
    </div>
  );
}
