import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Ban,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CopyCheck,
  Edit3,
  FileUp,
  Loader2,
  Pencil,
  Plus,
  Printer,
  Save,
  StickyNote,
  TableProperties,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import {
  addDaysIso,
  apiFetch,
  calcDurationHours,
  getMondayOfWeek,
  getTodayIso,
} from '../lib/api';
import { DetailedTimetableView } from '../components/DetailedTimetableView';
import { WeekJumpInput } from '../components/WeekJumpInput';
import { SearchableSelect } from '../components/SearchableSelect';
import type { ClassItem, School, Teacher, TimetableSlot } from '../types';

interface TimetablePageProps {
  schools: School[];
  classes: ClassItem[];
  teachers: Teacher[];
  focusRequest?: {
    schoolId?: number;
    weekStartDate?: string;
    viewMode?: 'grid' | 'detailed';
    nonce: number;
  } | null;
  onRefreshGlobal: () => void;
  onOpenPdfImport: () => void;
}

const WEEK_DAYS_6 = [
  { dow: 1, label: 'THỨ 2' },
  { dow: 2, label: 'THỨ 3' },
  { dow: 3, label: 'THỨ 4' },
  { dow: 4, label: 'THỨ 5' },
  { dow: 5, label: 'THỨ 6' },
  { dow: 6, label: 'THỨ 7' },
];

const WEEK_DAYS_7 = [...WEEK_DAYS_6, { dow: 7, label: 'CHỦ NHẬT' }];

const MORNING_PERIODS = [
  { idx: 1, label: 'Tiết 1', defaultStart: '07:15', defaultEnd: '08:00' },
  { idx: 2, label: 'Tiết 2', defaultStart: '08:05', defaultEnd: '08:50' },
  { idx: 3, label: 'Tiết 3', defaultStart: '09:05', defaultEnd: '09:50' },
  { idx: 4, label: 'Tiết 4', defaultStart: '09:55', defaultEnd: '10:40' },
  { idx: 5, label: 'Tiết 5', defaultStart: '10:45', defaultEnd: '11:30' },
];

const AFTERNOON_PERIODS = [
  { idx: 1, label: 'Tiết 1', defaultStart: '13:30', defaultEnd: '14:15' },
  { idx: 2, label: 'Tiết 2', defaultStart: '14:20', defaultEnd: '15:05' },
  { idx: 3, label: 'Tiết 3', defaultStart: '15:20', defaultEnd: '16:05' },
  { idx: 4, label: 'Tiết 4', defaultStart: '16:10', defaultEnd: '16:55' },
  { idx: 5, label: 'Tiết 5', defaultStart: '17:00', defaultEnd: '17:45' },
];

function getSlotSession(slot: TimetableSlot): 'morning' | 'afternoon' {
  const pLower = (slot.period_name || '').toLowerCase();
  if (pLower.includes('chiều') || pLower.includes('afternoon')) return 'afternoon';
  if (pLower.includes('sáng') || pLower.includes('morning')) return 'morning';
  const hour = Number((slot.start_time || '08:00').split(':')[0]);
  return hour >= 12 ? 'afternoon' : 'morning';
}

function getSlotPeriodIndex(slot: TimetableSlot, session: 'morning' | 'afternoon'): number {
  const match = (slot.period_name || '').match(/tiết\s*(\d+)/i);
  if (match) {
    const n = Number(match[1]);
    if (n >= 1 && n <= 5) return n;
    if (session === 'afternoon' && n >= 6 && n <= 10) return n - 5;
  }
  // Infer by start_time
  const [hh, mm] = (slot.start_time || '08:00').split(':').map(Number);
  const mins = hh * 60 + mm;
  if (session === 'morning') {
    if (mins < 8 * 60 + 5) return 1;
    if (mins < 9 * 60) return 2;
    if (mins < 9 * 60 + 55) return 3;
    if (mins < 10 * 60 + 45) return 4;
    return 5;
  }
  if (mins < 14 * 60 + 20) return 1;
  if (mins < 15 * 60 + 15) return 2;
  if (mins < 16 * 60 + 10) return 3;
  if (mins < 17 * 60) return 4;
  return 5;
}

function formatVietnameseEffectiveDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  if (!y || !m || !d) return isoDate;
  return `Thực hiện từ ngày ${Number(d)} tháng ${Number(m)} năm ${y}`;
}

