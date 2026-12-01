import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Building2,
  CalendarDays,
  FileUp,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch, getRoleLabel, setAuthToken, setUnauthorizedHandler } from './lib/api';
import { preloadLocalPdfParser } from './lib/localPdfParser';
import { LoginView } from './components/LoginView';
import { PdfImportModal } from './components/PdfImportModal';
import { DashboardPage } from './pages/DashboardPage';
import { SchoolsPage } from './pages/SchoolsPage';
import { TeachersPage } from './pages/TeachersPage';
import { TimetablePage } from './pages/TimetablePage';
import { PayrollPage } from './pages/PayrollPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { UsersPage } from './pages/UsersPage';
import type {
  ClassItem,
  DashboardData,
  NotificationItem,
  School,
  Teacher,
  User,
} from './types';

type TabKey = 'dashboard' | 'schools' | 'teachers' | 'timetable' | 'payroll' | 'notifications' | 'users';

const TAB_LABELS: Record<TabKey, string> = {
  dashboard: 'Tổng quan điều hành',
  schools: 'Trường học & Lớp học',
  teachers: 'Hồ sơ GVNN & Trợ giảng',
  timetable: 'Thời khóa biểu & Phân công',
  payroll: 'Tính lương GV & Trợ giảng',
  notifications: 'Trung tâm Cảnh báo',
  users: 'Tài khoản & Phân quyền',
};

