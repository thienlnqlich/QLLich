import type { ParsedPdfResult } from '../types';
import { addDaysIso, getMondayOfWeek } from './api';

export const MORNING_PERIOD_TIMES: Record<number, { start: string; end: string }> = {
  1: { start: '07:15', end: '08:00' },
  2: { start: '08:05', end: '08:50' },
  3: { start: '09:05', end: '09:50' },
  4: { start: '09:55', end: '10:40' },
  5: { start: '10:45', end: '11:30' },
};

export const AFTERNOON_PERIOD_TIMES: Record<number, { start: string; end: string }> = {
  1: { start: '13:30', end: '14:15' },
  2: { start: '14:20', end: '15:05' },
  3: { start: '15:20', end: '16:05' },
  4: { start: '16:10', end: '16:55' },
  5: { start: '17:00', end: '17:45' },
};

export function normalizeViSearch(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export const TARGET_TIMETABLE_SUBJECT_LABELS = [
  'IC3',
  'Tin học quốc tế',
  'Tin QT',
  'THQT',
  'TABN',
  'Tiếng Anh Bản Ngữ',
] as const;

export function isTargetTimetableSubject(subject: string): boolean {
  const norm = normalizeViSearch(subject)
    .replace(/[-–—_/.,:;()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return false;

  if (/\bic3\b/i.test(norm) || norm.includes('ic3')) return true;
  if (norm.includes('tin hoc quoc te')) return true;
  if (/\btin\s*(?:hoc\s*)?qt\b/i.test(norm) || /\btinqt\b/i.test(norm)) return true;
  if (/\bthqt\b/i.test(norm)) return true;
  if (/\btabn\b/i.test(norm)) return true;
  if (norm.includes('tieng anh ban ngu')) return true;
  return false;
}

export function extractTargetSubjectKeyword(text: string): string {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const norm = normalizeViSearch(raw)
    .replace(/[-–—_/.,:;()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/\bic3\b/i.test(norm) || norm.includes('ic3')) {
    const m = raw.match(/\bIC3(?:\s*Spark)?\b/i);
    return m ? m[0].trim() : 'IC3';
  }
  if (norm.includes('tin hoc quoc te')) return 'Tin học quốc tế';
  if (/\btin\s*(?:hoc\s*)?qt\b/i.test(norm) || /\btinqt\b/i.test(norm)) {
    const m = raw.match(/Tin\s*(?:học\s*)?QT/i);
    return m ? m[0].replace(/\s+/g, ' ').trim() : 'Tin QT';
  }
  if (/\bthqt\b/i.test(norm)) return 'THQT';
  if (/\btabn\b/i.test(norm)) return 'TABN';
  if (norm.includes('tieng anh ban ngu')) return 'Tiếng Anh Bản Ngữ';
  return '';
}

export function inferGradeLevel(className: string): string {
  const m = className.trim().match(/^(\d{1,2})\b|^(\d{1,2})[A-Za-zÀ-ỹ/_+. -]/);
  const num = m ? Number(m[1] || m[2]) : NaN;
  if (!Number.isNaN(num) && num >= 1 && num <= 12) {
    return `Khối ${num}`;
  }
  return '';
}

export function parseWeekdayHeader(text: string): number | null {
  const norm = normalizeViSearch(text);
  if (!norm) return null;
  // Allow optional trailing date/parenthetical e.g. "Thu 2 (30/11)", "Thu Hai - 30/11/2026", "T2"
  const head = norm
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/g, ' ')
    .replace(/[-–|:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!head) return null;

  if (/^(thu\s*(2|hai)|t\s*\.?\s*2|mon(day)?)$/.test(head)) return 1;
  if (/^(thu\s*(3|ba)|t\s*\.?\s*3|tue(sday)?)$/.test(head)) return 2;
  if (/^(thu\s*(4|tu)|t\s*\.?\s*4|wed(nesday)?)$/.test(head)) return 3;
  if (/^(thu\s*(5|nam)|t\s*\.?\s*5|thu(rsday)?)$/.test(head)) return 4;
  if (/^(thu\s*(6|sau)|t\s*\.?\s*6|fri(day)?)$/.test(head)) return 5;
  if (/^(thu\s*(7|bay)|t\s*\.?\s*7|sat(urday)?)$/.test(head)) return 6;
  if (/^(chu\s*nhat|cn|sun(day)?)$/.test(head)) return 7;
  return null;
}

export function parseSessionLabel(text: string): 'morning' | 'afternoon' | null {
  const norm = normalizeViSearch(text)
    .replace(/[().:_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return null;
  if (/^(?:buoi\s*)?(?:sang(?:\s*s)?|s|am|morning)$/.test(norm)) return 'morning';
  if (/^(?:buoi\s*)?(?:chieu(?:\s*c)?|c|pm|afternoon)$/.test(norm)) return 'afternoon';
  return null;
}

export function isNonTeachingCell(text: string): boolean {
  const norm = normalizeViSearch(text);
  if (!norm) return true;
  if (/^[-–—_.•*]+$/.test(norm)) return true;
  if (
    /^(hop|hop\s+chuyen\s+mon|hop\s+to|chao\s+co|nghi|nghi\s+le|sinh\s+hoat|shl|trong|x)$/.test(
      norm
    )
  ) {
    return true;
  }
  return false;
}

function toVietnameseTitleCase(str: string): string {
  const trimmed = str.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  const hasLower = /[a-zà-ỹ]/.test(trimmed);
  if (hasLower) return trimmed;
  return trimmed
    .toLocaleLowerCase('vi')
    .split(' ')
    .map((w) => (w ? w.charAt(0).toLocaleUpperCase('vi') + w.slice(1) : ''))
    .join(' ');
}

/**
 * Parses left-column GV / Subject block header, e.g.:
 * - "THẦY HÒA (Mĩ thuật)" -> { teacherName: "Thầy Hòa", subject: "Mĩ thuật" }
 * - "CÔ THỦY (TH-CN)"    -> { teacherName: "Cô Thủy", subject: "TH-CN" }
 * - "Toán - Khoa"         -> { teacherName: "", subject: "Toán - Khoa" }
 * - "IC3", "KNS", "TABN"  -> { teacherName: "", subject: "IC3" }
 */
export function parseSubjectTeacherBlockLabel(raw: string): {
  teacherName: string;
  subject: string;
} {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return { teacherName: '', subject: '' };

  // Pattern 1: "THẦY HÒA (Mĩ thuật)" / "CÔ THỦY (TH-CN)" / "Mr. John (IC3)"
  const teacherWithParenSubject = text.match(
    /^((?:thầy|thay|cô|co|mr\.?|ms\.?|mrs\.?|miss|gv|giáo viên)\s+.+?)\s*\(([^)]+)\)\s*$/i
  );
  if (teacherWithParenSubject) {
    return {
      teacherName: toVietnameseTitleCase(teacherWithParenSubject[1]),
      subject: teacherWithParenSubject[2].trim(),
    };
  }

  // Pattern 2: "Mĩ thuật (Thầy Hòa)" / "GDTC (Thầy Vân)"
  const subjectWithParenTeacher = text.match(
    /^([^(]+?)\s*\(((?:thầy|thay|cô|co|mr\.?|ms\.?|mrs\.?|miss|gv)\s+[^)]+)\)\s*$/i
  );
  if (subjectWithParenTeacher) {
    return {
      teacherName: toVietnameseTitleCase(subjectWithParenTeacher[2]),
      subject: subjectWithParenTeacher[1].trim(),
    };
  }

  // Pattern 2b: "IC3 - Cô Lan" / "TABN - Mr. John"
  const subjectDashTeacher = text.match(
    /^(.+?)\s*[-–]\s*((?:thầy|thay|cô|co|mr\.?|ms\.?|mrs\.?|miss|gv|giáo viên)\s+.+)$/i
  );
  if (subjectDashTeacher) {
    return {
      teacherName: toVietnameseTitleCase(subjectDashTeacher[2]),
      subject: subjectDashTeacher[1].trim(),
    };
  }

  // Pattern 3: Teacher name only: "THẦY HÒA", "Ms. Sarah"
  const teacherOnly = text.match(
    /^(?:thầy|thay|cô|co|mr\.?|ms\.?|mrs\.?|miss)\s+.+$/i
  );
  if (teacherOnly) {
    return {
      teacherName: toVietnameseTitleCase(text),
      subject: 'English',
    };
  }

  // Pattern 4: Subject only: "Toán - Khoa", "KNS", "IC3", "TABN", "STEM"
  return {
    teacherName: '',
    subject: text,
  };
}

export function extractTimeRange(text: string): {
  cleanedText: string;
  startTime?: string;
  endTime?: string;
} {
  const timeMatch = text.match(/(\d{1,2}[:hH.]\d{2})\s*[-–~]\s*(\d{1,2}[:hH.]\d{2})/);
  if (!timeMatch) return { cleanedText: text };
  const normT = (t: string) => {
    const m = t.match(/(\d{1,2})[:hH.](\d{2})/);
    if (!m) return '';
    const hh = Math.min(23, Math.max(0, Number(m[1])));
    const mm = Math.min(59, Math.max(0, Number(m[2])));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  };
  return {
    cleanedText: text.replace(timeMatch[0], '').replace(/\s+/g, ' ').trim(),
    startTime: normT(timeMatch[1]),
    endTime: normT(timeMatch[2]),
  };
}

export function normalizeCombinedClassName(raw: string): string {
  return raw
    .replace(/\s*\+\s*/g, '+')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses a cell inside a single-subject weekly grid (e.g. "6/9 - IC3", "8/10 English").
 */
export function parseSingleGridCellContent(rawText: string): {
  className: string;
  subject: string;
  startTime?: string;
  endTime?: string;
  room?: string;
} | null {
  const cleanedRaw = rawText.replace(/\s+/g, ' ').trim();
  if (!cleanedRaw || isNonTeachingCell(cleanedRaw)) return null;

  if (/^(thứ\s*[2-7]|chủ\s*nhật|buổi\s*(sáng|chiều)|sáng|chiều|tiết\s*\d+|\d{1,2})$/i.test(cleanedRaw)) {
    return null;
  }

  const timeExtracted = extractTimeRange(cleanedRaw);
  let text = timeExtracted.cleanedText;
  if (!text || isNonTeachingCell(text)) return null;

  let room = '';
  const explicitRoomMatch = text.match(/\((?:Phòng|P\.?)\s*([^)]+)\)|\b(?:Phòng|P\.?)\s*([A-Za-z0-9.-]+)/i);
  if (explicitRoomMatch) {
    room = (explicitRoomMatch[1] || explicitRoomMatch[2] || '').trim();
  }

  text = text.replace(/^lớp\s+(?=\d)/i, '').trim();

  // Handle "6A1 (IC3)" or "1.9 (Mĩ thuật)" where parenthetical is subject rather than room
  const parenSubjectMatch = text.match(
    /^([0-9]{1,2}(?:[./][0-9A-Za-zÀ-ỹ]+|[A-Za-zÀ-ỹ][0-9A-Za-zÀ-ỹ]*)(?:\s*[+/]\s*[0-9]{1,2}[A-Za-zÀ-ỹ0-9./]*)?)\s*\(([^)]+)\)\s*$/
  );
  if (parenSubjectMatch) {
    const inner = parenSubjectMatch[2].trim();
    if (!/^(?:phòng|p\.?\s*\d|\d{2,4}|[A-Za-z]?\d{2,4})$/i.test(inner)) {
      return {
        className: normalizeCombinedClassName(parenSubjectMatch[1]),
        subject: inner,
        startTime: timeExtracted.startTime,
        endTime: timeExtracted.endTime,
        room: '',
      };
    }
  }

  const dashIdx = text.search(/\s*[-–|:]\s*/);
  if (dashIdx > 0) {
    const sepMatch = text.match(/\s*[-–|:]\s*/);
    const sepLen = sepMatch ? sepMatch[0].length : 1;
    const left = text.slice(0, dashIdx).trim();
    const right = text.slice(dashIdx + sepLen).trim();
    if (left) {
      return {
        className: normalizeCombinedClassName(left),
        subject: right || 'English',
        startTime: timeExtracted.startTime,
        endTime: timeExtracted.endTime,
        room,
      };
    }
  }

  const spaceMatch = text.match(
    /^([0-9]{1,2}(?:[./][0-9A-Za-zÀ-ỹ]+|[A-Za-zÀ-ỹ][0-9A-Za-zÀ-ỹ]*)?(?:\s*[+/]\s*[0-9]{1,2}(?:[./][0-9A-Za-zÀ-ỹ]+|[A-Za-zÀ-ỹ][0-9A-Za-zÀ-ỹ]*)?)*)\s+(.+)$/
  );
  if (spaceMatch) {
    return {
      className: normalizeCombinedClassName(spaceMatch[1]),
      subject: spaceMatch[2].trim(),
      startTime: timeExtracted.startTime,
      endTime: timeExtracted.endTime,
      room,
    };
  }

  return {
    className: normalizeCombinedClassName(text),
    subject: 'English',
    startTime: timeExtracted.startTime,
    endTime: timeExtracted.endTime,
    room,
  };
}

/**
 * Parses a cell inside a per-class weekly timetable (where className is in the block title,
 * e.g. "THỜI KHÓA BIỂU LỚP 6T1", and cells contain subjects like "Toán", "Nghệ thuật(Âm nhạc)",
 * "IC3 (28 6T1&8 6T3)", "STEM (24 6T1&11 6T4)", "Toán (Thầy Hùng)").
 */
export function parseClassGridCellContent(
  rawText: string,
  defaultTeacherName = ''
): {
  subject: string;
  teacherName: string;
  startTime?: string;
  endTime?: string;
  room?: string;
} | null {
  const cleanedRaw = rawText.replace(/\s+/g, ' ').trim();
  if (!cleanedRaw || isNonTeachingCell(cleanedRaw)) return null;

  if (/^(thứ\s*[2-7]|chủ\s*nhật|buổi\s*(sáng|chiều)|sáng|chiều|tiết\s*\d+|\d{1,2})$/i.test(cleanedRaw)) {
    return null;
  }

  const timeExtracted = extractTimeRange(cleanedRaw);
  let text = timeExtracted.cleanedText;
  if (!text || isNonTeachingCell(text)) return null;

  let room = '';
  let teacherName = defaultTeacherName;

  // Room note: "(P.201)" or "(Phòng 3)"
  const explicitRoomMatch = text.match(/\((?:Phòng|P\.?)\s*([^)]+)\)|\b(?:Phòng|P\.?)\s*([A-Za-z0-9.-]+)/i);
  if (explicitRoomMatch) {
    room = (explicitRoomMatch[1] || explicitRoomMatch[2] || '').trim();
    text = text.replace(explicitRoomMatch[0], ' ').replace(/\s+/g, ' ').trim();
  }

  // Teacher in parentheses: "Toán (Thầy Hùng)" or "IC3 (Ms. Anna)"
  const parenTeacherMatch = text.match(
    /^(.+?)\s*\(((?:thầy|thay|cô|co|mr\.?|ms\.?|mrs\.?|miss|gv|giáo viên)\s+[^)]+)\)\s*$/i
  );
  if (parenTeacherMatch) {
    text = parenTeacherMatch[1].trim();
    teacherName = toVietnameseTitleCase(parenTeacherMatch[2]);
  }

  // Split/count/group parenthetical containing digits: e.g. "IC3 (28 6T1&8 6T3)", "STEM (24 6T1&11 6T4)"
  // Keep pure-text clarifications like "Nghệ thuật(Âm nhạc)", "Nghệ thuật(Mĩ thuật)" intact!
  const parenGroupMatch = text.match(/^(.+?)\s*\(([^)]*\d[^)]*)\)\s*$/);
  if (parenGroupMatch && parenGroupMatch[1].trim().length >= 2) {
    const inner = parenGroupMatch[2].trim();
    text = parenGroupMatch[1].trim();
    if (!room) room = inner;
  }

  // Explicit "Subject - Teacher": "IC3 - Cô Lan"
  const dashTeacherMatch = text.match(
    /^(.+?)\s*[-–|:]\s*((?:thầy|thay|cô|co|mr\.?|ms\.?|mrs\.?|miss|gv)\s+.+)$/i
  );
  if (dashTeacherMatch) {
    text = dashTeacherMatch[1].trim();
    teacherName = toVietnameseTitleCase(dashTeacherMatch[2]);
  }

  const subject = text.replace(/\s+/g, ' ').trim();
  if (!subject || isNonTeachingCell(subject)) return null;

  return {
    subject,
    teacherName,
    startTime: timeExtracted.startTime,
    endTime: timeExtracted.endTime,
    room,
  };
}