export function TimetablePage({
  schools,
  classes,
  teachers,
  focusRequest,
  onRefreshGlobal,
  onOpenPdfImport,
}: TimetablePageProps) {
  const [viewMode, setViewMode] = useState<'grid' | 'detailed'>(focusRequest?.viewMode || 'grid');
  const [detailRefreshTick, setDetailRefreshTick] = useState(0);
  const [reloadTick, setReloadTick] = useState(0);
  const [selectedSchoolId, setSelectedSchoolId] = useState<number>(
    focusRequest?.schoolId || schools[0]?.id || 0
  );
  const [selectedClassId, setSelectedClassId] = useState<number>(0);
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('');
  const [selectedSubject, setSelectedSubject] = useState<string>('');
  const [paginateBySubject, setPaginateBySubject] = useState<boolean>(true);
  const [showSunday, setShowSunday] = useState(false);
  const [weekStart, setWeekStart] = useState<string>(getMondayOfWeek(getTodayIso()));
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [bannerMsg, setBannerMsg] = useState('');

  // Editable Vietnamese sheet header metadata
  const [academicYear, setAcademicYear] = useState('2026 - 2027');
  const [semester, setSemester] = useState('Học kỳ 1');
  const [sheetNumber, setSheetNumber] = useState('Số 5');

  // Slot Modal
  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState<TimetableSlot | null>(null);
  const [formClassId, setFormClassId] = useState<string>('');
  const [formDate, setFormDate] = useState<string>(weekStart);
  const [formPeriod, setFormPeriod] = useState('Sáng - Tiết 1');
  const [formStart, setFormStart] = useState('07:15');
  const [formEnd, setFormEnd] = useState('08:00');
  const [formSubject, setFormSubject] = useState('IC3');
  const [formTeacherId, setFormTeacherId] = useState<string>('');
  const [formRequiresAssistant, setFormRequiresAssistant] = useState<boolean>(true);
  const [formAssistantId, setFormAssistantId] = useState<string>('');
  const [formRoom, setFormRoom] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formIsCancelled, setFormIsCancelled] = useState(false);
  const [formCancelReason, setFormCancelReason] = useState('');
  const [savingSlot, setSavingSlot] = useState(false);
  const [slotFormError, setSlotFormError] = useState('');

  // Quick Assign Modal
  const [assigningSlot, setAssigningSlot] = useState<TimetableSlot | null>(null);
  const [quickTeacherId, setQuickTeacherId] = useState<string>('');
  const [quickRequiresAssistant, setQuickRequiresAssistant] = useState<boolean>(true);
  const [quickAssistantId, setQuickAssistantId] = useState<string>('');
  const [quickNotes, setQuickNotes] = useState<string>('');
  const [assignError, setAssignError] = useState('');

  // Quick Cancel & Note Modal (Per-Period Management)
  const [cancelNoteSlot, setCancelNoteSlot] = useState<TimetableSlot | null>(null);
  const [cnIsCancelled, setCnIsCancelled] = useState(false);
  const [cnCancelReason, setCnCancelReason] = useState('');
  const [cnNotes, setCnNotes] = useState('');
  const [cnSaving, setCnSaving] = useState(false);
  const [cnError, setCnError] = useState('');

  // Sync Month Modal
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [targetMonth, setTargetMonth] = useState<string>(weekStart.slice(0, 7));
  const [overwriteMonth, setOverwriteMonth] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // School Timetable Bulk Editor (for sudden schedule changes per school)
  interface BulkRow {
    tempKey: string;
    id: number | null;
    classId: number;
    teacherId: string;
    requiresAssistant: boolean;
    assistantId: string;
    slotDate: string;
    periodName: string;
    startTime: string;
    endTime: string;
    subject: string;
    room: string;
    notes: string;
  }
  const [bulkEditorOpen, setBulkEditorOpen] = useState(false);
  const [bulkSchoolId, setBulkSchoolId] = useState<number>(0);
  const [bulkRows, setBulkRows] = useState<BulkRow[]>([]);
  const [bulkDeletedIds, setBulkDeletedIds] = useState<number[]>([]);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [shiftFromDate, setShiftFromDate] = useState('');
  const [shiftToDate, setShiftToDate] = useState('');

  // Bulk Teacher & Assistant Assignment Modal (Whole Timetable OR Per Class)
  interface ClassBulkAssignEntry {
    teacherId: string;
    requiresAssistant: '__skip__' | '1' | '0';
    assistantId: string;
  }
  const [bulkAssignOpen, setBulkAssignOpen] = useState(false);
  const [bulkAssignMode, setBulkAssignMode] = useState<'all_timetable' | 'by_class'>('all_timetable');
  const [bulkAssignAllTeacherId, setBulkAssignAllTeacherId] = useState<string>('__skip__');
  const [bulkAssignAllReqAsst, setBulkAssignAllReqAsst] = useState<'__skip__' | '1' | '0'>('__skip__');
  const [bulkAssignAllAssistantId, setBulkAssignAllAssistantId] = useState<string>('__skip__');
  const [bulkAssignByClass, setBulkAssignByClass] = useState<Record<string, ClassBulkAssignEntry>>({});
  const [bulkAssignOnlyUnassigned, setBulkAssignOnlyUnassigned] = useState(false);
  const [bulkAssignSchoolSlots, setBulkAssignSchoolSlots] = useState<TimetableSlot[]>([]);
  const [bulkAssignLoading, setBulkAssignLoading] = useState(false);
  const [bulkAssignSaving, setBulkAssignSaving] = useState(false);
  const [bulkAssignError, setBulkAssignError] = useState('');

  // Teacher / Assistant Sudden Absence & Substitute Modal
  const [absenceSlot, setAbsenceSlot] = useState<TimetableSlot | null>(null);
  const [absRoleType, setAbsRoleType] = useState<'main' | 'assistant'>('main');
  const [absIsAbsent, setAbsIsAbsent] = useState(true);
  const [absReason, setAbsReason] = useState('');
  const [absSubTeacherId, setAbsSubTeacherId] = useState('');
  const [absApplySameDay, setAbsApplySameDay] = useState(false);
  const [absSaving, setAbsSaving] = useState(false);
  const [absError, setAbsError] = useState('');

  const activeSchool = schools.find((s) => s.id === selectedSchoolId) || null;
  const schoolClasses = classes.filter((c) => c.school_id === selectedSchoolId);
  const activeMainTeachers = teachers.filter(
    (t) => t.status === 'active' && (t.teacher_type ?? 'main') === 'main'
  );
  const activeAssistants = teachers.filter(
    (t) => t.status === 'active' && t.teacher_type === 'assistant'
  );
  const allActiveStaff = teachers.filter((t) => t.status === 'active');

  useEffect(() => {
    if (!focusRequest?.nonce) return;
    if (focusRequest.schoolId) {
      setSelectedSchoolId(focusRequest.schoolId);
      setSelectedClassId(0);
    }
    if (focusRequest.weekStartDate && /^\d{4}-\d{2}-\d{2}$/.test(focusRequest.weekStartDate)) {
      setWeekStart(getMondayOfWeek(focusRequest.weekStartDate));
    }
    if (focusRequest.viewMode) {
      setViewMode(focusRequest.viewMode);
    }
    setReloadTick((t) => t + 1);
    setDetailRefreshTick((t) => t + 1);
  }, [focusRequest]);

  useEffect(() => {
    if (schools.length > 0 && !schools.some((s) => s.id === selectedSchoolId)) {
      setSelectedSchoolId(schools[0].id);
    } else if (schools.length === 0 && selectedSchoolId !== 0) {
      setSelectedSchoolId(0);
    }
  }, [schools, selectedSchoolId]);

  useEffect(() => {
    if (selectedClassId && !schoolClasses.some((c) => c.id === selectedClassId)) {
      setSelectedClassId(0);
    }
  }, [selectedSchoolId, classes, schoolClasses, selectedClassId]);

  const weekEnd = addDaysIso(weekStart, 6);

  const fetchSlots = async () => {
    if (!selectedSchoolId) {
      setSlots([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        school_id: String(selectedSchoolId),
        start_date: weekStart,
        end_date: weekEnd,
      });
      if (selectedClassId) {
        params.set('class_id', String(selectedClassId));
      }
      if (
        selectedTeacherId &&
        selectedTeacherId !== 'unassigned' &&
        selectedTeacherId !== 'absent_need_sub' &&
        selectedTeacherId !== 'missing_assistant'
      ) {
        params.set('teacher_id', selectedTeacherId);
      }
      const res = await apiFetch<{ slots: TimetableSlot[] }>(`/api/timetable?${params.toString()}`);
      const loaded = res.slots || [];
      setSlots(
        selectedTeacherId === 'unassigned'
          ? loaded.filter(
              (s) =>
                !s.teacher_id ||
                (Number(s.is_teacher_absent || 0) === 1 && !s.substitute_teacher_id) ||
                (Number(s.requires_assistant ?? 1) === 1 &&
                  (!s.assistant_id ||
                    (Number(s.is_assistant_absent || 0) === 1 && !s.substitute_assistant_id)))
            )
          : selectedTeacherId === 'absent_need_sub'
            ? loaded.filter(
                (s) =>
                  (Number(s.is_teacher_absent || 0) === 1 && !s.substitute_teacher_id) ||
                  (Number(s.requires_assistant ?? 1) === 1 &&
                    Number(s.is_assistant_absent || 0) === 1 &&
                    !s.substitute_assistant_id)
              )
            : selectedTeacherId === 'missing_assistant'
              ? loaded.filter(
                  (s) =>
                    Number(s.requires_assistant ?? 1) === 1 &&
                    (!s.assistant_id ||
                      (Number(s.is_assistant_absent || 0) === 1 && !s.substitute_assistant_id))
                )
              : loaded
      );
      if (loaded.some((s) => s.day_of_week === 7)) {
        setShowSunday(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải thời khóa biểu.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSlots();
  }, [selectedSchoolId, selectedClassId, selectedTeacherId, weekStart, reloadTick]);

  const openAddSlot = (
    defaultDate?: string,
    session?: 'morning' | 'afternoon',
    periodIdx?: number
  ) => {
    const sess = session || 'morning';
    const pIdx = periodIdx || 1;
    const periodDef =
      (sess === 'morning' ? MORNING_PERIODS : AFTERNOON_PERIODS).find((p) => p.idx === pIdx) ||
      MORNING_PERIODS[0];

    const defaultClassObj = schoolClasses.find((c) => c.id === selectedClassId) || schoolClasses[0];
    setEditingSlot(null);
    setFormClassId(String(defaultClassObj?.id || ''));
    setFormDate(defaultDate || weekStart);
    setFormPeriod(`${sess === 'morning' ? 'Sáng' : 'Chiều'} - ${periodDef.label}`);
    setFormStart(periodDef.defaultStart);
    setFormEnd(periodDef.defaultEnd);
    setFormSubject('IC3');
    const selectedTeacherObj =
      selectedTeacherId &&
      !['unassigned', 'absent_need_sub', 'missing_assistant'].includes(selectedTeacherId)
        ? teachers.find((t) => String(t.id) === selectedTeacherId)
        : null;
    setFormTeacherId(
      selectedTeacherObj && (selectedTeacherObj.teacher_type ?? 'main') === 'main'
        ? String(selectedTeacherObj.id)
        : ''
    );
    const classUsesTa = defaultClassObj ? defaultClassObj.has_assistant !== 0 : true;
    setFormRequiresAssistant(classUsesTa);
    setFormAssistantId(
      classUsesTa && selectedTeacherObj && selectedTeacherObj.teacher_type === 'assistant'
        ? String(selectedTeacherObj.id)
        : ''
    );
    setFormRoom(defaultClassObj?.room || '');
    setFormNotes('');
    setFormIsCancelled(false);
    setFormCancelReason('');
    setSlotFormError('');
    setSlotModalOpen(true);
  };

  const openEditSlot = (slot: TimetableSlot) => {
    setEditingSlot(slot);
    setFormClassId(String(slot.class_id));
    setFormDate(slot.slot_date);
    setFormPeriod(slot.period_name);
    setFormStart(slot.start_time);
    setFormEnd(slot.end_time);
    setFormSubject(slot.subject);
    setFormTeacherId(slot.teacher_id ? String(slot.teacher_id) : '');
    setFormRequiresAssistant(Number(slot.requires_assistant ?? 1) === 1);
    setFormAssistantId(slot.assistant_id ? String(slot.assistant_id) : '');
    setFormRoom(slot.room);
    setFormNotes(slot.notes || '');
    setFormIsCancelled(Number(slot.is_cancelled || 0) === 1);
    setFormCancelReason(slot.cancel_reason || '');
    setSlotFormError('');
    setSlotModalOpen(true);
  };

  const handleSaveSlot = async (e: FormEvent) => {
    e.preventDefault();
    setSlotFormError('');
    if (!formClassId) {
      setSlotFormError('Vui lòng chọn lớp học.');
      return;
    }
    setSavingSlot(true);
    try {
      if (editingSlot) {
        await apiFetch(`/api/timetable/${editingSlot.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            classId: Number(formClassId),
            teacherId: formTeacherId ? Number(formTeacherId) : null,
            requiresAssistant: formRequiresAssistant,
            assistantId: formRequiresAssistant && formAssistantId ? Number(formAssistantId) : null,
            slotDate: formDate,
            periodName: formPeriod,
            startTime: formStart,
            endTime: formEnd,
            subject: formSubject,
            room: formRoom,
            notes: formNotes,
          }),
        });
        const wasCancelled = Number(editingSlot.is_cancelled || 0) === 1;
        if (
          formIsCancelled !== wasCancelled ||
          (formIsCancelled && formCancelReason.trim() !== (editingSlot.cancel_reason || '').trim())
        ) {
          await apiFetch(`/api/timetable/${editingSlot.id}/cancel`, {
            method: 'PUT',
            body: JSON.stringify({
              isCancelled: formIsCancelled,
              cancelReason: formIsCancelled ? formCancelReason.trim() || 'Hủy lịch' : '',
            }),
          });
        }
      } else {
        await apiFetch('/api/timetable', {
          method: 'POST',
          body: JSON.stringify({
            schoolId: selectedSchoolId,
            classId: Number(formClassId),
            teacherId: formTeacherId ? Number(formTeacherId) : null,
            requiresAssistant: formRequiresAssistant,
            assistantId: formRequiresAssistant && formAssistantId ? Number(formAssistantId) : null,
            slotDate: formDate,
            periodName: formPeriod,
            startTime: formStart,
            endTime: formEnd,
            subject: formSubject,
            room: formRoom,
            notes: formNotes,
          }),
        });
      }
      setSlotModalOpen(false);
      await fetchSlots();
      setDetailRefreshTick((t) => t + 1);
      onRefreshGlobal();
    } catch (err) {
      setSlotFormError(err instanceof Error ? err.message : 'Không thể lưu tiết học.');
    } finally {
      setSavingSlot(false);
    }
  };

  const handleDeleteSlot = async (id: number) => {
    await apiFetch(`/api/timetable/${id}`, { method: 'DELETE' });
    await fetchSlots();
    setDetailRefreshTick((t) => t + 1);
    onRefreshGlobal();
  };

  const openQuickAssign = (slot: TimetableSlot) => {
    setAssigningSlot(slot);
    setQuickTeacherId(slot.teacher_id ? String(slot.teacher_id) : '');
    setQuickRequiresAssistant(Number(slot.requires_assistant ?? 1) === 1);
    setQuickAssistantId(slot.assistant_id ? String(slot.assistant_id) : '');
    setQuickNotes(slot.notes || '');
    setAssignError('');
  };

  const handleQuickAssign = async (e: FormEvent) => {
    e.preventDefault();
    if (!assigningSlot) return;
    setAssignError('');
    try {
      await apiFetch(`/api/timetable/${assigningSlot.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          teacherId: quickTeacherId ? Number(quickTeacherId) : null,
          requiresAssistant: quickRequiresAssistant,
          assistantId: quickRequiresAssistant && quickAssistantId ? Number(quickAssistantId) : null,
          notes: quickNotes,
        }),
      });
      setAssigningSlot(null);
      await fetchSlots();
      setDetailRefreshTick((t) => t + 1);
      onRefreshGlobal();
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : 'Không thể phân công nhân sự.');
    }
  };

  const openCancelNoteModal = (slot: TimetableSlot, defaultCancel?: boolean) => {
    const currentlyCancelled = Number(slot.is_cancelled || 0) === 1;
    setCancelNoteSlot(slot);
    setCnIsCancelled(defaultCancel !== undefined ? defaultCancel : currentlyCancelled);
    setCnCancelReason(slot.cancel_reason || '');
    setCnNotes(slot.notes || '');
    setCnError('');
  };

  const handleSaveCancelNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!cancelNoteSlot) return;
    setCnSaving(true);
    setCnError('');
    try {
      const wasCancelled = Number(cancelNoteSlot.is_cancelled || 0) === 1;
      if (
        cnIsCancelled !== wasCancelled ||
        (cnIsCancelled && cnCancelReason.trim() !== (cancelNoteSlot.cancel_reason || '').trim())
      ) {
        await apiFetch(`/api/timetable/${cancelNoteSlot.id}/cancel`, {
          method: 'PUT',
          body: JSON.stringify({
            isCancelled: cnIsCancelled,
            cancelReason: cnIsCancelled ? cnCancelReason.trim() || 'Hủy lịch' : '',
          }),
        });
      }
      if (cnNotes.trim() !== (cancelNoteSlot.notes || '').trim()) {
        await apiFetch(`/api/timetable/${cancelNoteSlot.id}`, {
          method: 'PUT',
          body: JSON.stringify({ notes: cnNotes.trim() }),
        });
      }
      setCancelNoteSlot(null);
      setBannerMsg(
        cnIsCancelled
          ? `Đã hủy lịch lớp ${cancelNoteSlot.class_name} ngày ${cancelNoteSlot.slot_date} (0 đ).`
          : `Đã cập nhật ghi chú & lịch dạy lớp ${cancelNoteSlot.class_name} ngày ${cancelNoteSlot.slot_date}.`
      );
      await fetchSlots();
      setDetailRefreshTick((t) => t + 1);
      onRefreshGlobal();
    } catch (err) {
      setCnError(err instanceof Error ? err.message : 'Không thể lưu trạng thái hủy lịch / ghi chú.');
    } finally {
      setCnSaving(false);
    }
  };

  const openAbsenceModal = (slot: TimetableSlot, roleType: 'main' | 'assistant' = 'main') => {
    setAbsenceSlot(slot);
    setAbsRoleType(roleType);
    setAbsIsAbsent(true);
    if (roleType === 'assistant') {
      setAbsReason(slot.assistant_absent_reason || '');
      setAbsSubTeacherId(slot.substitute_assistant_id ? String(slot.substitute_assistant_id) : '');
    } else {
      setAbsReason(slot.absent_reason || '');
      setAbsSubTeacherId(slot.substitute_teacher_id ? String(slot.substitute_teacher_id) : '');
    }
    setAbsApplySameDay(false);
    setAbsError('');
  };

  const handleSaveAbsence = async (e: FormEvent) => {
    e.preventDefault();
    if (!absenceSlot) return;
    setAbsSaving(true);
    setAbsError('');
    const roleText = absRoleType === 'assistant' ? 'Trợ giảng' : 'GV chính';
    try {
      const res = await apiFetch<{ ok: boolean; updatedCount: number; conflicts: string[] }>(
        `/api/timetable/${absenceSlot.id}/absence`,
        {
          method: 'PUT',
          body: JSON.stringify({
            roleType: absRoleType,
            isAbsent: absIsAbsent,
            absentReason: absReason,
            substituteTeacherId: absSubTeacherId ? Number(absSubTeacherId) : null,
            applyToSameDay: absApplySameDay,
          }),
        }
      );
      setAbsenceSlot(null);
      if (!absIsAbsent) {
        setBannerMsg(`Đã hủy trạng thái báo nghỉ ${roleText} cho ${res.updatedCount} tiết học.`);
      } else if (res.conflicts && res.conflicts.length > 0) {
        setBannerMsg(
          `Đã đánh dấu ${roleText} nghỉ cho ${res.updatedCount} tiết. Lưu ý ${res.conflicts.length} tiết chưa xếp được người thay do trùng lịch: ${res.conflicts[0]}`
        );
      } else {
        setBannerMsg(
          absSubTeacherId
            ? `Đã ghi nhận ${roleText} báo nghỉ (không tính lương) và xếp người dạy thay cho ${res.updatedCount} tiết.`
            : `Đã ghi nhận ${roleText} báo nghỉ đột xuất (${res.updatedCount} tiết) — cần xếp người thay thế.`
        );
      }
      await fetchSlots();
      setDetailRefreshTick((t) => t + 1);
      onRefreshGlobal();
    } catch (err) {
      setAbsError(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái báo nghỉ.');
    } finally {
      setAbsSaving(false);
    }
  };

  const handleSyncMonth = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSchoolId) return;
    setSyncing(true);
    setError('');
    try {
      const targetClasses = selectedClassId ? [selectedClassId] : schoolClasses.map((c) => c.id);
      let totalCreated = 0;
      let totalSkipped = 0;
      for (const cid of targetClasses) {
        const res = await apiFetch<{ createdCount: number; skippedCount: number }>(
          '/api/timetable/sync-month',
          {
            method: 'POST',
            body: JSON.stringify({
              schoolId: selectedSchoolId,
              classId: cid,
              weekStartDate: weekStart,
              weekEndDate: weekEnd,
              targetMonth,
              overwriteExisting: overwriteMonth,
            }),
          }
        );
        totalCreated += res.createdCount;
        totalSkipped += res.skippedCount;
      }
      setSyncModalOpen(false);
      setBannerMsg(
        `Đã đồng bộ thành công ${totalCreated} tiết học cho tháng ${targetMonth} (bỏ qua ${totalSkipped} tiết đã tồn tại).`
      );
      await fetchSlots();
      setDetailRefreshTick((t) => t + 1);
      onRefreshGlobal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đồng bộ tháng.');
    } finally {
      setSyncing(false);
    }
  };

  const loadSchoolSlotsForBulk = async (schoolIdToLoad: number) => {
    setBulkLoading(true);
    setBulkError('');
    try {
      const params = new URLSearchParams({
        school_id: String(schoolIdToLoad),
        start_date: weekStart,
        end_date: weekEnd,
      });
      const res = await apiFetch<{ slots: TimetableSlot[] }>(`/api/timetable?${params.toString()}`);
      setBulkRows(
        (res.slots || []).map((s) => ({
          tempKey: `slot-${s.id}`,
          id: s.id,
          classId: s.class_id,
          teacherId: s.teacher_id ? String(s.teacher_id) : '',
          requiresAssistant: Number(s.requires_assistant ?? 1) === 1,
          assistantId: s.assistant_id ? String(s.assistant_id) : '',
          slotDate: s.slot_date,
          periodName: s.period_name,
          startTime: s.start_time,
          endTime: s.end_time,
          subject: s.subject,
          room: s.room,
          notes: s.notes,
        }))
      );
      setBulkDeletedIds([]);
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Không thể tải thời khóa biểu trường.');
    } finally {
      setBulkLoading(false);
    }
  };

  const openSchoolBulkEditor = () => {
    const sid = selectedSchoolId || schools[0]?.id || 0;
    if (!sid) return;
    setBulkSchoolId(sid);
    setShiftFromDate(weekStart);
    setShiftToDate(addDaysIso(weekStart, 1));
    setBulkEditorOpen(true);
    loadSchoolSlotsForBulk(sid);
  };

  const handleBulkSave = async () => {
    if (!bulkSchoolId) return;
    setBulkSaving(true);
    setBulkError('');
    try {
      const res = await apiFetch<{ updatedCount: number; createdCount: number; deletedCount: number }>(
        '/api/timetable/school-bulk',
        {
          method: 'PUT',
          body: JSON.stringify({
            schoolId: bulkSchoolId,
            slots: bulkRows.map((r) => ({
              id: r.id,
              classId: r.classId,
              teacherId: r.teacherId ? Number(r.teacherId) : null,
              requiresAssistant: r.requiresAssistant,
              assistantId: r.requiresAssistant && r.assistantId ? Number(r.assistantId) : null,
              slotDate: r.slotDate,
              periodName: r.periodName,
              startTime: r.startTime,
              endTime: r.endTime,
              subject: r.subject,
              room: r.room,
              notes: r.notes,
            })),
            deletedIds: bulkDeletedIds,
          }),
        }
      );
      setBulkEditorOpen(false);
      setBannerMsg(
        `Đã cập nhật TKB trường: sửa ${res.updatedCount} tiết, thêm ${res.createdCount} tiết, xóa ${res.deletedCount} tiết.`
      );
      await fetchSlots();
      setDetailRefreshTick((t) => t + 1);
      onRefreshGlobal();
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Không thể lưu thay đổi.');
    } finally {
      setBulkSaving(false);
    }
  };

  const openBulkAssignModal = async (initialMode: 'all_timetable' | 'by_class' = 'all_timetable') => {
    if (!selectedSchoolId) return;
    setBulkAssignMode(initialMode);
    setBulkAssignAllTeacherId('__skip__');
    setBulkAssignAllReqAsst('__skip__');
    setBulkAssignAllAssistantId('__skip__');
    setBulkAssignOnlyUnassigned(false);
    setBulkAssignError('');
    setBulkAssignOpen(true);
    setBulkAssignLoading(true);
    try {
      const params = new URLSearchParams({
        school_id: String(selectedSchoolId),
        start_date: weekStart,
        end_date: weekEnd,
      });
      const res = await apiFetch<{ slots: TimetableSlot[] }>(`/api/timetable?${params.toString()}`);
      const list = res.slots || [];
      setBulkAssignSchoolSlots(list);
      const map: Record<string, ClassBulkAssignEntry> = {};
      for (const c of schoolClasses) {
        map[String(c.id)] = {
          teacherId: '__skip__',
          requiresAssistant: '__skip__',
          assistantId: '__skip__',
        };
      }
      setBulkAssignByClass(map);
    } catch (err) {
      setBulkAssignError(err instanceof Error ? err.message : 'Không thể tải danh sách tiết học.');
    } finally {
      setBulkAssignLoading(false);
    }
  };

  const handleBulkAssignSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSchoolId) return;
    setBulkAssignSaving(true);
    setBulkAssignError('');
    try {
      const parseIdVal = (v: string) => (v === '__skip__' ? '__skip__' : v ? Number(v) : null);
      const parseReqVal = (v: '__skip__' | '1' | '0') => (v === '__skip__' ? '__skip__' : v === '1');

      const payload =
        bulkAssignMode === 'all_timetable'
          ? {
              schoolId: selectedSchoolId,
              weekStartDate: weekStart,
              weekEndDate: weekEnd,
              mode: 'all_timetable',
              teacherId: parseIdVal(bulkAssignAllTeacherId),
              requiresAssistant: parseReqVal(bulkAssignAllReqAsst),
              assistantId: parseIdVal(bulkAssignAllAssistantId),
              onlyUnassigned: bulkAssignOnlyUnassigned,
            }
          : {
              schoolId: selectedSchoolId,
              weekStartDate: weekStart,
              weekEndDate: weekEnd,
              mode: 'by_class',
              classAssignments: Object.fromEntries(
                Object.entries(bulkAssignByClass).map(([cid, entry]) => [
                  cid,
                  {
                    teacherId: parseIdVal(entry.teacherId),
                    requiresAssistant: parseReqVal(entry.requiresAssistant),
                    assistantId: parseIdVal(entry.assistantId),
                  },
                ])
              ),
              onlyUnassigned: bulkAssignOnlyUnassigned,
            };

      const res = await apiFetch<{ assignedCount: number; conflicts: string[] }>(
        '/api/timetable/bulk-assign-teacher',
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );

      setBulkAssignOpen(false);
      if (res.conflicts && res.conflicts.length > 0) {
        setBannerMsg(
          `Đã cập nhật phân công cho ${res.assignedCount} tiết. Bỏ qua ${res.conflicts.length} tiết do trùng lịch: ${res.conflicts[0]}`
        );
      } else {
        setBannerMsg(`Đã cập nhật phân công thành công cho ${res.assignedCount} tiết học.`);
      }
      await fetchSlots();
      setDetailRefreshTick((t) => t + 1);
      onRefreshGlobal();
    } catch (err) {
      setBulkAssignError(err instanceof Error ? err.message : 'Không thể gán nhân sự hàng loạt.');
    } finally {
      setBulkAssignSaving(false);
    }
  };

  const subjectCountMap = new Map<string, number>();
  for (const s of slots) {
    const subj = (s.subject || '').trim() || 'Chưa rõ môn';
    subjectCountMap.set(subj, (subjectCountMap.get(subj) || 0) + 1);
  }
  const availableSubjects = Array.from(subjectCountMap.keys()).sort((a, b) =>
    a.localeCompare(b, 'vi')
  );

  const activeSubjectForView =
    availableSubjects.length > 1
      ? paginateBySubject
        ? availableSubjects.includes(selectedSubject)
          ? selectedSubject
          : availableSubjects[0]
        : availableSubjects.includes(selectedSubject)
          ? selectedSubject
          : ''
      : '';

  const activeSubjectIdx = activeSubjectForView
    ? availableSubjects.indexOf(activeSubjectForView)
    : -1;

  const displayedSlots = activeSubjectForView
    ? slots.filter((s) => ((s.subject || '').trim() || 'Chưa rõ môn') === activeSubjectForView)
    : slots;

  const unassignedCount = displayedSlots.filter((s) => {
    if (Number(s.is_cancelled || 0) === 1) return false;
    const missingMain = !s.teacher_id || (Number(s.is_teacher_absent || 0) === 1 && !s.substitute_teacher_id);
    const reqAsst = Number(s.requires_assistant ?? 1) === 1;
    const missingAsst =
      reqAsst && (!s.assistant_id || (Number(s.is_assistant_absent || 0) === 1 && !s.substitute_assistant_id));
    return missingMain || missingAsst;
  }).length;
  const displayDays = showSunday ? WEEK_DAYS_7 : WEEK_DAYS_6;

  const activeTeacherObj =
    selectedTeacherId && !['unassigned', 'absent_need_sub', 'missing_assistant'].includes(selectedTeacherId)
      ? teachers.find((t) => String(t.id) === selectedTeacherId)
      : null;
  const activeClassObj = selectedClassId
    ? schoolClasses.find((c) => c.id === selectedClassId)
    : null;

  const sheetSubtitle = [
    activeTeacherObj
      ? `Giáo viên: ${activeTeacherObj.full_name}`
      : activeClassObj
        ? `Lớp ${activeClassObj.name}`
        : 'Lịch giảng dạy toàn trường',
    activeSubjectForView ? `Môn: ${activeSubjectForView}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const renderSessionTable = (
    title: string,
    sessionKey: 'morning' | 'afternoon',
    periods: typeof MORNING_PERIODS
  ) => {
    const sessionSlots = displayedSlots.filter((s) => getSlotSession(s) === sessionKey);

    return (
      <div className="space-y-2">
        <h3 className="text-lg font-bold text-slate-950" style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}>
          {title}
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] table-fixed border-collapse border border-slate-700 bg-white">
            <thead>
              <tr className="bg-white text-slate-950">
                <th className="w-24 border border-slate-700 px-2 py-2 text-center text-xs font-bold">
                  TIẾT / GIỜ
                </th>
                {displayDays.map((day) => {
                  const dayIso = addDaysIso(weekStart, day.dow - 1);
                  const isToday = dayIso === getTodayIso();
                  return (
                    <th
                      key={day.dow}
                      className={`border border-slate-700 px-2 py-2 text-center ${
                        isToday ? 'bg-teal-50/70' : ''
                      }`}
                    >
                      <div
                        className="text-sm font-bold tracking-wide text-slate-950"
                        style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                      >
                        {day.label}
                      </div>
                      <div className="font-mono-num text-[11px] font-normal text-slate-500">
                        {dayIso}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {periods.map((period) => (
                <tr key={period.idx} className="align-middle">
                  <td className="border border-slate-700 bg-slate-50/60 px-2 py-2.5 text-center">
                    <div className="text-xs font-bold text-slate-800">{period.label}</div>
                    <div className="font-mono-num text-[11px] text-slate-500">
                      {period.defaultStart}–{period.defaultEnd}
                    </div>
                  </td>
                  {displayDays.map((day) => {
                    const dayIso = addDaysIso(weekStart, day.dow - 1);
                    const cellSlots = sessionSlots.filter(
                      (s) =>
                        s.slot_date === dayIso &&
                        getSlotPeriodIndex(s, sessionKey) === period.idx
                    );

                    return (
                      <td
                        key={day.dow}
                        className="group relative h-14 border border-slate-700 p-1.5 text-center align-middle transition-colors hover:bg-slate-50/80"
                      >
                        {loading ? (
                          <div className="mx-auto h-5 w-20 animate-pulse rounded bg-slate-100" />
                        ) : cellSlots.length === 0 ? (
                          schoolClasses.length > 0 && (
                            <button
                              type="button"
                              onClick={() => openAddSlot(dayIso, sessionKey, period.idx)}
                              title={`Thêm tiết ${period.label} (${title}) ngày ${dayIso}`}
                              className="inline-flex h-full min-h-[40px] w-full items-center justify-center rounded text-slate-300 opacity-0 transition-opacity hover:bg-teal-50 hover:text-teal-700 group-hover:opacity-100"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          )
                        ) : (
                          <div className="space-y-1.5">
                            {cellSlots.map((slot) => {
                              const hasTeacher = Boolean(slot.teacher_id);
                              const isAbsent = Number(slot.is_teacher_absent || 0) === 1;
                              const hasSub = Boolean(slot.substitute_teacher_id);
                              const needsMain = !hasTeacher || (isAbsent && !hasSub);

                              const reqAsst = Number(slot.requires_assistant ?? 1) === 1;
                              const hasAsst = Boolean(slot.assistant_id);
                              const isAsstAbsent = Number(slot.is_assistant_absent || 0) === 1;
                              const hasAsstSub = Boolean(slot.substitute_assistant_id);
                              const needsAsst = reqAsst && (!hasAsst || (isAsstAbsent && !hasAsstSub));

                              const isCancelled = Number(slot.is_cancelled || 0) === 1;
                              const needsCoverage = !isCancelled && (needsMain || needsAsst);
                              const anySub = !isCancelled && ((isAbsent && hasSub) || (reqAsst && isAsstAbsent && hasAsstSub));
                              const hrs = calcDurationHours(slot.start_time, slot.end_time);
                              return (
                                <div
                                  key={slot.id}
                                  className={`relative rounded px-1.5 py-1 transition-colors ${
                                    isCancelled
                                      ? 'bg-rose-50/70 opacity-70'
                                      : needsCoverage
                                        ? 'bg-red-50/75'
                                        : anySub
                                          ? 'bg-amber-50/80'
                                          : 'bg-white'
                                  }`}
                                >
                                  {isCancelled && (
                                    <div className="mb-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-700">
                                      Đã hủy lịch (0 đ)
                                    </div>
                                  )}
                                  {/* Primary PDF cell text: Class - Subject */}
                                  <div
                                    className={`text-sm font-semibold leading-tight ${
                                      isCancelled ? 'text-slate-500 line-through' : 'text-slate-950'
                                    }`}
                                    style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                                  >
                                    {slot.class_name}
                                    {slot.subject ? ` - ${slot.subject}` : ''}
                                  </div>

                                  {/* Compact time */}
                                  <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1 text-[11px] text-slate-500">
                                    <span className="font-mono-num">
                                      {slot.start_time}–{slot.end_time} ({hrs.toFixed(2)}g)
                                    </span>
                                  </div>

                                  {/* Main Teacher + Teaching Assistant Lines */}
                                  <div className="mt-0.5 space-y-0.5">
                                    {!hasTeacher ? (
                                      <button
                                        type="button"
                                        onClick={() => openQuickAssign(slot)}
                                        className="inline-flex items-center gap-1 rounded border border-red-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                                      >
                                        <UserPlus className="h-3 w-3" />
                                        Chưa có GV
                                      </button>
                                    ) : isAbsent ? (
                                      <div className="space-y-0.5">
                                        <div
                                          className="text-[10px] text-red-600 line-through"
                                          title={slot.absent_reason || 'GV báo nghỉ đột xuất (không tính lương)'}
                                        >
                                          Nghỉ: {slot.teacher_name}
                                        </div>
                                        {hasSub ? (
                                          <button
                                            type="button"
                                            onClick={() => openAbsenceModal(slot, 'main')}
                                            className="inline-block text-[11px] font-semibold text-blue-800 hover:underline"
                                            title="Nhấp để đổi GV dạy thay hoặc hủy báo nghỉ"
                                          >
                                            Dạy thay: {slot.substitute_teacher_name}
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => openAbsenceModal(slot, 'main')}
                                            className="inline-flex items-center gap-1 rounded border border-red-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                                          >
                                            <UserPlus className="h-3 w-3" />
                                            Chọn GV dạy thay
                                          </button>
                                        )}
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => openQuickAssign(slot)}
                                        className="block w-full text-center text-[11px] font-semibold text-teal-800 hover:underline"
                                      >
                                        GV: {slot.teacher_name}
                                      </button>
                                    )}

                                    {reqAsst ? (
                                      !hasAsst ? (
                                        <div>
                                          <button
                                            type="button"
                                            onClick={() => openQuickAssign(slot)}
                                            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-50"
                                          >
                                            <UserPlus className="h-2.5 w-2.5" />
                                            Chưa có Trợ giảng
                                          </button>
                                        </div>
                                      ) : isAsstAbsent ? (
                                        <div className="space-y-0.5">
                                          <div
                                            className="text-[10px] text-red-600 line-through"
                                            title={slot.assistant_absent_reason || 'Trợ giảng báo nghỉ đột xuất (0 đ)'}
                                          >
                                            Nghỉ TG: {slot.assistant_name}
                                          </div>
                                          {hasAsstSub ? (
                                            <button
                                              type="button"
                                              onClick={() => openAbsenceModal(slot, 'assistant')}
                                              className="inline-block text-[10px] font-semibold text-blue-800 hover:underline"
                                              title="Nhấp để đổi Trợ giảng dạy thay hoặc hủy báo nghỉ"
                                            >
                                              TG thay: {slot.substitute_assistant_name}
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => openAbsenceModal(slot, 'assistant')}
                                              className="inline-flex items-center gap-1 rounded border border-red-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-red-700 hover:bg-red-50"
                                            >
                                              <UserPlus className="h-2.5 w-2.5" />
                                              Chọn TG thay
                                            </button>
                                          )}
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => openQuickAssign(slot)}
                                          className="block w-full text-center text-[10px] font-medium text-indigo-700 hover:underline"
                                        >
                                          TG: {slot.assistant_name}
                                        </button>
                                      )
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => openQuickAssign(slot)}
                                        className="block w-full text-center text-[10px] text-slate-400 hover:text-slate-600"
                                        title="Nhấp để bật Trợ giảng nếu tiết này cần bổ sung trợ giảng"
                                      >
                                        Chỉ 1 GV chính (Không TG)
                                      </button>
                                    )}
                                    {/* Notes & Cancel Reason badge */}
                                    {(slot.notes || (isCancelled && slot.cancel_reason)) && (
                                      <button
                                        type="button"
                                        onClick={() => openCancelNoteModal(slot)}
                                        title="Nhấp để chỉnh sửa ghi chú hoặc trạng thái hủy lịch"
                                        className={`mt-0.5 block w-full truncate rounded px-1 py-0.5 text-center text-[10px] ${
                                          isCancelled
                                            ? 'bg-rose-100/80 text-rose-800'
                                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                                        }`}
                                      >
                                        {isCancelled && slot.cancel_reason
                                          ? `Hủy: ${slot.cancel_reason}${slot.notes ? ` · ${slot.notes}` : ''}`
                                          : `Ghi chú: ${slot.notes}`}
                                      </button>
                                    )}
                                  </div>

                                  {/* Hover Absence / Cancel / Note / Edit / Delete */}
                                  <div className="absolute right-0.5 top-0.5 hidden items-center gap-0.5 rounded bg-white/95 px-0.5 shadow-sm group-hover:flex print:hidden">
                                    {hasTeacher && !isCancelled && (
                                      <button
                                        type="button"
                                        onClick={() => openAbsenceModal(slot, 'main')}
                                        className={`rounded p-0.5 ${
                                          isAbsent
                                            ? 'text-amber-700 hover:bg-amber-50'
                                            : 'text-slate-500 hover:text-amber-700'
                                        }`}
                                        title="Báo nghỉ GV chính & dạy thay"
                                      >
                                        <UserX className="h-3 w-3" />
                                      </button>
                                    )}
                                    {reqAsst && hasAsst && !isCancelled && (
                                      <button
                                        type="button"
                                        onClick={() => openAbsenceModal(slot, 'assistant')}
                                        className={`rounded p-0.5 ${
                                          isAsstAbsent
                                            ? 'text-indigo-700 hover:bg-indigo-50'
                                            : 'text-indigo-500 hover:text-indigo-800'
                                        }`}
                                        title="Báo nghỉ Trợ giảng & thay thế"
                                      >
                                        <UserX className="h-3 w-3" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => openCancelNoteModal(slot, false)}
                                      className={`rounded p-0.5 ${
                                        slot.notes
                                          ? 'text-teal-700 hover:bg-teal-50'
                                          : 'text-slate-500 hover:text-teal-700'
                                      }`}
                                      title="Ghi chú tiết học"
                                    >
                                      <StickyNote className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openCancelNoteModal(slot, !isCancelled)}
                                      className={`rounded p-0.5 ${
                                        isCancelled
                                          ? 'text-emerald-700 hover:bg-emerald-50'
                                          : 'text-slate-500 hover:text-rose-700'
                                      }`}
                                      title={isCancelled ? 'Khôi phục tiết đã hủy' : 'Hủy lịch tiết này (0 đ)'}
                                    >
                                      {isCancelled ? (
                                        <UserCheck className="h-3 w-3" />
                                      ) : (
                                        <Ban className="h-3 w-3" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditSlot(slot)}
                                      className="rounded p-0.5 text-slate-500 hover:text-slate-900"
                                      title="Sửa tiết"
                                    >
                                      <Pencil className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteSlot(slot.id)}
                                      className="rounded p-0.5 text-slate-400 hover:text-red-600"
                                      title="Xóa tiết"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                            {schoolClasses.length > 0 && (
                              <button
                                type="button"
                                onClick={() => openAddSlot(dayIso, sessionKey, period.idx)}
                                title="Thêm tiết khác cùng giờ"
                                className="hidden w-full items-center justify-center rounded py-0.5 text-[10px] font-medium text-teal-700 hover:bg-teal-50 group-hover:inline-flex print:hidden"
                              >
                                + Thêm lớp
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Thời khóa biểu &amp; Phân công GVNN
          </h1>
          <p className="text-sm text-slate-500">
            Hiển thị theo mẫu Thời khóa biểu chính thức (Buổi sáng / Buổi chiều), hỗ trợ nhập Ảnh, PDF (1 môn &amp; nhiều môn), Word, Excel, phân trang theo môn/tuần và đồng bộ cả tháng.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-200/80 p-1">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'grid'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarDays className="h-3.5 w-3.5" />
              Bảng TKB tuần
            </button>
            <button
              type="button"
              onClick={() => setViewMode('detailed')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'detailed'
                  ? 'bg-white text-teal-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <TableProperties className="h-3.5 w-3.5" />
              Lịch chi tiết từng trường
            </button>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Printer className="h-4 w-4 text-slate-600" />
            In TKB
          </button>
          <button
            type="button"
            onClick={onOpenPdfImport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileUp className="h-4 w-4 text-teal-700" />
            Nhập Ảnh / PDF / Word / Excel
          </button>
          <button
            type="button"
            disabled={!selectedSchoolId || schoolClasses.length === 0}
            onClick={() => {
              setTargetMonth(weekStart.slice(0, 7));
              setSyncModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <CopyCheck className="h-4 w-4 text-teal-700" />
            Đồng bộ cho nguyên tháng
          </button>
          <button
            type="button"
            disabled={!selectedSchoolId || schoolClasses.length === 0}
            onClick={() => openBulkAssignModal('all_timetable')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3.5 py-2 text-sm font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-50 whitespace-nowrap"
          >
            <UserCheck className="h-4 w-4 text-teal-700" />
            Gán GV hàng loạt
          </button>
          <button
            type="button"
            disabled={!selectedSchoolId || schoolClasses.length === 0}
            onClick={openSchoolBulkEditor}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
          >
            <Edit3 className="h-4 w-4 text-amber-700" />
            Chỉnh sửa TKB trường
          </button>
          <button
            type="button"
            disabled={!selectedSchoolId || schoolClasses.length === 0}
            onClick={() => openAddSlot()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Thêm tiết học
          </button>
        </div>
      </div>

      {viewMode === 'detailed' ? (
        <DetailedTimetableView
          schools={schools}
          classes={classes}
          teachers={teachers}
          selectedSchoolId={selectedSchoolId}
          focusSchoolSyncNonce={focusRequest?.nonce || 0}
          selectedTeacherId={selectedTeacherId}
          weekStart={weekStart}
          weekEnd={weekEnd}
          refreshTick={detailRefreshTick}
          onSelectSchoolId={(sid) => {
            setSelectedSchoolId(sid);
            setSelectedClassId(0);
          }}
          onSelectWeekStart={(mondayIso) => setWeekStart(mondayIso)}
          onShiftWeek={(delta) => setWeekStart(addDaysIso(weekStart, delta))}
          onResetToThisWeek={() => setWeekStart(getMondayOfWeek(getTodayIso()))}
          onOpenEditSlot={openEditSlot}
          onOpenAbsenceModal={openAbsenceModal}
          onRefreshParent={() => {
            void fetchSlots();
            onRefreshGlobal();
          }}
        />
      ) : (
      <>

      {/* Filters & Week Bar */}
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 print:hidden">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">Trường học</label>
            <SearchableSelect
              value={String(selectedSchoolId)}
              onChange={(val) => setSelectedSchoolId(Number(val))}
              searchPlaceholder="Tìm trường học..."
              menuMinWidth={260}
              options={schools.map((s) => ({
                value: String(s.id),
                label: s.name,
                searchText: `${s.code || ''} ${s.address || ''}`,
              }))}
              className="min-w-[190px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">Lớp học</label>
            <SearchableSelect
              value={String(selectedClassId)}
              onChange={(val) => setSelectedClassId(Number(val))}
              searchPlaceholder="Tìm lớp..."
              menuMinWidth={200}
              options={[
                { value: '0', label: 'Tất cả lớp của trường' },
                ...schoolClasses.map((c) => ({
                  value: String(c.id),
                  label: `Lớp ${c.name}${c.room ? ` (${c.room})` : ''}`,
                  searchText: c.grade_level || '',
                })),
              ]}
              className="min-w-[165px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">GV chính / Trợ giảng</label>
            <SearchableSelect
              value={selectedTeacherId}
              onChange={setSelectedTeacherId}
              searchPlaceholder="Tìm giáo viên / trợ giảng..."
              menuMinWidth={260}
              options={[
                { value: '', label: 'Tất cả nhân sự' },
                { value: 'unassigned', label: 'Thiếu GV / Trợ giảng / Cần dạy thay' },
                { value: 'missing_assistant', label: 'Thiếu Trợ giảng (ở các tiết có TG)' },
                { value: 'absent_need_sub', label: 'Báo nghỉ (chưa có người dạy thay)' },
                ...teachers.map((t) => ({
                  value: String(t.id),
                  label: `${t.full_name} (${t.teacher_type === 'assistant' ? 'Trợ giảng' : 'GVNN'})`,
                  searchText: `${t.nationality || ''} ${t.phone || ''}`,
                })),
              ]}
              className="min-w-[200px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          {availableSubjects.length > 1 && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">Môn học</label>
              <SearchableSelect
                value={activeSubjectForView}
                onChange={(val) => {
                  if (!val) {
                    setPaginateBySubject(false);
                    setSelectedSubject('');
                  } else {
                    setPaginateBySubject(true);
                    setSelectedSubject(val);
                  }
                }}
                searchPlaceholder="Tìm môn học..."
                menuMinWidth={200}
                options={[
                  { value: '', label: `Gộp tất cả môn (${availableSubjects.length})` },
                  ...availableSubjects.map((subj) => ({
                    value: subj,
                    label: `${subj} (${subjectCountMap.get(subj) || 0} tiết)`,
                  })),
                ]}
                className="min-w-[170px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          )}

          <label className="inline-flex items-center gap-1.5 pb-2 text-xs font-medium text-slate-600">
            <input
              type="checkbox"
              checked={showSunday}
              onChange={(e) => setShowSunday(e.target.checked)}
              className="rounded border-slate-300 text-teal-700"
            />
            Hiện Chủ nhật
          </label>
        </div>

        <WeekJumpInput
          weekStart={weekStart}
          weekEnd={weekEnd}
          onSelectWeekStart={(mondayIso) => setWeekStart(mondayIso)}
          onShiftWeek={(delta) => setWeekStart(addDaysIso(weekStart, delta))}
          onResetToThisWeek={() => setWeekStart(getMondayOfWeek(getTodayIso()))}
        />
      </div>

      {bannerMsg && (
        <div className="flex items-center justify-between rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-sm text-teal-900 print:hidden">
          <span>{bannerMsg}</span>
          <button type="button" onClick={() => setBannerMsg('')} className="text-xs font-semibold underline">
            Đóng
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 print:hidden">
          {error}
        </div>
      )}

      {unassignedCount > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 print:hidden">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
          <span>
            Tuần này hiện có <strong className="font-mono-num">{unassignedCount}</strong> tiết học còn thiếu GV chính hoặc Trợ giảng (hoặc chưa có người dạy thay). Nhấp trực tiếp trong ô để phân công hoặc điều chỉnh chế độ trợ giảng.
          </span>
        </div>
      )}

      {availableSubjects.length > 1 && (
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Phân trang theo môn · Tuần{' '}
                <span className="font-mono-num">
                  {weekStart.slice(8, 10)}/{weekStart.slice(5, 7)} – {weekEnd.slice(8, 10)}/{weekEnd.slice(5, 7)}
                </span>{' '}
                ({availableSubjects.length} môn · {slots.length} tiết)
              </span>
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setPaginateBySubject(true);
                    if (!activeSubjectForView && availableSubjects[0]) {
                      setSelectedSubject(availableSubjects[0]);
                    }
                  }}
                  className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                    paginateBySubject
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Mỗi trang 1 môn
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPaginateBySubject(false);
                    setSelectedSubject('');
                  }}
                  className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                    !paginateBySubject
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Gộp tất cả môn
                </button>
              </div>
            </div>

            {paginateBySubject && activeSubjectIdx >= 0 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={activeSubjectIdx <= 0}
                  onClick={() => setSelectedSubject(availableSubjects[activeSubjectIdx - 1])}
                  className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Trang trước
                </button>
                <span className="font-mono-num px-1.5 text-xs font-semibold text-slate-800">
                  Trang {activeSubjectIdx + 1} / {availableSubjects.length}
                </span>
                <button
                  type="button"
                  disabled={activeSubjectIdx >= availableSubjects.length - 1}
                  onClick={() => setSelectedSubject(availableSubjects[activeSubjectIdx + 1])}
                  className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Trang sau
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {availableSubjects.map((subj, idx) => {
              const isCurrent = paginateBySubject
                ? subj === activeSubjectForView
                : selectedSubject === subj;
              return (
                <button
                  key={subj}
                  type="button"
                  onClick={() => {
                    setPaginateBySubject(true);
                    setSelectedSubject(subj);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                    isCurrent
                      ? 'border-teal-700 bg-teal-700 text-white shadow-xs'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-teal-400 hover:bg-teal-50/50'
                  }`}
                >
                  {idx + 1}. {subj} ({subjectCountMap.get(subj) || 0})
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Official PDF-style Timetable Sheet */}
      <div className="rounded-sm border-2 border-slate-800 bg-white p-5 sm:p-7 shadow-sm print:border print:p-4 print:shadow-none">
        {/* 3-Column Header Box matching the PDF */}
        <div className="grid grid-cols-1 border border-slate-700 md:grid-cols-12">
          <div className="border-b border-slate-700 p-3 text-sm text-slate-900 md:col-span-4 md:border-b-0 md:border-r">
            <div className="font-semibold text-slate-950" style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}>
              {activeSchool?.name || 'Chưa chọn trường'}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-700">
              <span>Năm học</span>
              <input
                type="text"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="w-24 border-b border-dashed border-slate-300 bg-transparent px-0.5 text-xs focus:border-teal-600 focus:outline-none print:border-none"
              />
            </div>
            <div className="mt-0.5">
              <input
                type="text"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                className="w-32 border-b border-dashed border-slate-300 bg-transparent px-0.5 text-xs text-slate-700 focus:border-teal-600 focus:outline-none print:border-none"
              />
            </div>
          </div>

          <div className="border-b border-slate-700 px-4 py-3 text-center md:col-span-5 md:border-b-0 md:border-r">
            <div
              className="text-2xl font-bold tracking-wide text-slate-950"
              style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
            >
              THỜI KHOÁ BIỂU
            </div>
            <div
              className="mt-0.5 text-lg font-bold text-slate-900"
              style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
            >
              {sheetSubtitle}
            </div>
            <div
              className="mt-1 text-xs italic text-slate-700"
              style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
            >
              {formatVietnameseEffectiveDate(weekStart)}
            </div>
          </div>

          <div className="flex items-start justify-end p-3 md:col-span-3">
            <input
              type="text"
              value={sheetNumber}
              onChange={(e) => setSheetNumber(e.target.value)}
              className="w-24 border-b border-dashed border-slate-300 bg-transparent text-right text-base font-bold text-slate-950 focus:border-teal-600 focus:outline-none print:border-none"
              style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
            />
          </div>
        </div>

        {/* Classic divider line under header */}
        <div className="my-4 border-t border-slate-700" />

        {/* Morning & Afternoon Session Grids */}
        <div className="space-y-6">
          {renderSessionTable('Buổi sáng', 'morning', MORNING_PERIODS)}
          {renderSessionTable('Buổi chiều', 'afternoon', AFTERNOON_PERIODS)}
        </div>
      </div>
      </>
      )}

      {/* Add/Edit Slot Modal */}
      {slotModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden">
          <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {editingSlot ? 'Chỉnh sửa tiết học' : 'Thêm tiết học mới'}
              </h2>
              <button
                type="button"
                onClick={() => setSlotModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSlot} className="overflow-y-auto p-6 space-y-4">
              {slotFormError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {slotFormError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Lớp học *</label>
                  <SearchableSelect
                    value={formClassId}
                    onChange={(nextCid) => {
                      setFormClassId(nextCid);
                      if (!editingSlot) {
                        const clsObj = schoolClasses.find((c) => String(c.id) === nextCid);
                        if (clsObj) {
                          const usesTa = clsObj.has_assistant !== 0;
                          setFormRequiresAssistant(usesTa);
                          if (!usesTa) setFormAssistantId('');
                          if (clsObj.room) setFormRoom(clsObj.room);
                        }
                      }
                    }}
                    options={schoolClasses.map((c) => ({
                      value: String(c.id),
                      label: `Lớp ${c.name}${c.has_assistant === 0 ? ' (Chỉ 1 GV chính)' : ''}`,
                      searchText: `${c.name} ${c.grade_level || ''} ${c.room || ''}`,
                    }))}
                    placeholder="-- Chọn lớp học --"
                    searchPlaceholder="Tìm tên lớp..."
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Ngày dạy *</label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Buổi / Tiết *</label>
                  <input
                    type="text"
                    required
                    value={formPeriod}
                    onChange={(e) => setFormPeriod(e.target.value)}
                    placeholder="Sáng - Tiết 1"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Giờ bắt đầu *</label>
                  <input
                    type="time"
                    required
                    value={formStart}
                    onChange={(e) => setFormStart(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Giờ kết thúc *</label>
                  <input
                    type="time"
                    required
                    value={formEnd}
                    onChange={(e) => setFormEnd(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                Thời lượng tiết tính lương:{' '}
                <strong className="font-mono-num text-slate-900">
                  {calcDurationHours(formStart, formEnd).toFixed(2)} giờ
                </strong>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Môn học / Chương trình</label>
                  <input
                    type="text"
                    value={formSubject}
                    onChange={(e) => setFormSubject(e.target.value)}
                    placeholder="IC3, English..."
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Phòng học</label>
                  <input
                    type="text"
                    value={formRoom}
                    onChange={(e) => setFormRoom(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Giáo viên chính (GVNN)
                </label>
                <SearchableSelect
                  value={formTeacherId}
                  onChange={setFormTeacherId}
                  options={[
                    { value: '', label: '-- Chưa phân công GV chính --' },
                    ...activeMainTeachers.map((t) => ({
                      value: String(t.id),
                      label: `${t.full_name} (${t.nationality})`,
                      searchText: `${t.full_name} ${t.nationality || ''} ${t.email || ''}`,
                    })),
                  ]}
                  placeholder="-- Chưa phân công GV chính --"
                  searchPlaceholder="Gõ tên giáo viên..."
                  className="w-full"
                />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={formRequiresAssistant}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setFormRequiresAssistant(checked);
                      if (!checked) setFormAssistantId('');
                    }}
                    className="rounded border-slate-300 text-indigo-700"
                  />
                  <span>Tiết này có Trợ giảng (bỏ chọn nếu lớp chỉ có 1 GV chính)</span>
                </label>

                {formRequiresAssistant && (
                  <div>
                    <SearchableSelect
                      value={formAssistantId}
                      onChange={setFormAssistantId}
                      options={[
                        { value: '', label: '-- Chưa phân công Trợ giảng --' },
                        ...activeAssistants.map((t) => ({
                          value: String(t.id),
                          label: `${t.full_name} (${t.nationality})`,
                          searchText: `${t.full_name} ${t.nationality || ''} ${t.email || ''}`,
                        })),
                      ]}
                      placeholder="-- Chưa phân công Trợ giảng --"
                      searchPlaceholder="Gõ tên trợ giảng..."
                      className="w-full"
                    />
                    {activeAssistants.length === 0 && (
                      <p className="mt-1 text-[11px] text-amber-700">
                        Chưa có hồ sơ Trợ giảng nào. Hãy thêm ở mục &ldquo;GVNN &amp; Trợ giảng&rdquo;.
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Ghi chú tiết học</label>
                <input
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="VD: Dạy bù, đổi phòng, dặn dò bài giảng..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              {editingSlot && (
                <div className="rounded-lg border border-rose-200 bg-rose-50/60 p-3 space-y-2.5">
                  <label className="flex items-start gap-2 text-xs font-semibold text-rose-900">
                    <input
                      type="checkbox"
                      checked={formIsCancelled}
                      onChange={(e) => setFormIsCancelled(e.target.checked)}
                      className="mt-0.5 rounded border-rose-300 text-rose-700"
                    />
                    <span>
                      Hủy lịch tiết học này (không tính lương 0 đ)
                      <span className="mt-0.5 block font-normal text-rose-700">
                        Tiết bị hủy sẽ được gạch ngang trên TKB và không cộng giờ vào bảng lương.
                      </span>
                    </span>
                  </label>
                  {formIsCancelled && (
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-rose-900">
                        Lý do hủy lịch
                      </label>
                      <input
                        type="text"
                        value={formCancelReason}
                        onChange={(e) => setFormCancelReason(e.target.value)}
                        placeholder="VD: Trường nghỉ lễ, lớp đi dã ngoại..."
                        className="w-full rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-sm focus:border-rose-500 focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-3 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setSlotModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingSlot}
                  className="rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {savingSlot ? 'Đang lưu...' : 'Lưu tiết học'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Assign Main Teacher & Assistant Modal */}
      {assigningSlot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-bold text-slate-900">
                Phân công GV chính &amp; Trợ giảng
              </h3>
              <button
                type="button"
                onClick={() => setAssigningSlot(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleQuickAssign} className="p-5 space-y-4">
              <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600 space-y-1">
                <div className="font-semibold text-slate-900">
                  Lớp {assigningSlot.class_name} · {assigningSlot.period_name} ({assigningSlot.subject})
                </div>
                <div className="font-mono-num">
                  Ngày {assigningSlot.slot_date} · {assigningSlot.start_time}–{assigningSlot.end_time}
                </div>
              </div>

              {assignError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {assignError}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Giáo viên chính (GVNN)</label>
                <SearchableSelect
                  value={quickTeacherId}
                  onChange={setQuickTeacherId}
                  options={[
                    { value: '', label: '-- Bỏ phân công GV chính --' },
                    ...activeMainTeachers.map((t) => ({
                      value: String(t.id),
                      label: `${t.full_name} · ${t.nationality}`,
                      searchText: `${t.full_name} ${t.nationality || ''}`,
                    })),
                  ]}
                  placeholder="-- Bỏ phân công GV chính --"
                  searchPlaceholder="Gõ tên giáo viên..."
                  className="w-full"
                />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={quickRequiresAssistant}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setQuickRequiresAssistant(checked);
                      if (!checked) setQuickAssistantId('');
                    }}
                    className="rounded border-slate-300 text-indigo-700"
                  />
                  <span>Tiết này có Trợ giảng (bỏ chọn nếu chỉ có 1 GV chính)</span>
                </label>

                {quickRequiresAssistant && (
                  <SearchableSelect
                    value={quickAssistantId}
                    onChange={setQuickAssistantId}
                    options={[
                      { value: '', label: '-- Chưa chọn Trợ giảng --' },
                      ...activeAssistants.map((t) => ({
                        value: String(t.id),
                        label: `${t.full_name} · ${t.nationality}`,
                        searchText: `${t.full_name} ${t.nationality || ''}`,
                      })),
                    ]}
                    placeholder="-- Chưa chọn Trợ giảng --"
                    searchPlaceholder="Gõ tên trợ giảng..."
                    className="w-full"
                  />
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Ghi chú tiết học</label>
                <input
                  type="text"
                  value={quickNotes}
                  onChange={(e) => setQuickNotes(e.target.value)}
                  placeholder="VD: Dặn dò bài giảng, ghi chú tiết..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              {(assigningSlot.teacher_id || (Number(assigningSlot.requires_assistant ?? 1) === 1 && assigningSlot.assistant_id)) && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-2">
                  <div className="text-xs font-semibold text-amber-950">Báo nghỉ đột xuất &amp; dạy thay:</div>
                  <div className="flex flex-wrap gap-2">
                    {assigningSlot.teacher_id && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = assigningSlot;
                          setAssigningSlot(null);
                          openAbsenceModal(target, 'main');
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        <UserX className="h-3.5 w-3.5" />
                        GV chính nghỉ ({assigningSlot.teacher_name})
                      </button>
                    )}
                    {Number(assigningSlot.requires_assistant ?? 1) === 1 && assigningSlot.assistant_id && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = assigningSlot;
                          setAssigningSlot(null);
                          openAbsenceModal(target, 'assistant');
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-white px-2.5 py-1 text-xs font-semibold text-indigo-900 hover:bg-indigo-100"
                      >
                        <UserX className="h-3.5 w-3.5" />
                        Trợ giảng nghỉ ({assigningSlot.assistant_name})
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const target = assigningSlot;
                    setAssigningSlot(null);
                    openCancelNoteModal(target, Number(target.is_cancelled || 0) !== 1);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold ${
                    Number(assigningSlot.is_cancelled || 0) === 1
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                  }`}
                >
                  <Ban className="h-3.5 w-3.5" />
                  {Number(assigningSlot.is_cancelled || 0) === 1
                    ? 'Khôi phục tiết đã hủy'
                    : 'Hủy lịch tiết này (0 đ)'}
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setAssigningSlot(null)}
                    className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    Lưu phân công
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Sync Month Modal */}
      {syncModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-bold text-slate-900">
                Đồng bộ Thời khóa biểu cho nguyên tháng
              </h3>
              <button
                type="button"
                onClick={() => setSyncModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSyncMonth} className="p-5 space-y-4">
              <p className="text-xs leading-relaxed text-slate-600">
                Hệ thống sẽ sao chép toàn bộ lịch học theo từng Thứ của tuần nguồn{' '}
                <strong className="font-mono-num text-slate-900">
                  ({weekStart} → {weekEnd})
                </strong>{' '}
                cho {selectedClassId ? `lớp đã chọn` : `tất cả các lớp của trường`} trong tháng được chọn.
              </p>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Tháng đồng bộ</label>
                <input
                  type="month"
                  required
                  value={targetMonth}
                  onChange={(e) => setTargetMonth(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                />
              </div>

              <label className="flex items-start gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={overwriteMonth}
                  onChange={(e) => setOverwriteMonth(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-teal-700"
                />
                <span>Ghi đè các tiết học khác đã tồn tại trong tháng (giữ nguyên tuần nguồn)</span>
              </label>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setSyncModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={syncing}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {syncing ? 'Đang đồng bộ...' : 'Xác nhận đồng bộ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* School Timetable Bulk Editor Modal */}
      {bulkEditorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden">
          <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Chỉnh sửa nhanh Thời khóa biểu theo từng Trường
                </h2>
                <p className="text-xs text-slate-500">
                  Điều chỉnh trực tiếp lớp, ngày học, tiết, giờ bắt đầu/kết thúc, giáo viên hoặc dời lịch khi trường báo thay đổi đột xuất (Tuần {weekStart} → {weekEnd}).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkEditorOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* School Selector & Quick Date Shift Tool */}
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 bg-slate-50 px-6 py-3">
              <div className="min-w-[260px]">
                <label className="mb-1 block text-xs font-semibold text-slate-600">Đang chỉnh sửa cho trường</label>
                <SearchableSelect
                  value={String(bulkSchoolId)}
                  onChange={(val) => {
                    const nextId = Number(val);
                    setBulkSchoolId(nextId);
                    setSelectedSchoolId(nextId);
                    loadSchoolSlotsForBulk(nextId);
                  }}
                  options={schools.map((s) => ({
                    value: String(s.id),
                    label: s.name,
                    searchText: `${s.name} ${s.code || ''} ${s.address || ''}`,
                  }))}
                  placeholder="-- Chọn trường --"
                  searchPlaceholder="Gõ tên trường..."
                  className="w-full"
                />
              </div>

              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">Dời toàn bộ tiết từ ngày</label>
                  <input
                    type="date"
                    value={shiftFromDate}
                    onChange={(e) => setShiftFromDate(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">Sang ngày mới</label>
                  <input
                    type="date"
                    value={shiftToDate}
                    onChange={(e) => setShiftToDate(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!shiftFromDate || !shiftToDate || shiftFromDate === shiftToDate) return;
                    setBulkRows((prev) =>
                      prev.map((r) => (r.slotDate === shiftFromDate ? { ...r, slotDate: shiftToDate } : r))
                    );
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Dời ngày
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!shiftFromDate) return;
                    const toRemove = bulkRows.filter((r) => r.slotDate === shiftFromDate && r.id !== null).map((r) => r.id!);
                    if (toRemove.length > 0) setBulkDeletedIds((prev) => [...prev, ...toRemove]);
                    setBulkRows((prev) => prev.filter((r) => r.slotDate !== shiftFromDate));
                  }}
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  Hủy lịch ngày này
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {bulkError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
                  {bulkError}
                </div>
              )}

              {bulkLoading ? (
                <div className="py-12 text-center text-sm text-slate-500">Đang tải dữ liệu thời khóa biểu trường...</div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-2.5 py-2.5 font-semibold">Lớp</th>
                          <th className="px-2.5 py-2.5 font-semibold">Ngày dạy</th>
                          <th className="px-2.5 py-2.5 font-semibold">Buổi / Tiết</th>
                          <th className="px-2.5 py-2.5 font-semibold">Bắt đầu</th>
                          <th className="px-2.5 py-2.5 font-semibold">Kết thúc</th>
                          <th className="px-2.5 py-2.5 font-semibold">Môn</th>
                          <th className="px-2.5 py-2.5 font-semibold">GV chính (GVNN)</th>
                          <th className="px-2.5 py-2.5 text-center font-semibold">Có TG</th>
                          <th className="px-2.5 py-2.5 font-semibold">Trợ giảng (TA)</th>
                          <th className="px-2.5 py-2.5 font-semibold">Ghi chú thay đổi</th>
                          <th className="px-2.5 py-2.5"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bulkRows.length === 0 ? (
                          <tr>
                            <td colSpan={11} className="px-4 py-8 text-center text-sm text-slate-500">
                              Trường này chưa có tiết học nào trong tuần. Bấm &ldquo;Thêm tiết học&rdquo; bên dưới để tạo mới.
                            </td>
                          </tr>
                        ) : (
                          bulkRows.map((row, idx) => {
                            const bulkSchoolClasses = classes.filter((c) => c.school_id === bulkSchoolId);
                            return (
                              <tr key={row.tempKey} className="hover:bg-slate-50/70">
                                <td className="px-2 py-1.5">
                                  <SearchableSelect
                                    value={String(row.classId)}
                                    onChange={(val) => {
                                      const next = [...bulkRows];
                                      next[idx] = { ...row, classId: Number(val) };
                                      setBulkRows(next);
                                    }}
                                    options={bulkSchoolClasses.map((c) => ({
                                      value: String(c.id),
                                      label: c.name,
                                      searchText: `${c.name} ${c.grade_level || ''}`,
                                    }))}
                                    searchPlaceholder="Tìm lớp..."
                                    className="w-24 text-xs"
                                    menuMinWidth={160}
                                  />
                                </td>
                                <td className="px-2 py-1.5">
                                  <input
                                    type="date"
                                    value={row.slotDate}
                                    onChange={(e) => {
                                      const next = [...bulkRows];
                                      next[idx] = { ...row, slotDate: e.target.value };
                                      setBulkRows(next);
                                    }}
                                    className="rounded border border-slate-200 px-2 py-1 font-mono-num"
                                  />
                                </td>
                                <td className="px-2 py-1.5">
                                  <input
                                    type="text"
                                    value={row.periodName}
                                    onChange={(e) => {
                                      const next = [...bulkRows];
                                      next[idx] = { ...row, periodName: e.target.value };
                                      setBulkRows(next);
                                    }}
                                    className="w-24 rounded border border-slate-200 px-2 py-1"
                                  />
                                </td>
                                <td className="px-2 py-1.5">
                                  <input
                                    type="time"
                                    value={row.startTime}
                                    onChange={(e) => {
                                      const next = [...bulkRows];
                                      next[idx] = { ...row, startTime: e.target.value };
                                      setBulkRows(next);
                                    }}
                                    className="rounded border border-slate-200 px-1.5 py-1 font-mono-num"
                                  />
                                </td>
                                <td className="px-2 py-1.5">
                                  <input
                                    type="time"
                                    value={row.endTime}
                                    onChange={(e) => {
                                      const next = [...bulkRows];
                                      next[idx] = { ...row, endTime: e.target.value };
                                      setBulkRows(next);
                                    }}
                                    className="rounded border border-slate-200 px-1.5 py-1 font-mono-num"
                                  />
                                </td>
                                <td className="px-2 py-1.5">
                                  <input
                                    type="text"
                                    value={row.subject}
                                    onChange={(e) => {
                                      const next = [...bulkRows];
                                      next[idx] = { ...row, subject: e.target.value };
                                      setBulkRows(next);
                                    }}
                                    className="w-20 rounded border border-slate-200 px-2 py-1"
                                  />
                                </td>
                                <td className="px-2 py-1.5">
                                  <SearchableSelect
                                    value={row.teacherId}
                                    onChange={(val) => {
                                      const next = [...bulkRows];
                                      next[idx] = { ...row, teacherId: val };
                                      setBulkRows(next);
                                    }}
                                    options={[
                                      { value: '', label: '-- Chưa có GV --' },
                                      ...activeMainTeachers.map((t) => ({
                                        value: String(t.id),
                                        label: t.full_name,
                                        searchText: `${t.full_name} ${t.nationality || ''}`,
                                      })),
                                    ]}
                                    placeholder="-- Chưa có GV --"
                                    searchPlaceholder="Tìm GV..."
                                    className="w-36 text-xs"
                                    menuMinWidth={210}
                                  />
                                </td>
                                <td className="px-2 py-1.5 text-center">
                                  <input
                                    type="checkbox"
                                    checked={row.requiresAssistant}
                                    onChange={(e) => {
                                      const checked = e.target.checked;
                                      const next = [...bulkRows];
                                      next[idx] = {
                                        ...row,
                                        requiresAssistant: checked,
                                        assistantId: checked ? row.assistantId : '',
                                      };
                                      setBulkRows(next);
                                    }}
                                    title="Bỏ chọn nếu tiết này chỉ có 1 GV chính"
                                    className="rounded border-slate-300 text-indigo-700"
                                  />
                                </td>
                                <td className="px-2 py-1.5">
                                  {row.requiresAssistant ? (
                                    <SearchableSelect
                                      value={row.assistantId}
                                      onChange={(val) => {
                                        const next = [...bulkRows];
                                        next[idx] = { ...row, assistantId: val };
                                        setBulkRows(next);
                                      }}
                                      options={[
                                        { value: '', label: '-- Chưa có TG --' },
                                        ...activeAssistants.map((t) => ({
                                          value: String(t.id),
                                          label: t.full_name,
                                          searchText: `${t.full_name} ${t.nationality || ''}`,
                                        })),
                                      ]}
                                      placeholder="-- Chưa có TG --"
                                      searchPlaceholder="Tìm TG..."
                                      className="w-36 text-xs"
                                      menuMinWidth={210}
                                    />
                                  ) : (
                                    <span className="text-[11px] text-slate-400">Chỉ GV chính</span>
                                  )}
                                </td>
                                <td className="px-2 py-1.5">
                                  <input
                                    type="text"
                                    value={row.notes}
                                    onChange={(e) => {
                                      const next = [...bulkRows];
                                      next[idx] = { ...row, notes: e.target.value };
                                      setBulkRows(next);
                                    }}
                                    placeholder="Lý do đổi..."
                                    className="w-28 rounded border border-slate-200 px-2 py-1"
                                  />
                                </td>
                                <td className="px-2 py-1.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (row.id !== null) {
                                        setBulkDeletedIds((prev) => [...prev, row.id!]);
                                      }
                                      setBulkRows((prev) => prev.filter((_, i) => i !== idx));
                                    }}
                                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                    title="Xóa tiết"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                <div>
                  <button
                    type="button"
                    onClick={() => {
                      const bulkSchoolClasses = classes.filter((c) => c.school_id === bulkSchoolId);
                      if (bulkSchoolClasses.length === 0) return;
                      const firstCls = bulkSchoolClasses[0];
                      setBulkRows((prev) => [
                        ...prev,
                        {
                          tempKey: `new-${Date.now()}-${Math.random()}`,
                          id: null,
                          classId: firstCls.id,
                          teacherId: '',
                          requiresAssistant: firstCls.has_assistant !== 0,
                          assistantId: '',
                          slotDate: weekStart,
                          periodName: 'Sáng - Tiết 1',
                          startTime: '07:15',
                          endTime: '08:00',
                          subject: 'IC3',
                          room: firstCls.room || '',
                          notes: 'Bổ sung lịch trường',
                        },
                      ]);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Thêm tiết học vào trường
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-4">
                <span className="text-xs text-slate-500">
                  Tổng: <strong className="font-mono-num text-slate-900">{bulkRows.length}</strong> tiết ·{' '}
                  Sẽ xóa: <strong className="font-mono-num text-red-600">{bulkDeletedIds.length}</strong> tiết
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkEditorOpen(false)}
                    className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={bulkSaving || bulkLoading}
                    onClick={handleBulkSave}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {bulkSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    {bulkSaving ? 'Đang lưu...' : 'Lưu toàn bộ TKB trường'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      {/* Bulk Teacher & Assistant Assignment Modal (Whole Timetable / Per Class) */}
      {bulkAssignOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Gán Giáo viên chính &amp; Trợ giảng hàng loạt
                </h2>
                <p className="text-xs text-slate-500">
                  {activeSchool?.name} · Tuần {weekStart} → {weekEnd}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkAssignOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="border-b border-slate-200 bg-slate-50 px-6 py-3">
              <div className="inline-flex rounded-lg bg-slate-200/70 p-1">
                <button
                  type="button"
                  onClick={() => setBulkAssignMode('all_timetable')}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    bulkAssignMode === 'all_timetable'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Gán cho toàn bộ TKB
                </button>
                <button
                  type="button"
                  onClick={() => setBulkAssignMode('by_class')}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    bulkAssignMode === 'by_class'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Gán GV &amp; Trợ giảng cho từng lớp
                </button>
              </div>
            </div>

            <form onSubmit={handleBulkAssignSubmit} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto p-6 space-y-4">
                {bulkAssignError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                    {bulkAssignError}
                  </div>
                )}

                {bulkAssignLoading ? (
                  <div className="py-10 text-center text-sm text-slate-500">Đang tải danh sách tiết học...</div>
                ) : bulkAssignSchoolSlots.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-500">
                    Trường này chưa có tiết học nào trong tuần {weekStart} → {weekEnd}.
                  </div>
                ) : bulkAssignMode === 'all_timetable' ? (
                  <div className="space-y-4">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                      Tổng cộng có{' '}
                      <strong className="font-mono-num text-slate-900">
                        {bulkAssignSchoolSlots.length}
                      </strong>{' '}
                      tiết học trong tuần này (trong đó{' '}
                      <strong className="font-mono-num text-red-600">
                        {bulkAssignSchoolSlots.filter((s) => !s.teacher_id).length}
                      </strong>{' '}
                      tiết thiếu GV chính ·{' '}
                      <strong className="font-mono-num text-amber-700">
                        {
                          bulkAssignSchoolSlots.filter(
                            (s) => Number(s.requires_assistant ?? 1) === 1 && !s.assistant_id
                          ).length
                        }
                      </strong>{' '}
                      tiết thiếu Trợ giảng).
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                          Giáo viên chính (GVNN) áp dụng
                        </label>
                        <SearchableSelect
                          value={bulkAssignAllTeacherId}
                          onChange={setBulkAssignAllTeacherId}
                          options={[
                            { value: '__skip__', label: '-- Giữ nguyên GV chính hiện tại --' },
                            { value: '', label: '-- Bỏ phân công GV chính tất cả --' },
                            ...activeMainTeachers.map((t) => ({
                              value: String(t.id),
                              label: `${t.full_name} (${t.nationality})`,
                              searchText: `${t.full_name} ${t.nationality || ''}`,
                            })),
                          ]}
                          placeholder="-- Giữ nguyên GV chính hiện tại --"
                          searchPlaceholder="Gõ tên GV..."
                          className="w-full"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                          Chế độ Trợ giảng toàn tuần
                        </label>
                        <SearchableSelect
                          value={bulkAssignAllReqAsst}
                          onChange={(val) => {
                            const v = val as '__skip__' | '1' | '0';
                            setBulkAssignAllReqAsst(v);
                            if (v === '0') setBulkAssignAllAssistantId('__skip__');
                          }}
                          options={[
                            { value: '__skip__', label: '-- Giữ nguyên cấu hình từng lớp/tiết --' },
                            { value: '1', label: 'Bật Trợ giảng cho toàn bộ TKB' },
                            { value: '0', label: 'Chỉ 1 GV chính (Tắt Trợ giảng toàn bộ)' },
                          ]}
                          searchPlaceholder="Tìm chế độ..."
                          className="w-full"
                        />
                      </div>
                    </div>

                    {bulkAssignAllReqAsst !== '0' && (
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                          Trợ giảng (TA) áp dụng cho các tiết có Trợ giảng
                        </label>
                        <SearchableSelect
                          value={bulkAssignAllAssistantId}
                          onChange={setBulkAssignAllAssistantId}
                          options={[
                            { value: '__skip__', label: '-- Giữ nguyên Trợ giảng hiện tại --' },
                            { value: '', label: '-- Bỏ phân công Trợ giảng tất cả --' },
                            ...activeAssistants.map((t) => ({
                              value: String(t.id),
                              label: `${t.full_name} (${t.nationality})`,
                              searchText: `${t.full_name} ${t.nationality || ''}`,
                            })),
                          ]}
                          placeholder="-- Giữ nguyên Trợ giảng hiện tại --"
                          searchPlaceholder="Gõ tên trợ giảng..."
                          className="w-full"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2.5 font-semibold">Lớp học</th>
                          <th className="px-2 py-2.5 text-right font-semibold">Số tiết</th>
                          <th className="px-3 py-2.5 font-semibold">Giáo viên chính (GVNN)</th>
                          <th className="px-3 py-2.5 font-semibold">Chế độ Trợ giảng</th>
                          <th className="px-3 py-2.5 font-semibold">Trợ giảng phân công</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {schoolClasses.map((cls) => {
                          const clsSlots = bulkAssignSchoolSlots.filter((s) => s.class_id === cls.id);
                          if (clsSlots.length === 0) return null;
                          const entry = bulkAssignByClass[String(cls.id)] || {
                            teacherId: '__skip__',
                            requiresAssistant: '__skip__',
                            assistantId: '__skip__',
                          };
                          return (
                            <tr key={cls.id} className="hover:bg-slate-50/70">
                              <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                                Lớp {cls.name}
                              </td>
                              <td className="px-2 py-2.5 text-right font-mono-num text-slate-700">
                                {clsSlots.length}
                              </td>
                              <td className="px-3 py-2.5">
                                <SearchableSelect
                                  value={entry.teacherId}
                                  onChange={(val) =>
                                    setBulkAssignByClass({
                                      ...bulkAssignByClass,
                                      [String(cls.id)]: { ...entry, teacherId: val },
                                    })
                                  }
                                  options={[
                                    { value: '__skip__', label: '-- Giữ nguyên GV chính --' },
                                    { value: '', label: '-- Bỏ GV chính lớp này --' },
                                    ...activeMainTeachers.map((t) => ({
                                      value: String(t.id),
                                      label: t.full_name,
                                      searchText: `${t.full_name} ${t.nationality || ''}`,
                                    })),
                                  ]}
                                  searchPlaceholder="Tìm GV..."
                                  className="w-full min-w-[160px] text-xs"
                                  menuMinWidth={210}
                                />
                              </td>
                              <td className="px-3 py-2.5">
                                <SearchableSelect
                                  value={entry.requiresAssistant}
                                  onChange={(val) => {
                                    const nextReq = val as '__skip__' | '1' | '0';
                                    setBulkAssignByClass({
                                      ...bulkAssignByClass,
                                      [String(cls.id)]: {
                                        ...entry,
                                        requiresAssistant: nextReq,
                                        assistantId: nextReq === '0' ? '__skip__' : entry.assistantId,
                                      },
                                    });
                                  }}
                                  options={[
                                    { value: '__skip__', label: '-- Giữ nguyên --' },
                                    { value: '1', label: 'Có Trợ giảng' },
                                    { value: '0', label: 'Chỉ 1 GV chính' },
                                  ]}
                                  searchPlaceholder="Tìm chế độ..."
                                  className="w-full min-w-[140px] text-xs"
                                  menuMinWidth={170}
                                />
                              </td>
                              <td className="px-3 py-2.5">
                                {entry.requiresAssistant === '0' ? (
                                  <span className="text-[11px] text-slate-400">Không dùng Trợ giảng</span>
                                ) : (
                                  <SearchableSelect
                                    value={entry.assistantId}
                                    onChange={(val) =>
                                      setBulkAssignByClass({
                                        ...bulkAssignByClass,
                                        [String(cls.id)]: { ...entry, assistantId: val },
                                      })
                                    }
                                    options={[
                                      { value: '__skip__', label: '-- Giữ nguyên Trợ giảng --' },
                                      { value: '', label: '-- Bỏ Trợ giảng lớp này --' },
                                      ...activeAssistants.map((t) => ({
                                        value: String(t.id),
                                        label: t.full_name,
                                        searchText: `${t.full_name} ${t.nationality || ''}`,
                                      })),
                                    ]}
                                    searchPlaceholder="Tìm TG..."
                                    className="w-full min-w-[160px] text-xs"
                                    menuMinWidth={210}
                                  />
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {bulkAssignSchoolSlots.length > 0 && (
                  <label className="flex items-start gap-2 pt-1 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={bulkAssignOnlyUnassigned}
                      onChange={(e) => setBulkAssignOnlyUnassigned(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-teal-700"
                    />
                    <span>Chỉ gán vào các tiết hiện chưa có người phụ trách (giữ nguyên các tiết đã phân công)</span>
                  </label>
                )}
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-6 py-4">
                <button
                  type="button"
                  onClick={() => setBulkAssignOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={bulkAssignSaving || bulkAssignLoading || bulkAssignSchoolSlots.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {bulkAssignSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
                  {bulkAssignSaving
                    ? 'Đang gán...'
                    : bulkAssignMode === 'all_timetable'
                      ? 'Gán cho toàn bộ TKB'
                      : 'Áp dụng gán theo từng lớp'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Teacher / Assistant Sudden Absence & Substitute Modal */}
      {absenceSlot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {absRoleType === 'assistant'
                    ? 'Báo nghỉ đột xuất & Trợ giảng dạy thay'
                    : 'Báo nghỉ đột xuất & Giáo viên dạy thay'}
                </h2>
                <p className="text-xs text-slate-500">
                  Tiết báo nghỉ sẽ không tính lương (0 đ); tiền giờ dạy sẽ tính cho người dạy thay.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAbsenceSlot(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAbsence} className="p-6 space-y-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-1">
                <div className="font-semibold text-slate-900">
                  Lớp {absenceSlot.class_name} · {absenceSlot.period_name} ({absenceSlot.subject || 'Chưa rõ môn'})
                </div>
                <div className="font-mono-num">
                  Ngày {absenceSlot.slot_date} · {absenceSlot.start_time}–{absenceSlot.end_time} (
                  {calcDurationHours(absenceSlot.start_time, absenceSlot.end_time).toFixed(2)} giờ)
                </div>
                <div>
                  {absRoleType === 'assistant' ? 'Trợ giảng theo lịch:' : 'Giáo viên chính theo lịch:'}{' '}
                  <strong className="text-slate-900">
                    {absRoleType === 'assistant' ? absenceSlot.assistant_name : absenceSlot.teacher_name}
                  </strong>
                </div>
              </div>

              {absError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {absError}
                </div>
              )}

              <label className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                <input
                  type="checkbox"
                  checked={absIsAbsent}
                  onChange={(e) => setAbsIsAbsent(e.target.checked)}
                  className="mt-0.5 rounded border-amber-400 text-amber-700"
                />
                <span>
                  <strong>
                    Xác nhận {absRoleType === 'assistant' ? 'Trợ giảng' : 'GV'}{' '}
                    {absRoleType === 'assistant' ? absenceSlot.assistant_name : absenceSlot.teacher_name} nghỉ đột xuất
                  </strong>
                  <span className="block text-amber-800 mt-0.5">
                    Tiết học này sẽ không cộng giờ vào bảng lương của{' '}
                    {absRoleType === 'assistant' ? absenceSlot.assistant_name : absenceSlot.teacher_name}. (Bỏ chọn để khôi phục dạy lại.)
                  </span>
                </span>
              </label>

              {absIsAbsent && (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Lý do nghỉ đột xuất
                    </label>
                    <input
                      type="text"
                      value={absReason}
                      onChange={(e) => setAbsReason(e.target.value)}
                      placeholder="VD: Xin nghỉ ốm đột xuất, việc gia đình..."
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      {absRoleType === 'assistant'
                        ? 'Trợ giảng dạy thay (được tính lương giờ dạy cho tiết này)'
                        : 'Giáo viên dạy thay (được tính lương giờ dạy cho tiết này)'}
                    </label>
                    <SearchableSelect
                      value={absSubTeacherId}
                      onChange={setAbsSubTeacherId}
                      options={[
                        {
                          value: '',
                          label:
                            absRoleType === 'assistant'
                              ? '-- Chưa chọn Trợ giảng dạy thay --'
                              : '-- Chưa chọn GV dạy thay (cảnh báo thiếu GV) --',
                        },
                        ...allActiveStaff
                          .filter((t) =>
                            absRoleType === 'assistant'
                              ? t.id !== absenceSlot.assistant_id && t.id !== absenceSlot.teacher_id
                              : t.id !== absenceSlot.teacher_id && t.id !== absenceSlot.assistant_id
                          )
                          .sort((a, b) => {
                            const targetType = absRoleType === 'assistant' ? 'assistant' : 'main';
                            const aMatch = (a.teacher_type ?? 'main') === targetType ? 0 : 1;
                            const bMatch = (b.teacher_type ?? 'main') === targetType ? 0 : 1;
                            return aMatch - bMatch;
                          })
                          .map((t) => ({
                            value: String(t.id),
                            label: `${t.full_name} (${t.teacher_type === 'assistant' ? 'Trợ giảng' : 'GVNN'}) · ${t.hourly_rate.toLocaleString('vi-VN')} đ/${t.rate_unit === 'period' ? 'tiết' : 'giờ'}`,
                            searchText: `${t.full_name} ${t.teacher_type === 'assistant' ? 'tro giang ta' : 'gvnn giao vien'} ${t.nationality || ''}`,
                          })),
                      ]}
                      placeholder={
                        absRoleType === 'assistant'
                          ? '-- Chưa chọn Trợ giảng dạy thay --'
                          : '-- Chưa chọn GV dạy thay --'
                      }
                      searchPlaceholder="Gõ tên người dạy thay..."
                      className="w-full"
                    />
                  </div>
                </>
              )}

              <label className="flex items-start gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={absApplySameDay}
                  onChange={(e) => setAbsApplySameDay(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-teal-700"
                />
                <span>
                  Áp dụng cho tất cả các tiết của{' '}
                  <strong>
                    {absRoleType === 'assistant' ? absenceSlot.assistant_name : absenceSlot.teacher_name}
                  </strong>{' '}
                  trong ngày <strong className="font-mono-num">{absenceSlot.slot_date}</strong>
                </span>
              </label>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setAbsenceSlot(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={absSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {absSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {absIsAbsent ? 'Lưu báo nghỉ & dạy thay' : 'Khôi phục dạy lại'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Cancel Slot & Notes Modal */}
      {cancelNoteSlot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-lg ${
                    cnIsCancelled ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
                  }`}
                >
                  {cnIsCancelled ? <Ban className="h-4 w-4" /> : <StickyNote className="h-4 w-4" />}
                </span>
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    Hủy lịch &amp; Ghi chú tiết học
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Quản lý trạng thái hủy tiết (0 đ) và ghi chú chi tiết
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCancelNoteSlot(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCancelNote} className="p-5 space-y-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                <div className="font-semibold text-slate-900">
                  Lớp {cancelNoteSlot.class_name} · {cancelNoteSlot.period_name} ({cancelNoteSlot.subject || 'Chưa rõ môn'})
                </div>
                <div className="font-mono-num">
                  Ngày {cancelNoteSlot.slot_date} · {cancelNoteSlot.start_time}–{cancelNoteSlot.end_time}
                </div>
                {(cancelNoteSlot.teacher_name || cancelNoteSlot.assistant_name) && (
                  <div className="text-[11px] text-slate-600">
                    {cancelNoteSlot.teacher_name ? `GV: ${cancelNoteSlot.teacher_name}` : ''}
                    {cancelNoteSlot.teacher_name && cancelNoteSlot.assistant_name ? ' · ' : ''}
                    {cancelNoteSlot.assistant_name ? `TG: ${cancelNoteSlot.assistant_name}` : ''}
                  </div>
                )}
              </div>

              {cnError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {cnError}
                </div>
              )}

              <label className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50/70 p-3 text-xs text-rose-950">
                <input
                  type="checkbox"
                  checked={cnIsCancelled}
                  onChange={(e) => setCnIsCancelled(e.target.checked)}
                  className="mt-0.5 rounded border-rose-300 text-rose-700"
                />
                <span>
                  <strong>Hủy lịch tiết học này (không tính lương 0 đ)</strong>
                  <span className="mt-0.5 block text-rose-800">
                    Khi đánh dấu hủy, tiết học sẽ được gạch ngang trên TKB và không tính tiền giờ cho GV/Trợ giảng. Bỏ chọn để khôi phục lịch dạy.
                  </span>
                </span>
              </label>

              {cnIsCancelled && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Lý do hủy lịch
                  </label>
                  <input
                    type="text"
                    value={cnCancelReason}
                    onChange={(e) => setCnCancelReason(e.target.value)}
                    placeholder="VD: Nghỉ lễ, trường tổ chức ngoại khóa, mưa bão..."
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Ghi chú tiết học
                </label>
                <textarea
                  rows={3}
                  value={cnNotes}
                  onChange={(e) => setCnNotes(e.target.value)}
                  placeholder="Nhập ghi chú cần lưu ý cho tiết học này (vd: Dạy bù tuần sau, đổi phòng Lab, mang loa...)"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setCancelNoteSlot(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={cnSaving}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                    cnIsCancelled ? 'bg-rose-600 hover:bg-rose-700' : 'bg-teal-700 hover:bg-teal-800'
                  }`}
                >
                  {cnSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {cnIsCancelled ? 'Lưu hủy lịch & ghi chú' : 'Lưu ghi chú / khôi phục'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