export default function App() {
  const [checkingInit, setCheckingInit] = useState(true);
  const [initialized, setInitialized] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [sessionNotice, setSessionNotice] = useState('');

  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');
  const [timetableFocus, setTimetableFocus] = useState<{
    schoolId?: number;
    weekStartDate?: string;
    viewMode?: 'grid' | 'detailed';
    nonce: number;
  } | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);

  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [schools, setSchools] = useState<School[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  useEffect(() => {
    apiFetch<{ initialized: boolean }>('/api/auth/status')
      .then((res) => setInitialized(res.initialized))
      .catch(() => setInitialized(true))
      .finally(() => setCheckingInit(false));
  }, []);

  const refreshAllData = useCallback(async () => {
    if (!user) return;
    setLoadingData(true);
    try {
      const [dashRes, schRes, clsRes, tchRes, notifRes] = await Promise.all([
        apiFetch<DashboardData>('/api/dashboard'),
        apiFetch<{ schools: School[] }>('/api/schools'),
        apiFetch<{ classes: ClassItem[] }>('/api/classes'),
        apiFetch<{ teachers: Teacher[] }>('/api/teachers'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setDashboardData(dashRes);
      setSchools(schRes.schools || []);
      setClasses(clsRes.classes || []);
      setTeachers(tchRes.teachers || []);
      setNotifications(notifRes.notifications || []);
    } catch {
      // Errors surfaced in respective tabs if needed
    } finally {
      setLoadingData(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      refreshAllData();
      preloadLocalPdfParser();
    }
  }, [user, refreshAllData]);

  useEffect(() => {
    setUnauthorizedHandler((msg) => {
      setUser(null);
      setSessionNotice(
        msg
          ? `${msg} Vui lòng đăng nhập lại.`
          : 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
      );
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const handleLogout = () => {
    setAuthToken(null);
    setSessionNotice('');
    setUser(null);
    setActiveTab('dashboard');
  };

  if (checkingInit) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Đang khởi tạo hệ thống...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        initialized={initialized}
        sessionNotice={sessionNotice}
        onAuthenticated={(u) => {
          setInitialized(true);
          setSessionNotice('');
          setUser(u);
        }}
      />
    );
  }

  const unreadCount = notifications.filter((n) => n.is_read === 0).length;

  const navItems: Array<{
    key: TabKey;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
    adminOnly?: boolean;
  }> = [
    { key: 'dashboard', label: 'Tổng quan', icon: LayoutDashboard },
    { key: 'schools', label: 'Trường & Lớp', icon: Building2 },
    { key: 'teachers', label: 'GVNN & Trợ giảng', icon: Users },
    { key: 'timetable', label: 'Thời khóa biểu', icon: CalendarDays },
    { key: 'payroll', label: 'Tính lương GV & TG', icon: Wallet },
    { key: 'notifications', label: 'Cảnh báo', icon: Bell, badge: unreadCount },
    { key: 'users', label: 'Phân quyền', icon: ShieldCheck, adminOnly: true },
  ];

  const visibleNavItems = navItems.filter((item) => !item.adminOnly || user.role === 'admin');

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col bg-slate-900 text-slate-200 lg:flex print:hidden">
        <div className="border-b border-slate-800 px-5 py-5">
          <div className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap">
            EduHR Payroll
          </div>
          <div className="mt-1 text-xs text-slate-400">Quản lý TKB &amp; Lương GVNN</div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`flex w-full items-center justify-between rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="font-mono-num text-xs font-bold text-amber-300">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4 text-xs">
          <div className="font-semibold text-white truncate">{user.full_name}</div>
          <div className="mt-0.5 text-slate-400 truncate">{getRoleLabel(user.role)}</div>
          <button
            type="button"
            onClick={handleLogout}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            Đăng xuất
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-64 flex-col bg-slate-900 text-slate-200">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
              <span className="font-display text-base font-bold text-white">EduHR Payroll</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.key);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-3.5 py-2.5 text-sm font-medium ${
                      active ? 'bg-teal-700 text-white' : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span className="font-mono-num text-xs font-bold text-amber-300">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-slate-800 p-4">
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200"
              >
                <LogOut className="h-3.5 w-3.5" />
                Đăng xuất
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3.5 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="truncate text-sm text-slate-500">
              <span>EduHR</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="font-semibold text-slate-900">{TAB_LABELS[activeTab]}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('notifications')}
              className="relative inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Bell className="h-3.5 w-3.5 text-slate-600" />
              <span>Cảnh báo</span>
              {unreadCount > 0 && (
                <span className="font-mono-num font-bold text-red-600">({unreadCount})</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setPdfModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <FileUp className="h-3.5 w-3.5" />
              Nhập Ảnh / PDF / Word / Excel
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-6 print:p-0">
          {activeTab === 'dashboard' && (
            <DashboardPage
              data={dashboardData}
              loading={loadingData}
              onRefresh={refreshAllData}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          )}

          {activeTab === 'schools' && (
            <SchoolsPage
              schools={schools}
              classes={classes}
              userRole={user.role}
              onRefresh={refreshAllData}
              onUpsertSchool={(school) => {
                setSchools((prev) => {
                  const idx = prev.findIndex((s) => s.id === school.id);
                  if (idx >= 0) {
                    const next = [...prev];
                    next[idx] = { ...next[idx], ...school };
                    return next;
                  }
                  return [school, ...prev];
                });
              }}
              onUpsertClass={(cls) => {
                setClasses((prev) => {
                  const idx = prev.findIndex((c) => c.id === cls.id);
                  const next = idx >= 0
                    ? prev.map((c) => (c.id === cls.id ? { ...c, ...cls } : c))
                    : [...prev, cls];
                  setSchools((prevSchools) =>
                    prevSchools.map((s) =>
                      s.id === cls.school_id
                        ? { ...s, class_count: next.filter((c) => c.school_id === s.id).length }
                        : s
                    )
                  );
                  return next;
                });
              }}
              onRemoveSchools={(ids, deletedTeacherIds) => {
                const idSet = new Set(ids);
                setSchools((prev) => prev.filter((s) => !idSet.has(s.id)));
                setClasses((prev) => prev.filter((c) => !idSet.has(c.school_id)));
                if (deletedTeacherIds && deletedTeacherIds.length > 0) {
                  const tSet = new Set(deletedTeacherIds);
                  setTeachers((prev) => prev.filter((t) => !tSet.has(t.id)));
                }
              }}
              onRemoveClasses={(ids) => {
                const idSet = new Set(ids);
                setClasses((prev) => {
                  const next = prev.filter((c) => !idSet.has(c.id));
                  setSchools((prevSchools) =>
                    prevSchools.map((s) => ({
                      ...s,
                      class_count: next.filter((c) => c.school_id === s.id).length,
                    }))
                  );
                  return next;
                });
              }}
              onOpenPdfImport={() => setPdfModalOpen(true)}
              onOpenSchoolSchedule={(schoolId) => {
                setTimetableFocus({ schoolId, viewMode: 'detailed', nonce: Date.now() });
                setActiveTab('timetable');
              }}
            />
          )}

          {activeTab === 'teachers' && (
            <TeachersPage
              teachers={teachers}
              userRole={user.role}
              onRefresh={refreshAllData}
              onUpsertTeacher={(teacher) => {
                setTeachers((prev) => {
                  const idx = prev.findIndex((t) => t.id === teacher.id);
                  if (idx >= 0) {
                    const next = [...prev];
                    next[idx] = { ...next[idx], ...teacher };
                    return next;
                  }
                  return [teacher, ...prev];
                });
              }}
              onRemoveTeachers={(ids) => {
                const idSet = new Set(ids);
                setTeachers((prev) => prev.filter((t) => !idSet.has(t.id)));
              }}
            />
          )}

          {activeTab === 'timetable' && (
            <TimetablePage
              schools={schools}
              classes={classes}
              teachers={teachers}
              focusRequest={timetableFocus}
              onRefreshGlobal={refreshAllData}
              onOpenPdfImport={() => setPdfModalOpen(true)}
            />
          )}

          {activeTab === 'payroll' && <PayrollPage userRole={user.role} />}

          {activeTab === 'notifications' && (
            <NotificationsPage notifications={notifications} onRefresh={refreshAllData} />
          )}

          {activeTab === 'users' && user.role === 'admin' && <UsersPage currentUser={user} />}
        </main>
      </div>

      <PdfImportModal
        open={pdfModalOpen}
        schools={schools}
        teachers={teachers}
        onClose={() => setPdfModalOpen(false)}
        onSuccess={(info) => {
          refreshAllData();
          if (info?.schoolId || info?.weekStartDate) {
            setTimetableFocus({
              schoolId: info.schoolId,
              weekStartDate: info.weekStartDate,
              viewMode: 'grid',
              nonce: Date.now(),
            });
          }
          setActiveTab('timetable');
        }}
      />
    </div>
  );
}
