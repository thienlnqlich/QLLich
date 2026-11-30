import { useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, AlertCircle, Loader2 } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { User } from '../types';

interface LoginViewProps {
  initialized: boolean;
  sessionNotice?: string;
  onAuthenticated: (user: User) => void;
}

export function LoginView({ initialized, sessionNotice = '', onAuthenticated }: LoginViewProps) {
  const [isSetup, setIsSetup] = useState(!initialized);
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('admin');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(sessionNotice);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (isSetup) {
        const res = await apiFetch<{ token: string; user: User }>('/api/auth/setup-admin', {
          method: 'POST',
          body: JSON.stringify({ username, email, fullName, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ token: string; user: User }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Đăng nhập thất bại.';
      setError(msg);
      if (msg.includes('đã được khởi tạo')) {
        setIsSetup(false);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-12">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:grid-cols-12">
        <div className="flex flex-col justify-between bg-slate-900 p-8 text-white lg:col-span-5">
          <div className="space-y-4">
            <div className="text-xs font-semibold tracking-wider text-teal-400">
              Hệ thống Điều hành Học vụ & Nhân sự
            </div>
            <h1 className="font-display text-2xl font-bold leading-snug text-white">
              EduHR Schedule &amp; Payroll
            </h1>
            <p className="text-sm leading-relaxed text-slate-300">
              Quản lý trường học, thời khóa biểu theo tiết, hồ sơ giáo viên nước ngoài (GVNN),
              cảnh báo hạn Visa và tính lương theo giờ giảng dạy thực tế.
            </p>
          </div>

          <div className="mt-8 space-y-3 border-t border-slate-800 pt-6 text-xs text-slate-300">
            <div className="font-semibold text-white">Phân quyền hệ thống</div>
            <div className="space-y-1.5">
              <div>Quản trị (Admin) · Toàn quyền hệ thống &amp; tài khoản</div>
              <div>Trưởng phòng Nhân sự · Duyệt lương, cảnh báo Email</div>
              <div>Nhân sự phòng NS · Lập TKB, phân công GVNN, theo dõi</div>
            </div>
          </div>
        </div>

        <div className="p-8 lg:col-span-7">
          <div className="mb-6">
            <div className="mb-2 flex items-center gap-2 text-teal-700">
              {isSetup ? <ShieldCheck className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
              <span className="text-sm font-semibold">
                {isSetup ? 'Khởi tạo lần đầu' : 'Đăng nhập hệ thống'}
              </span>
            </div>
            <h2 className="font-display text-xl font-bold text-slate-900">
              {isSetup ? 'Thiết lập tài khoản Quản trị viên' : 'Chào mừng trở lại'}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {isSetup
                ? 'Tạo tài khoản Quản trị (Admin) đầu tiên để kích hoạt hệ thống và phân quyền cho Trưởng phòng Nhân sự & Nhân sự.'
                : 'Đăng nhập bằng tên tài khoản hoặc email được cấp.'}
            </p>
          </div>

          {error && (
            <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {isSetup ? (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Họ và tên</label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Nguyễn Văn Quản Trị"
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Tên đăng nhập</label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="admin"
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Email quản trị</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@truonghoc.edu.vn"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Tên đăng nhập hoặc Email
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="admin hoặc email@congty.vn"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Mật khẩu</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Tối thiểu 6 ký tự"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-50"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {isSetup ? 'Tạo tài khoản Quản trị & Vào hệ thống' : 'Đăng nhập'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
