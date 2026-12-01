import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Download,
  FileSpreadsheet,
  Loader2,
  MapPin,
  Pencil,
  RotateCcw,
  UserCheck,
  UserX,
} from 'lucide-react';
import { apiFetch, calcDurationHours } from '../lib/api';
import { exportDetailedScheduleExcel } from '../lib/excelExport';
import { WeekJumpInput } from './WeekJumpInput';
import { SearchableSelect } from './SearchableSelect';
import type { ClassItem, School, Teacher, TimetableSlot } from '../types';

interface DetailedTimetableViewProps {
  schools: School[];
  classes: ClassItem[];
  teachers: Teacher[];
  selectedSchoolId: number;
  focusSchoolSyncNonce?: number;
  selectedTeacherId: string;
  weekStart: string;
  weekEnd: string;
  refreshTick: number;
  onSelectSchoolId?: (schoolId: number) => void;
  onSelectWeekStart: (mondayIso: string) => void;
  onShiftWeek: (deltaDays: number) => void;
  onResetToThisWeek: () => void;
  onOpenEditSlot: (slot: TimetableSlot) => void;
  onOpenAbsenceModal: (slot: TimetableSlot, roleType: 'main' | 'assistant') => void;
  onRefreshParent: () => void;
}

const DOW_SHORT = ['', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

function formatDateVi(isoDate: string): string {
  const [y, m, d] = String(isoDate || '').split('-');
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

function formatDurationHms(startTime: string, endTime: string): string {
  const [sh, sm] = String(startTime || '0:0').split(':').map(Number);
  const [eh, em] = String(endTime || '0:0').split(':').map(Number);
  const diff = eh * 60 + em - (sh * 60 + sm);
  if (!Number.isFinite(diff) || diff <= 0) return '0:00:00';
  const hrs = Math.floor(diff / 60);
  const mins = diff % 60;
  return `${hrs}:${String(mins).padStart(2, '0')}:00`;
}

export function DetailedTimetableView({
  schools,
  classes,
  teachers,
  selectedSchoolId,
  focusSchoolSyncNonce = 0,
  selectedTeacherId,
  weekStart,
  weekEnd,
  refreshTick,
  onSelectSchoolId,
  onSelectWeekStart,
  onShiftWeek,
  onResetToThisWeek,
  onOpenEditSlot,
  onOpenAbsenceModal,
  onRefreshParent,
}: DetailedTimetableViewProps) {
  const [schoolFilter, setSchoolFilter] = useState<string>(
    selectedSchoolId ? String(selectedSchoolId) : 'all'
  );
  const [classFilter, setClassFilter] = useState<string>('all');
  const [teacherFilter, setTeacherFilter] = useState<string>(selectedTeacherId || '');
  const [dateMode, setDateMode] = useState<'week' | 'month' | 'custom'>('week');
  const [monthValue, setMonthValue] = useState<string>(weekStart.slice(0, 7));
  const [customStart, setCustomStart] = useState<string>(weekStart);
  const [customEnd, setCustomEnd] = useState<string>(weekEnd);

  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [loading, setLoading] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [busySlotId, setBusySlotId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [noteDrafts, setNoteDrafts] = useState<Record<number, string>>({});

  useEffect(() => {
    if (selectedSchoolId && schoolFilter !== 'all') {
      setSchoolFilter(String(selectedSchoolId));
    }
  }, [selectedSchoolId]);

  useEffect(() => {
    if (focusSchoolSyncNonce > 0 && selectedSchoolId) {
      setSchoolFilter(String(selectedSchoolId));
      setClassFilter('all');
    }
  }, [focusSchoolSyncNonce, selectedSchoolId]);

  useEffect(() => {
    setTeacherFilter(selectedTeacherId || '');
  }, [selectedTeacherId]);

  const computeDateRange = useCallback((): { start: string; end: string } => {
    if (dateMode === 'week') {
      return { start: weekStart, end: weekEnd };
    }
    if (dateMode === 'month') {
      const [y, m] = monthValue.split('-').map(Number);
      if (y && m) {
        const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
        return {
          start: `${monthValue}-01`,
          end: `${monthValue}-${String(lastDay).padStart(2, '0')}`,
        };
      }
    }
    return {
      start: customStart || weekStart,
      end: customEnd || weekEnd,
    };
  }, [dateMode, weekStart, weekEnd, monthValue, customStart, customEnd]);

  const fetchDetailedSlots = useCallback(async () => {
    const { start, end } = computeDateRange();
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        start_date: start,
        end_date: end,
      });
      if (schoolFilter !== 'all' && Number(schoolFilter) > 0) {
        params.set('school_id', schoolFilter);
      }
      if (classFilter !== 'all' && Number(classFilter) > 0) {
        params.set('class_id', classFilter);
      }
      if (
        teacherFilter &&
        ![
          'unassigned',
          'absent_need_sub',
          'missing_assistant',
          'has_substitute',
          'cancelled',
        ].includes(teacherFilter)
      ) {
        params.set('teacher_id', teacherFilter);
      }

      const res = await apiFetch<{ slots: TimetableSlot[] }>(`/api/timetable?${params.toString()}`);
      const loaded = res.slots || [];
      setSlots(loaded);
      const drafts: Record<number, string> = {};
      for (const s of loaded) {
        drafts[s.id] = s.notes || '';
      }
      setNoteDrafts(drafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải lịch chi tiết.');
    } finally {
      setLoading(false);
    }
  }, [computeDateRange, schoolFilter, classFilter, teacherFilter]);

  useEffect(() => {
    fetchDetailedSlots();
  }, [fetchDetailedSlots, refreshTick]);

  const visibleSlots = slots.filter((s) => {
    if (teacherFilter === 'unassigned') {
      return (
        Number(s.is_cancelled || 0) === 0 &&
        (!s.teacher_id ||
          (Number(s.is_teacher_absent || 0) === 1 && !s.substitute_teacher_id) ||
          (Number(s.requires_assistant ?? 1) === 1 &&
            (!s.assistant_id ||
              (Number(s.is_assistant_absent || 0) === 1 && !s.substitute_assistant_id))))
      );
    }
    if (teacherFilter === 'absent_need_sub') {
      return (
        Number(s.is_cancelled || 0) === 0 &&
        ((Number(s.is_teacher_absent || 0) === 1 && !s.substitute_teacher_id) ||
          (Number(s.requires_assistant ?? 1) === 1 &&
            Number(s.is_assistant_absent || 0) === 1 &&
            !s.substitute_assistant_id))
      );
    }
    if (teacherFilter === 'missing_assistant') {
      return (
        Number(s.is_cancelled || 0) === 0 &&
        Number(s.requires_assistant ?? 1) === 1 &&
        (!s.assistant_id ||
          (Number(s.is_assistant_absent || 0) === 1 && !s.substitute_assistant_id))
      );
    }
    if (teacherFilter === 'has_substitute') {
      return (
        Number(s.is_teacher_absent || 0) === 1 ||
        Number(s.is_assistant_absent || 0) === 1 ||
        Boolean(s.substitute_teacher_id) ||
        Boolean(s.substitute_assistant_id)
      );
    }
    if (teacherFilter === 'cancelled') {
      return Number(s.is_cancelled || 0) === 1;
    }
    return true;
  });

  const activeStaff = teachers.filter((t) => t.status === 'active');
  const availableClasses =
    schoolFilter !== 'all'
      ? classes.filter((c) => String(c.school_id) === schoolFilter)
      : classes;

  const handleInlineSubstituteChange = async (
    slot: TimetableSlot,
    roleType: 'main' | 'assistant',
    value: string
  ) => {
    setBusySlotId(slot.id);
    setError('');
    setNotice('');
    try {
      if (value === '__restore__') {
        await apiFetch(`/api/timetable/${slot.id}/absence`, {
          method: 'PUT',
          body: JSON.stringify({
            roleType,
            isAbsent: false,
            absentReason: '',
            substituteTeacherId: null,
            applyToSameDay: false,
          }),
        });
        setNotice(
          `Đã khôi phục ${roleType === 'assistant' ? 'Trợ giảng' : 'GV chính'} gốc cho lớp ${slot.class_name} (${formatDateVi(slot.slot_date)}).`
        );
      } else {
        const subId = value ? Number(value) : null;
        await apiFetch(`/api/timetable/${slot.id}/absence`, {
          method: 'PUT',
          body: JSON.stringify({
            roleType,
            isAbsent: true,
            absentReason:
              (roleType === 'assistant' ? slot.assistant_absent_reason : slot.absent_reason) ||
              'Nghỉ đột xuất',
            substituteTeacherId: subId,
            applyToSameDay: false,
          }),
        });
        const subObj = teachers.find((t) => t.id === subId);
        setNotice(
          subObj
            ? `Đã ghi nhận ${roleType === 'assistant' ? 'Trợ giảng' : 'GV'} nghỉ và gán ${subObj.full_name} dạy thay (tự động tính lương cho ${subObj.full_name}).`
            : `Đã ghi nhận ${roleType === 'assistant' ? 'Trợ giảng' : 'GV'} nghỉ (0 đ) — chưa có người thay.`
        );
      }
      await fetchDetailedSlots();
      onRefreshParent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật dạy thay.');
    } finally {
      setBusySlotId(null);
    }
  };

  const handleToggleCancel = async (slot: TimetableSlot) => {
    const nextCancel = Number(slot.is_cancelled || 0) !== 1;
    setBusySlotId(slot.id);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/timetable/${slot.id}/cancel`, {
        method: 'PUT',
        body: JSON.stringify({
          isCancelled: nextCancel,
          cancelReason: nextCancel ? 'Hủy lịch' : '',
        }),
      });
      setNotice(
        nextCancel
          ? `Đã hủy lịch lớp ${slot.class_name} ngày ${formatDateVi(slot.slot_date)} (${slot.start_time}–${slot.end_time}) — không tính lương.`
          : `Đã khôi phục lịch dạy lớp ${slot.class_name} ngày ${formatDateVi(slot.slot_date)}.`
      );
      await fetchDetailedSlots();
      onRefreshParent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái Hủy lịch.');
    } finally {
      setBusySlotId(null);
    }
  };

  const handleSaveNote = async (slot: TimetableSlot) => {
    const nextNote = (noteDrafts[slot.id] ?? '').trim();
    if (nextNote === (slot.notes || '').trim()) return;
    setBusySlotId(slot.id);
    try {
      await apiFetch(`/api/timetable/${slot.id}`, {
        method: 'PUT',
        body: JSON.stringify({ notes: nextNote }),
      });
      setSlots((prev) => prev.map((s) => (s.id === slot.id ? { ...s, notes: nextNote } : s)));
      onRefreshParent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu ghi chú.');
    } finally {
      setBusySlotId(null);
    }
  };

  const handleExportExcel = async () => {
    if (visibleSlots.length === 0 || exportingExcel) return;
    const { start, end } = computeDateRange();
    setExportingExcel(true);
    setError('');
    try {
      const fileName = await exportDetailedScheduleExcel({
        slots: visibleSlots,
        schools,
        schoolFilter,
        startDate: start,
        endDate: end,
      });
      setNotice(`Đã xuất file Excel "${fileName}" (${visibleSlots.length} tiết học).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xuất file Excel.');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportCsv = () => {
    const { start, end } = computeDateRange();
    const header = [
      'Ngày',
      'Thứ',
      'Tên Trường',
      'Giờ Bắt Đầu',
      'Giờ Kết Thúc',
      'Thời Lượng',
      'Lớp',
      'Giáo Trình',
      'Giáo Viên',
      'Giáo Viên Dạy Thay',
      'Trợ Giảng',
      'Trợ Giảng Dạy Thay',
      'Địa Chỉ Trường',
      'Hủy Lịch',
      'Ghi Chú',
    ];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rowsCsv = visibleSlots.map((s) => {
      const isCancelled = Number(s.is_cancelled || 0) === 1;
      const isMainAbs = Number(s.is_teacher_absent || 0) === 1;
      const isAsstAbs = Number(s.is_assistant_absent || 0) === 1;
      const reqAsst = Number(s.requires_assistant ?? 1) === 1;
      const teacherDisplay = s.teacher_name
        ? isMainAbs
          ? `${s.teacher_name} (Nghỉ)`
          : s.teacher_name
        : '';
      const asstDisplay = !reqAsst
        ? 'Chỉ 1 GV chính'
        : s.assistant_name
          ? isAsstAbs
            ? `${s.assistant_name} (Nghỉ)`
            : s.assistant_name
          : '';
      return [
        esc(formatDateVi(s.slot_date)),
        esc(DOW_SHORT[s.day_of_week] || ''),
        esc(s.school_name || ''),
        esc(s.start_time),
        esc(s.end_time),
        esc(formatDurationHms(s.start_time, s.end_time)),
        esc(s.class_name || ''),
        esc(s.subject || ''),
        esc(teacherDisplay),
        esc(s.substitute_teacher_name || ''),
        esc(asstDisplay),
        esc(s.substitute_assistant_name || ''),
        esc(s.school_address || ''),
        esc(isCancelled ? s.cancel_reason || 'Hủy lịch' : ''),
        esc(s.notes || ''),
      ].join(',');
    });
    const csvContent = '\uFEFF' + [header.join(','), ...rowsCsv].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lich-chi-tiet-tkb_${start}_den_${end}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const selectSchoolFilter = (nextVal: string) => {
    setSchoolFilter(nextVal);
    setClassFilter('all');
    if (nextVal !== 'all' && Number(nextVal) > 0) {
      onSelectSchoolId?.(Number(nextVal));
    }
  };

  const activeSchoolObj =
    schoolFilter !== 'all' ? schools.find((s) => String(s.id) === schoolFilter) || null : null;

  const activeSlotsCount = visibleSlots.filter((s) => Number(s.is_cancelled || 0) === 0).length;
  const cancelledCount = visibleSlots.filter((s) => Number(s.is_cancelled || 0) === 1).length;
  const subCount = visibleSlots.filter(
    (s) =>
      Number(s.is_cancelled || 0) === 0 &&
      (Number(s.is_teacher_absent || 0) === 1 || Number(s.is_assistant_absent || 0) === 1)
  ).length;
  const totalTeachingHours = visibleSlots
    .filter((s) => Number(s.is_cancelled || 0) === 0)
    .reduce((acc, s) => acc + calcDurationHours(s.start_time, s.end_time), 0);

  return (
    <div className="space-y-4">
      {/* Compact Unified Filters & Controls Panel */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 print:hidden">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                Trường học
              </label>
              <SearchableSelect
                value={schoolFilter}
                onChange={selectSchoolFilter}
                searchPlaceholder="Tìm trường..."
                menuMinWidth={260}
                options={[
                  { value: 'all', label: `Tất cả trường (${schools.length})` },
                  ...schools.map((s) => ({
                    value: String(s.id),
                    label: s.name,
                    searchText: `${s.code || ''} ${s.address || ''}`,
                  })),
                ]}
                className="min-w-[180px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 hover:border-slate-300 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">Lớp</label>
              <SearchableSelect
                value={classFilter}
                onChange={setClassFilter}
                searchPlaceholder="Tìm lớp..."
                menuMinWidth={200}
                options={[
                  { value: 'all', label: 'Tất cả lớp' },
                  ...availableClasses.map((c) => ({
                    value: String(c.id),
                    label: `${schoolFilter === 'all' && c.school_name ? `${c.school_name} - ` : ''}${c.name}`,
                    searchText: `${c.grade_level || ''} ${c.room || ''}`,
                  })),
                ]}
                className="min-w-[140px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 hover:border-slate-300 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                Theo Giáo viên / Trợ giảng / Trạng thái
              </label>
              <SearchableSelect
                value={teacherFilter}
                onChange={setTeacherFilter}
                searchPlaceholder="Tìm giáo viên / trợ giảng..."
                menuMinWidth={270}
                options={[
                  { value: '', label: 'Tất cả giáo viên & trợ giảng' },
                  { value: 'has_substitute', label: 'Có GV / Trợ giảng nghỉ & dạy thay' },
                  { value: 'absent_need_sub', label: 'Đang nghỉ (chưa có người dạy thay)' },
                  { value: 'unassigned', label: 'Thiếu GV / Trợ giảng' },
                  { value: 'cancelled', label: 'Các tiết đã Hủy lịch' },
                  ...teachers.map((t) => ({
                    value: String(t.id),
                    label: `${t.full_name} (${t.teacher_type === 'assistant' ? 'Trợ giảng' : 'GVNN'})`,
                    searchText: `${t.nationality || ''} ${t.phone || ''}`,
                  })),
                ]}
                className="min-w-[230px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 hover:border-slate-300 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setDateMode('week')}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                  dateMode === 'week'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Theo tuần
              </button>
              <button
                type="button"
                onClick={() => {
                  setMonthValue(weekStart.slice(0, 7));
                  setDateMode('month');
                }}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                  dateMode === 'month'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Theo tháng
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomStart(weekStart);
                  setCustomEnd(weekEnd);
                  setDateMode('custom');
                }}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                  dateMode === 'custom'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tùy chọn ngày
              </button>
            </div>

            {dateMode === 'week' && (
              <WeekJumpInput
                weekStart={weekStart}
                weekEnd={weekEnd}
                onSelectWeekStart={onSelectWeekStart}
                onShiftWeek={onShiftWeek}
                onResetToThisWeek={onResetToThisWeek}
              />
            )}

            {dateMode === 'month' && (
              <input
                type="month"
                value={monthValue}
                onChange={(e) => setMonthValue(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono-num text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            )}

            {dateMode === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono-num text-xs"
                />
                <span className="text-xs text-slate-400">→</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono-num text-xs"
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleExportExcel()}
              disabled={visibleSlots.length === 0 || exportingExcel}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-800 disabled:opacity-50"
            >
              {exportingExcel ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-3.5 w-3.5" />
              )}
              Xuất Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={visibleSlots.length === 0}
              title="Xuất file CSV"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
          </div>
        </div>

        {/* KPI strip + School address / Tip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-4">
            <span>
              Tổng số tiết:{' '}
              <strong className="font-mono-num text-slate-900">{visibleSlots.length}</strong>
            </span>
            <span>
              Tính lương:{' '}
              <strong className="font-mono-num text-teal-800">{activeSlotsCount}</strong> (
              <strong className="font-mono-num text-teal-800">
                {totalTeachingHours.toFixed(2)} giờ
              </strong>
              )
            </span>
            <span>
              Dạy thay:{' '}
              <strong className="font-mono-num text-blue-700">{subCount}</strong>
            </span>
            <span>
              Hủy lịch:{' '}
              <strong className="font-mono-num text-rose-700">{cancelledCount}</strong>
            </span>
            {activeSchoolObj?.address && (
              <span className="inline-flex items-center gap-1 text-slate-500">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                {activeSchoolObj.address}
              </span>
            )}
          </div>
          <span className="text-[11px] text-slate-500">
            {activeSchoolObj
              ? 'Xuất Excel sẽ tải riêng lịch của trường đang chọn.'
              : 'Xuất Excel tự tách mỗi trường thành 1 sheet riêng.'}
          </span>
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-teal-200 bg-teal-50 px-4 py-2 text-xs text-teal-900">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice('')}
            className="font-semibold underline"
          >
            Đóng
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Detailed Spreadsheet Table matching the attached layout */}
      <div className="overflow-hidden rounded-xl border border-slate-300 bg-white shadow-xs">
        <div className="max-h-[68vh] overflow-auto">
          <table className="w-full min-w-[1520px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-slate-100 text-slate-900 shadow-[inset_0_-1px_0_#cbd5e1]">
              <tr>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 font-bold whitespace-nowrap">
                  Ngày
                </th>
                <th className="border-b border-r border-slate-300 px-2 py-2.5 text-center font-bold whitespace-nowrap">
                  Thứ
                </th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 font-bold whitespace-nowrap">
                  Tên Trường
                </th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 text-center font-bold whitespace-nowrap">
                  Giờ Bắt Đầu
                </th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 text-center font-bold whitespace-nowrap">
                  Giờ Kết Thúc
                </th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 text-center font-bold whitespace-nowrap">
                  Thời Lượng
                </th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 text-center font-bold whitespace-nowrap">
                  Lớp
                </th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 font-bold whitespace-nowrap">
                  Giáo Trình
                </th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 font-bold whitespace-nowrap">
                  Giáo Viên
                </th>
                <th className="border-b border-r border-slate-300 bg-amber-50/80 px-2.5 py-2.5 font-bold whitespace-nowrap">
                  Giáo Viên Dạy Thay
                </th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 font-bold whitespace-nowrap">
                  Trợ Giảng
                </th>
                <th className="border-b border-r border-slate-300 bg-amber-50/80 px-2.5 py-2.5 font-bold whitespace-nowrap">
                  Trợ Giảng Dạy Thay
                </th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 font-bold whitespace-nowrap">
                  Địa Chỉ Trường
                </th>
                <th className="border-b border-r border-slate-300 bg-orange-100/80 px-2.5 py-2.5 text-center font-bold whitespace-nowrap">
                  Hủy Lịch
                </th>
                <th className="border-b border-slate-300 bg-orange-100/80 px-2.5 py-2.5 font-bold whitespace-nowrap">
                  Ghi Chú
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loading ? (
                <tr>
                  <td colSpan={15} className="px-4 py-12 text-center text-sm text-slate-500">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
                      Đang tải lịch giảng dạy chi tiết...
                    </span>
                  </td>
                </tr>
              ) : visibleSlots.length === 0 ? (
                <tr>
                  <td colSpan={15} className="px-4 py-12 text-center text-sm text-slate-500">
                    Không có tiết học nào trong khoảng thời gian và bộ lọc đã chọn.
                  </td>
                </tr>
              ) : (
                visibleSlots.map((slot) => {
                  const isCancelled = Number(slot.is_cancelled || 0) === 1;
                  const isMainAbsent = Number(slot.is_teacher_absent || 0) === 1;
                  const reqAsst = Number(slot.requires_assistant ?? 1) === 1;
                  const isAsstAbsent = Number(slot.is_assistant_absent || 0) === 1;
                  const isBusy = busySlotId === slot.id;
                  const isMorning = Number((slot.start_time || '08:00').split(':')[0]) < 12;

                  const mainCandidates = activeStaff
                    .filter((t) => t.id !== slot.teacher_id && t.id !== slot.assistant_id)
                    .sort((a, b) => {
                      const am = (a.teacher_type ?? 'main') === 'main' ? 0 : 1;
                      const bm = (b.teacher_type ?? 'main') === 'main' ? 0 : 1;
                      return am - bm || a.full_name.localeCompare(b.full_name, 'vi');
                    });

                  const asstCandidates = activeStaff
                    .filter((t) => t.id !== slot.assistant_id && t.id !== slot.teacher_id)
                    .sort((a, b) => {
                      const aa = tTypeRank(a.teacher_type);
                      const ba = tTypeRank(b.teacher_type);
                      return aa - ba || a.full_name.localeCompare(b.full_name, 'vi');
                    });

                  return (
                    <tr
                      key={slot.id}
                      className={`transition-colors ${
                        isCancelled
                          ? 'bg-rose-50/45 text-slate-400'
                          : isMainAbsent || isAsstAbsent
                            ? 'bg-amber-50/30 hover:bg-amber-50/50'
                            : 'hover:bg-slate-50'
                      }`}
                    >
                      {/* 1. Ngày */}
                      <td
                        className={`border-r border-slate-200 px-2.5 py-1.5 font-mono-num whitespace-nowrap ${
                          isCancelled ? 'line-through' : 'text-slate-900'
                        }`}
                      >
                        {formatDateVi(slot.slot_date)}
                      </td>

                      {/* 2. Thứ */}
                      <td className="border-r border-slate-200 px-2 py-1.5 text-center font-bold text-slate-800 whitespace-nowrap">
                        {DOW_SHORT[slot.day_of_week] || ''}
                      </td>

                      {/* 3. Tên Trường */}
                      <td
                        className={`border-r border-slate-200 px-2.5 py-1.5 whitespace-nowrap ${
                          isCancelled ? 'line-through' : 'font-medium text-slate-900'
                        }`}
                      >
                        {slot.school_name}
                      </td>

                      {/* 4. Giờ Bắt Đầu */}
                      <td
                        className={`border-r border-slate-200 px-2.5 py-1.5 text-center font-mono-num whitespace-nowrap ${
                          isMorning ? 'font-bold text-slate-950' : 'text-slate-800'
                        } ${isCancelled ? 'line-through' : ''}`}
                      >
                        {slot.start_time}
                      </td>

                      {/* 5. Giờ Kết Thúc */}
                      <td
                        className={`border-r border-slate-200 px-2.5 py-1.5 text-center font-mono-num whitespace-nowrap ${
                          isCancelled ? 'line-through' : 'text-slate-800'
                        }`}
                      >
                        {slot.end_time}
                      </td>

                      {/* 6. Thời Lượng */}
                      <td className="border-r border-slate-200 px-2.5 py-1.5 text-center font-mono-num text-slate-700 whitespace-nowrap">
                        {formatDurationHms(slot.start_time, slot.end_time)}
                      </td>

                      {/* 7. Lớp */}
                      <td
                        className={`border-r border-slate-200 px-2.5 py-1.5 text-center font-semibold whitespace-nowrap ${
                          isCancelled ? 'line-through' : 'text-slate-950'
                        }`}
                      >
                        {slot.class_name}
                      </td>

                      {/* 8. Giáo Trình */}
                      <td
                        className={`border-r border-slate-200 px-2.5 py-1.5 max-w-[220px] truncate ${
                          isCancelled ? 'line-through' : 'text-slate-800'
                        }`}
                        title={slot.subject}
                      >
                        {slot.subject || '—'}
                      </td>

                      {/* 9. Giáo Viên */}
                      <td className="border-r border-slate-200 px-2.5 py-1.5 whitespace-nowrap">
                        <div className="flex items-center justify-between gap-1.5">
                          {slot.teacher_name ? (
                            <span
                              className={
                                isMainAbsent
                                  ? 'text-red-600 line-through'
                                  : 'font-semibold uppercase text-slate-900'
                              }
                              title={
                                isMainAbsent
                                  ? `Báo nghỉ (${slot.absent_reason || '0 đ'})`
                                  : slot.teacher_name
                              }
                            >
                              {slot.teacher_name}
                            </span>
                          ) : (
                            <span className="italic text-red-600">Chưa gán GV</span>
                          )}
                          {slot.teacher_id && !isCancelled && (
                            <button
                              type="button"
                              onClick={() => onOpenAbsenceModal(slot, 'main')}
                              title="Báo nghỉ / chỉnh chi tiết GV chính"
                              className={`rounded p-0.5 ${
                                isMainAbsent
                                  ? 'text-amber-700 hover:bg-amber-100'
                                  : 'text-slate-400 hover:bg-slate-100 hover:text-amber-700'
                              }`}
                            >
                              <UserX className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>

                      {/* 10. Giáo Viên Dạy Thay */}
                      <td className="border-r border-slate-200 px-2 py-1 whitespace-nowrap">
                        {!slot.teacher_id || isCancelled ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <div className="flex items-center gap-1">
                            <SearchableSelect
                              disabled={isBusy}
                              value={
                                isMainAbsent
                                  ? slot.substitute_teacher_id
                                    ? String(slot.substitute_teacher_id)
                                    : ''
                                  : ''
                              }
                              placeholder={isMainAbsent ? '-- Chưa có GV thay --' : 'Chọn GV thay...'}
                              searchPlaceholder="Gõ tên GV dạy thay..."
                              menuMinWidth={240}
                              onChange={(val) => {
                                if (!val) return;
                                void handleInlineSubstituteChange(slot, 'main', val);
                              }}
                              options={[
                                ...(isMainAbsent
                                  ? [
                                      {
                                        value: '__restore__',
                                        label: `↺ Khôi phục GV gốc (${slot.teacher_name})`,
                                      },
                                    ]
                                  : []),
                                ...mainCandidates.map((t) => ({
                                  value: String(t.id),
                                  label: `${t.full_name}${t.teacher_type === 'assistant' ? ' (TG)' : ''}`,
                                  searchText: t.nationality || '',
                                })),
                              ]}
                              className={`w-40 rounded border px-1.5 py-1 text-xs focus:outline-none ${
                                isMainAbsent && slot.substitute_teacher_id
                                  ? 'border-blue-300 bg-blue-50 font-semibold text-blue-900'
                                  : isMainAbsent
                                    ? 'border-red-300 bg-red-50 font-medium text-red-700'
                                    : 'border-slate-200 bg-white text-slate-500'
                              }`}
                            />
                            {isMainAbsent && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleInlineSubstituteChange(slot, 'main', '__restore__')
                                }
                                title="Khôi phục GV gốc (hủy báo nghỉ)"
                                className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-teal-700"
                              >
                                <RotateCcw className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 11. Trợ Giang */}
                      <td className="border-r border-slate-200 px-2.5 py-1.5 whitespace-nowrap">
                        {!reqAsst ? (
                          <span className="text-[11px] text-slate-400">Chỉ 1 GV chính</span>
                        ) : (
                          <div className="flex items-center justify-between gap-1.5">
                            {slot.assistant_name ? (
                              <span
                                className={
                                  isAsstAbsent
                                    ? 'text-red-600 line-through'
                                    : 'font-medium text-slate-900'
                                }
                                title={
                                  isAsstAbsent
                                    ? `Trợ giảng nghỉ (${slot.assistant_absent_reason || '0 đ'})`
                                    : slot.assistant_name
                                }
                              >
                                {slot.assistant_name}
                              </span>
                            ) : (
                              <span className="italic text-amber-700">Chưa gán TG</span>
                            )}
                            {slot.assistant_id && !isCancelled && (
                              <button
                                type="button"
                                onClick={() => onOpenAbsenceModal(slot, 'assistant')}
                                title="Báo nghỉ / chỉnh chi tiết Trợ giảng"
                                className={`rounded p-0.5 ${
                                  isAsstAbsent
                                    ? 'text-indigo-700 hover:bg-indigo-100'
                                    : 'text-slate-400 hover:bg-slate-100 hover:text-indigo-700'
                                }`}
                              >
                                <UserX className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 12. Trợ Giang Dạy Thay */}
                      <td className="border-r border-slate-200 px-2 py-1 whitespace-nowrap">
                        {!reqAsst || !slot.assistant_id || isCancelled ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <div className="flex items-center gap-1">
                            <SearchableSelect
                              disabled={isBusy}
                              value={
                                isAsstAbsent
                                  ? slot.substitute_assistant_id
                                    ? String(slot.substitute_assistant_id)
                                    : ''
                                  : ''
                              }
                              placeholder={isAsstAbsent ? '-- Chưa có TG thay --' : 'Chọn TG thay...'}
                              searchPlaceholder="Gõ tên Trợ giảng thay..."
                              menuMinWidth={240}
                              onChange={(val) => {
                                if (!val) return;
                                void handleInlineSubstituteChange(slot, 'assistant', val);
                              }}
                              options={[
                                ...(isAsstAbsent
                                  ? [
                                      {
                                        value: '__restore__',
                                        label: `↺ Khôi phục TG gốc (${slot.assistant_name})`,
                                      },
                                    ]
                                  : []),
                                ...asstCandidates.map((t) => ({
                                  value: String(t.id),
                                  label: `${t.full_name}${t.teacher_type !== 'assistant' ? ' (GV)' : ''}`,
                                  searchText: t.nationality || '',
                                })),
                              ]}
                              className={`w-40 rounded border px-1.5 py-1 text-xs focus:outline-none ${
                                isAsstAbsent && slot.substitute_assistant_id
                                  ? 'border-indigo-300 bg-indigo-50 font-semibold text-indigo-900'
                                  : isAsstAbsent
                                    ? 'border-red-300 bg-red-50 font-medium text-red-700'
                                    : 'border-slate-200 bg-white text-slate-500'
                              }`}
                            />
                            {isAsstAbsent && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleInlineSubstituteChange(
                                    slot,
                                    'assistant',
                                    '__restore__'
                                  )
                                }
                                title="Khôi phục Trợ giảng gốc"
                                className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-indigo-700"
                              >
                                <RotateCcw className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 13. Địa Chỉ Trường */}
                      <td
                        className="border-r border-slate-200 px-2.5 py-1.5 max-w-[260px] truncate text-slate-700"
                        title={slot.school_address || ''}
                      >
                        {slot.school_address || '—'}
                      </td>

                      {/* 14. Hủy Lịch */}
                      <td className="border-r border-slate-200 px-2 py-1 text-center whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleCancel(slot)}
                          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                            isCancelled
                              ? 'border border-rose-300 bg-rose-100 text-rose-800 hover:bg-rose-200'
                              : 'border border-slate-200 bg-white text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700'
                          }`}
                          title={
                            isCancelled
                              ? 'Nhấp để khôi phục tiết học (tính lương lại)'
                              : 'Nhấp để đánh dấu Hủy lịch (0 đ)'
                          }
                        >
                          {isCancelled ? (
                            <>
                              <UserCheck className="h-3 w-3" />
                              Đã hủy (Khôi phục)
                            </>
                          ) : (
                            <>
                              <Ban className="h-3 w-3" />
                              Hủy lịch
                            </>
                          )}
                        </button>
                      </td>

                      {/* 15. Ghi Chú */}
                      <td className="px-2 py-1 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={noteDrafts[slot.id] ?? ''}
                            onChange={(e) =>
                              setNoteDrafts((prev) => ({
                                ...prev,
                                [slot.id]: e.target.value,
                              }))
                            }
                            onBlur={() => void handleSaveNote(slot)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                (e.currentTarget as HTMLInputElement).blur();
                              }
                            }}
                            placeholder="Ghi chú..."
                            className="w-32 rounded border border-transparent bg-transparent px-1.5 py-1 text-xs text-slate-700 hover:border-slate-200 focus:border-teal-600 focus:bg-white focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => onOpenEditSlot(slot)}
                            title="Sửa đầy đủ thông tin tiết"
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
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

function tTypeRank(tType?: string): number {
  return tType === 'assistant' ? 0 : 1;
}
