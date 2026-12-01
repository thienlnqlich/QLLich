import { useEffect, useState, type DragEvent } from 'react';
import {
  FileUp,
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
  Plus,
  Trash2,
  Zap,
} from 'lucide-react';
import { addDaysIso, apiFetch, getMondayOfWeek, getTodayIso } from '../lib/api';
import { parseTimetablePdfLocally, preloadLocalPdfParser } from '../lib/localPdfParser';
import { SearchableSelect } from './SearchableSelect';
import type { ParsedPdfResult, School, Teacher } from '../types';

interface PdfImportModalProps {
  open: boolean;
  schools: School[];
  teachers: Teacher[];
  onClose: () => void;
  onSuccess: () => void;
}

const DAY_NAMES = ['', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];

function normalizeSchoolKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function PdfImportModal({ open, schools, teachers, onClose, onSuccess }: PdfImportModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [weekStartDate, setWeekStartDate] = useState<string>(getMondayOfWeek(getTodayIso()));
  const [targetSchoolId, setTargetSchoolId] = useState<string>('');
  const [defaultTeacherId, setDefaultTeacherId] = useState<string>('');
  const [defaultAssistantId, setDefaultAssistantId] = useState<string>('');
  const [parsing, setParsing] = useState(false);
  const [parseSource, setParseSource] = useState<'local' | 'ai' | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');
  const [parsed, setParsed] = useState<ParsedPdfResult | null>(null);

  useEffect(() => {
    if (open) {
      preloadLocalPdfParser();
    }
  }, [open]);

  useEffect(() => {
    if (!parsing) return;
    const start = Date.now();
    setElapsedMs(0);
    const id = window.setInterval(() => {
      setElapsedMs(Date.now() - start);
    }, 100);
    return () => window.clearInterval(id);
  }, [parsing]);

  if (!open) return null;

  const mainTeachers = teachers.filter((t) => (t.teacher_type ?? 'main') !== 'assistant');
  const assistantTeachers = teachers.filter((t) => t.teacher_type === 'assistant');

  const applyParsedPreview = (nextParsed: ParsedPdfResult, source: 'local' | 'ai') => {
    if (nextParsed.effectiveMondayDate) {
      setWeekStartDate(nextParsed.effectiveMondayDate);
    }
    if (!targetSchoolId && nextParsed.school?.name) {
      const key = normalizeSchoolKey(nextParsed.school.name);
      const found = schools.find((s) => normalizeSchoolKey(s.name) === key);
      if (found) {
        setTargetSchoolId(String(found.id));
      }
    }
    setParseSource(source);
    setParsed(nextParsed);
  };

  const runParseFile = async (selectedFile: File, overrideMonday?: string) => {
    const isPdf =
      selectedFile.type === 'application/pdf' ||
      selectedFile.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setError('Chỉ hỗ trợ định dạng file .pdf.');
      return;
    }

    setFile(selectedFile);
    setError('');
    const effectiveMonday = overrideMonday || weekStartDate;

    // 1. Instant zero-wait local browser parsing for digital PDFs
    try {
      const localOutcome = await parseTimetablePdfLocally(selectedFile, effectiveMonday);
      if (!localOutcome.needsAiFallback && localOutcome.parsed) {
        applyParsedPreview(localOutcome.parsed, 'local');
        return;
      }
    } catch {
      // Fall back to server AI parser if local parsing fails unexpectedly
    }

    // 2. Fallback to AI only for scanned/image-only PDFs
    setParsing(true);
    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('weekStartDate', effectiveMonday);
      const res = await apiFetch<{ parsed: ParsedPdfResult }>('/api/pdf/parse-timetable', {
        method: 'POST',
        body: formData,
      });
      applyParsedPreview(res.parsed, 'ai');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đọc file PDF.');
    } finally {
      setParsing(false);
    }
  };

  const handleWeekChangeOnPreview = (newMondayInput: string) => {
    const monday = /^\d{4}-\d{2}-\d{2}$/.test(newMondayInput)
      ? getMondayOfWeek(newMondayInput)
      : weekStartDate;
    setWeekStartDate(monday);
    if (parsed) {
      setParsed({
        ...parsed,
        effectiveMondayDate: monday,
        slots: parsed.slots.map((s) => ({
          ...s,
          slotDate: addDaysIso(monday, Math.max(0, (s.dayOfWeek || 1) - 1)),
        })),
      });
    }
  };

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      void runParseFile(dropped);
    }
  };

  const handleCommit = async () => {
    if (!parsed) return;
    setError('');
    setCommitting(true);
    try {
      await apiFetch('/api/pdf/commit-timetable', {
        method: 'POST',
        body: JSON.stringify({
          school: parsed.school,
          classes: parsed.classes,
          slots: parsed.slots,
          targetSchoolId: targetSchoolId ? Number(targetSchoolId) : null,
          defaultTeacherId: defaultTeacherId ? Number(defaultTeacherId) : null,
          defaultAssistantId: defaultAssistantId ? Number(defaultAssistantId) : null,
        }),
      });
      setParsed(null);
      setFile(null);
      setDefaultTeacherId('');
      setDefaultAssistantId('');
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khi lưu dữ liệu từ PDF.');
    } finally {
      setCommitting(false);
    }
  };

  const updateSlotField = (
    idx: number,
    key: keyof ParsedPdfResult['slots'][number],
    val: string | number
  ) => {
    if (!parsed) return;
    const nextSlots = [...parsed.slots];
    nextSlots[idx] = { ...nextSlots[idx], [key]: val };
    setParsed({ ...parsed, slots: nextSlots });
  };

  const removeSlot = (idx: number) => {
    if (!parsed) return;
    setParsed({ ...parsed, slots: parsed.slots.filter((_, i) => i !== idx) });
  };

  const matchedTargetSchool = targetSchoolId
    ? schools.find((s) => String(s.id) === targetSchoolId) || null
    : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-slate-900">
                Đọc Trường, Lớp &amp; Thời khóa biểu từ PDF
              </h2>
              <span className="inline-flex items-center gap-1 rounded bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-700">
                <Zap className="h-3 w-3" />
                Hiển thị tức thì
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Chọn hoặc kéo thả file PDF để đọc &amp; hiển thị ngay lập tức trường, lớp và toàn bộ tiết dạy.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {!parsed ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Tuần áp dụng mặc định (nếu PDF không ghi ngày)
                  </label>
                  <input
                    type="date"
                    value={weekStartDate}
                    onChange={(e) => setWeekStartDate(e.target.value)}
                    disabled={parsing}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Trường đích (tùy chọn)
                  </label>
                  <SearchableSelect
                    value={targetSchoolId}
                    onChange={setTargetSchoolId}
                    disabled={parsing}
                    searchPlaceholder="Tìm trường học..."
                    menuMinWidth={260}
                    options={[
                      { value: '', label: 'Tự động nhận diện / Tạo mới trường từ PDF' },
                      ...schools.map((s) => ({
                        value: String(s.id),
                        label: s.name,
                        searchText: `${s.code || ''} ${s.address || ''}`,
                      })),
                    ]}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none disabled:bg-slate-50"
                  />
                </div>
              </div>

              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!parsing) setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors ${
                  dragging
                    ? 'border-teal-600 bg-teal-50/70'
                    : 'border-slate-300 bg-slate-50 hover:border-teal-500 hover:bg-teal-50/30'
                }`}
              >
                {parsing ? (
                  <>
                    <Loader2 className="mb-3 h-10 w-10 animate-spin text-teal-600" />
                    <span className="text-sm font-semibold text-slate-900">
                      PDF dạng ảnh scan — đang nhận diện {file?.name} bằng AI...{' '}
                      <span className="font-mono-num text-teal-700">
                        ({(elapsedMs / 1000).toFixed(1)}s)
                      </span>
                    </span>
                    <span className="mt-1 text-xs text-slate-500">
                      File PDF thông thường được đọc tức thì không cần chờ; riêng file ảnh scan cần AI đọc chữ
                    </span>
                  </>
                ) : (
                  <>
                    <FileUp className="mb-3 h-10 w-10 text-teal-600" />
                    <span className="text-sm font-semibold text-slate-800">
                      {file ? file.name : 'Kéo thả hoặc bấm để chọn file PDF thời khóa biểu'}
                    </span>
                    <span className="mt-1 text-xs text-slate-500">
                      Hiển thị kết quả ngay lập tức khi chọn file · Hỗ trợ mọi file PDF TKB
                    </span>
                  </>
                )}
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  disabled={parsing}
                  className="hidden"
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    if (selected) {
                      void runParseFile(selected);
                    }
                    e.target.value = '';
                  }}
                />
              </label>

              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Đóng
                </button>
                {file && !parsing && (
                  <button
                    type="button"
                    onClick={() => void runParseFile(file)}
                    className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800"
                  >
                    Phân tích lại file PDF
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-teal-900">
                    <CheckCircle2 className="h-4 w-4 text-teal-700" />
                    <span>
                      {parseSource === 'local'
                        ? `Đọc tức thì trực tiếp từ PDF (${parsed.parseMs ?? 0}ms)`
                        : `Trích xuất xong${
                            typeof parsed.parseMs === 'number'
                              ? ` trong ${(parsed.parseMs / 1000).toFixed(2)}s`
                              : ''
                          }`}
                      {' · '}
                      {parsed.classes.length} lớp · {parsed.slots.length} tiết
                    </span>
                  </div>
                  <span className="text-xs font-medium text-teal-800">
                    {matchedTargetSchool
                      ? `Nhập vào trường sẵn có: ${matchedTargetSchool.name}`
                      : 'Sẽ tự động tạo trường mới nếu chưa có'}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      Trường nhận TKB
                    </label>
                    <SearchableSelect
                      value={targetSchoolId}
                      onChange={setTargetSchoolId}
                      searchPlaceholder="Tìm trường học..."
                      menuMinWidth={240}
                      options={[
                        { value: '', label: 'Tạo mới / Khớp theo tên bên phải' },
                        ...schools.map((s) => ({
                          value: String(s.id),
                          label: s.name,
                          searchText: `${s.code || ''} ${s.address || ''}`,
                        })),
                      ]}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      Tên trường từ PDF
                    </label>
                    <input
                      type="text"
                      value={parsed.school.name}
                      disabled={Boolean(targetSchoolId)}
                      onChange={(e) =>
                        setParsed({ ...parsed, school: { ...parsed.school, name: e.target.value } })
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      Tuần áp dụng (Thứ 2)
                    </label>
                    <input
                      type="date"
                      value={weekStartDate}
                      onChange={(e) => handleWeekChangeOnPreview(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      Địa chỉ / SĐT trường (nếu mới)
                    </label>
                    <input
                      type="text"
                      value={parsed.school.address}
                      placeholder="Địa chỉ trường..."
                      disabled={Boolean(targetSchoolId)}
                      onChange={(e) =>
                        setParsed({
                          ...parsed,
                          school: { ...parsed.school, address: e.target.value },
                        })
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm disabled:bg-slate-100"
                    />
                  </div>
                </div>

                {/* Quick teacher / assistant assignment */}
                <div className="grid grid-cols-1 gap-3 border-t border-teal-200/70 pt-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Gán nhanh GV chính mặc định (cho các tiết chưa ghi tên GV)
                    </label>
                    <SearchableSelect
                      value={defaultTeacherId}
                      onChange={setDefaultTeacherId}
                      searchPlaceholder="Tìm giáo viên chính..."
                      menuMinWidth={260}
                      options={[
                        { value: '', label: '-- Chưa gán (gán sau ở màn hình TKB) --' },
                        ...mainTeachers.map((t) => ({
                          value: String(t.id),
                          label: `${t.full_name} (${t.nationality})`,
                        })),
                      ]}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Gán nhanh Trợ giảng mặc định (áp dụng cho lớp có trợ giảng)
                    </label>
                    <SearchableSelect
                      value={defaultAssistantId}
                      onChange={setDefaultAssistantId}
                      searchPlaceholder="Tìm trợ giảng..."
                      menuMinWidth={260}
                      options={[
                        { value: '', label: '-- Chưa gán --' },
                        ...assistantTeachers.map((t) => ({
                          value: String(t.id),
                          label: t.full_name,
                          searchText: t.nationality || '',
                        })),
                      ]}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900"
                    />
                  </div>
                </div>

                <div className="text-xs text-slate-700">
                  Danh sách lớp tự động tạo nếu chưa có:{' '}
                  <span className="font-semibold text-slate-900">
                    {parsed.classes.map((c) => c.name).join(' · ') || 'Không có'}
                  </span>
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Chi tiết thời khóa biểu ({parsed.slots.length} tiết)
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setParsed({
                        ...parsed,
                        slots: [
                          ...parsed.slots,
                          {
                            className: parsed.classes[0]?.name || '1A1',
                            dayOfWeek: 1,
                            slotDate: weekStartDate,
                            periodName: `Sáng - Tiết ${parsed.slots.length + 1}`,
                            startTime: '07:15',
                            endTime: '08:00',
                            subject: 'IC3',
                            teacherName: '',
                            room: '',
                          },
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Thêm dòng
                  </button>
                </div>

                <div className="max-h-[340px] overflow-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 text-slate-600 shadow-xs">
                      <tr>
                        <th className="px-2.5 py-2 font-semibold">Lớp</th>
                        <th className="px-2.5 py-2 font-semibold">Thứ</th>
                        <th className="px-2.5 py-2 font-semibold">Ngày</th>
                        <th className="px-2.5 py-2 font-semibold">Tiết</th>
                        <th className="px-2.5 py-2 font-semibold">Bắt đầu</th>
                        <th className="px-2.5 py-2 font-semibold">Kết thúc</th>
                        <th className="px-2.5 py-2 font-semibold">Môn học</th>
                        <th className="px-2.5 py-2 font-semibold">Giáo viên</th>
                        <th className="px-2.5 py-2"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsed.slots.map((s, idx) => (
                        <tr key={idx} className="hover:bg-slate-50/60">
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={s.className}
                              onChange={(e) => updateSlotField(idx, 'className', e.target.value)}
                              className="w-20 rounded border border-slate-200 px-2 py-1"
                            />
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            {DAY_NAMES[s.dayOfWeek] || 'Thứ 2'}
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="date"
                              value={s.slotDate}
                              onChange={(e) => updateSlotField(idx, 'slotDate', e.target.value)}
                              className="rounded border border-slate-200 px-2 py-1 font-mono-num"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={s.periodName}
                              onChange={(e) => updateSlotField(idx, 'periodName', e.target.value)}
                              className="w-24 rounded border border-slate-200 px-2 py-1"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="time"
                              value={s.startTime}
                              onChange={(e) => updateSlotField(idx, 'startTime', e.target.value)}
                              className="rounded border border-slate-200 px-1.5 py-1 font-mono-num"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="time"
                              value={s.endTime}
                              onChange={(e) => updateSlotField(idx, 'endTime', e.target.value)}
                              className="rounded border border-slate-200 px-1.5 py-1 font-mono-num"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={s.subject}
                              onChange={(e) => updateSlotField(idx, 'subject', e.target.value)}
                              className="w-28 rounded border border-slate-200 px-2 py-1"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={s.teacherName}
                              onChange={(e) => updateSlotField(idx, 'teacherName', e.target.value)}
                              placeholder={defaultTeacherId ? 'Theo GV mặc định' : 'Chưa gán'}
                              className="w-32 rounded border border-slate-200 px-2 py-1"
                            />
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => removeSlot(idx)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setParsed(null);
                    setParseSource(null);
                    setFile(null);
                  }}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Chọn file khác
                </button>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={handleCommit}
                    disabled={committing || parsed.slots.length === 0}
                    className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {committing && <Loader2 className="h-4 w-4 animate-spin" />}
                    Xác nhận &amp; Lưu nhanh vào CSDL
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