/**
 * Parses a cell inside a multi-subject matrix where blockSubject is known from the left column.
 * Handles:
 * - "1.9", "4.10" -> className="1.9", subject=blockSubject
 * - "4.9 TH", "5.6 CN", "2.10 TNXH", "3.6 ÂN" -> className="4.9", subject="TH" (or "TNXH", "ÂN")
 * - "3.8+3.7", "4.9+4.8/(5.8)", "4.8 + 4.7 (12) / 4.9 + 4.7" -> className="3.8+3.7", subject=blockSubject
 * - "HỌP" -> null (skip)
 */
export function parseMultiSubjectCellContent(
  rawText: string,
  blockSubject: string,
  blockTeacherName: string
): {
  className: string;
  subject: string;
  teacherName: string;
  startTime?: string;
  endTime?: string;
  room?: string;
} | null {
  const cleanedRaw = rawText.replace(/\s+/g, ' ').trim();
  if (!cleanedRaw || isNonTeachingCell(cleanedRaw)) return null;

  if (/^(thứ\s*[2-7]|chủ\s*nhật|buổi\s*(sáng|chiều)|sáng|chiều|tiết\s*\d+)$/i.test(cleanedRaw)) {
    return null;
  }

  const timeExtracted = extractTimeRange(cleanedRaw);
  let text = timeExtracted.cleanedText.replace(/^lớp\s+(?=\d)/i, '').trim();
  if (!text || isNonTeachingCell(text)) return null;

  const fallbackSubject = blockSubject || 'English';

  // Handle "4.9 (IC3)" / "4.9 (TABN)" where parenthetical explicitly names a target subject
  const parenSubjectMatch = text.match(
    /^([0-9]{1,2}(?:[./][0-9A-Za-zÀ-ỹ]+|[A-Za-zÀ-ỹ][0-9A-Za-zÀ-ỹ]*)(?:\s*[+/]\s*[0-9]{1,2}(?:[./][0-9A-Za-zÀ-ỹ]+|[A-Za-zÀ-ỹ][0-9A-Za-zÀ-ỹ]*)?)*)\s*\(([^)]+)\)\s*$/
  );
  if (parenSubjectMatch && isTargetTimetableSubject(parenSubjectMatch[2])) {
    return {
      className: normalizeCombinedClassName(parenSubjectMatch[1]),
      subject: parenSubjectMatch[2].trim(),
      teacherName: blockTeacherName,
      startTime: timeExtracted.startTime,
      endTime: timeExtracted.endTime,
      room: '',
    };
  }

  // Explicit "Class - Subject"
  const dashIdx = text.search(/\s+[-–|:]\s+/);
  if (dashIdx > 0) {
    const sepMatch = text.match(/\s+[-–|:]\s+/);
    const sepLen = sepMatch ? sepMatch[0].length : 1;
    const left = text.slice(0, dashIdx).trim();
    const right = text.slice(dashIdx + sepLen).trim();
    if (left) {
      return {
        className: normalizeCombinedClassName(left),
        subject: right || fallbackSubject,
        teacherName: blockTeacherName,
        startTime: timeExtracted.startTime,
        endTime: timeExtracted.endTime,
        room: '',
      };
    }
  }

  // Class token(s) followed by trailing subject/tag code like "4.9 TH", "5.6 CN", "2.10 TNXH", "3.6 ÂN", "4.9 IC3"
  // Avoid matching week-note parentheticals like "4.8 + 4.7 (12) / 4.9 + 4.7"
  const inlineTagMatch = text.match(
    /^([0-9]{1,2}(?:[./][0-9A-Za-zÀ-ỹ]+|[A-Za-zÀ-ỹ][0-9A-Za-zÀ-ỹ]*)(?:\s*[+/]\s*[0-9]{1,2}(?:[./][0-9A-Za-zÀ-ỹ]+|[A-Za-zÀ-ỹ][0-9A-Za-zÀ-ỹ]*))*)\s+([A-Za-zÀ-ỹĐđ][A-Za-zÀ-ỹĐđ0-9\s-]{0,30})$/
  );
  if (inlineTagMatch) {
    const clsPart = normalizeCombinedClassName(inlineTagMatch[1]);
    const tagPart = inlineTagMatch[2].trim();
    // Make sure tagPart isn't starting with room indicator like "P.201"
    const roomCheck = tagPart.match(/^(?:Phòng|P\.?)\s*([A-Za-z0-9.-]+)$/i);
    if (roomCheck) {
      return {
        className: clsPart,
        subject: fallbackSubject,
        teacherName: blockTeacherName,
        startTime: timeExtracted.startTime,
        endTime: timeExtracted.endTime,
        room: roomCheck[1],
      };
    }
    return {
      className: clsPart,
      subject: tagPart,
      teacherName: blockTeacherName,
      startTime: timeExtracted.startTime,
      endTime: timeExtracted.endTime,
      room: '',
    };
  }

  return {
    className: normalizeCombinedClassName(text),
    subject: fallbackSubject,
    teacherName: blockTeacherName,
    startTime: timeExtracted.startTime,
    endTime: timeExtracted.endTime,
    room: '',
  };
}

