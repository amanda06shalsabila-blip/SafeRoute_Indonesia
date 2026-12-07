import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Compass,
  LogIn,
  LogOut,
  Map as MapIcon,
  Menu,
  RefreshCw,
  ShieldAlert,
  Users,
  Waves,
  X,
} from 'lucide-react';
import { AuthModal } from './components/AuthModal';
import type { SelectedFeature } from './components/GisMap';
import { OverviewAndMapView } from './components/OverviewAndMapView';
import { ReportsView } from './components/ReportsView';
import { SheltersView } from './components/SheltersView';
import { UsersView } from './components/UsersView';
import { WaterStationsView } from './components/WaterStationsView';
import { ZonesView } from './components/ZonesView';
import { api, setAuthToken } from './lib/api';
import type { GisOverviewData, MapPickMode, NavSection, User } from './types/gis';

const NAV_LABELS: Record<NavSection, string> = {
  overview: 'Peta Geospasial & Dashboard',
  stations: 'Pemantauan Pos Pantau Air',
  reports: 'Laporan Kejadian Banjir',
  shelters: 'Lokasi Tempat Evakuasi',
  zones: 'Wilayah Rawan Banjir',
  users: 'Manajemen Pengguna & Peran',
};

const EMPTY_GIS_DATA: GisOverviewData = {
  stats: {
    totalZones: 0,
    highOrCriticalZones: 0,
    totalStations: 0,
    alertOrDangerStations: 0,
    totalReports: 0,
    pendingReports: 0,
    totalShelters: 0,
    openShelters: 0,
    openCapacity: 0,
  },
  zones: [],
  stations: [],
  shelters: [],
  reports: [],
  databaseEngine: 'mysql',
};

