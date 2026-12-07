import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Lock, Phone, RefreshCw, ShieldCheck, UserCheck, UserPlus, X } from 'lucide-react';
import { api, setAuthToken } from '../lib/api';
import { ROLE_LABELS } from '../lib/gisStyles';
import type { User, UserRole } from '../types/gis';

interface BuiltinAccount {
  user_id: number;
  full_name: string;
  phone_number: string;
  role: UserRole;
  is_activated: boolean;
}

interface AuthModalProps {
  isOpen: boolean;
  initialMode?: 'login' | 'register' | 'claim';
  onClose: () => void;
  onAuthenticated: (user: User) => void;
}

function drawCaptchaToCanvas(canvas: HTMLCanvasElement, text: string) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Clean slate paper backdrop
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#F1F5F9');
  grad.addColorStop(1, '#E2E8F0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle noise dots
  for (let i = 0; i < 42; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(15, 41, 66, 0.14)' : 'rgba(51, 65, 85, 0.14)';
    ctx.beginPath();
    ctx.arc(Math.random() * w, Math.random() * h, 1.2 + Math.random() * 1.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Interference lines
  for (let i = 0; i < 4; i++) {
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(15, 41, 66, 0.25)' : 'rgba(29, 78, 216, 0.22)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, Math.random() * h);
    ctx.bezierCurveTo(w * 0.35, Math.random() * h, w * 0.65, Math.random() * h, w, Math.random() * h);
    ctx.stroke();
  }

  // Render distorted characters
  const chars = text.split('');
  const palette = ['#0F2942', '#1E3A8A', '#0F172A', '#1E293B', '#0369A1'];
  const stepX = (w - 28) / Math.max(chars.length, 1);

  chars.forEach((ch, idx) => {
    const x = 16 + idx * stepX + stepX * 0.35;
    const y = h / 2 + 7 + (Math.random() * 6 - 3);
    const angle = (Math.random() - 0.5) * 0.42;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.font = '700 24px "JetBrains Mono", monospace';
    ctx.fillStyle = palette[idx % palette.length];
    ctx.textAlign = 'center';
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  });
}

export function AuthModal({ isOpen, initialMode = 'login', onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode === 'register' ? 'register' : 'login');
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [builtinLoadingPhone, setBuiltinLoadingPhone] = useState<string | null>(null);
  const [builtinAccounts, setBuiltinAccounts] = useState<BuiltinAccount[]>([]);

  // Registration Canvas CAPTCHA state
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaText, setCaptchaText] = useState('');
  const [captchaInput, setCaptchaInput] = useState('');
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const captchaCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const loadCaptcha = useCallback(async () => {
    setCaptchaLoading(true);
    setCaptchaInput('');
    try {
      const challenge = await api.getCaptcha();
      setCaptchaToken(challenge.captchaToken);
      setCaptchaText(challenge.challengeText);
    } catch {
      setError('Gagal memuat CAPTCHA. Periksa koneksi server Anda.');
    } finally {
      setCaptchaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setMode(initialMode === 'register' ? 'register' : 'login');
    setError(null);
    setBuiltinLoadingPhone(null);
    api
      .getBuiltinRoles()
      .then((res) => setBuiltinAccounts(res.accounts))
      .catch(() => setBuiltinAccounts([]));
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (isOpen && mode === 'register') {
      loadCaptcha();
    }
  }, [isOpen, mode, loadCaptcha]);

  useEffect(() => {
    if (mode === 'register' && captchaCanvasRef.current && captchaText) {
      drawCaptchaToCanvas(captchaCanvasRef.current, captchaText);
    }
  }, [mode, captchaText]);

  if (!isOpen) return null;

  async function handleOneClickBuiltinLogin(acc: BuiltinAccount) {
    setError(null);
    setBuiltinLoadingPhone(acc.phone_number);
    try {
      const res = await api.builtinLogin(acc.phone_number);
      setAuthToken(res.token);
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk dengan akun bawaan.');
    } finally {
      setBuiltinLoadingPhone(null);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'register') {
        if (!captchaToken || !captchaInput.trim()) {
          setError('Masukkan kode keamanan CAPTCHA sesuai gambar di kanvas.');
          setLoading(false);
          return;
        }
        const res = await api.register(fullName, phoneNumber, password, captchaToken, captchaInput);
        setAuthToken(res.token);
        onAuthenticated(res.user);
        onClose();
        return;
      }

      const res = await api.login(phoneNumber, password);
      setAuthToken(res.token);
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      const eObj = err as Error;
      setError(eObj.message || 'Gagal memproses autentikasi.');
      if (mode === 'register') {
        loadCaptcha();
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="flex min-h-full items-center justify-center py-4">
        <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          {/* Fixed Modal Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-6 py-4">
            <div>
              <h2 id="auth-modal-title" className="text-lg font-semibold text-slate-900">
                {mode === 'login' ? 'Masuk ke SafeRoute Indonesia' : 'Daftar Warga Baru (Citizen)'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {mode === 'login'
                  ? 'Akses cepat 1-klik tanpa sandi untuk akun bawaan atau login warga terdaftar'
                  : 'Registrasi akun baru dilindungi verifikasi Canvas CAPTCHA'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup dialog"
              className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Scrollable Modal Body */}
          <div className="flex-1 space-y-5 overflow-y-auto p-6">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`rounded-md px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                  mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Masuk (Semua Peran)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`rounded-md px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                  mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Daftar Warga Baru
              </button>
            </div>

            {mode === 'login' && builtinAccounts.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <UserCheck className="h-4 w-4 text-[#0F2942]" />
                  <span>Login Langsung Akun Bawaan (Tanpa Kata Sandi)</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  Klik salah satu kartu peran di bawah untuk langsung masuk ke dashboard Admin, Officer, atau Citizen.
                </p>

                <div className="mt-3 grid grid-cols-1 gap-2">
                  {builtinAccounts.map((acc) => {
                    const isBusy = builtinLoadingPhone === acc.phone_number;
                    return (
                      <button
                        key={acc.user_id}
                        type="button"
                        disabled={Boolean(builtinLoadingPhone)}
                        onClick={() => handleOneClickBuiltinLogin(acc)}
                        className="group flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-left transition-colors hover:border-[#0F2942] hover:bg-[#0F2942]/5 disabled:opacity-60"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-900">{acc.full_name}</div>
                          <div className="font-mono-tabular mt-0.5 text-[11px] text-slate-500">
                            {acc.phone_number} · Masuk langsung tanpa sandi
                          </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-bold text-[#0F2942]">
                          <span>{isBusy ? 'Memproses...' : acc.role}</span>
                          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {mode === 'login' && (
              <div className="relative flex items-center py-0.5">
                <div className="flex-grow border-t border-slate-200" />
                <span className="mx-3 shrink-0 text-[11px] font-medium text-slate-400">
                  Atau masuk dengan akun pendaftar baru
                </span>
                <div className="flex-grow border-t border-slate-200" />
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-fullname" className="block text-sm font-medium text-slate-700">
                    Nama Lengkap
                  </label>
                  <input
                    id="auth-fullname"
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Contoh: Budi Santoso"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0F2942] focus:outline-none focus:ring-2 focus:ring-[#0F2942]/15"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-phone" className="block text-sm font-medium text-slate-700">
                  Nomor Telepon
                </label>
                <div className="relative mt-1.5">
                  <Phone className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                  <input
                    id="auth-phone"
                    type="tel"
                    required
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="081234567899"
                    className="font-mono-tabular w-full rounded-lg border border-slate-300 py-2.5 pl-10 pr-3.5 text-sm text-slate-900 focus:border-[#0F2942] focus:outline-none focus:ring-2 focus:ring-[#0F2942]/15"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700">
                  Kata Sandi
                </label>
                <div className="relative mt-1.5">
                  <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan kata sandi (min. 6 karakter)"
                    className="w-full rounded-lg border border-slate-300 py-2.5 pl-10 pr-3.5 text-sm text-slate-900 focus:border-[#0F2942] focus:outline-none focus:ring-2 focus:ring-[#0F2942]/15"
                  />
                </div>
              </div>

              {mode === 'register' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="auth-captcha" className="text-xs font-semibold text-slate-700">
                      Verifikasi Keamanan (Canvas CAPTCHA)
                    </label>
                    <button
                      type="button"
                      onClick={loadCaptcha}
                      disabled={captchaLoading}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F2942] hover:underline disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${captchaLoading ? 'animate-spin' : ''}`} />
                      Muat Ulang
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <canvas
                      ref={captchaCanvasRef}
                      width={168}
                      height={48}
                      aria-label="Gambar kode CAPTCHA"
                      className="shrink-0 rounded-lg border border-slate-300 bg-slate-100 select-none"
                    />
                    <input
                      id="auth-captcha"
                      type="text"
                      required
                      maxLength={8}
                      value={captchaInput}
                      onChange={(e) => setCaptchaInput(e.target.value.toUpperCase())}
                      placeholder="Ketik 5 karakter"
                      className="font-mono-tabular min-w-[140px] flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold uppercase tracking-widest text-slate-900 focus:border-[#0F2942] focus:outline-none focus:ring-2 focus:ring-[#0F2942]/15"
                    />
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#163A5C] disabled:opacity-60"
              >
                {mode === 'register' ? <UserPlus className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
                <span>{loading ? 'Memproses...' : mode === 'register' ? 'Daftar Sebagai Citizen' : 'Masuk dengan Kata Sandi'}</span>
              </button>

              {mode === 'register' && (
                <p className="text-center text-xs text-slate-500">
                  Pendaftaran baru otomatis memperoleh peran {ROLE_LABELS.CITIZEN}.
                </p>
              )}
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
