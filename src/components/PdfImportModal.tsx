import { useState } from 'react';
import { FileUp, Loader2, CheckCircle2, AlertCircle, X, Plus, Trash2 } from 'lucide-react';
import { apiFetch, getMondayOfWeek, getTodayIso } from '../lib/api';
import type { ParsedPdfResult, School } from '../types';

interface PdfImportModalProps {
  open: boolean;
  schools: School[];
  onClose: () => void;
  onSuccess: () => void;
}

const DAY_NAMES = ['', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];

export function PdfImportModal({ open, schools, onClose, onSuccess }: PdfImportModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [weekStartDate, setWeekStartDate] = useState<string>(getMondayOfWeek(getTodayIso()));
  const [targetSchoolId, setTargetSchoolId] = useState<string>('');
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');
  const [parsed, setParsed] = useState<ParsedPdfResult | null>(null);

  if (!open) return null;

  const handleParse = async () => {
    if (!file) {
      setError('Vui lòng chọn file PDF thời khóa biểu.');
      return;
    }
    setError('');
    setParsing(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('weekStartDate', weekStartDate);
      const res = await apiFetch<{ parsed: ParsedPdfResult }>('/api/pdf/parse-timetable', {
        method: 'POST',
        body: formData,
      });
      setParsed(res.parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đọc file PDF.');
    } finally {
      setParsing(false);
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
        }),
      });
      setParsed(null);
      setFile(null);
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khi lưu dữ liệu từ PDF.');
    } finally {
      setCommitting(false);
    }
  };

  const updateSlotField = (idx: number, key: keyof ParsedPdfResult['slots'][number], val: string | number) => {
    if (!parsed) return;
    const nextSlots = [...parsed.slots];
    nextSlots[idx] = { ...nextSlots[idx], [key]: val };
    setParsed({ ...parsed, slots: nextSlots });
  };

  const removeSlot = (idx: number) => {
    if (!parsed) return;
    setParsed({ ...parsed, slots: parsed.slots.filter((_, i) => i !== idx) });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Đọc Trường, Lớp & Thời khóa biểu tuần từ file PDF</h2>
            <p className="text-xs text-slate-500">
              Hệ thống tự động trích xuất thông tin trường, tạo lớp học nếu chưa có và nhập chi tiết từng tiết dạy.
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
                    Tuần áp dụng mặc định (Thứ 2 đầu tuần)
                  </label>
                  <input
                    type="date"
                    value={weekStartDate}
                    onChange={(e) => setWeekStartDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Trường đích (tùy chọn)
                  </label>
                  <select
                    value={targetSchoolId}
                    onChange={(e) => setTargetSchoolId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  >
                    <option value="">Tự động nhận diện / Tạo mới trường từ PDF</option>
                    {schools.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center transition-colors hover:border-teal-500 hover:bg-teal-50/30">
                <FileUp className="mb-3 h-10 w-10 text-teal-600" />
                <span className="text-sm font-semibold text-slate-800">
                  {file ? file.name : 'Chọn file PDF thời khóa biểu để phân tích'}
                </span>
                <span className="mt-1 text-xs text-slate-500">Hỗ trợ PDF bảng biểu thời khóa biểu tuần (tối đa 15MB)</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
              </label>

              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleParse}
                  disabled={!file || parsing}
                  className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {parsing && <Loader2 className="h-4 w-4 animate-spin" />}
                  {parsing ? 'Đang đọc file PDF...' : 'Phân tích file PDF'}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-4">
                <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-teal-900">
                  <CheckCircle2 className="h-4 w-4 text-teal-700" />
                  Đã trích xuất dữ liệu từ PDF — Kiểm tra trước khi lưu vào CSDL
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Tên trường</label>
                    <input
                      type="text"
                      value={parsed.school.name}
                      onChange={(e) =>
                        setParsed({ ...parsed, school: { ...parsed.school, name: e.target.value } })
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Địa chỉ</label>
                    <input
                      type="text"
                      value={parsed.school.address}
                      onChange={(e) =>
                        setParsed({ ...parsed, school: { ...parsed.school, address: e.target.value } })
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Số điện thoại</label>
                    <input
                      type="text"
                      value={parsed.school.phone}
                      onChange={(e) =>
                        setParsed({ ...parsed, school: { ...parsed.school, phone: e.target.value } })
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>
                <div className="mt-3 text-xs text-slate-600">
                  Các lớp sẽ được tự động tạo nếu chưa có:{' '}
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
                            periodName: `Tiết ${parsed.slots.length + 1}`,
                            startTime: '08:00',
                            endTime: '09:30',
                            subject: 'English',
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

                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-2.5 py-2 font-semibold">Lớp</th>
                        <th className="px-2.5 py-2 font-semibold">Thứ</th>
                        <th className="px-2.5 py-2 font-semibold">Ngày</th>
                        <th className="px-2.5 py-2 font-semibold">Tiết</th>
                        <th className="px-2.5 py-2 font-semibold">Bắt đầu</th>
                        <th className="px-2.5 py-2 font-semibold">Kết thúc</th>
                        <th className="px-2.5 py-2 font-semibold">Môn học</th>
                        <th className="px-2.5 py-2 font-semibold">Giáo viên (nếu có)</th>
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
                          <td className="px-2 py-1.5 whitespace-nowrap">{DAY_NAMES[s.dayOfWeek] || 'Thứ 2'}</td>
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
                              className="w-20 rounded border border-slate-200 px-2 py-1"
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
                              className="w-32 rounded border border-slate-200 px-2 py-1"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={s.teacherName}
                              onChange={(e) => updateSlotField(idx, 'teacherName', e.target.value)}
                              placeholder="Chưa gán"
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
                  onClick={() => setParsed(null)}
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
                    Xác nhận & Lưu vào CSDL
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
