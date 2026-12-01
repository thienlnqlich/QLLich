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
  downloadSchoolExcelTemplate,
  parseSchoolsFromClipboard,
  parseSchoolsFromExcel,
  type ParsedSchoolExcelRow,
} from '../lib/excelEntityParser';
import type { School } from '../types';

interface SchoolExcelImportModalProps {
  open: boolean;
  existingSchools: School[];
  onClose: () => void;
  onSuccess: (schools?: School[]) => void;
}

function normalizeSchoolKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function SchoolExcelImportModal({
  open,
  existingSchools,
  onClose,
  onSuccess,
}: SchoolExcelImportModalProps) {
  const [rows, setRows] = useState<ParsedSchoolExcelRow[]>([]);
  const [sourceLabel, setSourceLabel] = useState('');
  const [detectedSummary, setDetectedSummary] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const existingNameSet = new Set(existingSchools.map((s) => normalizeSchoolKey(s.name)));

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
      const result = await parseSchoolsFromExcel(selectedFile);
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
      const result = parseSchoolsFromClipboard(text, html);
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

  const updateRow = <K extends keyof ParsedSchoolExcelRow>(
    idx: number,
    key: K,
    value: ParsedSchoolExcelRow[K]
  ) => {
    setRows((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], [key]: value };
      return next;
    });
  };

  const handleCommit = async () => {
    const validRows = rows.filter((r) => r.name.trim().length > 0);
    if (validRows.length === 0) {
      setError('Vui lòng có ít nhất 1 dòng có Tên trường hợp lệ.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        createdCount: number;
        skippedCount: number;
        schools?: School[];
      }>('/api/schools/bulk-import', {
        method: 'POST',
        body: JSON.stringify({ schools: validRows }),
      });
      resetModal();
      onSuccess(res.schools);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể nhập danh sách trường.');
    } finally {
      setSaving(false);
    }
  };

  const newRowsCount = rows.filter((r) => {
    const k = normalizeSchoolKey(r.name);
    return k.length > 0 && !existingNameSet.has(k);
  }).length;

  return (
    <div
      onPaste={(e) => handlePasteEvent(e, false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Thêm trường học (Dán trực tiếp hoặc File Excel)
            </h2>
            <p className="text-xs text-slate-500">
              Chỉ cần <strong>Tên trường</strong>; các cột còn lại (Mã trường, Địa chỉ, SĐT, Ghi chú...) có thể để trống để chỉnh sửa sau.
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

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <span className="text-xs text-slate-600">
              Có thể copy cột <strong>Tên trường</strong> từ Excel / Google Sheets dán trực tiếp, hoặc chọn file Excel có sẵn.
            </span>
            <button
              type="button"
              onClick={downloadSchoolExcelTemplate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Tải file mẫu Excel
            </button>
          </div>

          {rows.length === 0 ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Option 1: Direct Paste */}
              <div className="flex flex-col rounded-xl border border-teal-200 bg-teal-50/30 p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <ClipboardPaste className="h-5 w-5 text-teal-700 shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Cách 1: Dán trực tiếp (Ctrl+V)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Copy danh sách trường từ Excel / Word / văn bản rồi dán vào đây
                    </div>
                  </div>
                </div>
                <textarea
                  rows={5}
                  value={pastedText}
                  onChange={(e) => setPastedText(e.target.value)}
                  onPaste={(e) => handlePasteEvent(e, true)}
                  placeholder={`Dán trực tiếp vào đây (Ctrl+V)...\nVí dụ:\nTrường Tiểu học Lê Văn Tám\nTrường THCS Nguyễn Du`}
                  className="w-full flex-1 rounded-lg border border-teal-200 bg-white p-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    Mỗi dòng 1 trường (tự bỏ cột STT nếu có)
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
                      Đang đọc danh sách trường từ Excel...
                    </span>
                  </>
                ) : (
                  <>
                    <FileSpreadsheet className="mb-3 h-10 w-10 text-emerald-600" />
                    <span className="text-sm font-semibold text-slate-800">
                      Cách 2: Chọn hoặc kéo thả file Excel có sẵn
                    </span>
                    <span className="mt-1 text-xs text-slate-500">
                      Hỗ trợ .xlsx, .xls, .csv · Chỉ cần cột <strong>Tên trường</strong>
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
                    {sourceLabel} · {rows.length} dòng ({newRowsCount} trường mới · {detectedSummary})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setRows((prev) => [
                        ...prev,
                        {
                          name: '',
                          code: '',
                          address: '',
                          phone: '',
                          latitude: null,
                          longitude: null,
                          mapLink: '',
                          notes: '',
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
                      <th className="px-3 py-2.5 font-semibold">Tên trường *</th>
                      <th className="px-3 py-2.5 font-semibold">Mã trường (tùy chọn)</th>
                      <th className="px-3 py-2.5 font-semibold">Địa chỉ (tùy chọn)</th>
                      <th className="px-3 py-2.5 font-semibold">SĐT (tùy chọn)</th>
                      <th className="w-10 px-2 py-2.5"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r, idx) => {
                      const isDup = existingNameSet.has(normalizeSchoolKey(r.name));
                      return (
                        <tr key={idx} className={isDup ? 'bg-amber-50/50' : 'hover:bg-slate-50/70'}>
                          <td className="px-3 py-2 text-center font-mono-num text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              value={r.name}
                              onChange={(e) => updateRow(idx, 'name', e.target.value)}
                              placeholder="Tên trường..."
                              className="w-full min-w-[180px] rounded border border-slate-200 px-2 py-1 text-xs font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
                            />
                            {isDup && (
                              <span className="mt-0.5 block text-[11px] font-medium text-amber-700">
                                Trường này đã tồn tại (sẽ tự bỏ qua)
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              value={r.code}
                              onChange={(e) => updateRow(idx, 'code', e.target.value)}
                              placeholder="Để trống"
                              className="w-24 rounded border border-slate-200 px-2 py-1 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              value={r.address}
                              onChange={(e) => updateRow(idx, 'address', e.target.value)}
                              placeholder="Để trống — sửa sau"
                              className="w-full min-w-[140px] rounded border border-slate-200 px-2 py-1 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              value={r.phone}
                              onChange={(e) => updateRow(idx, 'phone', e.target.value)}
                              placeholder="Để trống"
                              className="w-28 rounded border border-slate-200 px-2 py-1 text-xs font-mono-num text-slate-700 focus:border-teal-600 focus:outline-none"
                            />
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
            disabled={saving || newRowsCount === 0}
            onClick={handleCommit}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Lưu {newRowsCount} trường mới
          </button>
        </div>
      </div>
    </div>
  );
}
