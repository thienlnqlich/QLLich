import { AlertTriangle, ArrowRight, Bell, CalendarClock, FileWarning, RefreshCw } from 'lucide-react';
import { getDaysRemaining } from '../lib/api';
import type { DashboardData } from '../types';

interface DashboardPageProps {
  data: DashboardData | null;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (tab: 'schools' | 'teachers' | 'timetable' | 'payroll' | 'notifications' | 'users') => void;
}

export function DashboardPage({ data, loading, onRefresh, onNavigate }: DashboardPageProps) {
  if (loading || !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
      </div>
    );
  }

  const { counts, tomorrow, tomorrowUnassignedList, expiringTeachersList } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Tổng quan điều hành</h1>
          <p className="text-sm text-slate-500">
            Theo dõi lịch giảng dạy ngày mai ({tomorrow}), hồ sơ pháp lý GVNN và trạng thái phân công.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className="h-4 w-4" />
            Làm mới
          </button>
          <button
            type="button"
            onClick={() => onNavigate('timetable')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
          >
            Mở Thời khóa biểu
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('schools')}
          className="rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-teal-400"
        >
          <div className="text-xs font-medium text-slate-500">Hệ thống Trường &amp; Lớp</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl font-bold text-slate-900">{counts.schools}</span>
            <span className="text-xs text-slate-500">trường · {counts.classes} lớp</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('teachers')}
          className="rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-teal-400"
        >
          <div className="text-xs font-medium text-slate-500">GVNN &amp; Trợ giảng đang dạy</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl font-bold text-slate-900">{counts.activeTeachers}</span>
            <span className="text-xs text-slate-500">nhân sự hoạt động</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('timetable')}
          className="rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-amber-400"
        >
          <div className="text-xs font-medium text-slate-500">Tiết ngày mai thiếu GV / Trợ giảng</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`font-mono-num text-2xl font-bold ${
                counts.tomorrowUnassigned > 0 ? 'text-red-600' : 'text-emerald-700'
              }`}
            >
              {counts.tomorrowUnassigned}
            </span>
            <span className="text-xs text-slate-500">
              {counts.tomorrowUnassigned > 0 ? 'tiết cần phân công gấp' : 'đã đủ nhân sự'}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('teachers')}
          className="rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-amber-400"
        >
          <div className="text-xs font-medium text-slate-500">Visa / GPLĐ sắp hết hạn</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`font-mono-num text-2xl font-bold ${
                counts.expiringDocuments > 0 ? 'text-amber-600' : 'text-emerald-700'
              }`}
            >
              {counts.expiringDocuments}
            </span>
            <span className="text-xs text-slate-500">hồ sơ trong 30 ngày tới</span>
          </div>
        </button>
      </div>

      {/* Actionable Alert Sections */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-red-600" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Tiết dạy ngày mai ({tomorrow}) thiếu GV / Trợ giảng
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
            >
              <Bell className="h-3.5 w-3.5" />
              Xem nhật ký cảnh báo
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {tomorrowUnassignedList.length === 0 ? (
              <div className="px-5 py-8 text-center text-sm text-slate-500">
                Tất cả tiết học ngày mai đã được phân công giáo viên đầy đủ.
              </div>
            ) : (
              tomorrowUnassignedList.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-900">
                      {item.school_name} · Lớp {item.class_name}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      <span className="font-mono-num font-medium text-slate-700">
                        {item.start_time}–{item.end_time}
                      </span>{' '}
                      · {item.period_name} · {item.subject || 'Chưa ghi môn'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('timetable')}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Phân công ngay
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div className="flex items-center gap-2">
              <FileWarning className="h-4 w-4 text-amber-600" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Cảnh báo hạn Visa &amp; Giấy phép lao động
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('teachers')}
              className="text-xs font-semibold text-teal-700 hover:underline"
            >
              Quản lý hồ sơ GVNN
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {expiringTeachersList.length === 0 ? (
              <div className="px-5 py-8 text-center text-sm text-slate-500">
                Không có hồ sơ giáo viên nào sắp hết hạn trong 30 ngày tới.
              </div>
            ) : (
              expiringTeachersList.map((t) => {
                const visaDays = getDaysRemaining(t.visa_expiry);
                const wpDays = getDaysRemaining(t.work_permit_expiry);
                return (
                  <div key={t.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{t.full_name}</div>
                      <div className="mt-0.5 text-xs text-slate-500">Quốc tịch: {t.nationality}</div>
                    </div>
                    <div className="text-right text-xs font-mono-num space-y-0.5">
                      {visaDays !== null && visaDays <= 30 && (
                        <div className={visaDays <= 0 ? 'font-semibold text-red-600' : 'font-semibold text-amber-700'}>
                          Visa: {t.visa_expiry} ({visaDays <= 0 ? 'Đã hết hạn' : `Còn ${visaDays} ngày`})
                        </div>
                      )}
                      {wpDays !== null && wpDays <= 30 && (
                        <div className={wpDays <= 0 ? 'font-semibold text-red-600' : 'font-semibold text-amber-700'}>
                          GPLĐ: {t.work_permit_expiry} ({wpDays <= 0 ? 'Đã hết hạn' : `Còn ${wpDays} ngày`})
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
