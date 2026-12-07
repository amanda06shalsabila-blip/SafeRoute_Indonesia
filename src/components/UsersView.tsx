import { useEffect, useState } from 'react';
import { Shield, Trash2, Users } from 'lucide-react';
import { api } from '../lib/api';
import { formatTimestampId, ROLE_LABELS } from '../lib/gisStyles';
import type { User, UserRole } from '../types/gis';

interface UsersViewProps {
  currentUser: User | null;
  onNotify: (message: string, kind?: 'success' | 'error') => void;
}

export function UsersView({ currentUser, onNotify }: UsersViewProps) {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);

  async function loadUsers() {
    setLoading(true);
    try {
      const res = await api.listUsers();
      setUsers(res.users);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat daftar pengguna.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (currentUser?.role === 'ADMIN') {
      loadUsers();
    }
  }, [currentUser?.role]);

  if (currentUser?.role !== 'ADMIN') {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <Shield className="mx-auto h-8 w-8 text-slate-400" />
        <h3 className="mt-3 text-base font-semibold text-slate-900">Akses Terbatas Khusus Admin</h3>
        <p className="mt-1 text-xs text-slate-500">
          Manajemen pengguna dan pengaturan peran hanya dapat diakses oleh akun berstatus ADMIN.
        </p>
      </div>
    );
  }

  async function handleRoleChange(userId: number, newRole: UserRole) {
    setBusyId(userId);
    try {
      await api.updateUserRole(userId, newRole);
      await loadUsers();
      onNotify('Peran pengguna berhasil diperbarui.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengubah peran pengguna.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteUser(userId: number) {
    setBusyId(userId);
    try {
      await api.deleteUser(userId);
      await loadUsers();
      onNotify('Akun pengguna berhasil dihapus.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus pengguna.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-semibold text-slate-900">Manajemen Pengguna & Pengaturan Peran</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Kelola akun Citizen, Officer, dan Admin yang terdaftar pada database SafeRoute Indonesia.
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3">Nama Lengkap</th>
                <th className="px-4 py-3">Nomor Telepon</th>
                <th className="px-4 py-3">Status Kata Sandi</th>
                <th className="px-4 py-3">Peran (Role)</th>
                <th className="px-4 py-3">Terdaftar</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                    Memuat data pengguna...
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const isSelf = u.user_id === currentUser.user_id;
                  return (
                    <tr key={u.user_id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 font-medium text-slate-900">
                          <Users className="h-4 w-4 text-[#0F2942]" />
                          <span>{u.full_name}</span>
                          {isSelf && <span className="text-[11px] font-semibold text-[#1D4ED8]">(Anda)</span>}
                        </div>
                      </td>
                      <td className="font-mono-tabular px-4 py-3 text-xs text-slate-700">{u.phone_number}</td>
                      <td className="px-4 py-3 text-xs">
                        {u.has_password ? (
                          <span className="font-medium text-emerald-700">Aktif (Bcrypt)</span>
                        ) : (
                          <span className="font-medium text-amber-700">Menunggu Aktivasi Awal</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Peran untuk ${u.full_name}`}
                          disabled={busyId === u.user_id || isSelf}
                          value={u.role}
                          onChange={(e) => handleRoleChange(u.user_id, e.target.value as UserRole)}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 disabled:bg-slate-100"
                        >
                          <option value="CITIZEN">{ROLE_LABELS.CITIZEN}</option>
                          <option value="OFFICER">{ROLE_LABELS.OFFICER}</option>
                          <option value="ADMIN">{ROLE_LABELS.ADMIN}</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{formatTimestampId(u.created_at)}</td>
                      <td className="px-4 py-3 text-right">
                        {!isSelf && (
                          <button
                            type="button"
                            disabled={busyId === u.user_id}
                            onClick={() => handleDeleteUser(u.user_id)}
                            aria-label={`Hapus ${u.full_name}`}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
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
