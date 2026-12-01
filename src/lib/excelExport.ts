import ExcelJS from 'exceljs';
import type { School, TimetableSlot } from '../types';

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

function sanitizeSheetName(raw: string, usedNames: Set<string>): string {
  const cleaned = String(raw || 'Truong')
    .replace(/[*?:\\/[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let base = (cleaned || 'Truong').slice(0, 31);
  if (!usedNames.has(base.toLowerCase())) {
    usedNames.add(base.toLowerCase());
    return base;
  }
  let idx = 2;
  while (idx < 100) {
    const suffix = ` (${idx})`;
    const candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    if (!usedNames.has(candidate.toLowerCase())) {
      usedNames.add(candidate.toLowerCase());
      return candidate;
    }
    idx += 1;
  }
  return `Sheet_${Date.now().toString().slice(-6)}`;
}

function slugifyFilename(raw: string): string {
  return String(raw || 'truong')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 48);
}

const HEADERS = [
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

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF334155' } },
  left: { style: 'thin', color: { argb: 'FF334155' } },
  bottom: { style: 'thin', color: { argb: 'FF334155' } },
  right: { style: 'thin', color: { argb: 'FF334155' } },
};

function populateScheduleSheet(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  rows: TimetableSlot[]
) {
  const ws = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  const headerRow = ws.addRow(HEADERS);
  headerRow.height = 24;
  headerRow.eachCell((cell, colNumber) => {
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: [1, 2, 4, 5, 6, 7, 14].includes(colNumber) ? 'center' : 'left',
      wrapText: false,
    };
    cell.border = THIN_BORDER;

    // Match sample Excel colors: peach on Hủy Lịch / Ghi Chú, soft yellow on substitute columns
    if (colNumber === 14 || colNumber === 15) {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFFCE4D6' },
      };
    } else if (colNumber === 10 || colNumber === 12) {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFFFF2CC' },
      };
    } else {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF1F5F9' },
      };
    }
  });

  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: HEADERS.length },
  };

  const maxLens = HEADERS.map((h) => h.length + 2);

  for (const s of rows) {
    const isCancelled = Number(s.is_cancelled || 0) === 1;
    const isMainAbs = Number(s.is_teacher_absent || 0) === 1;
    const isAsstAbs = Number(s.is_assistant_absent || 0) === 1;
    const reqAsst = Number(s.requires_assistant ?? 1) === 1;
    const isMorning = Number((s.start_time || '08:00').split(':')[0]) < 12;

    const teacherDisplay = s.teacher_name
      ? isMainAbs
        ? `${s.teacher_name} (Nghỉ)`
        : s.teacher_name
      : '';

    const subTeacherDisplay = isMainAbs ? s.substitute_teacher_name || '' : '';

    const asstDisplay = !reqAsst
      ? 'Chỉ 1 GV chính'
      : s.assistant_name
        ? isAsstAbs
          ? `${s.assistant_name} (Nghỉ)`
          : s.assistant_name
        : '';

    const subAsstDisplay = reqAsst && isAsstAbs ? s.substitute_assistant_name || '' : '';
    const cancelDisplay = isCancelled ? s.cancel_reason || 'Hủy lịch' : '';

    const values = [
      formatDateVi(s.slot_date),
      DOW_SHORT[s.day_of_week] || '',
      s.school_name || '',
      s.start_time || '',
      s.end_time || '',
      formatDurationHms(s.start_time, s.end_time),
      s.class_name || '',
      s.subject || '',
      teacherDisplay,
      subTeacherDisplay,
      asstDisplay,
      subAsstDisplay,
      s.school_address || '',
      cancelDisplay,
      s.notes || '',
    ];

    values.forEach((v, idx) => {
      const len = String(v).length;
      if (len > maxLens[idx]) maxLens[idx] = len;
    });

    const row = ws.addRow(values);
    row.height = 20;

    row.eachCell((cell, colNumber) => {
      const centerCols = [1, 2, 4, 5, 6, 7, 14];
      cell.alignment = {
        vertical: 'middle',
        horizontal: centerCols.includes(colNumber) ? 'center' : 'left',
      };
      cell.border = THIN_BORDER;

      const isMorningBold = (colNumber === 2 || colNumber === 4) && isMorning;
      const isMainAbsentCell = colNumber === 9 && isMainAbs;
      const isAsstAbsentCell = colNumber === 11 && reqAsst && isAsstAbs;
      const isMainSubCell = colNumber === 10 && Boolean(subTeacherDisplay);
      const isAsstSubCell = colNumber === 12 && Boolean(subAsstDisplay);

      if (isCancelled) {
        cell.font = {
          name: 'Arial',
          size: 10,
          strike: colNumber !== 14 && colNumber !== 15,
          bold: colNumber === 14,
          color: { argb: colNumber === 14 ? 'FF9F1239' : 'FF64748B' },
        };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFFFE4E6' },
        };
      } else if (isMainAbsentCell || isAsstAbsentCell) {
        cell.font = {
          name: 'Arial',
          size: 10,
          strike: true,
          color: { argb: 'FFDC2626' },
        };
      } else if (isMainSubCell || isAsstSubCell) {
        cell.font = {
          name: 'Arial',
          size: 10,
          bold: true,
          color: { argb: 'FF1D4ED8' },
        };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFFEF9C3' },
        };
      } else {
        cell.font = {
          name: 'Arial',
          size: 10,
          bold: isMorningBold,
          color: { argb: colNumber === 11 && !reqAsst ? 'FF64748B' : 'FF0F172A' },
        };
      }
    });
  }

  // Set column widths neatly
  const minWidths = [13, 7, 24, 13, 13, 12, 10, 26, 28, 22, 24, 22, 34, 13, 22];
  const maxWidths = [14, 9, 40, 14, 14, 14, 14, 42, 38, 32, 34, 32, 48, 22, 36];
  ws.columns = maxLens.map((len, i) => ({
    width: Math.min(maxWidths[i] || 36, Math.max(minWidths[i] || 12, len + 3)),
  }));
}

