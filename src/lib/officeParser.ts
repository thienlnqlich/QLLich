import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type { ParsedPdfResult } from '../types';
import { getMondayOfWeek } from './api';
import {
  type CarriedMatrixGridContext,
  extractMetadataFromLines,
  extractSectionMetadata,
  finalizeParsedResult,
  parse2DGridRows,
  parseWeekdayHeader,
} from './timetableMatrixParser';

function getElementsByLocalName(root: Element | Document, localName: string): Element[] {
  const result: Element[] = [];
  const children = root.children;
  for (let i = 0; i < children.length; i++) {
    const el = children[i];
    if (el.localName === localName) {
      result.push(el);
    }
  }
  return result;
}

function getAllDescendantsByLocalName(root: Element, localName: string): Element[] {
  const list = root.getElementsByTagNameNS('*', localName);
  if (list.length > 0) return Array.from(list);
  return Array.from(root.getElementsByTagName(localName)).concat(
    Array.from(root.getElementsByTagName(`w:${localName}`))
  );
}

function extractParagraphText(pEl: Element): string {
  const runs = getAllDescendantsByLocalName(pEl, 't');
  return runs.map((t) => t.textContent || '').join('').trim();
}

function extractCellText(tcEl: Element): string {
  const paragraphs = getElementsByLocalName(tcEl, 'p');
  if (paragraphs.length === 0) {
    return getAllDescendantsByLocalName(tcEl, 't')
      .map((t) => t.textContent || '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return paragraphs
    .map((p) => extractParagraphText(p))
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDocxTableToGrid(tblEl: Element): string[][] {
  const trs = getElementsByLocalName(tblEl, 'tr');
  const grid: string[][] = [];

  for (const tr of trs) {
    const row: string[] = [];
    const tcs = getElementsByLocalName(tr, 'tc');

    for (const tc of tcs) {
      const tcPr = getElementsByLocalName(tc, 'tcPr')[0];
      let span = 1;
      let isVMergeContinue = false;

      if (tcPr) {
        const gridSpanEl = getElementsByLocalName(tcPr, 'gridSpan')[0];
        if (gridSpanEl) {
          const val =
            gridSpanEl.getAttribute('w:val') ||
            gridSpanEl.getAttribute('val') ||
            '1';
          const parsedSpan = Number(val);
          if (Number.isFinite(parsedSpan) && parsedSpan > 1) {
            span = parsedSpan;
          }
        }
        const vMergeEl = getElementsByLocalName(tcPr, 'vMerge')[0];
        if (vMergeEl) {
          const vVal =
            vMergeEl.getAttribute('w:val') ||
            vMergeEl.getAttribute('val') ||
            '';
          if (vVal.toLowerCase() !== 'restart') {
            isVMergeContinue = true;
          }
        }
      }

      const cellText = isVMergeContinue ? '' : extractCellText(tc);
      row.push(cellText);
      for (let s = 1; s < span; s++) {
        row.push('');
      }
    }

    grid.push(row);
  }

  return grid;
}

interface DocxTableSection {
  preLines: string[];
  rows: string[][];
}

function collectBodySections(body: Element): {
  topLines: string[];
  sections: DocxTableSection[];
} {
  const topLines: string[] = [];
  const sections: DocxTableSection[] = [];
  let pendingLines: string[] = [];

  const walkElement = (el: Element) => {
    for (let i = 0; i < el.children.length; i++) {
      const child = el.children[i];
      if (child.localName === 'p') {
        const txt = extractParagraphText(child);
        if (txt) {
          if (sections.length === 0) topLines.push(txt);
          pendingLines.push(txt);
        }
      } else if (child.localName === 'tbl') {
        sections.push({
          preLines: pendingLines,
          rows: parseDocxTableToGrid(child),
        });
        pendingLines = [];
      } else if (child.localName === 'sdt' || child.localName === 'sdtContent') {
        walkElement(child);
      }
    }
  };

  walkElement(body);

  if (sections.length === 0) {
    const allTbls = getAllDescendantsByLocalName(body, 'tbl');
    for (const tbl of allTbls) {
      sections.push({
        preLines: pendingLines,
        rows: parseDocxTableToGrid(tbl),
      });
      pendingLines = [];
    }
  }

  return { topLines, sections };
}

export async function parseTimetableWordLocally(
  file: File,
  weekStartDate: string
): Promise<ParsedPdfResult> {
  const startedAt = performance.now();
  const arrayBuffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(arrayBuffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('File Word không hợp lệ (không tìm thấy word/document.xml).');
  }

  const xmlText = await docFile.async('text');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  const body =
    xmlDoc.getElementsByTagNameNS('*', 'body')[0] ||
    xmlDoc.getElementsByTagName('w:body')[0] ||
    xmlDoc.documentElement;

  const { topLines, sections } = collectBodySections(body);

  if (sections.length === 0) {
    throw new Error('Không tìm thấy bảng Thời khóa biểu nào trong file Word (.docx).');
  }

  const effectiveTopLines = [...topLines];
  if (effectiveTopLines.length === 0 && sections[0]?.rows?.length > 0) {
    for (const row of sections[0].rows) {
      if (row.filter((c) => parseWeekdayHeader(c) !== null).length >= 2) break;
      const joined = row.map((c) => c.trim()).filter(Boolean).join(' ');
      if (joined) effectiveTopLines.push(joined);
      if (effectiveTopLines.length >= 8) break;
    }
  }

  const fallbackName = file.name.replace(/\.[^.]+$/, '').trim() || 'Trường mới từ Word';
  const schoolMeta = extractMetadataFromLines(effectiveTopLines, weekStartDate, fallbackName);

  const allSlots: ParsedPdfResult['slots'] = [];
  let carriedCtx: CarriedMatrixGridContext | null = null;
  let activeMonday = schoolMeta.effectiveMondayDate;
  let activeSubject = '';
  let activeClassName = '';
  let activeTeacher = schoolMeta.defaultTeacherName;

  for (const sec of sections) {
    const hasOwnHeader = sec.rows.some((row) => row.filter((c) => parseWeekdayHeader(c) !== null).length >= 2);
    const isAfternoonCont =
      hasOwnHeader &&
      /buổi\s*chiều|\bchiều\b/i.test(sec.preLines.join(' ')) &&
      !/\bmôn\b/i.test(sec.preLines.join(' '));
    const secMeta = extractSectionMetadata(
      sec.preLines,
      activeMonday,
      hasOwnHeader && !isAfternoonCont ? '' : activeSubject,
      activeTeacher,
      '',
      hasOwnHeader ? activeClassName : activeClassName
    );
    activeMonday = secMeta.effectiveMondayDate;
    activeSubject = secMeta.subject;
    activeClassName = secMeta.className;
    activeTeacher = secMeta.teacherName;

    const res = parse2DGridRows(
      sec.rows,
      activeMonday,
      activeTeacher,
      hasOwnHeader ? null : carriedCtx,
      activeSubject,
      activeClassName
    );
    allSlots.push(...res.slots);
    if (res.matrixContext) {
      carriedCtx = res.matrixContext;
    }
  }

  if (allSlots.length === 0) {
    throw new Error(
      'Chưa nhận diện được tiết học nào trong bảng Word. Vui lòng kiểm tra tiêu đề Thứ / Buổi / Tiết.'
    );
  }

  const finalized = finalizeParsedResult(schoolMeta, allSlots, startedAt);
  const earliest = [...finalized.slots].sort((a, b) => a.slotDate.localeCompare(b.slotDate))[0];
  if (earliest) {
    finalized.effectiveMondayDate = getMondayOfWeek(earliest.slotDate);
  }

  return finalized;
}

function formatExcelCell(cell: XLSX.CellObject | undefined): string {
  if (!cell) return '';
  if (cell.t === 'd' && cell.v instanceof Date) {
    const dt = cell.v;
    const yyyy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    if (yyyy <= 1901) {
      return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
    }
    return `${yyyy}-${mm}-${dd}`;
  }
  if (cell.t === 'n' && typeof cell.v === 'number') {
    if (cell.w && /\d{1,2}[:/.-]\d{2}/.test(cell.w)) {
      return cell.w.trim();
    }
    if (cell.v > 0 && cell.v < 1 && cell.z && /h|m|:/i.test(String(cell.z))) {
      const totalMinutes = Math.round(cell.v * 24 * 60);
      const hh = Math.floor(totalMinutes / 60) % 24;
      const mm = totalMinutes % 60;
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }
  }
  if (typeof cell.w === 'string' && cell.w.trim()) {
    return cell.w.replace(/\s+/g, ' ').trim();
  }
  if (cell.v === undefined || cell.v === null) return '';
  return String(cell.v).replace(/\s+/g, ' ').trim();
}

function sheetTo2DGrid(sheet: XLSX.WorkSheet): string[][] {
  const ref = sheet['!ref'];
  if (!ref) return [];
  const range = XLSX.utils.decode_range(ref);
  const rowCount = range.e.r - range.s.r + 1;
  const colCount = range.e.c - range.s.c + 1;

  const grid: string[][] = Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, () => '')
  );

  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      grid[r - range.s.r][c - range.s.c] = formatExcelCell(sheet[addr]);
    }
  }

  const merges = sheet['!merges'] || [];
  for (const m of merges) {
    const topR = m.s.r - range.s.r;
    const leftC = m.s.c - range.s.c;
    if (topR < 0 || leftC < 0 || topR >= rowCount || leftC >= colCount) continue;
    const val = grid[topR][leftC];
    for (let r = m.s.r; r <= m.e.r; r++) {
      for (let c = m.s.c; c <= m.e.c; c++) {
        const rr = r - range.s.r;
        const cc = c - range.s.c;
        if (rr === topR && cc === leftC) continue;
        if (rr >= 0 && rr < rowCount && cc >= 0 && cc < colCount && !grid[rr][cc]) {
          grid[rr][cc] = '';
        }
      }
    }
    grid[topR][leftC] = val;
  }

  return grid;
}

