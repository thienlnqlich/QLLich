import { Fragment, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Printer,
  Save,
} from 'lucide-react';
import { apiFetch, formatVnd, getTodayIso } from '../lib/api';
import { SearchableSelect } from '../components/SearchableSelect';
import type { PayrollRow, UserRole } from '../types';

interface PayrollPageProps {
  userRole: UserRole;
}

function formatDateVi(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function PayrollPage({ userRole }: PayrollPageProps) {
  const canEditAdjustments = userRole === 'admin' || userRole === 'hr_manager';

  const today = getTodayIso();
  const monthPrefix = today.slice(0, 7);
  const [y, m] = monthPrefix.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();

  const [subTab, setSubTab] = useState<'summary' | 'slip'>('summary');
  const [roleFilter, setRoleFilter] = useState<'all' | 'main' | 'assistant'>('all');
  const [startDate, setStartDate] = useState(`${monthPrefix}-01`);
  const [endDate, setEndDate] = useState(`${monthPrefix}-${String(lastDay).padStart(2, '0')}`);
  const [rows, setRows] = useState<PayrollRow[]>([]);
  const [selectedTeacherId, setSelectedTeacherId] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, { bonus: string; deduction: string; note: string }>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [savedNotice, setSavedNotice] = useState('');

  const loadPayroll = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ payroll: PayrollRow[] }>(
        `/api/payroll?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`
      );
      const list = res.payroll || [];
      setRows(list);
      if (list.length > 0 && !list.some((r) => r.teacherId === selectedTeacherId)) {
        setSelectedTeacherId(list[0].teacherId);
      }
      const nextDrafts: Record<number, { bonus: string; deduction: string; note: string }> = {};
      for (const r of list) {
        nextDrafts[r.teacherId] = {
          bonus: String(r.bonus),
          deduction: String(r.deduction),
          note: r.note || '',
        };
      }
      setDrafts(nextDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tính bảng lương.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPayroll();
  }, [startDate, endDate]);

  const setThisMonth = () => {
    setStartDate(`${monthPrefix}-01`);
    setEndDate(`${monthPrefix}-${String(lastDay).padStart(2, '0')}`);
  };

  const setPrevMonth = () => {
    const prevDt = new Date(Date.UTC(y, m - 2, 1));
    const py = prevDt.getUTCFullYear();
    const pm = prevDt.getUTCMonth() + 1;
    const pLast = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const pPrefix = `${py}-${String(pm).padStart(2, '0')}`;
    setStartDate(`${pPrefix}-01`);
    setEndDate(`${pPrefix}-${String(pLast).padStart(2, '0')}`);
  };

  const handleSaveAdjustment = async (teacherId: number) => {
    const draft = drafts[teacherId];
    if (!draft) return;
    setSavingId(teacherId);
    setSavedNotice('');
    try {
      await apiFetch('/api/payroll/adjustment', {
        method: 'PUT',
        body: JSON.stringify({
          teacherId,
          periodStart: startDate,
          periodEnd: endDate,
          bonus: Number(draft.bonus || 0),
          deduction: Number(draft.deduction || 0),
          note: draft.note,
        }),
      });
      setSavedNotice('Đã lưu khoản Bonus / Khấu trừ.');
      await loadPayroll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu điều chỉnh lương.');
    } finally {
      setSavingId(null);
    }
  };

  const filteredRows = rows.filter((r) => {
    if (roleFilter === 'main') return r.teacherType !== 'assistant';
    if (roleFilter === 'assistant') return r.teacherType === 'assistant';
    return true;
  });

  const handleExportCsv = () => {
    const header = [
      'Ho va ten',
      'Vai tro',
      'Quoc tich',
      'So tiet',
      'Tong gio thuc te',
      'Don gia (VND)',
      'Don vi tinh',
      'Tien giang day (VND)',
      'Bonus (VND)',
      'Khau tru (VND)',
      'THUC NHAN (VND)',
      'Ghi chu',
    ];
    const csvRows = filteredRows.map((r) => [
      `"${r.fullName.replace(/"/g, '""')}"`,
      `"${r.teacherType === 'assistant' ? 'Tro giang (TA)' : 'GV chinh (GVNN)'}"`,
      `"${r.nationality.replace(/"/g, '""')}"`,
      r.sessionCount,
      r.totalHours.toFixed(2),
      r.hourlyRate,
      `"${r.rateUnit === 'period' ? '1 tiet' : '1 gio'}"`,
      r.basePay,
      r.bonus,
      r.deduction,
      r.netPay,
      `"${(r.note || '').replace(/"/g, '""')}"`,
    ]);
    const csvContent = '\uFEFF' + [header.join(','), ...csvRows.map((e) => e.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bang-luong-gv-tg_${startDate}_den_${endDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const slipRow = rows.find((r) => r.teacherId === selectedTeacherId) || rows[0] || null;

  const handleDownloadSlipHtml = () => {
    if (!slipRow) return;
    const roleLabelText = slipRow.teacherType === 'assistant' ? 'Trợ giảng (TA)' : 'Giáo viên chính (GVNN)';
    const rowsHtml =
      slipRow.slots.length === 0
        ? `<tr><td colspan="8" style="text-align:center;padding:28px 12px;color:#64748b;">Không có buổi nào được tính lương trong kỳ</td></tr>`
        : slipRow.slots
            .map((s) => {
              const roleTag = s.isSubstitute
                ? ` <span style="color:#1d4ed8;font-size:11px;">(Dạy thay${s.isAssistant ? ' Trợ giảng' : ''}${s.replacedTeacherName ? ` cho ${escapeHtml(s.replacedTeacherName)}` : ''})</span>`
                : s.isAssistant
                  ? ` <span style="color:#4338ca;font-size:11px;">(Trợ giảng)</span>`
                  : '';
              const subjectDisplay = `${escapeHtml(s.subject || s.periodName)}${roleTag}`;
              return `
          <tr>
            <td>${escapeHtml(formatDateVi(s.slotDate))}</td>
            <td>${escapeHtml(s.schoolName)} / Lớp ${escapeHtml(s.className)}</td>
            <td>${subjectDisplay}</td>
            <td style="font-family:monospace;">${escapeHtml(s.startTime)} – ${escapeHtml(s.endTime)}</td>
            <td style="text-align:right;font-family:monospace;">${s.hours.toFixed(2)}</td>
            <td style="text-align:right;font-family:monospace;">${escapeHtml(formatVnd(slipRow.hourlyRate))}</td>
            <td style="text-align:right;font-family:monospace;font-weight:600;">${escapeHtml(formatVnd(s.amount))}</td>
            <td style="text-align:right;font-family:monospace;">—</td>
          </tr>`;
            })
            .join('');

    const absentList = slipRow.absentSlots ?? [];
    const absentSectionHtml =
      absentList.length > 0
        ? `<div style="margin-top:20px;border:1px solid #fecaca;background:#fef2f2;border-radius:8px;padding:12px 14px;font-size:12px;color:#7f1d1d;">
            <div style="font-weight:700;margin-bottom:6px;">Các buổi báo nghỉ đột xuất (Không tính lương: 0 đ)</div>
            <ul style="margin:0;padding-left:18px;">
              ${absentList
                .map(
                  (a) =>
                    `<li>${escapeHtml(formatDateVi(a.slotDate))} (${escapeHtml(a.startTime)}–${escapeHtml(a.endTime)}) · ${escapeHtml(a.schoolName)} / Lớp ${escapeHtml(a.className)} · ${a.hours.toFixed(2)} giờ → <strong>0 đ</strong>${a.absentReason ? ` · Lý do: ${escapeHtml(a.absentReason)}` : ''}${a.substituteTeacherName ? ` · ${a.isAssistant ? 'Trợ giảng thay' : 'GV dạy thay'}: ${escapeHtml(a.substituteTeacherName)}` : ''}</li>`
                )
                .join('')}
            </ul>
          </div>`
        : '';

    const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>Phiếu thanh toán giờ dạy - ${escapeHtml(slipRow.fullName)}</title>
  <style>
    body { font-family: "Segoe UI", Arial, sans-serif; color: #0f172a; background: #fff; margin: 0; padding: 32px; }
    .card { max-width: 860px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; padding: 32px; }
    h1 { text-align: center; font-size: 22px; margin: 0 0 6px; letter-spacing: 0.5px; }
    .period { text-align: center; color: #64748b; font-size: 13px; margin-bottom: 20px; }
    .meta { font-size: 14px; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; border: 1px solid #e2e8f0; font-size: 13px; }
    th { background: #f8fafc; color: #475569; text-align: left; padding: 10px 10px; border-bottom: 1px solid #e2e8f0; font-weight: 600; }
    td { padding: 10px; border-bottom: 1px solid #f1f5f9; }
    tfoot td { background: #f8fafc; font-weight: 700; border-top: 1px solid #cbd5e1; }
    .totals { width: 340px; margin-left: auto; margin-top: 24px; font-size: 14px; }
    .totals-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #f1f5f9; }
    .totals-final { display: flex; justify-content: space-between; padding: 12px 0 0; border-top: 2px solid #0f172a; font-weight: 700; font-size: 16px; }
    @media print { body { padding: 0; } .card { border: none; padding: 16px; } }
  </style>
</head>
<body>
  <div class="card">
    <h1>PHIẾU THANH TOÁN GIỜ DẠY</h1>
    <div class="period">Kỳ: ${escapeHtml(formatDateVi(startDate))} – ${escapeHtml(formatDateVi(endDate))}</div>
    <div class="meta">
      <strong>${escapeHtml(roleLabelText)}:</strong> ${escapeHtml(slipRow.fullName)} (${escapeHtml(slipRow.nationality || 'Chưa rõ')})
      &nbsp;&middot;&nbsp;
      <strong>Đơn giá:</strong> ${escapeHtml(formatVnd(slipRow.hourlyRate))}/${slipRow.rateUnit === 'period' ? 'tiết' : 'giờ'}
    </div>
    <table>
      <thead>
        <tr>
          <th>Ngày</th>
          <th>Trường / Lớp</th>
          <th>Môn</th>
          <th>Giờ</th>
          <th style="text-align:right;">Số giờ</th>
          <th style="text-align:right;">Đơn giá</th>
          <th style="text-align:right;">Thành tiền</th>
          <th style="text-align:right;">Bonus</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr>
          <td colspan="4">Tổng cộng (${slipRow.sessionCount} buổi)</td>
          <td style="text-align:right;font-family:monospace;">${slipRow.totalHours.toFixed(2)}</td>
          <td></td>
          <td style="text-align:right;font-family:monospace;">${escapeHtml(formatVnd(slipRow.basePay))}</td>
          <td style="text-align:right;font-family:monospace;">${escapeHtml(formatVnd(slipRow.bonus))}</td>
        </tr>
      </tfoot>
    </table>
    <div class="totals">
      <div class="totals-row"><span>Tiền giờ dạy</span><strong>${escapeHtml(formatVnd(slipRow.basePay))}</strong></div>
      <div class="totals-row"><span>Bonus</span><strong>${escapeHtml(formatVnd(slipRow.bonus))}</strong></div>
      <div class="totals-row"><span>Khấu trừ / thuế</span><strong>− ${escapeHtml(formatVnd(slipRow.deduction))}</strong></div>
      <div class="totals-final"><span>THỰC NHẬN</span><span>${escapeHtml(formatVnd(slipRow.netPay))}</span></div>
    </div>
    ${absentSectionHtml}
    ${slipRow.note ? `<div style="margin-top:16px;font-size:12px;color:#475569;">Ghi chú: ${escapeHtml(slipRow.note)}</div>` : ''}
  </div>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const slug = slipRow.fullName.toLowerCase().replace(/[^a-z0-9]+/gi, '-');
    link.download = `phieu-luong-${slug}_${startDate}_${endDate}.html`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const totalHoursAll = filteredRows.reduce((acc, r) => acc + r.totalHours, 0);
  const totalBaseAll = filteredRows.reduce((acc, r) => acc + r.basePay, 0);
  const totalBonusAll = filteredRows.reduce((acc, r) => acc + r.bonus, 0);
  const totalDeductionAll = filteredRows.reduce((acc, r) => acc + r.deduction, 0);
  const totalNetAll = filteredRows.reduce((acc, r) => acc + r.netPay, 0);

  return (
    <div className="space-y-6">
      {/* Header + Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {subTab === 'slip' ? 'Phiếu thanh toán GVNN & Trợ giảng' : 'Tính lương Giáo viên & Trợ giảng theo Giờ Thực tế'}
          </h1>
          <p className="text-sm text-slate-500">
            {subTab === 'slip'
              ? 'Chọn giáo viên / trợ giảng + kỳ → bảng chi tiết các buổi dạy và tiền thanh toán. Bấm "Tải phiếu" để lưu file, mở file đó rồi in hoặc lưu PDF để gửi.'
              : 'Công thức: Số giờ = Kết thúc − Bắt đầu → Tiền = Số giờ × Đơn giá/giờ → Thực nhận = Tiền giờ dạy + Bonus − Khấu trừ'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
            <button
              type="button"
              onClick={() => setSubTab('summary')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                subTab === 'summary' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Bảng tổng hợp lương
            </button>
            <button
              type="button"
              onClick={() => setSubTab('slip')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                subTab === 'slip' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Phiếu lương từng nhân sự
            </button>
          </div>

          {subTab === 'summary' ? (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-4 w-4 text-teal-700" />
              Xuất CSV
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => window.print()}
                disabled={!slipRow}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                <Printer className="h-4 w-4" />
                In phiếu
              </button>
              <button
                type="button"
                onClick={handleDownloadSlipHtml}
                disabled={!slipRow}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                Tải phiếu (.html)
              </button>
            </>
          )}
        </div>
      </div>

      {subTab === 'slip' ? (
        /* ==================== INDIVIDUAL TEACHER PAYSLIP VIEW ==================== */
        <div className="space-y-6">
          {/* Filter Card matching screenshot */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 print:hidden">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Từ ngày</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="rounded-lg border-2 border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-slate-900 font-mono-num focus:border-amber-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Đến ngày</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="rounded-lg border-2 border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-slate-900 font-mono-num focus:border-amber-500 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={setThisMonth}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Tháng này
              </button>
              <button
                type="button"
                onClick={setPrevMonth}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Tháng trước
              </button>
            </div>

            <div className="max-w-sm">
              <label className="mb-1 block text-xs font-semibold text-slate-600">Giáo viên / Trợ giảng</label>
              <SearchableSelect
                value={slipRow ? String(slipRow.teacherId) : ''}
                onChange={(val) => setSelectedTeacherId(Number(val))}
                searchPlaceholder="Gõ tên giáo viên / trợ giảng..."
                menuMinWidth={280}
                options={rows.map((r) => ({
                  value: String(r.teacherId),
                  label: `${r.fullName} — ${r.teacherType === 'assistant' ? 'Trợ giảng (TA)' : 'GV chính (GVNN)'}`,
                }))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          {/* Printable Payslip Card */}
          {loading ? (
            <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ) : !slipRow ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              Chưa có dữ liệu nhân sự để xuất phiếu lương.
            </div>
          ) : (
            <div className="max-w-4xl rounded-xl border border-slate-200 bg-white p-8 shadow-sm print:max-w-none print:border-none print:p-0 print:shadow-none">
              <div className="text-center">
                <h2 className="font-display text-xl font-bold tracking-wide text-slate-900">
                  PHIẾU THANH TOÁN GIỜ DẠY
                </h2>
                <div className="mt-1.5 text-sm text-slate-500 font-mono-num">
                  Kỳ: {formatDateVi(startDate)} – {formatDateVi(endDate)}
                </div>
              </div>

              <div className="mt-6 text-sm text-slate-700">
                <span className="font-bold text-slate-900">
                  {slipRow.teacherType === 'assistant' ? 'Trợ giảng (TA):' : 'Giáo viên chính (GVNN):'}
                </span>{' '}
                <span>
                  {slipRow.fullName} ({slipRow.nationality || 'Chưa rõ'})
                </span>
                <span className="mx-2 text-slate-400">·</span>
                <span className="font-bold text-slate-900">Đơn giá:</span>{' '}
                <span className="font-mono-num">
                  {formatVnd(slipRow.hourlyRate)}/{slipRow.rateUnit === 'period' ? 'tiết' : 'giờ'}
                </span>
              </div>

              <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5">Ngày</th>
                      <th className="px-3 py-2.5">Trường / Lớp</th>
                      <th className="px-3 py-2.5">Môn</th>
                      <th className="px-3 py-2.5">Giờ</th>
                      <th className="px-3 py-2.5 text-right">Số giờ</th>
                      <th className="px-3 py-2.5 text-right">Đơn giá</th>
                      <th className="px-3 py-2.5 text-right">Thành tiền</th>
                      <th className="px-3 py-2.5 text-right">Bonus</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {slipRow.slots.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-sm text-slate-500">
                          Không có buổi nào được tính lương trong kỳ
                        </td>
                      </tr>
                    ) : (
                      slipRow.slots.map((s) => (
                        <tr key={`${s.id}-${s.isAssistant ? 'ta' : 'main'}`} className={s.isSubstitute ? 'bg-blue-50/35 hover:bg-blue-50/60' : 'hover:bg-slate-50/50'}>
                          <td className="px-3 py-2.5 font-mono-num text-slate-700">
                            {formatDateVi(s.slotDate)}
                          </td>
                          <td className="px-3 py-2.5 text-slate-900">
                            {s.schoolName} / <span className="font-semibold">Lớp {s.className}</span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-700">
                            <span>{s.subject || s.periodName}</span>
                            {s.isSubstitute ? (
                              <span className="ml-1.5 inline-block rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800">
                                Dạy thay{s.isAssistant ? ' TG' : ''}{s.replacedTeacherName ? ` (${s.replacedTeacherName})` : ''}
                              </span>
                            ) : s.isAssistant ? (
                              <span className="ml-1.5 inline-block rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                                Trợ giảng
                              </span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2.5 font-mono-num text-slate-600">
                            {s.startTime}–{s.endTime}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num text-slate-900">
                            {s.hours.toFixed(2)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num text-slate-600">
                            {formatVnd(slipRow.hourlyRate)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num font-semibold text-slate-900">
                            {formatVnd(s.amount)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-num text-slate-400">—</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900">
                    <tr>
                      <td colSpan={4} className="px-3 py-2.5">
                        Tổng cộng ({slipRow.sessionCount} buổi)
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num">
                        {slipRow.totalHours > 0 ? slipRow.totalHours.toFixed(2) : '0'}
                      </td>
                      <td className="px-3 py-2.5"></td>
                      <td className="px-3 py-2.5 text-right font-mono-num">
                        {slipRow.basePay > 0 ? formatVnd(slipRow.basePay) : '0'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num">
                        {slipRow.bonus > 0 ? formatVnd(slipRow.bonus) : '0'}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Bottom right summary block */}
              <div className="mt-6 ml-auto w-full max-w-xs space-y-2 text-sm">
                <div className="flex items-center justify-between border-b border-slate-100 py-1.5">
                  <span className="text-slate-600">Tiền giờ dạy</span>
                  <span className="font-mono-num font-medium text-slate-900">
                    {formatVnd(slipRow.basePay)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 py-1.5">
                  <span className="text-slate-600">Bonus</span>
                  <span className="font-mono-num font-medium text-slate-900">
                    {formatVnd(slipRow.bonus)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-200 py-1.5">
                  <span className="text-slate-600">Khấu trừ / thuế</span>
                  <span className="font-mono-num font-medium text-slate-900">
                    − {formatVnd(slipRow.deduction)}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-2 text-base font-bold text-slate-950">
                  <span>THỰC NHẬN</span>
                  <span className="font-mono-num">{formatVnd(slipRow.netPay)}</span>
                </div>
              </div>

              {(slipRow.absentSlots?.length ?? 0) > 0 && (
                <div className="mt-6 rounded-lg border border-red-200 bg-red-50/70 p-4 text-xs text-red-900 space-y-1.5">
                  <div className="font-bold">
                    Các buổi báo nghỉ đột xuất trong kỳ (Không tính lương: 0 đ)
                  </div>
                  <ul className="list-disc pl-5 space-y-1">
                    {slipRow.absentSlots!.map((a) => (
                      <li key={a.id}>
                        <span className="font-mono-num">{formatDateVi(a.slotDate)} ({a.startTime}–{a.endTime})</span> ·{' '}
                        {a.schoolName} / Lớp {a.className} ·{' '}
                        <span className="font-mono-num">{a.hours.toFixed(2)} giờ → <strong>0 đ</strong></span>
                        {a.absentReason ? ` · Lý do: ${a.absentReason}` : ''}
                        {a.substituteTeacherName
                          ? ` · ${a.isAssistant ? 'Trợ giảng thay' : 'GV dạy thay'}: ${a.substituteTeacherName}`
                          : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {slipRow.note && (
                <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
                  Ghi chú: {slipRow.note}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* ==================== SUMMARY PAYROLL TABLE VIEW ==================== */
        <>
          {/* Period Selector (Ô vàng Từ ngày – Đến ngày) */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
            <div className="flex flex-wrap items-center gap-4">
              <div className="text-xs font-bold text-amber-950">CHỌN KỲ TÍNH LƯƠNG:</div>
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-amber-900">Từ ngày</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-900 font-mono-num focus:border-amber-600 focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-amber-900">Đến ngày</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-900 font-mono-num focus:border-amber-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-amber-100/80 p-1">
                <button
                  type="button"
                  onClick={() => setRoleFilter('all')}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    roleFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-amber-900 hover:bg-white/60'
                  }`}
                >
                  Tất cả ({rows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRoleFilter('main')}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    roleFilter === 'main' ? 'bg-white text-teal-800 shadow-sm' : 'text-amber-900 hover:bg-white/60'
                  }`}
                >
                  GV chính ({rows.filter((r) => r.teacherType !== 'assistant').length})
                </button>
                <button
                  type="button"
                  onClick={() => setRoleFilter('assistant')}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    roleFilter === 'assistant' ? 'bg-white text-indigo-800 shadow-sm' : 'text-amber-900 hover:bg-white/60'
                  }`}
                >
                  Trợ giảng ({rows.filter((r) => r.teacherType === 'assistant').length})
                </button>
              </div>
              <button
                type="button"
                onClick={setThisMonth}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
              >
                Tháng này
              </button>
              <button
                type="button"
                onClick={setPrevMonth}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
              >
                Tháng trước
              </button>
            </div>
          </div>

          {/* Summary KPIs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Tổng giờ giảng dạy thực tế</div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-slate-900">
                {totalHoursAll.toFixed(2)} giờ
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Tổng tiền giờ dạy</div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-slate-900">
                {formatVnd(totalBaseAll)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Tổng Bonus / Khấu trừ</div>
              <div className="mt-1 font-mono-num text-sm font-semibold text-slate-700">
                <span className="text-emerald-700">+{formatVnd(totalBonusAll)}</span> ·{' '}
                <span className="text-red-600">-{formatVnd(totalDeductionAll)}</span>
              </div>
            </div>
            <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-4">
              <div className="text-xs font-semibold text-teal-800">TỔNG THỰC NHẬN TOÀN KỲ</div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-teal-900">
                {formatVnd(totalNetAll)}
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
              {error}
            </div>
          )}
          {savedNotice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
              {savedNotice}
            </div>
          )}

          {/* Payroll Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Giáo viên / Trợ giảng</th>
                    <th className="px-3 py-3 text-right font-semibold">Số buổi</th>
                    <th className="px-3 py-3 text-right font-semibold">Tổng giờ</th>
                    <th className="px-3 py-3 text-right font-semibold">Đơn giá</th>
                    <th className="px-3 py-3 text-right font-semibold">Tiền giờ dạy</th>
                    <th className="px-3 py-3 text-right font-semibold">Bonus</th>
                    <th className="px-3 py-3 text-right font-semibold">Khấu trừ</th>
                    <th className="px-4 py-3 text-right font-semibold text-teal-800">THỰC NHẬN</th>
                    <th className="px-3 py-3 font-semibold">Ghi chú</th>
                    <th className="px-3 py-3 text-right font-semibold">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-sm text-slate-500">
                        Đang tổng hợp giờ dạy thực tế...
                      </td>
                    </tr>
                  ) : filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-sm text-slate-500">
                        Chưa có dữ liệu giáo viên / trợ giảng phù hợp.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((r) => {
                      const isExpanded = expandedId === r.teacherId;
                      const draft = drafts[r.teacherId] || { bonus: '0', deduction: '0', note: '' };
                      const previewNet = Math.max(
                        0,
                        r.basePay + Number(draft.bonus || 0) - Number(draft.deduction || 0)
                      );

                      return (
                        <Fragment key={r.teacherId}>
                          <tr className="hover:bg-slate-50/70">
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => setExpandedId(isExpanded ? null : r.teacherId)}
                                className="flex items-center gap-1.5 text-left font-semibold text-slate-900 hover:text-teal-700"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                                ) : (
                                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                                )}
                                <div>
                                  <div>{r.fullName}</div>
                                  <div className="text-xs font-normal text-slate-500">
                                    <span className={r.teacherType === 'assistant' ? 'font-semibold text-indigo-700' : 'font-semibold text-teal-700'}>
                                      {r.teacherType === 'assistant' ? 'Trợ giảng (TA)' : 'GV chính (GVNN)'}
                                    </span>
                                    {' · '}
                                    {r.nationality}
                                  </div>
                                  {(r.substituteSessionCount ?? 0) > 0 && (
                                    <div className="mt-0.5 text-[11px] font-medium text-blue-700">
                                      Dạy thay: +{r.substituteSessionCount} buổi ({(r.substituteHours ?? 0).toFixed(2)} giờ)
                                    </div>
                                  )}
                                  {(r.absentSessionCount ?? 0) > 0 && (
                                    <div className="mt-0.5 text-[11px] font-medium text-red-600">
                                      Nghỉ đột xuất: {r.absentSessionCount} buổi ({(r.absentHours ?? 0).toFixed(2)} giờ · 0 đ)
                                    </div>
                                  )}
                                </div>
                              </button>
                            </td>
                            <td className="px-3 py-3 text-right font-mono-num text-slate-700">{r.sessionCount}</td>
                            <td className="px-3 py-3 text-right font-mono-num font-semibold text-slate-900">
                              {r.totalHours.toFixed(2)}
                            </td>
                            <td className="px-3 py-3 text-right font-mono-num text-slate-600 whitespace-nowrap">
                              {formatVnd(r.hourlyRate)}
                              <span className="text-xs text-slate-400">
                                /{r.rateUnit === 'period' ? 'tiết' : 'giờ'}
                              </span>
                            </td>
                            <td className="px-3 py-3 text-right font-mono-num font-semibold text-slate-900">
                              {formatVnd(r.basePay)}
                            </td>
                            <td className="px-3 py-3 text-right">
                              {canEditAdjustments ? (
                                <input
                                  type="number"
                                  min={0}
                                  step={50000}
                                  value={draft.bonus}
                                  onChange={(e) =>
                                    setDrafts({
                                      ...drafts,
                                      [r.teacherId]: { ...draft, bonus: e.target.value },
                                    })
                                  }
                                  className="w-24 rounded border border-slate-200 px-2 py-1 text-right font-mono-num text-xs focus:border-teal-600 focus:outline-none"
                                />
                              ) : (
                                <span className="font-mono-num text-emerald-700">{formatVnd(r.bonus)}</span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right">
                              {canEditAdjustments ? (
                                <input
                                  type="number"
                                  min={0}
                                  step={50000}
                                  value={draft.deduction}
                                  onChange={(e) =>
                                    setDrafts({
                                      ...drafts,
                                      [r.teacherId]: { ...draft, deduction: e.target.value },
                                    })
                                  }
                                  className="w-24 rounded border border-slate-200 px-2 py-1 text-right font-mono-num text-xs focus:border-teal-600 focus:outline-none"
                                />
                              ) : (
                                <span className="font-mono-num text-red-600">{formatVnd(r.deduction)}</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono-num font-bold text-teal-800">
                              {formatVnd(canEditAdjustments ? previewNet : r.netPay)}
                            </td>
                            <td className="px-3 py-3">
                              {canEditAdjustments ? (
                                <input
                                  type="text"
                                  value={draft.note}
                                  onChange={(e) =>
                                    setDrafts({
                                      ...drafts,
                                      [r.teacherId]: { ...draft, note: e.target.value },
                                    })
                                  }
                                  placeholder="Ghi chú..."
                                  className="w-28 rounded border border-slate-200 px-2 py-1 text-xs focus:border-teal-600 focus:outline-none"
                                />
                              ) : (
                                <span className="text-xs text-slate-500">{r.note || '—'}</span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {canEditAdjustments && (
                                  <button
                                    type="button"
                                    disabled={savingId === r.teacherId}
                                    onClick={() => handleSaveAdjustment(r.teacherId)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                                  >
                                    <Save className="h-3.5 w-3.5" />
                                    Lưu
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedTeacherId(r.teacherId);
                                    setSubTab('slip');
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                >
                                  <FileText className="h-3.5 w-3.5 text-teal-700" />
                                  Phiếu lương
                                </button>
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-slate-50">
                              <td colSpan={10} className="px-8 py-4 space-y-4">
                                <div>
                                  <div className="mb-2 text-xs font-semibold text-slate-700">
                                    Chi tiết các tiết dạy thực tế được tính lương của {r.fullName} ({startDate} → {endDate})
                                  </div>
                                  {r.slots.length === 0 ? (
                                    <div className="text-xs text-slate-500">Không có tiết dạy nào được tính lương trong kỳ này.</div>
                                  ) : (
                                    <table className="w-full rounded-lg border border-slate-200 bg-white text-xs">
                                      <thead className="bg-slate-100 text-slate-600">
                                        <tr>
                                          <th className="px-3 py-2 font-semibold">Ngày</th>
                                          <th className="px-3 py-2 font-semibold">Trường</th>
                                          <th className="px-3 py-2 font-semibold">Lớp</th>
                                          <th className="px-3 py-2 font-semibold">Tiết / Môn</th>
                                          <th className="px-3 py-2 font-semibold">Hình thức</th>
                                          <th className="px-3 py-2 font-semibold">Giờ học</th>
                                          <th className="px-3 py-2 text-right font-semibold">Số giờ</th>
                                          <th className="px-3 py-2 text-right font-semibold">Thành tiền</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                          {r.slots.map((s) => (
                                            <tr key={`${s.id}-${s.isAssistant ? 'ta' : 'main'}`} className={s.isSubstitute ? 'bg-blue-50/40' : ''}>
                                              <td className="px-3 py-2 font-mono-num">{s.slotDate}</td>
                                              <td className="px-3 py-2">{s.schoolName}</td>
                                              <td className="px-3 py-2 font-semibold">{s.className}</td>
                                              <td className="px-3 py-2">
                                                {s.periodName} · {s.subject}
                                              </td>
                                              <td className="px-3 py-2">
                                                {s.isSubstitute ? (
                                                  <span className="inline-block rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-800">
                                                    Dạy thay{s.isAssistant ? ' TG' : ''}{s.replacedTeacherName ? ` cho ${s.replacedTeacherName}` : ''}
                                                  </span>
                                                ) : s.isAssistant ? (
                                                  <span className="inline-block rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-800">
                                                    Trợ giảng
                                                  </span>
                                                ) : (
                                                  <span className="text-slate-600">Dạy chính</span>
                                                )}
                                              </td>
                                              <td className="px-3 py-2 font-mono-num">
                                                {s.startTime} – {s.endTime}
                                              </td>
                                              <td className="px-3 py-2 text-right font-mono-num">{s.hours.toFixed(2)}</td>
                                              <td className="px-3 py-2 text-right font-mono-num font-semibold text-slate-900">
                                                {formatVnd(s.amount)}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    )}
                                  </div>

                                  {(r.absentSlots?.length ?? 0) > 0 && (
                                    <div>
                                      <div className="mb-2 text-xs font-semibold text-red-700">
                                        Các tiết báo nghỉ đột xuất — Không tính lương (0 đ)
                                      </div>
                                      <table className="w-full rounded-lg border border-red-200 bg-white text-xs">
                                        <thead className="bg-red-50 text-red-800">
                                          <tr>
                                            <th className="px-3 py-2 font-semibold">Ngày</th>
                                            <th className="px-3 py-2 font-semibold">Trường / Lớp</th>
                                            <th className="px-3 py-2 font-semibold">Giờ học</th>
                                            <th className="px-3 py-2 font-semibold">Lý do nghỉ</th>
                                            <th className="px-3 py-2 font-semibold">Người dạy thay</th>
                                            <th className="px-3 py-2 text-right font-semibold">Số giờ nghỉ</th>
                                            <th className="px-3 py-2 text-right font-semibold">Lương tiết này</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-red-100">
                                          {r.absentSlots!.map((a) => (
                                            <tr key={`${a.id}-${a.isAssistant ? 'ta' : 'main'}`}>
                                              <td className="px-3 py-2 font-mono-num">{a.slotDate}</td>
                                              <td className="px-3 py-2">
                                                {a.schoolName} / <strong>Lớp {a.className}</strong>
                                              </td>
                                              <td className="px-3 py-2 font-mono-num">
                                                {a.startTime} – {a.endTime}
                                              </td>
                                              <td className="px-3 py-2 text-slate-600">{a.absentReason || '—'}</td>
                                              <td className="px-3 py-2 font-medium text-blue-800">
                                                {a.substituteTeacherName || (a.isAssistant ? 'Chưa có TG thay' : 'Chưa có GV dạy thay')}
                                              </td>
                                            <td className="px-3 py-2 text-right font-mono-num text-slate-500">
                                              {a.hours.toFixed(2)}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono-num font-bold text-red-600">
                                              0 đ
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
