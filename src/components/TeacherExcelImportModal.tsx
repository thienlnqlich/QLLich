import { useState, type ClipboardEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  downloadTeacherExcelTemplate,
  parseTeachersFromClipboard,
  parseTeachersFromExcel,
  type ParsedTeacherExcelRow,
} from '../lib/excelEntityParser';
import type { RateUnit, Teacher, TeacherType } from '../types';

interface TeacherExcelImportModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (teachers?: Teacher[]) => void;
}

export function TeacherExcelImportModal({
  open,
  onClose,
  onSuccess,
}: TeacherExcelImportModalProps) {
  const [defaultRole, setDefaultRole] = useState<TeacherType>('main');
  const [defaultRateUnit, setDefaultRateUnit] = useState<RateUnit>('hour');
  const [rows, setRows] = useState<ParsedTeacherExcelRow[]>([]);
  const [sourceLabel, setSourceLabel] = useState('');
  const [detectedSummary, setDetectedSummary] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const resetModal = () => {
    setRows([]);
    setSourceLabel('');
    setDetectedSummary('');
    setPastedText('');
    setError('');
  };

  const handleClose = () => {
    if (saving) return;
    resetModal();
    onClose();
  };

  const handleFile = async (selectedFile: File) => {
    setError('');
    setParsing(true);
    try {
      const result = await parseTeachersFromExcel(selectedFile, {
        teacherType: defaultRole,
        rateUnit: defaultRateUnit,
      });
      setRows(result.rows);
      setSourceLabel(selectedFile.name);
      setDetectedSummary(result.detectedSummary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đọc file Excel.');
    } finally {
      setParsing(false);
    }
  };

  const handleParseClipboard = (text: string, html?: string) => {
    setError('');
    try {
      const result = parseTeachersFromClipboard(
        text,
        { teacherType: defaultRole, rateUnit: defaultRateUnit },
        html
      );
      setRows(result.rows);
      setSourceLabel('Dữ liệu dán trực tiếp');
      setDetectedSummary(result.detectedSummary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đọc dữ liệu vừa dán.');
    }
  };

  const handlePasteEvent = (e: ClipboardEvent<HTMLElement>, fromPasteBox = false) => {
    const targetTag = (e.target as HTMLElement)?.tagName;
    if (!fromPasteBox && rows.length > 0 && (targetTag === 'INPUT' || targetTag === 'SELECT')) {
      return;
    }

    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      const file = files[0];
      if (/\.(xlsx|xls|xlsm|csv)$/i.test(file.name)) {
        e.preventDefault();
        void handleFile(file);
        return;
      }
    }

    const plainText = e.clipboardData?.getData('text/plain') || '';
    const htmlText = e.clipboardData?.getData('text/html') || '';
    if (plainText.trim() || htmlText.includes('<table')) {
      e.preventDefault();
      if (plainText) setPastedText(plainText);
      handleParseClipboard(plainText, htmlText);
    }
  };

  const handleDefaultRoleChange = (nextRole: TeacherType) => {
    setDefaultRole(nextRole);
    setRows((prev) =>
      prev.map((r) => (r.roleDetected ? r : { ...r, teacherType: nextRole }))
    );
  };

  const handleDefaultUnitChange = (nextUnit: RateUnit) => {
    setDefaultRateUnit(nextUnit);
    setRows((prev) =>
      prev.map((r) => (r.rateUnitDetected ? r : { ...r, rateUnit: nextUnit }))
    );
  };

  const updateRow = <K extends keyof ParsedTeacherExcelRow>(
    idx: number,
    key: K,
    value: ParsedTeacherExcelRow[K]
  ) => {
    setRows((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], [key]: value };
      return next;
    });
  };

  const handleCommit = async () => {
    const validRows = rows.filter((r) => r.fullName.trim().length > 0);
    if (validRows.length === 0) {
      setError('Vui lòng có ít nhất 1 dòng có Họ tên hợp lệ.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; createdCount: number; teachers?: Teacher[] }>(
        '/api/teachers/bulk-import',
        {
          method: 'POST',
          body: JSON.stringify({
            teachers: validRows.map((r) => ({
              fullName: r.fullName.trim(),
              teacherType: r.teacherType,
              hourlyRate: Number(r.hourlyRate || 0),
              rateUnit: r.rateUnit,
              nationality: r.nationality,
              passportNumber: r.passportNumber,
              visaNumber: r.visaNumber,
              visaExpiry: r.visaExpiry,
              workPermitNumber: r.workPermitNumber,
              workPermitExpiry: r.workPermitExpiry,
              phone: r.phone,
              email: r.email,
              status: r.status,
              notes: r.notes,
            })),
          }),
        }
      );
      resetModal();
      onSuccess(res.teachers);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu danh sách nhân sự.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onPaste={(e) => handlePasteEvent(e, false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Nhập Giáo viên &amp; Trợ giảng (Dán trực tiếp hoặc File Excel)
            </h2>
            <p className="text-xs text-slate-500">
              Chỉ cần <strong>Họ và tên</strong> và <strong>Số tiền 1 giờ</strong> hoặc{' '}
              <strong>Số tiền 1 tiết</strong>; các trường còn lại để trống có thể chỉnh sửa sau.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Global defaults + Sample template */}
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Vai trò mặc định (nếu không ghi)
                </label>
                <select
                  value={defaultRole}
                  onChange={(e) => handleDefaultRoleChange(e.target.value as TeacherType)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="main">Giáo viên chính (GVNN)</option>
                  <option value="assistant">Trợ giảng (TA)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Đơn vị tiền mặc định (nếu ghi chung)
                </label>
                <select
                  value={defaultRateUnit}
                  onChange={(e) => handleDefaultUnitChange(e.target.value as RateUnit)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="hour">Số tiền 1 giờ (VNĐ/giờ)</option>
                  <option value="period">Số tiền 1 tiết (VNĐ/tiết)</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={downloadTeacherExcelTemplate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Tải file mẫu Excel
            </button>
          </div>

          {rows.length === 0 ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Option 1: Direct Paste from Excel / Google Sheets */}
              <div className="flex flex-col rounded-xl border border-teal-200 bg-teal-50/30 p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <ClipboardPaste className="h-5 w-5 text-teal-700 shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Cách 1: Dán trực tiếp (Ctrl+V)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Copy các ô từ Excel / Google Sheets rồi dán vào ô dưới đây
                    </div>
                  </div>
                </div>
                <textarea
                  rows={5}
                  value={pastedText}
                  onChange={(e) => setPastedText(e.target.value)}
                  onPaste={(e) => handlePasteEvent(e, true)}
                  placeholder={`Dán trực tiếp vào đây (Ctrl+V)...\nVí dụ:\nNguyễn Văn A\t500000\nTrần Thị B\t150000`}
                  className="w-full flex-1 rounded-lg border border-teal-200 bg-white p-3 text-xs font-mono-num text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    Tự nhận cột khi dán hoặc nhập tay mỗi dòng 1 người
                  </span>
                  <button
                    type="button"
                    disabled={!pastedText.trim()}
                    onClick={() => handleParseClipboard(pastedText)}
                    className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40 whitespace-nowrap"
                  >
                    Đọc dữ liệu đã dán
                  </button>
                </div>
              </div>

              {/* Option 2: Pick / Drop Existing Excel File */}
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!parsing) setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped && !parsing) void handleFile(dropped);
                }}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-5 py-8 text-center transition-colors ${
                  dragging
                    ? 'border-teal-600 bg-teal-50/70'
                    : 'border-slate-300 bg-slate-50 hover:border-teal-500 hover:bg-teal-50/30'
                }`}
              >
                {parsing ? (
                  <>
                    <Loader2 className="mb-2 h-8 w-8 animate-spin text-teal-600" />
                    <span className="text-sm font-semibold text-slate-800">
                      Đang đọc dữ liệu từ file Excel...
                    </span>
                  </>
                ) : (
                  <>
                    <FileSpreadsheet className="mb-3 h-10 w-10 text-emerald-600" />
                    <span className="text-sm font-semibold text-slate-800">
                      Cách 2: Chọn hoặc kéo thả file Excel có sẵn
                    </span>
                    <span className="mt-1 text-xs text-slate-500">
                      Hỗ trợ .xlsx, .xls, .csv · Chỉ cần cột <strong>Họ và tên</strong> +{' '}
                      <strong>Số tiền 1 giờ / 1 tiết</strong>
                    </span>
                  </>
                )}
                <input
                  type="file"
                  accept=".xlsx,.xls,.xlsm,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                  disabled={parsing}
                  className="hidden"
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    if (selected) void handleFile(selected);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/60 px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2 font-semibold text-teal-900">
                  <CheckCircle2 className="h-4 w-4 text-teal-700" />
                  <span>
                    {sourceLabel} · {rows.length} nhân sự ({detectedSummary})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setRows((prev) => [
                        ...prev,
                        {
                          fullName: '',
                          teacherType: defaultRole,
                          hourlyRate: 0,
                          rateUnit: defaultRateUnit,
                          nationality: '',
                          passportNumber: '',
                          visaNumber: '',
                          visaExpiry: null,
                          workPermitNumber: '',
                          workPermitExpiry: null,
                          phone: '',
                          email: '',
                          status: 'active',
                          notes: '',
                          roleDetected: false,
                          rateUnitDetected: false,
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Thêm dòng
                  </button>
                  <button
                    type="button"
                    onClick={resetModal}
                    className="rounded border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Dán lại / Chọn file khác
                  </button>
                </div>
              </div>

              <div className="max-h-[360px] overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-slate-600 shadow-xs">
                    <tr>
                      <th className="w-10 px-3 py-2.5 text-center font-semibold">#</th>
                      <th className="px-3 py-2.5 font-semibold">Họ và tên *</th>
                      <th className="px-3 py-2.5 font-semibold">Vai trò</th>
                      <th className="px-3 py-2.5 font-semibold">Hình thức trả lương</th>
                      <th className="px-3 py-2.5 font-semibold">Số tiền (VNĐ) *</th>
                      <th className="px-3 py-2.5 font-semibold">Thông tin phụ (tùy chọn)</th>
                      <th className="w-10 px-2 py-2.5"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r, idx) => {
                      const extraInfo = [r.nationality, r.phone, r.email, r.notes]
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <tr key={idx} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2 text-center font-mono-num text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              value={r.fullName}
                              onChange={(e) => updateRow(idx, 'fullName', e.target.value)}
                              placeholder="Họ và tên..."
                              className="w-full min-w-[160px] rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={r.teacherType}
                              onChange={(e) => {
                                updateRow(idx, 'teacherType', e.target.value as TeacherType);
                                updateRow(idx, 'roleDetected', true);
                              }}
                              className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-teal-600 focus:outline-none"
                            >
                              <option value="main">GV chính (GVNN)</option>
                              <option value="assistant">Trợ giảng (TA)</option>
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={r.rateUnit}
                              onChange={(e) => {
                                updateRow(idx, 'rateUnit', e.target.value as RateUnit);
                                updateRow(idx, 'rateUnitDetected', true);
                              }}
                              className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-teal-600 focus:outline-none"
                            >
                              <option value="hour">Số tiền 1 giờ</option>
                              <option value="period">Số tiền 1 tiết</option>
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="number"
                              min={0}
                              step={1000}
                              value={r.hourlyRate}
                              onChange={(e) =>
                                updateRow(idx, 'hourlyRate', Math.max(0, Number(e.target.value || 0)))
                              }
                              className="w-28 rounded border border-slate-200 px-2 py-1 text-right font-mono-num text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2 text-slate-500">
                            {extraInfo || <span className="text-slate-400">Để trống — sửa sau</span>}
                          </td>
                          <td className="px-2 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                              title="Xóa dòng"
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-3 border-t border-slate-200 px-6 py-4">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={saving || rows.length === 0}
            onClick={handleCommit}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Lưu {rows.filter((r) => r.fullName.trim()).length} nhân sự
          </button>
        </div>
      </div>
    </div>
  );
}