export async function exportDetailedScheduleExcel(options: {
  slots: TimetableSlot[];
  schools: School[];
  schoolFilter: string;
  startDate: string;
  endDate: string;
}): Promise<string> {
  const { slots, schools, schoolFilter, startDate, endDate } = options;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'EduHR Payroll';
  workbook.created = new Date();

  const usedSheetNames = new Set<string>();
  let downloadName = `Lich-chi-tiet_${startDate}_den_${endDate}.xlsx`;

  if (schoolFilter !== 'all' && Number(schoolFilter) > 0) {
    const schoolObj = schools.find((s) => String(s.id) === schoolFilter);
    const schoolTitle = schoolObj?.name || slots[0]?.school_name || `Truong-${schoolFilter}`;
    const sheetName = sanitizeSheetName(schoolTitle, usedSheetNames);
    populateScheduleSheet(workbook, sheetName, slots);
    downloadName = `Lich-chi-tiet_${slugifyFilename(schoolTitle)}_${startDate}_den_${endDate}.xlsx`;
  } else {
    // Summary sheet + 1 individual sheet per school
    const summaryName = sanitizeSheetName('Tất cả trường', usedSheetNames);
    populateScheduleSheet(workbook, summaryName, slots);

    const slotsBySchool = new Map<number, { name: string; items: TimetableSlot[] }>();
    for (const slot of slots) {
      const entry = slotsBySchool.get(slot.school_id) || {
        name: slot.school_name || `Trường ${slot.school_id}`,
        items: [],
      };
      entry.items.push(slot);
      slotsBySchool.set(slot.school_id, entry);
    }

    for (const [, group] of slotsBySchool) {
      const sName = sanitizeSheetName(group.name, usedSheetNames);
      populateScheduleSheet(workbook, sName, group.items);
    }
    downloadName = `Lich-chi-tiet-cac-truong_${startDate}_den_${endDate}.xlsx`;
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = downloadName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  return downloadName;
}
