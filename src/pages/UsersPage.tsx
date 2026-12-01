import { useEffect, useState, type FormEvent } from 'react';
import { Database, Mail, Plus, Shield, Trash2, X } from 'lucide-react';
import { apiFetch, getRoleLabel } from '../lib/api';
import { SearchableSelect } from '../components/SearchableSelect';
import type { User, UserRole } from '../types';

interface UsersPageProps {
  currentUser: User;
}

export function UsersPage({ currentUser }: UsersPageProps) {
  const [users, setUsers] = useState<User[]>([]);
  const [health, setHealth] = useState<{ databaseEngine: string; smtpConfigured: boolean } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('hr_manager');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const loadUsers = async () => {
    const [usersRes, healthRes] = await Promise.all([
      apiFetch<{ users: User[] }>('/api/users'),
      apiFetch<{ databaseEngine: string; smtpConfigured: boolean }>('/api/health'),
    ]);
    setUsers(usersRes.users || []);
    setHealth(healthRes);
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({ username, fullName, email, role, password }),
      });
      setModalOpen(false);
      setUsername('');
      setFullName('');
      setEmail('');
      setPassword('');
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo tài khoản.');
    } finally {
      setSaving(false);
    }
  };

  const handleRoleChange = async (userId: number, nextRole: UserRole) => {
    await apiFetch(`/api/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role: nextRole }),
    });
    await loadUsers();
  };

  const handleToggleActive = async (u: User) => {
    await apiFetch(`/api/users/${u.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: u.is_active !== 1 }),
    });
    await loadUsers();
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/api/users/${id}`, { method: 'DELETE' });
    await loadUsers();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Tài khoản &amp; Phân quyền Hệ thống</h1>
          <p className="text-sm text-slate-500">
            Cấp tài khoản cho Quản trị (Admin), Trưởng phòng Nhân sự (nhận cảnh báo Email) và Nhân sự phòng NS.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setError('');
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          Thêm tài khoản
        </button>
      </div>

      {/* Infrastructure & Integration Summary */}
      {health && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <Database className="mt-0.5 h-5 w-5 text-teal-700" />
            <div>
              <div className="text-xs font-semibold text-slate-500">Cơ sở dữ liệu (Turso / libSQL)</div>
              <div className="mt-0.5 text-sm font-bold text-slate-900">{health.databaseEngine}</div>
              <div className="mt-1 text-xs text-slate-500">
                Ràng buộc khóa chính &amp; khóa ngoại (`PRAGMA foreign_keys = ON`) đang kích hoạt. Cấu hình `TURSO_DATABASE_URL` &amp; `TURSO_AUTH_TOKEN` trong Secrets để đồng bộ Turso Cloud.
              </div>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <Mail className="mt-0.5 h-5 w-5 text-teal-700" />
            <div>
              <div className="text-xs font-semibold text-slate-500">Gửi Email Cảnh báo Trưởng phòng NS</div>
              <div className="mt-0.5 text-sm font-bold text-slate-900">
                {health.smtpConfigured ? 'SMTP đã cấu hình sẵn sàng' : 'Chưa cấu hình SMTP (đang ghi nhận trên hệ thống)'}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Thiết lập `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` trong Secrets để tự động gửi email cho tất cả tài khoản vai trò Trưởng phòng nhân sự.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Users Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">Họ và tên</th>
                <th className="px-4 py-3 font-semibold">Tên đăng nhập</th>
                <th className="px-4 py-3 font-semibold">Email</th>
                <th className="px-4 py-3 font-semibold">Vai trò phân quyền</th>
                <th className="px-4 py-3 font-semibold">Trạng thái</th>
                <th className="px-4 py-3 text-right font-semibold">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => {
                const isSelf = u.id === currentUser.id;
                return (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      <div className="flex items-center gap-2">
                        <Shield className="h-4 w-4 text-teal-700" />
                        <span>{u.full_name}</span>
                        {isSelf && <span className="text-xs font-normal text-slate-500">(Bạn)</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-700">{u.username}</td>
                    <td className="px-4 py-3 text-slate-600">{u.email}</td>
                    <td className="px-4 py-3">
                      <SearchableSelect
                        disabled={isSelf}
                        value={u.role}
                        onChange={(val) => handleRoleChange(u.id, val as UserRole)}
                        searchPlaceholder="Tìm vai trò..."
                        menuMinWidth={200}
                        options={[
                          { value: 'admin', label: getRoleLabel('admin') },
                          { value: 'hr_manager', label: getRoleLabel('hr_manager') },
                          { value: 'hr_staff', label: getRoleLabel('hr_staff') },
                        ]}
                        className="min-w-[170px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 disabled:bg-slate-50"
                      />
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <button
                        type="button"
                        disabled={isSelf}
                        onClick={() => handleToggleActive(u)}
                        className={`font-semibold ${
                          u.is_active === 1 ? 'text-emerald-700' : 'text-red-600'
                        } disabled:opacity-60`}
                      >
                        {u.is_active === 1 ? 'Đang hoạt động' : 'Đã khóa'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {!isSelf && (
                        <button
                          type="button"
                          onClick={() => handleDelete(u.id)}
                          title="Xóa tài khoản"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add User Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 className="font-display text-lg font-bold text-slate-900">Tạo tài khoản mới</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="p-6 space-y-4">
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {error}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Họ và tên *</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Tên đăng nhập *</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Vai trò *</label>
                  <SearchableSelect
                    value={role}
                    onChange={(val) => setRole(val as UserRole)}
                    searchPlaceholder="Tìm vai trò..."
                    options={[
                      { value: 'hr_manager', label: 'Trưởng phòng nhân sự' },
                      { value: 'hr_staff', label: 'Nhân sự phòng NS' },
                      { value: 'admin', label: 'Quản trị hệ thống' },
                    ]}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Email *</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="truongphongns@congty.vn"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Mật khẩu *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Tối thiểu 6 ký tự"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {saving ? 'Đang tạo...' : 'Tạo tài khoản'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
