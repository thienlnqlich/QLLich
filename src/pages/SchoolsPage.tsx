import { useState, type FormEvent } from 'react';
import {
  Building2,
  ExternalLink,
  FileSpreadsheet,
  FileUp,
  Loader2,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, getSafeExternalUrl } from '../lib/api';
import { MapPicker } from '../components/MapPicker';
import { SchoolExcelImportModal } from '../components/SchoolExcelImportModal';
import type { ClassItem, School, UserRole } from '../types';

interface SchoolsPageProps {
  schools: School[];
  classes: ClassItem[];
  userRole: UserRole;
  onRefresh: () => void;
  onUpsertSchool?: (school: School) => void;
  onUpsertClass?: (cls: ClassItem) => void;
  onRemoveSchools?: (ids: number[], deletedTeacherIds?: number[]) => void;
  onRemoveClasses?: (ids: number[]) => void;
  onOpenPdfImport: () => void;
  onOpenSchoolSchedule?: (schoolId: number) => void;
}

export function SchoolsPage({
  schools,
  classes,
  userRole,
  onRefresh,
  onUpsertSchool,
  onUpsertClass,
  onRemoveSchools,
  onRemoveClasses,
  onOpenPdfImport,
  onOpenSchoolSchedule,
}: SchoolsPageProps) {
  const canEditSchools = userRole === 'admin' || userRole === 'hr_manager';
  const canDeleteSchool = userRole === 'admin';
  const canDeleteClass = userRole === 'admin' || userRole === 'hr_manager';

  const [selectedSchoolId, setSelectedSchoolId] = useState<number | null>(schools[0]?.id ?? null);
  const [schoolModalOpen, setSchoolModalOpen] = useState(false);
  const [schoolExcelOpen, setSchoolExcelOpen] = useState(false);
  const [editingSchool, setEditingSchool] = useState<School | null>(null);
  const [confirmDeleteSchoolId, setConfirmDeleteSchoolId] = useState<number | null>(null);
  const [confirmBulkDeleteSchools, setConfirmBulkDeleteSchools] = useState(false);

  // Bulk delete state for schools & classes
  const [selectedSchoolIds, setSelectedSchoolIds] = useState<number[]>([]);
  const [bulkDeletingSchools, setBulkDeletingSchools] = useState(false);
  const [selectedClassIds, setSelectedClassIds] = useState<number[]>([]);
  const [bulkDeletingClasses, setBulkDeletingClasses] = useState(false);
  const [schoolListError, setSchoolListError] = useState('');

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [latitude, setLatitude] = useState<number | null>(10.7769);
  const [longitude, setLongitude] = useState<number | null>(106.7009);
  const [mapLink, setMapLink] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Class creation inline
  const [className, setClassName] = useState('');
  const [gradeLevel, setGradeLevel] = useState('');
  const [studentCount, setStudentCount] = useState('25');
  const [room, setRoom] = useState('');
  const [hasAssistant, setHasAssistant] = useState(true);
  const [addingClass, setAddingClass] = useState(false);
  const [togglingClassId, setTogglingClassId] = useState<number | null>(null);
  const [classError, setClassError] = useState('');

  const activeSchool = schools.find((s) => s.id === selectedSchoolId) || schools[0] || null;
  const schoolClasses = activeSchool ? classes.filter((c) => c.school_id === activeSchool.id) : [];

  const openAddSchool = () => {
    setEditingSchool(null);
    setName('');
    setCode('');
    setAddress('');
    setPhone('');
    setLatitude(10.7769);
    setLongitude(106.7009);
    setMapLink('');
    setNotes('');
    setError('');
    setSchoolModalOpen(true);
  };

  const openEditSchool = (s: School) => {
    setEditingSchool(s);
    setName(s.name);
    setCode(s.code);
    setAddress(s.address);
    setPhone(s.phone);
    setLatitude(s.latitude);
    setLongitude(s.longitude);
    setMapLink(s.map_link);
    setNotes(s.notes);
    setError('');
    setSchoolModalOpen(true);
  };

  const handleSaveSchool = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const payload = { name, code, address, phone, latitude, longitude, mapLink, notes };
      if (editingSchool) {
        const res = await apiFetch<{ ok: boolean; school?: School }>(`/api/schools/${editingSchool.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        if (res.school) {
          onUpsertSchool?.({ ...editingSchool, ...res.school });
        }
      } else {
        const res = await apiFetch<{ id: number; school?: School }>('/api/schools', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (res.school) {
          onUpsertSchool?.(res.school);
        }
        setSelectedSchoolId(res.id);
      }
      setSchoolModalOpen(false);
      void onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu thông tin trường.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSchool = async (id: number) => {
    setSchoolListError('');
    setConfirmDeleteSchoolId(null);
    setSelectedSchoolIds((prev) => prev.filter((x) => x !== id));
    if (selectedSchoolId === id) setSelectedSchoolId(null);
    onRemoveSchools?.([id]);
    try {
      const res = await apiFetch<{ ok: boolean; deletedTeacherIds?: number[] }>(`/api/schools/${id}`, {
        method: 'DELETE',
      });
      if (res.deletedTeacherIds && res.deletedTeacherIds.length > 0) {
        onRemoveSchools?.([id], res.deletedTeacherIds);
      }
      void onRefresh();
    } catch (err) {
      setSchoolListError(err instanceof Error ? err.message : 'Không thể xóa trường.');
      void onRefresh();
    }
  };

  const handleBulkDeleteSchools = async () => {
    if (selectedSchoolIds.length === 0) return;
    setSchoolListError('');
    setConfirmBulkDeleteSchools(false);
    setBulkDeletingSchools(true);
    const idsToDelete = [...selectedSchoolIds];
    setSelectedSchoolIds([]);
    if (selectedSchoolId && idsToDelete.includes(selectedSchoolId)) {
      setSelectedSchoolId(null);
    }
    onRemoveSchools?.(idsToDelete);
    try {
      const res = await apiFetch<{ ok: boolean; deletedTeacherIds?: number[] }>('/api/schools/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: idsToDelete }),
      });
      if (res.deletedTeacherIds && res.deletedTeacherIds.length > 0) {
        onRemoveSchools?.(idsToDelete, res.deletedTeacherIds);
      }
      void onRefresh();
    } catch (err) {
      setSchoolListError(err instanceof Error ? err.message : 'Không thể xóa hàng loạt trường.');
      void onRefresh();
    } finally {
      setBulkDeletingSchools(false);
    }
  };

  const handleAddClass = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeSchool || addingClass) return;
    setClassError('');
    setAddingClass(true);
    try {
      const res = await apiFetch<{ id: number; classItem?: ClassItem }>('/api/classes', {
        method: 'POST',
        body: JSON.stringify({
          schoolId: activeSchool.id,
          name: className,
          gradeLevel,
          studentCount: Number(studentCount || 0),
          room,
          hasAssistant,
        }),
      });
      if (res.classItem) {
        onUpsertClass?.({ ...res.classItem, school_name: activeSchool.name });
      }
      setClassName('');
      setGradeLevel('');
      setRoom('');
      setHasAssistant(true);
      void onRefresh();
    } catch (err) {
      setClassError(err instanceof Error ? err.message : 'Không thể thêm lớp.');
    } finally {
      setAddingClass(false);
    }
  };

  const handleToggleClassAssistant = async (cls: ClassItem) => {
    setTogglingClassId(cls.id);
    setClassError('');
    try {
      const nextVal = cls.has_assistant === 0;
      const res = await apiFetch<{ ok: boolean; classItem?: ClassItem }>(`/api/classes/${cls.id}`, {
        method: 'PUT',
        body: JSON.stringify({ hasAssistant: nextVal }),
      });
      if (res.classItem) {
        onUpsertClass?.({ ...cls, ...res.classItem });
      }
      void onRefresh();
    } catch (err) {
      setClassError(err instanceof Error ? err.message : 'Không thể cập nhật chế độ trợ giảng.');
    } finally {
      setTogglingClassId(null);
    }
  };

  const handleDeleteClass = async (id: number) => {
    setClassError('');
    setSelectedClassIds((prev) => prev.filter((x) => x !== id));
    onRemoveClasses?.([id]);
    try {
      await apiFetch(`/api/classes/${id}`, { method: 'DELETE' });
      void onRefresh();
    } catch (err) {
      setClassError(err instanceof Error ? err.message : 'Không thể xóa lớp.');
      void onRefresh();
    }
  };

  const handleBulkDeleteClasses = async () => {
    if (selectedClassIds.length === 0) return;
    setClassError('');
    setBulkDeletingClasses(true);
    const idsToDelete = [...selectedClassIds];
    setSelectedClassIds([]);
    onRemoveClasses?.(idsToDelete);
    try {
      await apiFetch('/api/classes/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: idsToDelete }),
      });
      void onRefresh();
    } catch (err) {
      setClassError(err instanceof Error ? err.message : 'Không thể xóa hàng loạt lớp.');
      void onRefresh();
    } finally {
      setBulkDeletingClasses(false);
    }
  };

  const toggleSchoolCheck = (id: number) => {
    setSelectedSchoolIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const allSchoolsSelected =
    schools.length > 0 && schools.every((s) => selectedSchoolIds.includes(s.id));

  const toggleAllSchools = () => {
    if (allSchoolsSelected) {
      setSelectedSchoolIds([]);
    } else {
      setSelectedSchoolIds(schools.map((s) => s.id));
    }
  };

  const activeSchoolClassIds = schoolClasses.map((c) => c.id);
  const selectedActiveClassIds = selectedClassIds.filter((id) => activeSchoolClassIds.includes(id));
  const allActiveClassesSelected =
    schoolClasses.length > 0 && schoolClasses.every((c) => selectedClassIds.includes(c.id));

  const toggleClassCheck = (id: number) => {
    setSelectedClassIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleAllActiveClasses = () => {
    if (allActiveClassesSelected) {
      setSelectedClassIds((prev) => prev.filter((id) => !activeSchoolClassIds.includes(id)));
    } else {
      setSelectedClassIds((prev) => Array.from(new Set([...prev, ...activeSchoolClassIds])));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Trường học &amp; Lớp học</h1>
          <p className="text-sm text-slate-500">
            Quản lý danh sách trường, tọa độ bản đồ Google Maps, danh sách lớp và nhập nhanh từ PDF / Word / Excel.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenPdfImport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileUp className="h-4 w-4 text-teal-700" />
            Nhập Trường &amp; TKB (PDF / Word / Excel)
          </button>
          {canEditSchools && (
            <>
              <button
                type="button"
                onClick={() => setSchoolExcelOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-4 w-4" />
                Thêm Trường (Excel)
              </button>
              <button
                type="button"
                onClick={openAddSchool}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                Thêm mới trường
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Schools List */}
        <div className="space-y-3 lg:col-span-5">
          {canDeleteSchool && schools.length > 0 && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={allSchoolsSelected}
                    onChange={() => {
                      toggleAllSchools();
                      setConfirmBulkDeleteSchools(false);
                    }}
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>Chọn tất cả trường ({schools.length})</span>
                </label>
                {selectedSchoolIds.length > 0 && !confirmBulkDeleteSchools && (
                  <button
                    type="button"
                    disabled={bulkDeletingSchools}
                    onClick={() => setConfirmBulkDeleteSchools(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Xóa {selectedSchoolIds.length} trường
                  </button>
                )}
              </div>
              {selectedSchoolIds.length > 0 && confirmBulkDeleteSchools && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-900 space-y-2">
                  <div>
                    Xóa <strong>{selectedSchoolIds.length} trường</strong> sẽ xóa toàn bộ lớp học, thời khóa biểu và giáo viên/trợ giảng đã phân công cho các trường đó!
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={bulkDeletingSchools}
                      onClick={handleBulkDeleteSchools}
                      className="inline-flex items-center gap-1 rounded-lg bg-red-700 px-3 py-1 font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                    >
                      {bulkDeletingSchools ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      Xác nhận xóa tất cả
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBulkDeleteSchools(false)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-600 hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {schoolListError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {schoolListError}
            </div>
          )}

          {schools.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Chưa có trường học nào. Hãy bấm &ldquo;Thêm mới trường&rdquo; hoặc nhập từ file PDF.
            </div>
          ) : (
            schools.map((s) => {
              const isSelected = activeSchool?.id === s.id;
              const isChecked = selectedSchoolIds.includes(s.id);
              const safeUrl = getSafeExternalUrl(s.map_link);
              return (
                <div
                  key={s.id}
                  onClick={() => setSelectedSchoolId(s.id)}
                  className={`cursor-pointer rounded-xl border p-4 transition-colors ${
                    isSelected
                      ? 'border-teal-600 bg-teal-50/40'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      {canDeleteSchool && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSchoolCheck(s.id)}
                          onClick={(e) => e.stopPropagation()}
                          className="mt-0.5 rounded border-slate-300 text-teal-700"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Building2 className="h-4 w-4 shrink-0 text-teal-700" />
                          <h3 className="truncate font-display text-sm font-bold text-slate-900">{s.name}</h3>
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {s.code ? `${s.code} · ` : ''}
                          <span className="font-mono-num">{s.class_count ?? 0}</span> lớp học
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      {onOpenSchoolSchedule && (
                        <button
                          type="button"
                          onClick={() => onOpenSchoolSchedule(s.id)}
                          title="Xem lịch chi tiết & Xuất Excel của trường này"
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5" />
                          Lịch Excel
                        </button>
                      )}
                      {canEditSchools && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditSchool(s)}
                            title="Chỉnh sửa trường"
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        {canDeleteSchool && (
                          confirmDeleteSchoolId === s.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteSchool(s.id)}
                                title="Xóa trường, toàn bộ TKB và giáo viên đã phân công cho trường này"
                                className="rounded-lg bg-red-600 px-2 py-1 text-xs font-semibold text-white hover:bg-red-700 whitespace-nowrap"
                              >
                                Xóa + TKB + GV
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSchoolId(null)}
                                className="rounded-lg border border-slate-200 px-1.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
                              >
                                Hủy
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSchoolId(s.id)}
                              title="Xóa trường (xóa luôn TKB và GV đã phân công)"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )
                        )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 space-y-1 text-xs text-slate-600">
                    {s.address && (
                      <div className="flex items-start gap-1.5">
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span>{s.address}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      {s.phone && (
                        <span className="inline-flex items-center gap-1 font-mono-num text-slate-600">
                          <Phone className="h-3.5 w-3.5 text-slate-400" />
                          {s.phone}
                        </span>
                      )}
                      {safeUrl && (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
                        >
                          Xem Google Maps
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Classes of Selected School */}
        <div className="lg:col-span-7">
          {activeSchool ? (
            <div className="rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Danh sách lớp · {activeSchool.name}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {activeSchool.latitude && activeSchool.longitude
                        ? `Tọa độ: ${activeSchool.latitude}, ${activeSchool.longitude}`
                        : 'Chưa ghim tọa độ bản đồ'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onOpenSchoolSchedule && (
                      <button
                        type="button"
                        onClick={() => onOpenSchoolSchedule(activeSchool.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                        Lịch chi tiết &amp; Xuất Excel
                      </button>
                    )}
                    {canDeleteClass && selectedActiveClassIds.length > 0 && (
                      <button
                        type="button"
                        disabled={bulkDeletingClasses}
                        onClick={handleBulkDeleteClasses}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {bulkDeletingClasses ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        Xóa nhanh {selectedActiveClassIds.length} lớp
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="p-5 space-y-4">
                <form onSubmit={handleAddClass} className="space-y-2">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <input
                      type="text"
                      required
                      value={className}
                      onChange={(e) => setClassName(e.target.value)}
                      placeholder="Tên lớp (vd: 1A1)"
                      className="rounded-lg border border-slate-200 px-3 py-2 text-sm sm:col-span-3 focus:border-teal-600 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={gradeLevel}
                      onChange={(e) => setGradeLevel(e.target.value)}
                      placeholder="Khối (vd: Khối 1)"
                      className="rounded-lg border border-slate-200 px-3 py-2 text-sm sm:col-span-3 focus:border-teal-600 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={room}
                      onChange={(e) => setRoom(e.target.value)}
                      placeholder="Phòng học"
                      className="rounded-lg border border-slate-200 px-3 py-2 text-sm sm:col-span-2 focus:border-teal-600 focus:outline-none"
                    />
                    <input
                      type="number"
                      min={0}
                      value={studentCount}
                      onChange={(e) => setStudentCount(e.target.value)}
                      placeholder="Sĩ số"
                      className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num sm:col-span-2 focus:border-teal-600 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 sm:col-span-2 whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Thêm lớp
                    </button>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={hasAssistant}
                      onChange={(e) => setHasAssistant(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>Lớp có Trợ giảng đi cùng GV chính (bỏ chọn nếu lớp chỉ có 1 GV chính)</span>
                  </label>
                </form>

                {classError && <p className="text-xs text-red-600">{classError}</p>}

                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-600">
                      <tr>
                        {canDeleteClass && (
                          <th className="w-9 px-3 py-2.5">
                            <input
                              type="checkbox"
                              checked={allActiveClassesSelected}
                              onChange={toggleAllActiveClasses}
                              title="Chọn tất cả lớp"
                              className="rounded border-slate-300 text-teal-700"
                            />
                          </th>
                        )}
                        <th className="px-4 py-2.5 font-semibold">Tên lớp</th>
                        <th className="px-4 py-2.5 font-semibold">Khối</th>
                        <th className="px-4 py-2.5 font-semibold">Phòng</th>
                        <th className="px-4 py-2.5 font-semibold">Cấu hình Trợ giảng</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Sĩ số</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {schoolClasses.length === 0 ? (
                        <tr>
                          <td colSpan={canDeleteClass ? 7 : 6} className="px-4 py-6 text-center text-sm text-slate-500">
                            Trường này chưa có lớp nào.
                          </td>
                        </tr>
                      ) : (
                        schoolClasses.map((c) => {
                          const usesTa = c.has_assistant !== 0;
                          return (
                            <tr key={c.id} className="hover:bg-slate-50/70">
                              {canDeleteClass && (
                                <td className="px-3 py-2.5">
                                  <input
                                    type="checkbox"
                                    checked={selectedClassIds.includes(c.id)}
                                    onChange={() => toggleClassCheck(c.id)}
                                    className="rounded border-slate-300 text-teal-700"
                                  />
                                </td>
                              )}
                              <td className="px-4 py-2.5 font-semibold text-slate-900">{c.name}</td>
                              <td className="px-4 py-2.5 text-slate-600">{c.grade_level || '—'}</td>
                              <td className="px-4 py-2.5 text-slate-600">{c.room || '—'}</td>
                              <td className="px-4 py-2.5">
                                <button
                                  type="button"
                                  disabled={togglingClassId === c.id}
                                  onClick={() => handleToggleClassAssistant(c)}
                                  title="Nhấp để chuyển đổi giữa Có Trợ giảng và Chỉ có 1 GV chính"
                                  className={`rounded border px-2 py-0.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                                    usesTa
                                      ? 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                                      : 'border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                                  }`}
                                >
                                  {usesTa ? 'GV chính + Trợ giảng' : 'Chỉ 1 GV chính'}
                                </button>
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                                <span className="inline-flex items-center gap-1">
                                  <Users className="h-3.5 w-3.5 text-slate-400" />
                                  {c.student_count}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                {canDeleteClass && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteClass(c.id)}
                                    title="Xóa nhanh lớp này"
                                    className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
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
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              Chọn một trường bên trái để xem và quản lý các lớp học.
            </div>
          )}
        </div>
      </div>

      {/* Add/Edit School Modal */}
      {schoolModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {editingSchool ? 'Cập nhật thông tin trường' : 'Thêm mới trường học'}
              </h2>
              <button
                type="button"
                onClick={() => setSchoolModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSchool} className="flex-1 overflow-y-auto p-6 space-y-4">
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Tên trường *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="VD: Trường Tiểu học Quốc tế..."
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Mã trường</label>
                  <input
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="VD: AIS-Q3"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Địa chỉ</label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Số nhà, đường, phường/xã, quận/huyện..."
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Số điện thoại</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="028 xxxx xxxx"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Vị trí trên bản đồ (Chọn trực tiếp trên bản đồ hoặc dán link Google Maps)
                </label>
                <MapPicker
                  latitude={latitude}
                  longitude={longitude}
                  mapLink={mapLink}
                  onChange={(next) => {
                    setLatitude(next.latitude);
                    setLongitude(next.longitude);
                    setMapLink(next.mapLink);
                    if (next.addressHint && !address) {
                      setAddress(next.addressHint);
                    }
                  }}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Ghi chú</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ghi chú thêm về cơ sở hoặc người liên hệ..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-3 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setSchoolModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {saving ? 'Đang lưu...' : 'Lưu thông tin trường'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <SchoolExcelImportModal
        open={schoolExcelOpen}
        existingSchools={schools}
        onClose={() => setSchoolExcelOpen(false)}
        onSuccess={() => {
          void onRefresh();
        }}
      />
    </div>
  );
}