export default function App() {
  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [data, setData] = useState<GisOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register' | 'claim'>('login');

  const [selectedFeature, setSelectedFeature] = useState<SelectedFeature>(null);
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lon: number; zoom?: number; key?: number } | null>(null);

  const [pickMode, setPickMode] = useState<MapPickMode>({ kind: 'none' });
  const [returnSectionAfterPick, setReturnSectionAfterPick] = useState<NavSection>('reports');
  const [pickedPoint, setPickedPoint] = useState<{ lat: number; lon: number; areaName?: string } | null>(null);
  const [draftPolygonVertices, setDraftPolygonVertices] = useState<[number, number][]>([]);

  const [toast, setToast] = useState<{ message: string; kind: 'success' | 'error' } | null>(null);

  const showToast = useCallback((message: string, kind: 'success' | 'error' = 'success') => {
    setToast({ message, kind });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const fetchOverview = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await api.getOverview();
      setData(res);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Gagal memuat data GIS.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  function handleLogout() {
    setAuthToken(null);
    setCurrentUser(null);
    if (activeNav === 'users') setActiveNav('overview');
    showToast('Anda telah keluar dari sesi SafeRoute Indonesia.');
  }

  function handleFocusMap(lat: number, lon: number) {
    setActiveNav('overview');
    setFocusTarget({ lat, lon, zoom: 15, key: Date.now() });
  }

  function handleStartPointPick(purpose: 'report' | 'station' | 'shelter', returnTo: NavSection) {
    setReturnSectionAfterPick(returnTo);
    setPickMode({ kind: 'point', purpose });
    setActiveNav('overview');
    showToast('Klik lokasi pada peta untuk memilih titik koordinat.');
  }

  function handleStartPolygonDraw() {
    setReturnSectionAfterPick('zones');
    setDraftPolygonVertices([]);
    setPickMode({ kind: 'polygon', vertices: [] });
    setActiveNav('overview');
    showToast('Klik minimal 3 titik pada peta untuk membentuk poligon zona.');
  }

  function handlePointPicked(lat: number, lon: number) {
    setPickedPoint({ lat, lon });
  }

  function handlePolygonVertexAdded(lat: number, lon: number) {
    setDraftPolygonVertices((prev) => {
      const next: [number, number][] = [...prev, [lat, lon]];
      setPickMode({ kind: 'polygon', vertices: next });
      return next;
    });
  }

  function finishPicking() {
    setPickMode({ kind: 'none' });
    setActiveNav(returnSectionAfterPick);
  }

  const navItems: Array<{ id: NavSection; label: string; icon: typeof MapIcon; adminOnly?: boolean }> = [
    { id: 'overview', label: 'Peta & Dashboard', icon: MapIcon },
    { id: 'stations', label: 'Pos Pantau Air', icon: Waves },
    { id: 'reports', label: 'Laporan Banjir', icon: AlertTriangle },
    { id: 'shelters', label: 'Tempat Evakuasi', icon: Building2 },
    { id: 'zones', label: 'Wilayah Rawan', icon: ShieldAlert },
    { id: 'users', label: 'Manajemen User', icon: Users, adminOnly: true },
  ];

  const visibleNavItems = navItems.filter((item) => !item.adminOnly || currentUser?.role === 'ADMIN');

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Navy Sidebar */}
      <aside className="hidden w-[264px] shrink-0 flex-col justify-between bg-[#0F2942] text-white lg:flex">
        <div>
          <div className="flex items-center gap-3 border-b border-white/10 px-6 py-5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10">
              <Compass className="h-5 w-5 text-sky-300" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-base font-bold tracking-tight">SafeRoute Indonesia</div>
              <div className="text-xs text-slate-300">SIG Pemantauan Banjir</div>
            </div>
          </div>

          <nav className="space-y-1 px-3 py-5" aria-label="Navigasi Utama">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveNav(item.id)}
                  className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-white text-[#0F2942] font-semibold'
                      : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-white/10 p-4 text-xs text-slate-300">
          {currentUser ? (
            <div className="space-y-2">
              <div className="font-semibold text-white">{currentUser.full_name}</div>
              <div className="font-mono-tabular text-[11px] text-slate-300">
                {currentUser.phone_number} · {currentUser.role}
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-white/20 px-3 py-2 text-xs font-semibold text-white hover:bg-white/10"
              >
                <LogOut className="h-3.5 w-3.5" />
                Keluar
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-slate-300">Masuk untuk melapor banjir atau mengelola data lapangan.</p>
              <button
                type="button"
                onClick={() => {
                  setAuthInitialMode('login');
                  setAuthModalOpen(true);
                }}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-[#0F2942] hover:bg-slate-100"
              >
                <LogIn className="h-3.5 w-3.5" />
                Masuk / Daftar
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative flex w-72 max-w-[85vw] flex-col justify-between bg-[#0F2942] text-white">
            <div>
              <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
                <span className="text-base font-bold">SafeRoute Indonesia</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Tutup menu"
                  className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="space-y-1 px-3 py-4">
                {visibleNavItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeNav === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveNav(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-3 text-left text-sm font-medium ${
                        active ? 'bg-white text-[#0F2942] font-semibold' : 'text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
            <div className="border-t border-white/10 p-4">
              {currentUser ? (
                <button
                  type="button"
                  onClick={() => {
                    handleLogout();
                    setMobileMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/20 px-3 py-2.5 text-xs font-semibold text-white"
                >
                  <LogOut className="h-4 w-4" />
                  Keluar ({currentUser.role})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setAuthInitialMode('login');
                    setAuthModalOpen(true);
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-white px-3 py-2.5 text-xs font-semibold text-[#0F2942]"
                >
                  <LogIn className="h-4 w-4" />
                  Masuk / Daftar
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar Contract: Breadcrumb on Left, Single Primary Action on Right */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-slate-500">
                SafeRoute Indonesia / {NAV_LABELS[activeNav]}
              </div>
              <h1 className="truncate text-base font-bold text-slate-900 sm:text-lg">
                {NAV_LABELS[activeNav]}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {currentUser ? (
              <div className="hidden items-center gap-2 text-xs text-slate-600 sm:flex">
                <span className="font-semibold text-slate-900">{currentUser.full_name}</span>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-[#0F2942]">{currentUser.role}</span>
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => {
                if (!currentUser) {
                  setAuthInitialMode('login');
                  setAuthModalOpen(true);
                } else {
                  setActiveNav('reports');
                }
              }}
              className="rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#163A5C]"
            >
              {currentUser ? 'Laporkan Genangan' : 'Masuk / Daftar'}
            </button>
          </div>
        </header>

        {/* Active Coordinate Pick Banner */}
        {pickMode.kind !== 'none' && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-200 bg-blue-50 px-6 py-3 text-xs text-blue-950">
            <div>
              {pickMode.kind === 'point'
                ? 'Klik lokasi di peta untuk mengisi koordinat, lalu tekan tombol Selesai Pilih Lokasi.'
                : `Klik titik batas poligon di peta (${draftPolygonVertices.length} titik terpilih).`}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPickMode({ kind: 'none' })}
                className="rounded-md border border-blue-300 bg-white px-3 py-1.5 font-medium text-blue-800 hover:bg-blue-100"
              >
                Batalkan
              </button>
              <button
                type="button"
                onClick={finishPicking}
                className="rounded-md bg-[#0F2942] px-3 py-1.5 font-semibold text-white hover:bg-[#163A5C]"
              >
                Selesai & Kembali ke Form
              </button>
            </div>
          </div>
        )}

        {/* Workspace Main Body */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {loading && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white p-5" />
                ))}
              </div>
              <div className="h-[480px] animate-pulse rounded-xl border border-slate-200 bg-white" />
            </div>
          )}

          {!loading && loadError && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
              <div className="min-w-0">
                <p className="font-semibold text-amber-950">
                  Peta tetap ditampilkan, tetapi sinkronisasi basis data MySQL belum berhasil: {loadError}
                </p>
                <p className="mt-0.5 text-amber-800">
                  Pastikan layanan MySQL Laragon dan server back-end berjalan, lalu klik Muat Ulang Data.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchOverview}
                className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#0F2942] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#163A5C]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Muat Ulang Data
              </button>
            </div>
          )}

          {!loading && (() => {
            const activeData = data ?? EMPTY_GIS_DATA;
            return (
              <>
                {activeNav === 'overview' && (
                  <OverviewAndMapView
                    data={activeData}
                  currentUser={currentUser}
                  selectedFeature={selectedFeature}
                  focusTarget={focusTarget}
                  pickMode={pickMode}
                  pickedPoint={pickedPoint}
                  onSelectFeature={setSelectedFeature}
                  onPointPicked={handlePointPicked}
                  onPolygonVertexAdded={handlePolygonVertexAdded}
                  onNavigate={setActiveNav}
                  onStartReportFromMap={(prefill) => {
                    if (prefill) {
                      setPickedPoint({ lat: prefill.lat, lon: prefill.lon, areaName: prefill.areaName });
                    }
                    setActiveNav('reports');
                  }}
                  onOpenAuth={() => {
                    setAuthInitialMode('login');
                    setAuthModalOpen(true);
                  }}
                />
              )}

              {activeNav === 'stations' && (
                <WaterStationsView
                  stations={activeData.stations}
                  zones={activeData.zones}
                  currentUser={currentUser}
                  pickedCoords={pickedPoint}
                  onRequestMapPick={() => handleStartPointPick('station', 'stations')}
                  onFocusMap={handleFocusMap}
                  onRefresh={fetchOverview}
                  onNotify={showToast}
                />
              )}

              {activeNav === 'reports' && (
                <ReportsView
                  reports={activeData.reports}
                  zones={activeData.zones}
                  shelters={activeData.shelters}
                  currentUser={currentUser}
                  pickedCoords={pickedPoint}
                  onRequestMapPick={() => handleStartPointPick('report', 'reports')}
                  onFocusMap={handleFocusMap}
                  onOpenAuth={() => {
                    setAuthInitialMode('login');
                    setAuthModalOpen(true);
                  }}
                  onRefresh={fetchOverview}
                  onNotify={showToast}
                />
              )}

              {activeNav === 'shelters' && (
                <SheltersView
                  shelters={activeData.shelters}
                  zones={activeData.zones}
                  currentUser={currentUser}
                  pickedCoords={pickedPoint}
                  onRequestMapPick={() => handleStartPointPick('shelter', 'shelters')}
                  onFocusMap={handleFocusMap}
                  onRefresh={fetchOverview}
                  onNotify={showToast}
                />
              )}

              {activeNav === 'zones' && (
                <ZonesView
                  zones={activeData.zones}
                  stations={activeData.stations}
                  shelters={activeData.shelters}
                  reports={activeData.reports}
                  currentUser={currentUser}
                  draftPolygonVertices={draftPolygonVertices}
                  onRequestPolygonDraw={handleStartPolygonDraw}
                  onClearPolygonDraw={() => setDraftPolygonVertices([])}
                  onFocusMap={handleFocusMap}
                  onRefresh={fetchOverview}
                  onNotify={showToast}
                />
              )}

              {activeNav === 'users' && <UsersView currentUser={currentUser} onNotify={showToast} />}
              </>
            );
          })()}
        </main>

        {/* Quiet Copyright Footer */}
        <footer className="border-t border-slate-200 bg-white px-6 py-3 text-xs text-slate-500">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
            <span>SafeRoute Indonesia · Sistem Informasi Geografis Pemantauan Genangan & Evakuasi</span>
            <span>Data spasial berbasis koordinat WGS 84 (SRID 4326)</span>
          </div>
        </footer>
      </div>

      {/* Auth Modal */}
      <AuthModal
        isOpen={authModalOpen}
        initialMode={authInitialMode}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(user) => {
          setCurrentUser(user);
          showToast(`Selamat datang, ${user.full_name} (${user.role}).`);
        }}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-lg border px-4 py-3 text-xs font-semibold shadow-lg transition-all ${
            toast.kind === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-white text-slate-900'
          }`}
        >
          <CheckCircle2
            className={`h-4 w-4 shrink-0 ${toast.kind === 'error' ? 'text-red-600' : 'text-emerald-600'}`}
          />
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
