import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, formatVnd, getDaysRemaining } from '../lib/api';
import { SearchableSelect } from '../components/SearchableSelect';
import { TeacherExcelImportModal } from '../components/TeacherExcelImportModal';
import type { RateUnit, Teacher, TeacherType, UserRole } from '../types';

interface TeachersPageProps {
  teachers: Teacher[];
  userRole: UserRole;
  onRefresh: () => void;
  onUpsertTeacher?: (teacher: Teacher) => void;
  onRemoveTeachers?: (ids: number[]) => void;
}

export function TeachersPage({
  teachers,
  userRole,
  onRefresh,
  onUpsertTeacher,
  onRemoveTeachers,
}: TeachersPageProps) {
  const canDelete = userRole === 'admin' || userRole === 'hr_manager';

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'main' | 'assistant' | 'expiring' | 'active'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [excelImportOpen, setExcelImportOpen] = useState(false);
  const [editing, setEditing] = useState<Teacher | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [listError, setListError] = useState('');

  const [fullName, setFullName] = useState('');
  const [teacherType, setTeacherType] = useState<TeacherType>('main');
  const [nationality, setNationality] = useState('');
  const [hourlyRate, setHourlyRate] = useState('500000');
  const [rateUnit, setRateUnit] = useState<RateUnit>('hour');
  const [passportNumber, setPassportNumber] = useState('');
  const [visaNumber, setVisaNumber] = useState('');
  const [visaExpiry, setVisaExpiry] = useState('');
  const [workPermitNumber, setWorkPermitNumber] = useState('');
  const [workPermitExpiry, setWorkPermitExpiry] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const openAdd = (defaultType: TeacherType = 'main') => {
    setEditing(null);
    setFullName('');
    setTeacherType(defaultType);
    setNationality('');
    setHourlyRate(defaultType === 'assistant' ? '120000' : '500000');
    setRateUnit('hour');
    setPassportNumber('');
    setVisaNumber('');
    setVisaExpiry('');
    setWorkPermitNumber('');
    setWorkPermitExpiry('');
    setPhone('');
    setEmail('');
    setStatus('active');
    setNotes('');
    setError('');
    setModalOpen(true);
  };

  const openEdit = (t: Teacher) => {
    setEditing(t);
    setFullName(t.full_name);
    setTeacherType(t.teacher_type === 'assistant' ? 'assistant' : 'main');
    setNationality(t.nationality);
    setHourlyRate(String(t.hourly_rate));
    setRateUnit(t.rate_unit === 'period' ? 'period' : 'hour');
    setPassportNumber(t.passport_number);
    setVisaNumber(t.visa_number);
    setVisaExpiry(t.visa_expiry || '');
    setWorkPermitNumber(t.work_permit_number);
    setWorkPermitExpiry(t.work_permit_expiry || '');
    setPhone(t.phone);
    setEmail(t.email);
    setStatus(t.status);
    setNotes(t.notes);
    setError('');
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const payload = {
        fullName,
        teacherType,
        nationality,
        hourlyRate: Number(hourlyRate || 0),
        rateUnit,
        passportNumber,
        visaNumber,
        visaExpiry: visaExpiry || null,
        workPermitNumber,
        workPermitExpiry: workPermitExpiry || null,
        phone,
        email,
        status,
        notes,
      };
      let savedTeacher: Teacher | undefined;
      if (editing) {
        const res = await apiFetch<{ ok: boolean; teacher?: Teacher }>(`/api/teachers/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        savedTeacher = res.teacher;
      } else {
        const res = await apiFetch<{ id: number; teacher?: Teacher }>('/api/teachers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        savedTeacher = res.teacher;
      }

      if (savedTeacher) {
        onUpsertTeacher?.(savedTeacher);
        if (search.trim()) setSearch('');
        if (
          (filterMode === 'main' && savedTeacher.teacher_type === 'assistant') ||
          (filterMode === 'assistant' && savedTeacher.teacher_type !== 'assistant') ||
          (filterMode === 'active' && savedTeacher.status !== 'active') ||
          filterMode === 'expiring'
        ) {
          setFilterMode('all');
        }
      }

      setModalOpen(false);
      void onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu hồ sơ giáo viên.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    setListError('');
    setConfirmDeleteId(null);
    setSelectedIds((prev) => prev.filter((x) => x !== id));
    onRemoveTeachers?.([id]);
    try {
      await apiFetch(`/api/teachers/${id}`, { method: 'DELETE' });
      void onRefresh();
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Không thể xóa nhân sự.');
      void onRefresh();
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setListError('');
    setConfirmBulkDelete(false);
    setBulkDeleting(true);
    const idsToDelete = [...selectedIds];
    setSelectedIds([]);
    onRemoveTeachers?.(idsToDelete);
    try {
      await apiFetch('/api/teachers/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: idsToDelete }),
      });
      void onRefresh();
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Không thể xóa hàng loạt nhân sự.');
      void onRefresh();
    } finally {
      setBulkDeleting(false);
    }
  };

  const isDocExpiring = (t: Teacher) => {
    if ((t.teacher_type ?? 'main') !== 'main') return false;
    const v = getDaysRemaining(t.visa_expiry);
    const w = getDaysRemaining(t.work_permit_expiry);
    return (v !== null && v <= 30) || (w !== null && w <= 30);
  };

  const mainCount = teachers.filter((t) => (t.teacher_type ?? 'main') === 'main').length;
  const assistantCount = teachers.filter((t) => t.teacher_type === 'assistant').length;

  const filtered = teachers.filter((t) => {
    const q = search.trim().toLowerCase();
    const matchText =
      !q ||
      t.full_name.toLowerCase().includes(q) ||
      t.nationality.toLowerCase().includes(q) ||
      t.visa_number.toLowerCase().includes(q);
    if (!matchText) return false;
    if (filterMode === 'main') return (t.teacher_type ?? 'main') === 'main';
    if (filterMode === 'assistant') return t.teacher_type === 'assistant';
    if (filterMode === 'expiring') return isDocExpiring(t);
    if (filterMode === 'active') return t.status === 'active';
    return true;
  });

  const filteredIds = filtered.map((t) => t.id);
  const selectedFilteredCount = selectedIds.filter((id) => filteredIds.includes(id)).length;
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((t) => selectedIds.includes(t.id));

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const renderExpiryCell = (dateStr: string | null) => {
    if (!dateStr) return <span className="text-slate-400">Chưa cập nhật</span>;
    const days = getDaysRemaining(dateStr);
    if (days !== null && days <= 0) {
      return (
        <div className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 font-mono-num">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{dateStr} · Hết hạn</span>
        </div>
      );
    }
    if (days !== null && days <= 30) {
      return (
        <div className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 font-mono-num">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{dateStr} · Còn {days} ngày</span>
        </div>
      );
    }
    return (
      <div className="inline-flex items-center gap-1 text-xs text-emerald-700 font-mono-num">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        <span>{dateStr} · Còn {days} ngày</span>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Hồ sơ Giáo viên (GVNN) &amp; Trợ giảng
          </h1>
          <p className="text-sm text-slate-500">
            Quản lý giáo viên chính (GVNN) và trợ giảng (TA): vai trò, đơn giá/giờ, hạn Visa và Giấy phép lao động (tự động cảnh báo khi ≤ 30 ngày).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setExcelImportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Nhập Excel (GV &amp; TG)
          </button>
          <button
            type="button"
            onClick={() => openAdd('assistant')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-100 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Thêm Trợ giảng
          </button>
          <button
            type="button"
            onClick={() => openAdd('main')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Thêm GV chính (GVNN)
          </button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên giáo viên, trợ giảng, quốc tịch, số visa..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm focus:border-teal-600 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              filterMode === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Tất cả ({teachers.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('main')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              filterMode === 'main' ? 'bg-white text-teal-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            GV chính ({mainCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('assistant')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              filterMode === 'assistant' ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Trợ giảng ({assistantCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('expiring')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              filterMode === 'expiring' ? 'bg-white text-amber-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sắp hết hạn Visa / GPLĐ ({teachers.filter(isDocExpiring).length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('active')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              filterMode === 'active' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Đang hoạt động
          </button>
        </div>
      </div>

      {listError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
          {listError}
        </div>
      )}

      {canDelete && selectedFilteredCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/70 px-4 py-2.5">
          <span className="text-xs font-semibold text-red-900">
            Đã chọn {selectedFilteredCount} nhân sự — Lưu ý: xóa sẽ xóa luôn toàn bộ các tiết thời khóa biểu đã phân công cho những người này
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedIds([]);
                setConfirmBulkDelete(false);
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Bỏ chọn
            </button>
            {confirmBulkDelete ? (
              <>
                <button
                  type="button"
                  disabled={bulkDeleting}
                  onClick={handleBulkDelete}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                >
                  {bulkDeleting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Xác nhận xóa {selectedIds.length} nhân sự &amp; TKB liên quan
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmBulkDelete(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Hủy
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setConfirmBulkDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa {selectedIds.length} nhân sự
              </button>
            )}
          </div>
        </div>
      )}

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
              <tr>
                {canDelete && (
                  <th className="w-10 px-3 py-3">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      title="Chọn tất cả"
                      className="rounded border-slate-300 text-teal-700"
                    />
                  </th>
                )}
                <th className="px-4 py-3 font-semibold">Giáo viên / Trợ giảng</th>
                <th className="px-4 py-3 font-semibold">Vai trò</th>
                <th className="px-4 py-3 font-semibold">Quốc tịch</th>
                <th className="px-4 py-3 text-right font-semibold">Đơn giá</th>
                <th className="px-4 py-3 font-semibold">Hạn Visa</th>
                <th className="px-4 py-3 font-semibold">Hạn Giấy phép lao động</th>
                <th className="px-4 py-3 font-semibold">Trạng thái</th>
                <th className="px-4 py-3 text-right font-semibold">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={canDelete ? 9 : 8} className="px-4 py-8 text-center text-sm text-slate-500">
                    Không tìm thấy hồ sơ giáo viên / trợ giảng phù hợp.
                  </td>
                </tr>
              ) : (
                filtered.map((t) => {
                  const isAssistant = t.teacher_type === 'assistant';
                  return (
                  <tr key={t.id} className="hover:bg-slate-50/70">
                    {canDelete && (
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(t.id)}
                          onChange={() => toggleSelectOne(t.id)}
                          className="rounded border-slate-300 text-teal-700"
                        />
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{t.full_name}</div>
                      <div className="text-xs text-slate-500">
                        {t.email || '—'} {t.phone ? `· ${t.phone}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {isAssistant ? (
                        <span className="inline-block rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-800 whitespace-nowrap">
                          Trợ giảng (TA)
                        </span>
                      ) : (
                        <span className="inline-block rounded border border-teal-200 bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-800 whitespace-nowrap">
                          GV chính (GVNN)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{t.nationality || '—'}</td>
                    <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                      {formatVnd(t.hourly_rate)}
                      <span className="text-xs font-normal text-slate-500">
                        /{t.rate_unit === 'period' ? 'tiết' : 'giờ'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {isAssistant && !t.visa_expiry && !t.visa_number ? (
                        <span className="text-xs text-slate-400">Không bắt buộc</span>
                      ) : (
                        <>
                          <div className="text-xs text-slate-500">{t.visa_number || 'Số: —'}</div>
                          {renderExpiryCell(t.visa_expiry)}
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {isAssistant && !t.work_permit_expiry && !t.work_permit_number ? (
                        <span className="text-xs text-slate-400">Không bắt buộc</span>
                      ) : (
                        <>
                          <div className="text-xs text-slate-500">{t.work_permit_number || 'Số: —'}</div>
                          {renderExpiryCell(t.work_permit_expiry)}
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {t.status === 'active' ? (
                        <span className="font-semibold text-emerald-700">Đang hoạt động</span>
                      ) : (
                        <span className="font-medium text-slate-500">Tạm ngưng</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(t)}
                          title="Chỉnh sửa hồ sơ"
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        {canDelete && (
                          confirmDeleteId === t.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDelete(t.id)}
                                title="Xóa nhân sự và toàn bộ thời khóa biểu đã phân công"
                                className="rounded-lg bg-red-600 px-2 py-1 text-xs font-semibold text-white hover:bg-red-700 whitespace-nowrap"
                              >
                                Xóa + TKB
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-lg border border-slate-200 px-1.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
                              >
                                Hủy
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(t.id)}
                              title="Xóa nhân sự (xóa luôn TKB đã phân công)"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )
                        )}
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

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {editing
                  ? `Cập nhật hồ sơ ${teacherType === 'assistant' ? 'Trợ giảng' : 'GV chính (GVNN)'}`
                  : teacherType === 'assistant'
                    ? 'Thêm hồ sơ Trợ giảng (TA)'
                    : 'Thêm hồ sơ Giáo viên chính (GVNN)'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-4">
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {error}
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">Vai trò giảng dạy *</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setTeacherType('main');
                      if (!editing) {
                        if (nationality === 'Việt Nam') setNationality('United Kingdom');
                        if (hourlyRate === '120000') setHourlyRate('500000');
                      }
                    }}
                    className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                      teacherType === 'main'
                        ? 'border-teal-600 bg-teal-50 text-teal-900 font-semibold'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div>Giáo viên chính (GVNN)</div>
                    <div className="mt-0.5 text-[11px] font-normal text-slate-500">
                      Đứng lớp chính, quản lý Visa &amp; GPLĐ
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTeacherType('assistant');
                      if (!editing) {
                        if (nationality === 'United Kingdom') setNationality('Việt Nam');
                        if (hourlyRate === '500000') setHourlyRate('120000');
                      }
                    }}
                    className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                      teacherType === 'assistant'
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-900 font-semibold'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div>Trợ giảng (TA)</div>
                    <div className="mt-0.5 text-[11px] font-normal text-slate-500">
                      Hỗ trợ lớp học &amp; tính lương theo giờ thực tế
                    </div>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    {teacherType === 'assistant' ? 'Họ và tên Trợ giảng *' : 'Họ và tên GVNN *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={teacherType === 'assistant' ? 'VD: Nguyễn Minh Anh' : 'VD: David William Harrison'}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Quốc tịch</label>
                  <input
                    type="text"
                    value={nationality}
                    onChange={(e) => setNationality(e.target.value)}
                    placeholder={teacherType === 'assistant' ? 'VD: Việt Nam (có thể để trống)' : 'VD: United Kingdom, USA... (có thể để trống)'}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Hình thức tính lương *</label>
                  <select
                    value={rateUnit}
                    onChange={(e) => setRateUnit(e.target.value as RateUnit)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  >
                    <option value="hour">Số tiền 1 giờ</option>
                    <option value="period">Số tiền 1 tiết</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    {rateUnit === 'period' ? 'Số tiền 1 tiết (VNĐ) *' : 'Số tiền 1 giờ (VNĐ) *'}
                  </label>
                  <input
                    type="number"
                    required
                    min={0}
                    step={1000}
                    value={hourlyRate}
                    onChange={(e) => setHourlyRate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Số hộ chiếu (Passport)</label>
                  <input
                    type="text"
                    value={passportNumber}
                    onChange={(e) => setPassportNumber(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Trạng thái</label>
                  <SearchableSelect
                    value={status}
                    onChange={(val) => setStatus(val as 'active' | 'inactive')}
                    searchPlaceholder="Tìm trạng thái..."
                    options={[
                      { value: 'active', label: 'Đang giảng dạy' },
                      { value: 'inactive', label: 'Tạm ngưng' },
                    ]}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Số Visa</label>
                  <input
                    type="text"
                    value={visaNumber}
                    onChange={(e) => setVisaNumber(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Ngày hết hạn Visa</label>
                  <input
                    type="date"
                    value={visaExpiry}
                    onChange={(e) => setVisaExpiry(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Số Giấy phép lao động</label>
                  <input
                    type="text"
                    value={workPermitNumber}
                    onChange={(e) => setWorkPermitNumber(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Hạn Giấy phép lao động</label>
                  <input
                    type="date"
                    value={workPermitExpiry}
                    onChange={(e) => setWorkPermitExpiry(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Số điện thoại</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-num focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Email liên hệ</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Ghi chú chuyên môn</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Chứng chỉ TESOL, IELTS, khối lớp phụ trách..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-3 border-t border-slate-200 pt-4">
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
                  {saving ? 'Đang lưu...' : 'Lưu hồ sơ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <TeacherExcelImportModal
        open={excelImportOpen}
        onClose={() => setExcelImportOpen(false)}
        onSuccess={() => {
          void onRefresh();
        }}
      />
    </div>
  );
}