function extractSheetTopLines(rows: string[][]): string[] {
  const lines: string[] = [];
  for (const row of rows) {
    const hasWeekdayHdr = row.filter((c) => parseWeekdayHeader(c) !== null).length >= 2;
    if (hasWeekdayHdr) break;
    const joined = row.map((c) => c.trim()).filter(Boolean).join(' ');
    if (joined) lines.push(joined);
    if (lines.length >= 10) break;
  }
  return lines;
}

export async function parseTimetableExcelLocally(
  file: File,
  weekStartDate: string
): Promise<ParsedPdfResult> {
  const startedAt = performance.now();
  const arrayBuffer = await file.arrayBuffer();
  const workbook = XLSX.read(arrayBuffer, { type: 'array', cellDates: true });

  if (workbook.SheetNames.length === 0) {
    throw new Error('File Excel không có sheet dữ liệu nào.');
  }

  const sheetGrids: Array<{ name: string; rows: string[][] }> = workbook.SheetNames.map((name) => ({
    name,
    rows: sheetTo2DGrid(workbook.Sheets[name]),
  }));

  let firstHeaderLines: string[] = [];
  for (const sg of sheetGrids) {
    if (sg.rows.length === 0) continue;
    firstHeaderLines = extractSheetTopLines(sg.rows);
    if (firstHeaderLines.length > 0) break;
  }

  const fallbackName = file.name.replace(/\.[^.]+$/, '').trim() || 'Trường mới từ Excel';
  const schoolMeta = extractMetadataFromLines(firstHeaderLines, weekStartDate, fallbackName);

  const allSlots: ParsedPdfResult['slots'] = [];
  let carriedCtx: CarriedMatrixGridContext | null = null;
  let activeSheetMonday = schoolMeta.effectiveMondayDate;

  for (const sg of sheetGrids) {
    if (sg.rows.length === 0) continue;
    const topLines = extractSheetTopLines(sg.rows);
    const sheetMeta = extractSectionMetadata(
      topLines,
      activeSheetMonday,
      '',
      schoolMeta.defaultTeacherName,
      sg.name
    );
    activeSheetMonday = sheetMeta.effectiveMondayDate;

    // Check if this sheet has its own weekday/tabular header; if not, it may be a continuation sheet
    const hasOwnHeader = sg.rows.some((row) => row.filter((c) => parseWeekdayHeader(c) !== null).length >= 2);
    const res = parse2DGridRows(
      sg.rows,
      sheetMeta.effectiveMondayDate,
      sheetMeta.teacherName,
      hasOwnHeader ? null : carriedCtx,
      sheetMeta.subject,
      sheetMeta.className
    );
    allSlots.push(...res.slots);
    if (res.matrixContext) {
      carriedCtx = res.matrixContext;
    }
  }

  if (allSlots.length === 0) {
    throw new Error(
      'Chưa nhận diện được tiết học nào trong file Excel. Vui lòng kiểm tra tiêu đề Thứ / Buổi / Tiết hoặc cột Ngày / Lớp.'
    );
  }

  const finalized = finalizeParsedResult(schoolMeta, allSlots, startedAt);
  const earliest = [...finalized.slots].sort((a, b) => a.slotDate.localeCompare(b.slotDate))[0];
  if (earliest) {
    finalized.effectiveMondayDate = getMondayOfWeek(earliest.slotDate);
  }

  return finalized;
}