function parseDateFromTextWithFallback(fullText: string, fallbackMonday: string, sectionHintName = ''): string {
  const effectiveFallback = /^\d{4}-\d{2}-\d{2}$/.test(fallbackMonday)
    ? getMondayOfWeek(fallbackMonday)
    : fallbackMonday;
  const fallbackYear = /^\d{4}/.test(effectiveFallback)
    ? effectiveFallback.slice(0, 4)
    : String(new Date().getFullYear());

  const vnDateMatch = fullText.match(/ngày\s+(\d{1,2})\s+tháng\s+(\d{1,2})\s+năm\s+(\d{4})/i);
  if (vnDateMatch) {
    const dd = String(Number(vnDateMatch[1])).padStart(2, '0');
    const mm = String(Number(vnDateMatch[2])).padStart(2, '0');
    const yyyy = vnDateMatch[3];
    return getMondayOfWeek(`${yyyy}-${mm}-${dd}`);
  }

  // Range like "30/11 - 05/12/2026" or "Từ 30/11 đến 05/12/2026" -> use start date with end year
  const rangeMatch = fullText.match(
    /(\d{1,2})[/.-](\d{1,2})\s*(?:[-–~]|đến)\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/i
  );
  if (rangeMatch) {
    const startD = Number(rangeMatch[1]);
    const startM = Number(rangeMatch[2]);
    const endM = Number(rangeMatch[4]);
    let yyyy = Number(rangeMatch[5]);
    if (startM === 12 && endM === 1) yyyy -= 1;
    if (startM >= 1 && startM <= 12 && startD >= 1 && startD <= 31) {
      return getMondayOfWeek(`${yyyy}-${String(startM).padStart(2, '0')}-${String(startD).padStart(2, '0')}`);
    }
  }

  const slashMatch = fullText.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (slashMatch) {
    const dd = String(Number(slashMatch[1])).padStart(2, '0');
    const mm = String(Number(slashMatch[2])).padStart(2, '0');
    const yyyy = slashMatch[3];
    return getMondayOfWeek(`${yyyy}-${mm}-${dd}`);
  }

  const shortHintMatch = (sectionHintName || '').match(/(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?/);
  if (shortHintMatch) {
    const dd = Number(shortHintMatch[1]);
    const mm = Number(shortHintMatch[2]);
    const yyyy = shortHintMatch[3] || fallbackYear;
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return getMondayOfWeek(`${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`);
    }
  }

  const shortWeekDate = fullText.match(/(?:tuần|từ\s*ngày|từ)\s*\d*\s*[:(\-–]?\s*(\d{1,2})[/.-](\d{1,2})\b/i);
  if (shortWeekDate) {
    const dd = Number(shortWeekDate[1]);
    const mm = Number(shortWeekDate[2]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return getMondayOfWeek(`${fallbackYear}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`);
    }
  }

  return effectiveFallback;
}

export function extractMetadataFromLines(lines: string[], fallbackMonday: string, fallbackSchoolName = 'Trường mới từ TKB') {
  const fullHeaderText = lines.join('\n');

  let schoolName = '';
  for (const rawLine of lines) {
    const s = rawLine.replace(/\s+/g, ' ').trim();
    if (!s) continue;
    if (/^(trường|thcs|thpt|tiểu học|mầm non|trung tâm|school)\b/i.test(s)) {
      schoolName = s;
      break;
    }
  }
  if (!schoolName) {
    const candidate = lines
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .find(
        (s) =>
          s.length >= 4 &&
          !/^(thời kho[áa] biểu|năm học|học kỳ|số\s*\d+|thực hiện|từ tuần|tuần\s*\d+|bộ môn|gv\b|tiết\b|sáng\b|chiều\b|thứ\s)/i.test(
            s
          ) &&
          !/^\d+$/.test(s)
      );
    schoolName = candidate || fallbackSchoolName;
  }

  const effectiveMondayDate = parseDateFromTextWithFallback(fullHeaderText, fallbackMonday);

  const phoneMatch = fullHeaderText.match(/(?:ĐT|SĐT|Điện thoại|Tel)[:\s]*([0-9.\s-]{8,15})/i);
  const addressMatch = fullHeaderText.match(/(?:Địa chỉ|ĐC)[:\s]*([^\n]+)/i);

  let defaultTeacherName = '';
  const teacherMatch = fullHeaderText.match(/Giáo viên\s*[:\-]\s*([^\n]+)/i);
  if (teacherMatch) {
    const cand = teacherMatch[1].trim();
    if (!/^(ic3|tiếng anh|english|tin học|nước ngoài|bộ môn|tabn|thqt|tin qt)/i.test(cand)) {
      defaultTeacherName = cand;
    }
  }

  return {
    school: {
      name: schoolName || fallbackSchoolName,
      address: addressMatch ? addressMatch[1].trim() : '',
      phone: phoneMatch ? phoneMatch[1].trim() : '',
      mapLink: '',
    },
    effectiveMondayDate,
    defaultTeacherName,
  };
}

export function extractSectionMetadata(
  lines: string[],
  fallbackMonday: string,
  fallbackSubject = '',
  fallbackTeacher = '',
  sectionHintName = '',
  fallbackClassName = ''
): {
  effectiveMondayDate: string;
  subject: string;
  teacherName: string;
  className: string;
} {
  const fullText = lines.join('\n');

  const effectiveMondayDate = parseDateFromTextWithFallback(
    fullText,
    fallbackMonday,
    sectionHintName
  );

  // Detect per-class timetable title e.g. "THỜI KHÓA BIỂU LỚP 6T1 NĂM HỌC 2026-2027 ÁP DỤNG NGÀY 28/09/2026"
  let detectedExplicitClass = '';
  const cleanClassToken = (raw: string): string => {
    const tok = raw
      .replace(/^[:\-.\s]+/, '')
      .replace(/\s+(?:năm\s*học|học\s*kỳ|áp\s*dụng|từ\s*ngày|từ\s*tuần|tuần).*$/i, '')
      .replace(/[,;()]+$/g, '')
      .trim();
    if (!tok || tok.length > 20) return '';
    if (!/\d/.test(tok)) return '';
    if (/^(?:học|ghép|này|trưởng|chọn|20\d{2})$/i.test(normalizeViSearch(tok))) return '';
    return tok;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (!line) continue;

    const tkbClassMatch = line.match(
      /(?:thời\s*khóa\s*biểu|tkb|lịch\s*học)\s*(?:của\s*)?(?:lớp|chi\s*đoàn)\s*[:\-]?\s*([0-9A-Za-zÀ-ỹ./_-]{1,20})/i
    );
    if (tkbClassMatch) {
      const cleaned = cleanClassToken(tkbClassMatch[1]);
      if (cleaned) {
        detectedExplicitClass = cleaned;
        break;
      }
    }

    const classLabelMatch = line.match(
      /(?:^|\b)lớp\s*[:\-]?\s*([0-9]{1,2}[A-Za-zÀ-ỹ0-9./_-]{0,12}|[A-Za-zÀ-ỹ]{1,4}[0-9]{1,2}[A-Za-z0-9./_-]{0,8})(?:\b|$)/i
    );
    if (classLabelMatch) {
      const cleaned = cleanClassToken(classLabelMatch[1]);
      if (cleaned) {
        detectedExplicitClass = cleaned;
        break;
      }
    }
  }

  let subject = fallbackSubject;
  const cleanSubjectCandidate = (raw: string): string => {
    const trimmed = raw
      .replace(/\s*[-–(]\s*(?:từ\s*)?(?:tuần|ngày|năm\s*học|học\s*kỳ).*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const norm = normalizeViSearch(trimmed);
    if (
      !trimmed ||
      trimmed.length > 55 ||
      /^(hoc|day|bo mon|chung|tong hop|nam hoc|hoc ky|tuan|so \d+|tkb|thoi khoa bieu)$/i.test(norm)
    ) {
      return '';
    }
    return trimmed;
  };

  // 1. Explicit colon/dash label: "Môn: Toán", "Bộ môn - IC3", "Giáo trình: STEM"
  const subjColonMatch = fullText.match(
    /(?:môn\s*học|bộ\s*môn|môn\s*dạy|phân\s*môn|môn|giáo\s*trình|chương\s*trình|subject)\s*[:\-]\s*([^\n|,;]+)/i
  );
  if (subjColonMatch) {
    const cleaned = cleanSubjectCandidate(subjColonMatch[1]);
    if (cleaned) subject = cleaned;
  }

  // 2. Title phrase without colon: "THỜI KHÓA BIỂU MÔN MĨ THUẬT", "Lịch dạy bộ môn IC3", "Môn Toán"
  if (!subjColonMatch || !subject || subject === fallbackSubject) {
    for (const rawLine of lines) {
      const line = rawLine.replace(/\s+/g, ' ').trim();
      if (!line) continue;

      const titleSubjMatch = line.match(
        /(?:thời\s*khóa\s*biểu|tkb|lịch\s*dạy|lịch\s*học|lịch\s*giảng\s*dạy)\s+(?:bộ\s*)?môn\s+(.+)$/i
      );
      if (titleSubjMatch) {
        const cleaned = cleanSubjectCandidate(titleSubjMatch[1]);
        if (cleaned) {
          subject = cleaned;
          break;
        }
      }

      const standaloneMonMatch = line.match(
        /^(?:(?:\d+[.)]\s*|[-•*]\s*))?(?:bộ\s*môn|môn\s*học|môn\s*dạy|phân\s*môn|môn)\s+(.+)$/i
      );
      if (standaloneMonMatch) {
        const cleaned = cleanSubjectCandidate(standaloneMonMatch[1]);
        if (cleaned) {
          subject = cleaned;
          break;
        }
      }

      // Check "THẦY HÒA (Mĩ thuật)" in section heading
      if (/^(?:thầy|thay|cô|co|mr\.?|ms\.?|mrs\.?|miss)\s+.+\([^)]+\)/i.test(line)) {
        const parsedPair = parseSubjectTeacherBlockLabel(line);
        if (parsedPair.subject) {
          subject = parsedPair.subject;
          break;
        }
      }

      // Check direct target subject keyword in heading e.g. "Giáo viên IC3", "TKB Tiếng Anh Bản Ngữ"
      const targetSubj = extractTargetSubjectKeyword(line);
      if (targetSubj) {
        subject = targetSubj;
        break;
      }
    }
  }

  // Check if sectionHintName (e.g. Excel sheet tab name) is a class name like "6T1", "Lớp 6A1" or a subject
  let className = detectedExplicitClass;
  if (!className && !subject && sectionHintName) {
    const sheetTrim = sectionHintName.trim();
    const sheetClassMatch = sheetTrim.match(
      /^(?:lớp\s*)?([0-9]{1,2}(?:[./][0-9A-Za-zÀ-ỹ]+|[A-Za-zÀ-ỹ][0-9A-Za-zÀ-ỹ]*))$/i
    );
    if (sheetClassMatch && !isTargetTimetableSubject(sheetTrim)) {
      className = sheetClassMatch[1].trim();
    }
  }

  if (
    !className &&
    (!subject || subject === fallbackSubject) &&
    sectionHintName &&
    !/^(sheet\s*\d+|trang\s*\d+|tkb|thoi\s*khoa\s*bieu)$/i.test(normalizeViSearch(sectionHintName))
  ) {
    const hintTarget = extractTargetSubjectKeyword(sectionHintName);
    const cleanedHint = hintTarget || cleanSubjectCandidate(sectionHintName);
    if (cleanedHint) subject = cleanedHint;
  }

  if (!className && !detectedExplicitClass && !subject) {
    className = fallbackClassName;
  }
  // If an explicit class header appeared (with no explicit subject in the same header), clear inherited subject
  if (detectedExplicitClass && !subjColonMatch && subject === fallbackSubject) {
    subject = '';
  }

  let teacherName = fallbackTeacher;
  const teacherMatch = fullText.match(/(?:giáo\s*viên|gv\s*giảng\s*dạy|gv)\s*[:\-]\s*([^\n|,;]+)/i);
  if (teacherMatch) {
    const cand = teacherMatch[1].trim();
    if (cand && !/^(ic3|tiếng anh|english|tin học|nước ngoài|bộ môn|tabn|thqt|tin qt)/i.test(cand)) {
      teacherName = cand;
    }
  } else {
    for (const rawLine of lines) {
      const parsedPair = parseSubjectTeacherBlockLabel(rawLine);
      if (parsedPair.teacherName) {
        teacherName = parsedPair.teacherName;
        break;
      }
    }
  }

  return { effectiveMondayDate, subject, teacherName, className };
}

export function finalizeParsedResult(
  schoolMeta: ReturnType<typeof extractMetadataFromLines>,
  allSlots: ParsedPdfResult['slots'],
  startedAtPerfMs: number,
  extraDetectedSubjects: string[] = []
): ParsedPdfResult {
  const dedupedAll: ParsedPdfResult['slots'] = [];
  const seenKeys = new Set<string>();
  for (const s of allSlots) {
    const key = `${s.className.toLowerCase()}|${s.slotDate}|${s.startTime}|${s.endTime}|${s.subject.toLowerCase()}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    dedupedAll.push(s);
  }

  const detectedSet = new Set<string>(
    extraDetectedSubjects.map((s) => s.trim()).filter(Boolean)
  );
  for (const s of dedupedAll) {
    const subj = (s.subject || '').trim();
    if (subj) detectedSet.add(subj);
  }
  const detectedSubjects = Array.from(detectedSet);
  const skippedSubjects: string[] = [];

  // Keep 100% of all detected subjects across all weeks
  const deduped = dedupedAll;

  deduped.sort((a, b) => {
    if (a.slotDate !== b.slotDate) return a.slotDate.localeCompare(b.slotDate);
    if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
    if (a.subject !== b.subject) return a.subject.localeCompare(b.subject, 'vi');
    return a.className.localeCompare(b.className, 'vi', { numeric: true });
  });

  const classMap = new Map<string, { name: string; gradeLevel: string; room: string }>();
  for (const s of deduped) {
    const key = s.className.toLowerCase();
    if (!classMap.has(key)) {
      classMap.set(key, {
        name: s.className,
        gradeLevel: inferGradeLevel(s.className),
        room: s.room,
      });
    }
  }

  const classes = Array.from(classMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name, 'vi', { numeric: true })
  );

  return {
    school: schoolMeta.school,
    classes,
    slots: deduped,
    effectiveMondayDate: schoolMeta.effectiveMondayDate,
    parseMs: Math.round(performance.now() - startedAtPerfMs),
    detectedSubjects,
    skippedSubjects,
  };
}

export interface CarriedMatrixGridContext {
  colMapping: Array<{ colIdx: number; dow: number; session: 'morning' | 'afternoon' }>;
  gvColIdx: number;
  tietColIdx: number;
  lastBlockSubject?: string;
  lastBlockTeacher?: string;
}

/**
 * Parses a 2D table (from Excel sheet or Word <w:tbl>) into timetable slots.
 * Supports:
 * 1. Multi-subject matrix with SÁNG / CHIỀU sub-columns (image_a7394943.png)
 * 2. Classic single-subject weekly grid (THỨ 2 .. THỨ 7)
 * 3. Tabular row list (Ngày, Thứ, Lớp, Môn, Giờ bắt đầu, Giờ kết thúc, Giáo viên)
 * 4. Continuation tables without repeated weekday header (using carriedContext)
 */
export function parse2DGridRows(
  rows: string[][],
  baseMonday: string,
  defaultTeacherName: string,
  carriedContext?: CarriedMatrixGridContext | null,
  defaultSubject = '',
  defaultClassName = ''
): {
  slots: ParsedPdfResult['slots'];
  matrixContext: CarriedMatrixGridContext | null;
} {
  const slots: ParsedPdfResult['slots'] = [];
  if (rows.length === 0) return { slots, matrixContext: carriedContext ?? null };

  // 1. Check if this table is a Row-based / Tabular schedule list (e.g. exported Excel)
  const tabularHeaderIdx = rows.findIndex((r) => {
    const joined = r.map((c) => normalizeViSearch(c));
    const hasClass = joined.some((c) => c === 'lop' || c === 'lop hoc' || c === 'ten lop');
    const hasTimeOrDate =
      joined.some((c) => c.includes('ngay') || c === 'thu') &&
      joined.some((c) => c.includes('bat dau') || c.includes('gio') || c.includes('tiet'));
    return hasClass && hasTimeOrDate;
  });

  if (tabularHeaderIdx >= 0) {
    const hdr = rows[tabularHeaderIdx].map((c) => normalizeViSearch(c));
    const findCol = (preds: Array<(h: string) => boolean>) => {
      for (const pred of preds) {
        const idx = hdr.findIndex(pred);
        if (idx >= 0) return idx;
      }
      return -1;
    };
    const dateCol = findCol([(h) => h === 'ngay' || h.startsWith('ngay ') || h === 'date']);
    const dowCol = findCol([(h) => h === 'thu' || h === 'day']);
    const startCol = findCol([(h) => h.includes('bat dau') || h === 'start']);
    const endCol = findCol([(h) => h.includes('ket thuc') || h === 'end']);
    const sessionCol = findCol([(h) => h === 'buoi' || h === 'ca' || h === 'session']);
    const periodCol = findCol([(h) => h.includes('tiet') || h === 'period']);
    const classCol = findCol([(h) => h === 'lop' || h === 'lop hoc' || h === 'ten lop' || h === 'class']);
    const subjectCol = findCol([
      (h) =>
        h.includes('giao trinh') ||
        h === 'mon' ||
        h === 'mon hoc' ||
        h === 'bo mon' ||
        h === 'ten mon' ||
        h === 'phan mon' ||
        h === 'subject' ||
        h.includes('mon day') ||
        h.includes('mon giang day') ||
        h.includes('chuong trinh'),
    ]);
    const teacherCol = findCol([
      (h) => (h === 'giao vien' || h === 'gv' || h === 'teacher' || h.includes('giao vien ch')) && !h.includes('thay'),
    ]);
    const roomCol = findCol([(h) => h === 'phong' || h === 'phong hoc' || h === 'room']);

    for (let r = tabularHeaderIdx + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!row || row.every((c) => !c.trim())) continue;
      const className = classCol >= 0 ? normalizeCombinedClassName(row[classCol] || '') : '';
      if (!className || isNonTeachingCell(className)) continue;

      let slotDate = '';
      if (dateCol >= 0) {
        const rawDate = (row[dateCol] || '').trim();
        const isoMatch = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        const dmyMatch = rawDate.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
        if (isoMatch) {
          slotDate = rawDate;
        } else if (dmyMatch) {
          slotDate = `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
        }
      }

      let dow = dowCol >= 0 ? parseWeekdayHeader(row[dowCol] || '') ?? 0 : 0;
      if (!slotDate && dow >= 1 && dow <= 7) {
        slotDate = addDaysIso(baseMonday, dow - 1);
      } else if (slotDate && !dow) {
        const dt = new Date(`${slotDate}T00:00:00Z`);
        const jsDow = dt.getUTCDay();
        dow = jsDow === 0 ? 7 : jsDow;
      }
      if (!slotDate) {
        dow = 1;
        slotDate = baseMonday;
      }

      const rawStart = startCol >= 0 ? (row[startCol] || '').trim() : '';
      const rawEnd = endCol >= 0 ? (row[endCol] || '').trim() : '';
      const normTimeVal = (t: string) => {
        const m = t.match(/(\d{1,2})[:hH.](\d{2})/);
        return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
      };

      const rawSession = sessionCol >= 0 ? (row[sessionCol] || '').trim() : '';
      const parsedSession = rawSession ? parseSessionLabel(rawSession) : null;
      const rawPeriod = periodCol >= 0 ? (row[periodCol] || '').trim() : '';
      const pNumMatch = rawPeriod.match(/(\d+)/);
      const pNum = pNumMatch ? Math.min(5, Math.max(1, Number(pNumMatch[1]))) : 1;
      const isAfternoon =
        parsedSession === 'afternoon' ||
        /chiều|afternoon/i.test(rawPeriod) ||
        (parsedSession !== 'morning' &&
          (normTimeVal(rawStart) ? Number(normTimeVal(rawStart).split(':')[0]) >= 12 : false));

      const defaults = isAfternoon ? AFTERNOON_PERIOD_TIMES[pNum] : MORNING_PERIOD_TIMES[pNum];
      const startTime = normTimeVal(rawStart) || defaults.start;
      const endTime = normTimeVal(rawEnd) || defaults.end;
      const periodName =
        rawPeriod && /tiết/i.test(rawPeriod) && /sáng|chiều/i.test(rawPeriod)
          ? rawPeriod
          : `${isAfternoon ? 'Chiều' : 'Sáng'} - Tiết ${pNum}`;

      const subject =
        (subjectCol >= 0 ? (row[subjectCol] || '').trim() : '') || defaultSubject || 'English';
      const teacherName =
        (teacherCol >= 0 ? (row[teacherCol] || '').trim() : '') || defaultTeacherName;
      const room = roomCol >= 0 ? (row[roomCol] || '').trim() : '';

      slots.push({
        className,
        dayOfWeek: dow,
        slotDate,
        periodName,
        startTime,
        endTime,
        subject,
        teacherName,
        room,
      });
    }

    return { slots, matrixContext: null };
  }

  // 2. Find weekday header row (supports multiple weekday header sections in one table)
  const weekdayHeaderIndices: number[] = [];
  for (let r = 0; r < rows.length; r++) {
    const daySet = new Set<number>();
    for (const cell of rows[r]) {
      const dow = parseWeekdayHeader(cell);
      if (dow !== null) daySet.add(dow);
    }
    if (daySet.size >= 2) {
      weekdayHeaderIndices.push(r);
    }
  }

  // 3. Check if this table is a continuation of a Multi-Subject Matrix without repeated header
  if (weekdayHeaderIndices.length === 0) {
    if (carriedContext) {
      let currentBlockSubject = carriedContext.lastBlockSubject || defaultSubject || '';
      let currentBlockTeacher = carriedContext.lastBlockTeacher || '';
      let lastPeriodNum = 0;
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        if (!row || row.every((c) => !c.trim())) continue;

        const tietRaw = (row[carriedContext.tietColIdx] || '').trim();
        const pMatch = tietRaw.match(/^(?:tiết\s*|t\s*)?([1-6])\.?$/i);
        const pNum = pMatch ? Number(pMatch[1]) : 0;

        const gvRaw = (row[carriedContext.gvColIdx] || '').trim();
        if (gvRaw) {
          const parsedBlock = parseSubjectTeacherBlockLabel(gvRaw);
          if (parsedBlock.subject) {
            currentBlockSubject = parsedBlock.subject;
            currentBlockTeacher = parsedBlock.teacherName;
            if (pNum === 0) lastPeriodNum = 0;
          }
        }

        const effectivePeriod = pNum >= 1 && pNum <= 6 ? pNum : Math.min(6, lastPeriodNum + 1);
        lastPeriodNum = effectivePeriod;

        for (const col of carriedContext.colMapping) {
          const cellText = (row[col.colIdx] || '').trim();
          if (!cellText) continue;
          const parsedCell = parseMultiSubjectCellContent(
            cellText,
            currentBlockSubject,
            currentBlockTeacher || defaultTeacherName
          );
          if (!parsedCell) continue;
          const timeMap =
            col.session === 'afternoon' ? AFTERNOON_PERIOD_TIMES : MORNING_PERIOD_TIMES;
          const defaults = timeMap[effectivePeriod] ?? timeMap[1];
          slots.push({
            className: parsedCell.className,
            dayOfWeek: col.dow,
            slotDate: addDaysIso(baseMonday, col.dow - 1),
            periodName: `${col.session === 'afternoon' ? 'Chiều' : 'Sáng'} - Tiết ${effectivePeriod}`,
            startTime: parsedCell.startTime || defaults.start,
            endTime: parsedCell.endTime || defaults.end,
            subject: parsedCell.subject,
            teacherName: parsedCell.teacherName,
            room: parsedCell.room || '',
          });
        }
      }
      return {
        slots,
        matrixContext: {
          ...carriedContext,
          lastBlockSubject: currentBlockSubject,
          lastBlockTeacher: currentBlockTeacher,
        },
      };
    }
    return { slots, matrixContext: null };
  }

  let latestMatrixContext: CarriedMatrixGridContext | null = null;
  let activeSectionMonday = baseMonday;
  let activeSectionSubject = defaultSubject;
  let activeSectionTeacher = defaultTeacherName;
  let activeSectionClassName = defaultClassName;

  for (let hIdx = 0; hIdx < weekdayHeaderIndices.length; hIdx++) {
    const hdrRowIdx = weekdayHeaderIndices[hIdx];
    const prevStartIdx = hIdx === 0 ? 0 : weekdayHeaderIndices[hIdx - 1] + 1;
    if (hdrRowIdx > prevStartIdx) {
      const candidateRows = rows.slice(prevStartIdx, hdrRowIdx);
      const preLines = candidateRows
        .filter((r) => {
          const nonEmpty = r.map((c) => c.trim()).filter(Boolean);
          if (nonEmpty.length === 0) return false;
          // At top of document/sheet keep all lines; between stacked tables keep banner/title rows
          if (hIdx === 0) return true;
          const isDataRow =
            nonEmpty.length >= 4 &&
            (/^[sc]$/i.test(nonEmpty[0]) || /^(?:tiết\s*)?[1-6]$/i.test(nonEmpty[0]) || /^(?:tiết\s*)?[1-6]$/i.test(nonEmpty[1] || ''));
          if (isDataRow) return false;
          return (
            nonEmpty.length <= 3 ||
            /(?:thời\s*khóa\s*biểu|tkb|lớp|môn|buổi|tuần|áp\s*dụng|ngày)/i.test(nonEmpty.join(' '))
          );
        })
        .map((r) => r.map((c) => c.trim()).filter(Boolean).join(' '))
        .filter(Boolean);

      if (preLines.length > 0) {
        const isAfternoonCont =
          hIdx > 0 && /buổi\s*chiều|\bchiều\b/i.test(preLines.join(' ')) && !/\bmôn\b/i.test(preLines.join(' '));
        const secMeta = extractSectionMetadata(
          preLines,
          activeSectionMonday,
          isAfternoonCont ? activeSectionSubject : '',
          activeSectionTeacher,
          '',
          activeSectionClassName
        );
        activeSectionMonday = secMeta.effectiveMondayDate;
        activeSectionClassName = secMeta.className;
        if (secMeta.subject) {
          activeSectionSubject = secMeta.subject;
        } else if (!isAfternoonCont && hIdx > 0) {
          activeSectionSubject = activeSectionClassName ? '' : defaultSubject;
        }
        activeSectionTeacher = secMeta.teacherName;
      }
    }

    const nextHdrIdx =
      hIdx + 1 < weekdayHeaderIndices.length ? weekdayHeaderIndices[hIdx + 1] : rows.length;
    const hdrRow = rows[hdrRowIdx];

    // Extract optional explicit dates from hdrRow or intervening date row (e.g. "Thứ 2 (30/11)" or row of "30/11")
    const fallbackYr = /^\d{4}/.test(activeSectionMonday)
      ? activeSectionMonday.slice(0, 4)
      : String(new Date().getFullYear());
    const extractDateToken = (txt: string): string | null => {
      const mFull = txt.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
      if (mFull) {
        const dd = Number(mFull[1]);
        const mm = Number(mFull[2]);
        if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
          return `${mFull[3]}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
        }
      }
      const mShort = txt.match(/\b(\d{1,2})[/.-](\d{1,2})\b/);
      if (mShort) {
        const dd = Number(mShort[1]);
        const mm = Number(mShort[2]);
        if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
          return `${fallbackYr}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
        }
      }
      return null;
    };

    const dowDateOverride = new Map<number, string>();
    for (let c = 0; c < hdrRow.length; c++) {
      const d = parseWeekdayHeader(hdrRow[c] || '');
      if (d !== null) {
        const dt = extractDateToken(hdrRow[c] || '');
        if (dt) dowDateOverride.set(d, dt);
      }
    }

    // Look up to 3 rows below hdrRowIdx for SÁNG / CHIỀU sub-columns (allows an intervening date row)
    let subRowIdx = hdrRowIdx + 1;
    let subRow: string[] = [];
    let isMultiSubjectMatrix = false;
    for (let probe = hdrRowIdx + 1; probe < Math.min(hdrRowIdx + 4, nextHdrIdx); probe++) {
      const cand = rows[probe] || [];
      if (cand.filter((c) => parseSessionLabel(c) !== null).length >= 4) {
        subRow = cand;
        subRowIdx = probe;
        isMultiSubjectMatrix = true;
        break;
      }
    }

    // Check intervening rows (or hdrRow+1) for column dates aligned with weekday header
    const dateProbeLimit = isMultiSubjectMatrix ? subRowIdx : Math.min(hdrRowIdx + 2, nextHdrIdx);
    for (let probe = hdrRowIdx + 1; probe < dateProbeLimit; probe++) {
      const cand = rows[probe] || [];
      let lastHeaderDow = 0;
      for (let c = 0; c < Math.max(hdrRow.length, cand.length); c++) {
        const hd = parseWeekdayHeader(hdrRow[c] || '');
        if (hd !== null) lastHeaderDow = hd;
        if (lastHeaderDow > 0 && !dowDateOverride.has(lastHeaderDow)) {
          const dt = extractDateToken(cand[c] || '');
          if (dt) dowDateOverride.set(lastHeaderDow, dt);
        }
      }
    }
    const firstHeaderDate = dowDateOverride.get(1) || Array.from(dowDateOverride.values())[0];
    if (firstHeaderDate) {
      activeSectionMonday = getMondayOfWeek(firstHeaderDate);
    }

    if (isMultiSubjectMatrix) {
      // Detect gvColIdx and tietColIdx (look at hdrRow & subRow left of first day col)
      const firstDayColIdx = hdrRow.findIndex((c) => parseWeekdayHeader(c) !== null);
      let gvColIdx = -1;
      let tietColIdx = -1;

      for (let c = 0; c < firstDayColIdx; c++) {
        const hNorm = normalizeViSearch((hdrRow[c] || '') + ' ' + (subRow[c] || ''));
        if (/\b(tiet|period)\b/.test(hNorm)) tietColIdx = c;
        if (/\b(gv|giao vien|mon|bo mon|ten mon|phan mon|subject|noi dung)\b/.test(hNorm)) gvColIdx = c;
      }

      if (tietColIdx < 0 && firstDayColIdx >= 2) {
        // Infer which column has digits 1..6 most frequently
        let bestCol = firstDayColIdx - 1;
        let bestCount = -1;
        for (let c = 0; c < firstDayColIdx; c++) {
          let cnt = 0;
          for (let r = subRowIdx + 1; r < Math.min(subRowIdx + 15, nextHdrIdx); r++) {
            if (/^(?:tiết\s*|t\s*)?([1-6])\.?$/i.test((rows[r]?.[c] || '').trim())) cnt++;
          }
          if (cnt > bestCount) {
            bestCount = cnt;
            bestCol = c;
          }
        }
        tietColIdx = bestCol;
      }

      if (gvColIdx < 0) {
        if (firstDayColIdx === 1) {
          gvColIdx = 0;
          tietColIdx = 0;
        } else {
          // Pick left column != tietColIdx that contains non-numeric text (avoiding STT)
          let candGv = 0;
          for (let c = 0; c < firstDayColIdx; c++) {
            if (c === tietColIdx) continue;
            const hasAlphaText = rows
              .slice(subRowIdx + 1, Math.min(subRowIdx + 20, nextHdrIdx))
              .some((rw) => /[A-Za-zÀ-ỹ]/.test((rw[c] || '').trim()));
            if (hasAlphaText) {
              candGv = c;
              break;
            }
          }
          gvColIdx = candGv;
        }
      }

      // Build column mapping: colIdx -> { dow, session }
      const colMapping: CarriedMatrixGridContext['colMapping'] = [];
      let lastDow = 0;
      for (let c = firstDayColIdx; c < Math.max(hdrRow.length, subRow.length); c++) {
        const d = parseWeekdayHeader(hdrRow[c] || '');
        if (d !== null) lastDow = d;
        const sess = parseSessionLabel(subRow[c] || '');
        if (sess !== null && lastDow > 0) {
          colMapping.push({ colIdx: c, dow: lastDow, session: sess });
        }
      }

      let currentBlockSubject = activeSectionSubject || '';
      let currentBlockTeacher = '';
      let lastPeriodNum = 0;

      for (let r = subRowIdx + 1; r < nextHdrIdx; r++) {
        const row = rows[r];
        if (!row || row.every((c) => !c.trim())) continue;

        const tietRaw = (row[tietColIdx] || '').trim();
        const pMatch = tietRaw.match(/^(?:tiết\s*|t\s*)?([1-6])\.?$/i);
        const pNum = pMatch ? Number(pMatch[1]) : 0;

        const gvRaw = (row[gvColIdx] || '').trim();
        const allDayCellsEmpty = colMapping.every((col) => !(row[col.colIdx] || '').trim());

        if (gvRaw && !(gvColIdx === tietColIdx && pMatch)) {
          const parsedBlock = parseSubjectTeacherBlockLabel(gvRaw);
          if (parsedBlock.subject) {
            currentBlockSubject = parsedBlock.subject;
            currentBlockTeacher = parsedBlock.teacherName;
            if (pNum === 0) lastPeriodNum = 0;
          }
        } else if (allDayCellsEmpty) {
          const bannerJoined = row.map((c) => c.trim()).filter(Boolean).join(' ');
          if (bannerJoined && !/^(tiết|gv|thứ|sáng|chiều)/i.test(bannerJoined)) {
            const bannerMeta = extractSectionMetadata(
              [bannerJoined],
              activeSectionMonday,
              '',
              activeSectionTeacher
            );
            if (bannerMeta.subject) {
              currentBlockSubject = bannerMeta.subject;
              currentBlockTeacher = bannerMeta.teacherName;
              lastPeriodNum = 0;
            }
          }
        }

        if (allDayCellsEmpty) continue;

        const effectivePeriod = pNum >= 1 && pNum <= 6 ? pNum : Math.min(6, lastPeriodNum + 1);
        lastPeriodNum = effectivePeriod;

        for (const col of colMapping) {
          const cellText = (row[col.colIdx] || '').trim();
          if (!cellText) continue;
          const parsedCell = parseMultiSubjectCellContent(
            cellText,
            currentBlockSubject,
            currentBlockTeacher || activeSectionTeacher
          );
          if (!parsedCell) continue;

          const timeMap =
            col.session === 'afternoon' ? AFTERNOON_PERIOD_TIMES : MORNING_PERIOD_TIMES;
          const defaults = timeMap[effectivePeriod] ?? timeMap[1];

          slots.push({
            className: parsedCell.className,
            dayOfWeek: col.dow,
            slotDate: dowDateOverride.get(col.dow) || addDaysIso(activeSectionMonday, col.dow - 1),
            periodName: `${col.session === 'afternoon' ? 'Chiều' : 'Sáng'} - Tiết ${effectivePeriod}`,
            startTime: parsedCell.startTime || defaults.start,
            endTime: parsedCell.endTime || defaults.end,
            subject: parsedCell.subject,
            teacherName: parsedCell.teacherName,
            room: parsedCell.room || '',
          });
        }
      }

      latestMatrixContext = {
        colMapping,
        gvColIdx,
        tietColIdx,
        lastBlockSubject: currentBlockSubject,
        lastBlockTeacher: currentBlockTeacher,
      };
    } else {
      // Classic Single-Subject Weekly Grid (1 column per day)
      const dayCols: Array<{ colIdx: number; dow: number }> = [];
      for (let c = 0; c < hdrRow.length; c++) {
        const d = parseWeekdayHeader(hdrRow[c] || '');
        if (d !== null && !dayCols.some((x) => x.dow === d)) {
          dayCols.push({ colIdx: c, dow: d });
        }
      }
      if (dayCols.length === 0) continue;

      const firstDayColIdx = dayCols[0].colIdx;
      const nearbyHeaderRows = rows
        .slice(Math.max(0, hdrRowIdx - 2), hdrRowIdx + 1)
        .flat()
        .join(' ');
      let currentSession: 'morning' | 'afternoon' = /chiều|afternoon/i.test(nearbyHeaderRows)
        ? 'afternoon'
        : hIdx > 0
          ? 'afternoon'
          : 'morning';
      let morningCounter = 0;
      let afternoonCounter = 0;

      const dataStartRow =
        dateProbeLimit > hdrRowIdx + 1 &&
        (rows[hdrRowIdx + 1] || []).some((c) => Boolean(extractDateToken(c)))
          ? dateProbeLimit
          : hdrRowIdx + 1;

      for (let r = dataStartRow; r < nextHdrIdx; r++) {
        const row = rows[r];
        if (!row || row.every((c) => !c.trim())) continue;

        const leftCells = row.slice(0, Math.max(1, firstDayColIdx)).map((c) => c.trim()).filter(Boolean);
        const leftText = leftCells.join(' ').trim();
        const rowJoined = row.join(' ').trim();

        let detectedRowSession: 'morning' | 'afternoon' | null = null;
        for (const lc of leftCells) {
          const ps = parseSessionLabel(lc);
          if (ps) {
            detectedRowSession = ps;
            break;
          }
          if (/^(?:buổi\s*)?(?:sáng|s)\b/i.test(lc)) {
            detectedRowSession = 'morning';
            break;
          }
          if (/^(?:buổi\s*)?(?:chiều|c)\b/i.test(lc)) {
            detectedRowSession = 'afternoon';
            break;
          }
        }
        if (!detectedRowSession) {
          if (/buổi\s*chiều|\bchiều\b/i.test(leftText) || /^buổi\s*chiều(?:\s*\(c\))?$/i.test(rowJoined)) {
            detectedRowSession = 'afternoon';
          } else if (/buổi\s*sáng|\bsáng\b/i.test(leftText) || /^buổi\s*sáng(?:\s*\(s\))?$/i.test(rowJoined)) {
            detectedRowSession = 'morning';
          }
        }

        if (detectedRowSession === 'afternoon') {
          currentSession = 'afternoon';
          if (dayCols.every((dc) => !(row[dc.colIdx] || '').trim())) continue;
        } else if (detectedRowSession === 'morning') {
          currentSession = 'morning';
          if (dayCols.every((dc) => !(row[dc.colIdx] || '').trim())) continue;
        }

        // Skip duplicate day header or empty separator rows
        const explicitP = leftText.match(/(?:tiết|t)?\s*(\d{1,2})\b/i);
        let periodNum: number;
        if (explicitP && Number(explicitP[1]) >= 1 && Number(explicitP[1]) <= 6) {
          periodNum = Number(explicitP[1]);
          if (!detectedRowSession && currentSession === 'morning' && morningCounter >= 4 && periodNum === 1) {
            currentSession = 'afternoon';
          }
          if (currentSession === 'afternoon') afternoonCounter = periodNum;
          else morningCounter = periodNum;
        } else {
          if (currentSession === 'afternoon') {
            afternoonCounter += 1;
            periodNum = afternoonCounter;
          } else {
            morningCounter += 1;
            periodNum = morningCounter;
          }
        }
        if (periodNum > 6) continue;

        const isPerClassGrid = Boolean(activeSectionClassName) && !activeSectionSubject;

        for (const dc of dayCols) {
          const cellText = (row[dc.colIdx] || '').trim();
          if (!cellText) continue;

          const timeMap =
            currentSession === 'afternoon' ? AFTERNOON_PERIOD_TIMES : MORNING_PERIOD_TIMES;
          const defaults = timeMap[periodNum] ?? timeMap[1];

          if (isPerClassGrid) {
            const parsedClassCell = parseClassGridCellContent(cellText, activeSectionTeacher);
            if (!parsedClassCell) continue;
            slots.push({
              className: activeSectionClassName,
              dayOfWeek: dc.dow,
              slotDate: dowDateOverride.get(dc.dow) || addDaysIso(activeSectionMonday, dc.dow - 1),
              periodName: `${currentSession === 'afternoon' ? 'Chiều' : 'Sáng'} - Tiết ${periodNum}`,
              startTime: parsedClassCell.startTime || defaults.start,
              endTime: parsedClassCell.endTime || defaults.end,
              subject: parsedClassCell.subject,
              teacherName: parsedClassCell.teacherName,
              room: parsedClassCell.room || '',
            });
            continue;
          }

          const parsedCell = parseSingleGridCellContent(cellText);
          if (!parsedCell) continue;

          const resolvedSubject =
            parsedCell.subject && parsedCell.subject !== 'English'
              ? parsedCell.subject
              : activeSectionSubject || parsedCell.subject;

          slots.push({
            className: parsedCell.className,
            dayOfWeek: dc.dow,
            slotDate: dowDateOverride.get(dc.dow) || addDaysIso(activeSectionMonday, dc.dow - 1),
            periodName: `${currentSession === 'afternoon' ? 'Chiều' : 'Sáng'} - Tiết ${periodNum}`,
            startTime: parsedCell.startTime || defaults.start,
            endTime: parsedCell.endTime || defaults.end,
            subject: resolvedSubject,
            teacherName: activeSectionTeacher,
            room: parsedCell.room || '',
          });
        }
      }
    }
  }

  return { slots, matrixContext: latestMatrixContext };
}
