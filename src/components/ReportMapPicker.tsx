import { useEffect, useRef, useState, type FormEvent } from 'react';
import L from 'leaflet';
import { LocateFixed, MapPin, Search } from 'lucide-react';
import { api } from '../lib/api';
import { RISK_CONFIG } from '../lib/gisStyles';
import type { FloodZone } from '../types/gis';

interface GeocodeResult {
  display_name: string;
  lat: number;
  lon: number;
  source: 'database' | 'osm';
}

interface ReportMapPickerProps {
  zones: FloodZone[];
  lat: number;
  lon: number;
  areaName?: string;
  detectingArea?: boolean;
  onCoordinateChange: (lat: number, lon: number, source: 'map' | 'search', suggestedArea?: string) => void;
}

export function ReportMapPicker({
  zones,
  lat,
  lon,
  areaName,
  detectingArea,
  onCoordinateChange,
}: ReportMapPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const zonesLayerRef = useRef<L.LayerGroup | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const onChangeRef = useRef(onCoordinateChange);
  onChangeRef.current = onCoordinateChange;

  const [basemap, setBasemap] = useState<'osm' | 'light' | 'grid'>('osm');
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<GeocodeResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Initialize embedded Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [lat, lon],
      zoom: 15,
      zoomControl: true,
    });

    zonesLayerRef.current = L.layerGroup().addTo(map);

    const pinIcon = L.divIcon({
      className: 'saferoute-marker-icon',
      iconSize: [34, 34],
      iconAnchor: [17, 34],
      html: `<div style="display:flex;flex-direction:column;align-items:center;">
        <div style="width:28px;height:28px;border-radius:9999px;background:#0F2942;border:3px solid #FFFFFF;box-shadow:0 4px 12px rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;">
          <div style="width:8px;height:8px;border-radius:9999px;background:#38BDF8;"></div>
        </div>
        <div style="width:2px;height:6px;background:#0F2942;"></div>
      </div>`,
    });

    const marker = L.marker([lat, lon], {
      draggable: true,
      icon: pinIcon,
    }).addTo(map);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      onChangeRef.current(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)), 'map');
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const clickedLat = Number(e.latlng.lat.toFixed(6));
      const clickedLon = Number(e.latlng.lng.toFixed(6));
      marker.setLatLng([clickedLat, clickedLon]);
      onChangeRef.current(clickedLat, clickedLon, 'map');
    });

    mapRef.current = map;
    markerRef.current = marker;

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
      markerRef.current = null;
      tileLayerRef.current = null;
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
        setBasemap((current) => (current === 'osm' ? 'light' : 'grid'));
      }
    });
    layer.addTo(map);
    layer.bringToBack();
    tileLayerRef.current = layer;
  }, [basemap]);

  // Draw flood zone polygons for spatial reference
  useEffect(() => {
    const group = zonesLayerRef.current;
    if (!group) return;
    group.clearLayers();
    for (const z of zones) {
      if (!z.coordinates || z.coordinates.length < 3) continue;
      const cfg = RISK_CONFIG[z.risk_level];
      L.polygon(z.coordinates, {
        color: cfg.color,
        weight: 2,
        fillColor: cfg.color,
        fillOpacity: cfg.fillOpacity,
      })
        .bindTooltip(`${z.zone_name} (${z.risk_level})`, { sticky: true })
        .addTo(group);
    }
  }, [zones]);

  // Sync marker position and map center when coordinates change externally
  useEffect(() => {
    if (!mapRef.current || !markerRef.current) return;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const current = markerRef.current.getLatLng();
    if (Math.abs(current.lat - lat) > 0.000001 || Math.abs(current.lng - lon) > 0.000001) {
      markerRef.current.setLatLng([lat, lon]);
      mapRef.current.panTo([lat, lon], { animate: true });
    }
  }, [lat, lon]);

  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    const raw = searchQuery.trim();
    if (!raw) return;
    setSearchError(null);
    setSearchResults([]);

    // Check if user entered coordinates directly (e.g., "-6.230, 106.867" or "-6.230 106.867")
    const coordMatch = raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (coordMatch) {
      const parsedLat = Number(coordMatch[1]);
      const parsedLon = Number(coordMatch[2]);
      if (parsedLat >= -90 && parsedLat <= 90 && parsedLon >= -180 && parsedLon <= 180) {
        const cleanLat = Number(parsedLat.toFixed(6));
        const cleanLon = Number(parsedLon.toFixed(6));
        markerRef.current?.setLatLng([cleanLat, cleanLon]);
        mapRef.current?.setView([cleanLat, cleanLon], 16);
        onCoordinateChange(cleanLat, cleanLon, 'search');
        return;
      }
      setSearchError('Koordinat di luar jangkauan valid (Latitude -90..90, Longitude -180..180).');
      return;
    }

    if (raw.length < 2) {
      setSearchError('Masukkan minimal 2 karakter nama tempat atau pasangan latitude, longitude.');
      return;
    }

    setSearching(true);
    try {
      const res = await api.geocodeLocation(raw);
      if (res.results.length === 0) {
        setSearchError('Lokasi tidak ditemukan. Coba nama jalan/kelurahan/kecamatan lain atau masukkan koordinat.');
      } else {
        setSearchResults(res.results);
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Gagal mencari lokasi.');
    } finally {
      setSearching(false);
    }
  }

  function handleSelectResult(item: GeocodeResult) {
    setSearchResults([]);
    setSearchQuery(item.display_name);
    markerRef.current?.setLatLng([item.lat, item.lon]);
    mapRef.current?.setView([item.lat, item.lon], 16);
    onCoordinateChange(item.lat, item.lon, 'search', item.display_name);
  }

  function handleUseCurrentGps() {
    if (!navigator.geolocation) {
      setSearchError('Browser tidak mendukung geolokasi perangkat.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const gpsLat = Number(pos.coords.latitude.toFixed(6));
        const gpsLon = Number(pos.coords.longitude.toFixed(6));
        markerRef.current?.setLatLng([gpsLat, gpsLon]);
        mapRef.current?.setView([gpsLat, gpsLon], 16);
        onCoordinateChange(gpsLat, gpsLon, 'map');
      },
      () => {
        setSearchError('Tidak dapat membaca lokasi GPS perangkat. Tandai titik langsung pada peta.');
      }
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
      {/* Search Bar & Basemap Controls */}
      <div className="border-b border-slate-200 bg-slate-50 p-3">
        <form onSubmit={handleSearch} className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama jalan/kelurahan/kecamatan atau lat, lon"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-[#0F2942] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="rounded-lg bg-[#0F2942] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#163A5C] disabled:opacity-60"
          >
            {searching ? 'Mencari...' : 'Cari Lokasi'}
          </button>
          <button
            type="button"
            onClick={handleUseCurrentGps}
            title="Gunakan Lokasi GPS Saya"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-100"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            GPS Saya
          </button>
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
        </form>

        {searchError && <p className="mt-2 text-xs font-medium text-red-600">{searchError}</p>}

        {searchResults.length > 0 && (
          <div className="mt-2 max-h-44 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-sm">
            {searchResults.map((res, idx) => (
              <button
                key={`${res.lat}-${res.lon}-${idx}`}
                type="button"
                onClick={() => handleSelectResult(res)}
                className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left text-xs hover:bg-slate-50"
              >
                <span className="flex items-start gap-2 text-slate-800">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0F2942]" />
                  <span>{res.display_name}</span>
                </span>
                <span className="font-mono-tabular shrink-0 text-[11px] text-slate-500">
                  {res.lat.toFixed(4)}, {res.lon.toFixed(4)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Embedded Map */}
      <div ref={containerRef} className="h-[420px] w-full flex-1 cursor-crosshair lg:min-h-[520px]" />

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
        <div className="min-w-0 truncate">
          {detectingArea ? (
            <span className="font-medium text-blue-700">Mendeteksi Jalan, Kelurahan/Desa, Kecamatan, dan Kota...</span>
          ) : areaName ? (
            <span className="font-semibold text-[#0F2942]">Lokasi Terpilih: {areaName}</span>
          ) : (
            <span>Klik area mana pun di peta atau geser pin biru untuk mengisi alamat daerah otomatis.</span>
          )}
        </div>
        <span className="font-mono-tabular shrink-0 font-semibold text-slate-700">
          {lat.toFixed(6)}, {lon.toFixed(6)}
        </span>
      </div>
    </div>
  );
}
