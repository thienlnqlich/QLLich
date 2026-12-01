import * as XLSX from 'xlsx';
import type { RateUnit, TeacherType } from '../types';

export interface ParsedTeacherExcelRow {
  fullName: string;
  teacherType: TeacherType;
  hourlyRate: number;
  rateUnit: RateUnit;
  nationality: string;
  passportNumber: string;
  visaNumber: string;
  visaExpiry: string | null;
  workPermitNumber: string;
  workPermitExpiry: string | null;
  phone: string;
  email: string;
  status: 'active' | 'inactive';
  notes: string;
  roleDetected: boolean;
  rateUnitDetected: boolean;
}

export interface ParsedSchoolExcelRow {
  name: string;
  code: string;
  address: string;
  phone: string;
  latitude: number | null;
  longitude: number | null;
  mapLink: string;
  notes: string;
}

function stripAccents(str: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9/+\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).trim();
}

function parseExcelDateIso(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(val).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const dmy = str.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    const yyyy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yyyy}-${mm}-${dd}`;
  }
  return null;
}

export function parseVndAmount(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  }
  let raw = String(val)
    .trim()
    .toLowerCase()
    .replace(/(vnd|vnđ|đ|dong|\/gio|\/tiet|gio|tiet)/g, '')
    .trim();
  if (!raw) return null;

  let multiplier = 1;
  if (/k$/.test(raw)) {
    multiplier = 1000;
    raw = raw.replace(/k$/, '').trim();
  } else if (/(tr|trieu)$/.test(raw)) {
    multiplier = 1_000_000;
    raw = raw.replace(/(tr|trieu)$/, '').trim();
  }

  raw = raw.replace(/\s+/g, '');
  // Handle thousand separators like 500.000 or 500,000 or 1.200.000
  if (/^\d{1,3}([.,]\d{3})+$/.test(raw)) {
    raw = raw.replace(/[.,]/g, '');
  } else if (/^\d+[.,]\d{1,2}$/.test(raw) && multiplier > 1) {
    raw = raw.replace(',', '.');
  } else {
    raw = raw.replace(/,/g, '');
  }

  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * multiplier);
}

function detectTeacherRoleFromText(raw: string): TeacherType | null {
  const norm = stripAccents(raw);
  if (!norm) return null;
  if (
    norm.includes('tro giang') ||
    norm === 'ta' ||
    norm === 'tg' ||
    norm.includes('assistant')
  ) {
    return 'assistant';
  }
  if (
    norm.includes('gvnn') ||
    norm.includes('gv chinh') ||
    norm.includes('giao vien') ||
    norm === 'gv' ||
    norm.includes('teacher') ||
    norm.includes('main')
  ) {
    return 'main';
  }
  return null;
}

function detectRateUnitFromText(raw: string): RateUnit | null {
  const norm = stripAccents(raw);
  if (!norm) return null;
  if (norm.includes('tiet') || norm.includes('period') || norm.includes('buoi') || norm.includes('slot')) {
    return 'period';
  }
  if (norm.includes('gio') || norm.includes('hour') || norm === 'h') {
    return 'hour';
  }
  return null;
}

function getFirstNonEmptyMatrix(wb: XLSX.WorkBook): unknown[][] {
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      raw: true,
    });
    if (matrix.some((row) => Array.isArray(row) && row.some((c) => cellToString(c) !== ''))) {
      return matrix;
    }
  }
  return [];
}

function isLikelySttValue(val: string): boolean {
  return /^\d{1,4}\.?$/.test(val.trim());
}

export function parseClipboardToMatrix(text: string, html?: string): unknown[][] {
  if (html && html.includes('<table')) {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');
      const table = doc.querySelector('table');
      if (table) {
        const rows: string[][] = [];
        table.querySelectorAll('tr').forEach((tr) => {
          const cells = Array.from(tr.querySelectorAll('th, td')).map((cell) =>
            (cell.textContent || '').replace(/\s+/g, ' ').trim()
          );
          if (cells.some((c) => c !== '')) {
            rows.push(cells);
          }
        });
        if (rows.length > 0) {
          return rows;
        }
      }
    } catch {
      // Fallback to plain text parsing below
    }
  }

  const lines = String(text || '')
    .split(/\r\n|\n|\r/)
    .map((line) => line.replace(/\u00A0/g, ' ').trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) return [];

  const hasTabs = lines.some((l) => l.includes('\t'));
  if (hasTabs) {
    return lines.map((l) => l.split('\t').map((c) => c.trim()));
  }

  const hasSemicolon = lines.some((l) => l.includes(';'));
  if (hasSemicolon) {
    return lines.map((l) => l.split(';').map((c) => c.trim()));
  }

  const hasPipe = lines.some((l) => l.includes('|'));
  if (hasPipe) {
    return lines.map((l) => l.split('|').map((c) => c.trim()));
  }

  // Split by comma only when it's not a thousand-separator inside a number like 500,000
  const hasSeparatorComma = lines.some((l) => /,(?!\d{3}(?:\b|[^\d]))/.test(l));
  if (hasSeparatorComma) {
    return lines.map((l) => l.split(/,(?!\d{3}(?:\b|[^\d]))/).map((c) => c.trim()));
  }

  // Space/multi-space separated "Name  500000" fallback if a single line has trailing amount
  return lines.map((l) => {
    const multiSpace = l.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
    if (multiSpace.length >= 2) return multiSpace;
    const trailingAmountMatch = l.match(/^(.+?)\s+(\d[\d.,]*\s*(?:k|tr|trieu|vnd|vnđ|đ)?)$/i);
    if (trailingAmountMatch) {
      return [trailingAmountMatch[1].trim(), trailingAmountMatch[2].trim()];
    }
    return [l];
  });
}

export function parseTeachersFromMatrix(
  matrix: unknown[][],
  defaults: { teacherType: TeacherType; rateUnit: RateUnit }
): {
  rows: ParsedTeacherExcelRow[];
  detectedSummary: string;
} {
  if (matrix.length === 0) {
    throw new Error('Dữ liệu trống, không tìm thấy dòng nào.');
  }

  interface ColMap {
    name: number;
    role: number;
    rateHour: number;
    ratePeriod: number;
    rateGeneric: number;
    rateUnit: number;
    nationality: number;
    phone: number;
    email: number;
    passport: number;
    visaNumber: number;
    visaExpiry: number;
    wpNumber: number;
    wpExpiry: number;
    status: number;
    notes: number;
  }

  const emptyCols = (): ColMap => ({
    name: -1,
    role: -1,
    rateHour: -1,
    ratePeriod: -1,
    rateGeneric: -1,
    rateUnit: -1,
    nationality: -1,
    phone: -1,
    email: -1,
    passport: -1,
    visaNumber: -1,
    visaExpiry: -1,
    wpNumber: -1,
    wpExpiry: -1,
    status: -1,
    notes: -1,
  });

  let headerRowIdx = -1;
  let cols = emptyCols();

  const scanLimit = Math.min(matrix.length, 15);
  for (let r = 0; r < scanLimit; r++) {
    const row = Array.isArray(matrix[r]) ? matrix[r] : [];
    const cand = emptyCols();
    let score = 0;

    for (let c = 0; c < row.length; c++) {
      const h = stripAccents(cellToString(row[c]));
      if (!h) continue;

      if (
        cand.name === -1 &&
        (h === 'ho ten' ||
          h === 'ho va ten' ||
          h === 'ten' ||
          h.includes('ho ten') ||
          h.includes('ho va ten') ||
          h.includes('ten giao vien') ||
          h.includes('ten tro giang') ||
          h.includes('ten gv') ||
          h.includes('ten ta') ||
          h === 'giao vien' ||
          h === 'tro giang' ||
          h === 'nhan su' ||
          h === 'full name' ||
          h === 'fullname' ||
          h === 'name' ||
          h === 'teacher' ||
          h === 'teacher name')
      ) {
        cand.name = c;
        score += 3;
        continue;
      }

      if (
        cand.role === -1 &&
        (h.includes('vai tro') ||
          h.includes('chuc vu') ||
          h.includes('loai nhan su') ||
          h === 'loai' ||
          h === 'role' ||
          h === 'type' ||
          h === 'position')
      ) {
        cand.role = c;
        score += 1;
        continue;
      }

      if (
        cand.rateUnit === -1 &&
        (h === 'don vi' || h === 'don vi tinh' || h === 'hinh thuc' || h === 'tinh theo' || h === 'unit' || h === 'rate unit')
      ) {
        cand.rateUnit = c;
        score += 1;
        continue;
      }

      if (
        cand.ratePeriod === -1 &&
        (h.includes('tiet') || h.includes('period') || h.includes('buoi')) &&
        (h.includes('tien') || h.includes('gia') || h.includes('luong') || h.includes('muc') || h.includes('rate') || h.includes('1 '))
      ) {
        cand.ratePeriod = c;
        score += 2;
        continue;
      }

      if (
        cand.rateHour === -1 &&
        (h.includes('gio') || h.includes('hour')) &&
        (h.includes('tien') || h.includes('gia') || h.includes('luong') || h.includes('muc') || h.includes('rate') || h.includes('1 '))
      ) {
        cand.rateHour = c;
        score += 2;
        continue;
      }

      if (
        cand.rateGeneric === -1 &&
        (h.includes('don gia') ||
          h.includes('so tien') ||
          h.includes('muc luong') ||
          h === 'tien' ||
          h === 'luong' ||
          h === 'gia' ||
          h === 'rate' ||
          h === 'salary' ||
          h === 'pay')
      ) {
        cand.rateGeneric = c;
        score += 2;
        continue;
      }

      if (cand.nationality === -1 && (h.includes('quoc tich') || h.includes('nationality') || h === 'country')) {
        cand.nationality = c;
        continue;
      }
      if (cand.phone === -1 && (h === 'sdt' || h.includes('dien thoai') || h.includes('phone') || h === 'mobile' || h === 'tel')) {
        cand.phone = c;
        continue;
      }
      if (cand.email === -1 && (h.includes('email') || h === 'mail')) {
        cand.email = c;
        continue;
      }
      if (cand.passport === -1 && (h.includes('ho chieu') || h.includes('passport'))) {
        cand.passport = c;
        continue;
      }
      if (cand.visaExpiry === -1 && h.includes('visa') && (h.includes('han') || h.includes('ngay') || h.includes('expiry'))) {
        cand.visaExpiry = c;
        continue;
      }
      if (cand.visaNumber === -1 && h.includes('visa')) {
        cand.visaNumber = c;
        continue;
      }
      if (
        cand.wpExpiry === -1 &&
        (h.includes('gpld') || h.includes('giay phep') || h.includes('work permit')) &&
        (h.includes('han') || h.includes('ngay') || h.includes('expiry'))
      ) {
        cand.wpExpiry = c;
        continue;
      }
      if (cand.wpNumber === -1 && (h.includes('gpld') || h.includes('giay phep') || h.includes('work permit'))) {
        cand.wpNumber = c;
        continue;
      }
      if (cand.status === -1 && (h.includes('trang thai') || h === 'status')) {
        cand.status = c;
        continue;
      }
      if (cand.notes === -1 && (h.includes('ghi chu') || h === 'note' || h === 'notes')) {
        cand.notes = c;
      }
    }

    if (cand.name !== -1 && (score >= 3 || cand.rateHour !== -1 || cand.ratePeriod !== -1 || cand.rateGeneric !== -1)) {
      headerRowIdx = r;
      cols = cand;
      break;
    }
  }

  const parsedRows: ParsedTeacherExcelRow[] = [];

  if (headerRowIdx !== -1) {
    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const row = Array.isArray(matrix[r]) ? matrix[r] : [];
      const fullName = cellToString(row[cols.name]).replace(/\s+/g, ' ');
      if (!fullName || isLikelySttValue(fullName)) continue;

      const roleRaw = cols.role !== -1 ? cellToString(row[cols.role]) : '';
      const detectedRole = detectTeacherRoleFromText(roleRaw);
      const teacherType = detectedRole ?? defaults.teacherType;

      const hourAmt = cols.rateHour !== -1 ? parseVndAmount(row[cols.rateHour]) : null;
      const periodAmt = cols.ratePeriod !== -1 ? parseVndAmount(row[cols.ratePeriod]) : null;
      const genericAmt = cols.rateGeneric !== -1 ? parseVndAmount(row[cols.rateGeneric]) : null;
      const unitCellText = cols.rateUnit !== -1 ? cellToString(row[cols.rateUnit]) : '';
      const unitFromCell = detectRateUnitFromText(unitCellText);

      let hourlyRate = 0;
      let rateUnit: RateUnit = defaults.rateUnit;
      let rateUnitDetected = false;

      if (periodAmt !== null && periodAmt > 0 && (hourAmt === null || hourAmt === 0)) {
        hourlyRate = periodAmt;
        rateUnit = 'period';
        rateUnitDetected = true;
      } else if (hourAmt !== null && hourAmt > 0 && (periodAmt === null || periodAmt === 0)) {
        hourlyRate = hourAmt;
        rateUnit = 'hour';
        rateUnitDetected = true;
      } else if (periodAmt !== null && periodAmt >= 0 && cols.rateHour === -1) {
        hourlyRate = periodAmt;
        rateUnit = 'period';
        rateUnitDetected = true;
      } else if (hourAmt !== null && hourAmt >= 0 && cols.ratePeriod === -1) {
        hourlyRate = hourAmt;
        rateUnit = 'hour';
        rateUnitDetected = true;
      } else if (genericAmt !== null) {
        hourlyRate = genericAmt;
        if (unitFromCell) {
          rateUnit = unitFromCell;
          rateUnitDetected = true;
        }
      } else if (hourAmt !== null) {
        hourlyRate = hourAmt;
        rateUnit = 'hour';
        rateUnitDetected = true;
      } else if (periodAmt !== null) {
        hourlyRate = periodAmt;
        rateUnit = 'period';
        rateUnitDetected = true;
      }

      const statusText = cols.status !== -1 ? stripAccents(cellToString(row[cols.status])) : '';
      const status: 'active' | 'inactive' =
        statusText.includes('ngung') || statusText.includes('inactive') || statusText === '0'
          ? 'inactive'
          : 'active';

      parsedRows.push({
        fullName,
        teacherType,
        hourlyRate,
        rateUnit,
        nationality: cols.nationality !== -1 ? cellToString(row[cols.nationality]) : '',
        passportNumber: cols.passport !== -1 ? cellToString(row[cols.passport]) : '',
        visaNumber: cols.visaNumber !== -1 ? cellToString(row[cols.visaNumber]) : '',
        visaExpiry: cols.visaExpiry !== -1 ? parseExcelDateIso(row[cols.visaExpiry]) : null,
        workPermitNumber: cols.wpNumber !== -1 ? cellToString(row[cols.wpNumber]) : '',
        workPermitExpiry: cols.wpExpiry !== -1 ? parseExcelDateIso(row[cols.wpExpiry]) : null,
        phone: cols.phone !== -1 ? cellToString(row[cols.phone]) : '',
        email: cols.email !== -1 ? cellToString(row[cols.email]) : '',
        status,
        notes: cols.notes !== -1 ? cellToString(row[cols.notes]) : '',
        roleDetected: detectedRole !== null,
        rateUnitDetected,
      });
    }
  } else {
    // Headerless fallback: handle [STT?, Họ tên, Số tiền]
    for (let r = 0; r < matrix.length; r++) {
      const row = Array.isArray(matrix[r]) ? matrix[r] : [];
      const nonEmpty = row.map((cell, idx) => ({ idx, text: cellToString(cell) })).filter((x) => x.text !== '');
      if (nonEmpty.length === 0) continue;

      let startPos = 0;
      if (isLikelySttValue(nonEmpty[0].text) && nonEmpty.length >= 2) {
        startPos = 1;
      }
      const nameCandidate = nonEmpty[startPos]?.text.replace(/\s+/g, ' ') || '';
      if (!nameCandidate || isLikelySttValue(nameCandidate)) continue;

      let rateVal = 0;
      let roleVal: TeacherType | null = null;
      let unitVal: RateUnit | null = null;
      for (let k = startPos + 1; k < nonEmpty.length; k++) {
        const txt = nonEmpty[k].text;
        const amt = parseVndAmount(txt);
        if (amt !== null && rateVal === 0) {
          rateVal = amt;
          const u = detectRateUnitFromText(txt);
          if (u) unitVal = u;
          continue;
        }
        const maybeRole = detectTeacherRoleFromText(txt);
        if (maybeRole && !roleVal) roleVal = maybeRole;
        const maybeUnit = detectRateUnitFromText(txt);
        if (maybeUnit && !unitVal) unitVal = maybeUnit;
      }

      parsedRows.push({
        fullName: nameCandidate,
        teacherType: roleVal ?? defaults.teacherType,
        hourlyRate: rateVal,
        rateUnit: unitVal ?? defaults.rateUnit,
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
        roleDetected: roleVal !== null,
        rateUnitDetected: unitVal !== null,
      });
    }
  }

  if (parsedRows.length === 0) {
    throw new Error('Không đọc được danh sách giáo viên / trợ giảng từ file Excel. Cần có ít nhất cột Họ tên và Số tiền.');
  }

  const summaryParts = ['Họ tên'];
  if (cols.rateHour !== -1) summaryParts.push('Tiền 1 giờ');
  if (cols.ratePeriod !== -1) summaryParts.push('Tiền 1 tiết');
  if (cols.rateGeneric !== -1) summaryParts.push('Đơn giá');
  if (cols.role !== -1) summaryParts.push('Vai trò');

  return {
    rows: parsedRows,
    detectedSummary:
      headerRowIdx !== -1
        ? `Nhận diện cột: ${summaryParts.join(' · ')}`
        : 'Đọc tự động không tiêu đề (Họ tên & Số tiền)',
  };
}

export async function parseTeachersFromExcel(
  file: File,
  defaults: { teacherType: TeacherType; rateUnit: RateUnit }
): Promise<{
  rows: ParsedTeacherExcelRow[];
  detectedSummary: string;
}> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  const matrix = getFirstNonEmptyMatrix(wb);
  if (matrix.length === 0) {
    throw new Error('File Excel không có dữ liệu.');
  }
  return parseTeachersFromMatrix(matrix, defaults);
}

export function parseTeachersFromClipboard(
  text: string,
  defaults: { teacherType: TeacherType; rateUnit: RateUnit },
  html?: string
): {
  rows: ParsedTeacherExcelRow[];
  detectedSummary: string;
} {
  const matrix = parseClipboardToMatrix(text, html);
  if (matrix.length === 0) {
    throw new Error('Nội dung vừa dán không có dữ liệu.');
  }
  return parseTeachersFromMatrix(matrix, defaults);
}

export function parseSchoolsFromMatrix(matrix: unknown[][]): {
  rows: ParsedSchoolExcelRow[];
  detectedSummary: string;
} {
  if (matrix.length === 0) {
    throw new Error('Dữ liệu trống, không tìm thấy tên trường nào.');
  }

  interface SchoolColMap {
    name: number;
    code: number;
    address: number;
    phone: number;
    latitude: number;
    longitude: number;
    mapLink: number;
    notes: number;
  }

  const emptyCols = (): SchoolColMap => ({
    name: -1,
    code: -1,
    address: -1,
    phone: -1,
    latitude: -1,
    longitude: -1,
    mapLink: -1,
    notes: -1,
  });

  let headerRowIdx = -1;
  let cols = emptyCols();

  const scanLimit = Math.min(matrix.length, 15);
  for (let r = 0; r < scanLimit; r++) {
    const row = Array.isArray(matrix[r]) ? matrix[r] : [];
    const cand = emptyCols();

    for (let c = 0; c < row.length; c++) {
      const h = stripAccents(cellToString(row[c]));
      if (!h) continue;

      if (
        cand.name === -1 &&
        (h === 'ten truong' ||
          h === 'truong' ||
          h === 'truong hoc' ||
          h === 'don vi' ||
          h === 'school' ||
          h === 'school name' ||
          h === 'name' ||
          h === 'ten' ||
          h.includes('ten truong'))
      ) {
        cand.name = c;
        continue;
      }
      if (cand.code === -1 && (h.includes('ma truong') || h === 'ma' || h === 'code' || h === 'school code')) {
        cand.code = c;
        continue;
      }
      if (cand.address === -1 && (h.includes('dia chi') || h.includes('address'))) {
        cand.address = c;
        continue;
      }
      if (cand.phone === -1 && (h === 'sdt' || h.includes('dien thoai') || h.includes('phone') || h === 'hotline' || h === 'tel')) {
        cand.phone = c;
        continue;
      }
      if (cand.latitude === -1 && (h.includes('vi do') || h === 'lat' || h === 'latitude')) {
        cand.latitude = c;
        continue;
      }
      if (cand.longitude === -1 && (h.includes('kinh do') || h === 'lng' || h === 'lon' || h === 'longitude')) {
        cand.longitude = c;
        continue;
      }
      if (cand.mapLink === -1 && (h.includes('map') || h.includes('ban do') || h.includes('link'))) {
        cand.mapLink = c;
        continue;
      }
      if (cand.notes === -1 && (h.includes('ghi chu') || h === 'note' || h === 'notes')) {
        cand.notes = c;
      }
    }

    if (cand.name !== -1) {
      headerRowIdx = r;
      cols = cand;
      break;
    }
  }

  const parsedRows: ParsedSchoolExcelRow[] = [];

  if (headerRowIdx !== -1) {
    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const row = Array.isArray(matrix[r]) ? matrix[r] : [];
      const name = cellToString(row[cols.name]).replace(/\s+/g, ' ');
      if (!name || isLikelySttValue(name)) continue;

      const latRaw = cols.latitude !== -1 ? cellToString(row[cols.latitude]) : '';
      const lngRaw = cols.longitude !== -1 ? cellToString(row[cols.longitude]) : '';
      const latNum = latRaw ? Number(latRaw) : NaN;
      const lngNum = lngRaw ? Number(lngRaw) : NaN;

      parsedRows.push({
        name,
        code: cols.code !== -1 ? cellToString(row[cols.code]) : '',
        address: cols.address !== -1 ? cellToString(row[cols.address]) : '',
        phone: cols.phone !== -1 ? cellToString(row[cols.phone]) : '',
        latitude: Number.isFinite(latNum) ? latNum : null,
        longitude: Number.isFinite(lngNum) ? lngNum : null,
        mapLink: cols.mapLink !== -1 ? cellToString(row[cols.mapLink]) : '',
        notes: cols.notes !== -1 ? cellToString(row[cols.notes]) : '',
      });
    }
  } else {
    // Headerless fallback: handle [STT?, Tên trường]
    for (let r = 0; r < matrix.length; r++) {
      const row = Array.isArray(matrix[r]) ? matrix[r] : [];
      const nonEmpty = row.map((cell) => cellToString(cell)).filter((t) => t !== '');
      if (nonEmpty.length === 0) continue;
      const startPos = isLikelySttValue(nonEmpty[0]) && nonEmpty.length >= 2 ? 1 : 0;
      const name = nonEmpty[startPos].replace(/\s+/g, ' ');
      if (!name || isLikelySttValue(name)) continue;
      parsedRows.push({
        name,
        code: '',
        address: '',
        phone: '',
        latitude: null,
        longitude: null,
        mapLink: '',
        notes: '',
      });
    }
  }

  if (parsedRows.length === 0) {
    throw new Error('Không đọc được tên trường nào từ file Excel.');
  }

  const summaryParts = ['Tên trường'];
  if (cols.code !== -1) summaryParts.push('Mã trường');
  if (cols.address !== -1) summaryParts.push('Địa chỉ');
  if (cols.phone !== -1) summaryParts.push('SĐT');

  return {
    rows: parsedRows,
    detectedSummary:
      headerRowIdx !== -1
        ? `Nhận diện cột: ${summaryParts.join(' · ')}`
        : 'Đọc tự động danh sách Tên trường',
  };
}

export async function parseSchoolsFromExcel(file: File): Promise<{
  rows: ParsedSchoolExcelRow[];
  detectedSummary: string;
}> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  const matrix = getFirstNonEmptyMatrix(wb);
  if (matrix.length === 0) {
    throw new Error('File Excel không có dữ liệu.');
  }
  return parseSchoolsFromMatrix(matrix);
}

export function parseSchoolsFromClipboard(
  text: string,
  html?: string
): {
  rows: ParsedSchoolExcelRow[];
  detectedSummary: string;
} {
  const matrix = parseClipboardToMatrix(text, html);
  if (matrix.length === 0) {
    throw new Error('Nội dung vừa dán không có dữ liệu.');
  }
  return parseSchoolsFromMatrix(matrix);
}

export function downloadTeacherExcelTemplate() {
  const wb = XLSX.utils.book_new();
  const data = [
    [
      'Họ và tên',
      'Vai trò (GV/TA)',
      'Số tiền 1 giờ (VNĐ)',
      'Số tiền 1 tiết (VNĐ)',
      'Quốc tịch',
      'Số điện thoại',
      'Email',
      'Ghi chú',
    ],
    ['John Michael Smith', 'GV chính', 500000, '', '', '', '', ''],
    ['Nguyễn Minh Anh', 'Trợ giảng', '', 120000, '', '', '', ''],
  ];
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = [
    { wch: 24 },
    { wch: 16 },
    { wch: 22 },
    { wch: 22 },
    { wch: 16 },
    { wch: 16 },
    { wch: 24 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'GiaoVien_TroGiang');
  XLSX.writeFile(wb, 'mau-nhap-giao-vien-tro-giang.xlsx');
}

export function downloadSchoolExcelTemplate() {
  const wb = XLSX.utils.book_new();
  const data = [
    ['Tên trường', 'Mã trường', 'Địa chỉ', 'Số điện thoại', 'Ghi chú'],
    ['Trường Tiểu học Lê Văn Tám', '', '', '', ''],
    ['Trường THCS Nguyễn Du', '', '', '', ''],
  ];
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = [{ wch: 36 }, { wch: 16 }, { wch: 34 }, { wch: 16 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, ws, 'DanhSachTruong');
  XLSX.writeFile(wb, 'mau-nhap-truong-hoc.xlsx');
}
