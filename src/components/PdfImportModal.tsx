import { useEffect, useMemo, useState, type ClipboardEvent, type DragEvent } from 'react';
import {
  FileUp,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
  Plus,
  Trash2,
  Zap,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  List,
  Pencil,
} from 'lucide-react';
import { addDaysIso, apiFetch, getMondayOfWeek, getTodayIso } from '../lib/api';
import {
  parseTimetablePdfLocally,
  preloadLocalPdfParser,
  renderPdfPagesToImages,
} from '../lib/localPdfParser';
import { parseTimetableExcelLocally, parseTimetableWordLocally } from '../lib/officeParser';
import { SearchableSelect } from './SearchableSelect';
import { SubjectFilterDropdown, type SubjectItemInfo } from './SubjectFilterDropdown';
import type { ParsedPdfResult, School, Teacher } from '../types';

interface PdfImportModalProps {
  open: boolean;
  schools: School[];
  teachers: Teacher[];
  onClose: () => void;
  onSuccess: (info?: { schoolId?: number; weekStartDate?: string }) => void;
}

type ImportFileKind = 'pdf' | 'word' | 'excel' | 'image';
type ParseSource = 'local_pdf' | 'local_word' | 'local_excel' | 'ai_pdf' | 'ai_image';

const DAY_NAMES = ['', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];

const DEFAULT_GRID_PERIOD_TIMES: Record<'morning' | 'afternoon', Record<number, { start: string; end: string }>> = {
  morning: {
    1: { start: '07:15', end: '08:00' },
    2: { start: '08:05', end: '08:50' },
    3: { start: '09:05', end: '09:50' },
    4: { start: '09:55', end: '10:40' },
    5: { start: '10:45', end: '11:30' },
    6: { start: '11:35', end: '12:15' },
  },
  afternoon: {
    1: { start: '13:30', end: '14:15' },
    2: { start: '14:20', end: '15:05' },
    3: { start: '15:20', end: '16:05' },
    4: { start: '16:10', end: '16:55' },
    5: { start: '17:00', end: '17:45' },
    6: { start: '17:50', end: '18:30' },
  },
};

function normalizeSchoolKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeSubjectKey(name: string): string {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function formatDdMm(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

function formatDdMmYyyy(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split('-').map(Number);
  const [y2, m2, d2] = toIso.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86400000);
}

function detectImportFileKind(file: File): ImportFileKind | 'legacy_doc' | null {
  const lower = file.name.toLowerCase();
  const mime = (file.type || '').toLowerCase();
  if (lower.endsWith('.pdf') || mime === 'application/pdf') return 'pdf';
  if (
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp)$/i.test(lower)
  ) {
    return 'image';
  }
  if (
    lower.endsWith('.docx') ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'word';
  }
  if (lower.endsWith('.doc') || mime === 'application/msword') {
    return 'legacy_doc';
  }
  if (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.xlsm') ||
    lower.endsWith('.csv') ||
    mime.includes('spreadsheetml') ||
    mime.includes('ms-excel') ||
    mime === 'text/csv'
  ) {
    return 'excel';
  }
  return null;
}

function parseSlotSessionAndPeriod(periodName: string, startTime: string): {
  session: 'morning' | 'afternoon';
  periodNum: number;
} {
  const pLower = (periodName || '').toLowerCase();
  const isAfternoon =
    pLower.includes('chiều') ||
    pLower.includes('afternoon') ||
    (!pLower.includes('sáng') && Number((startTime || '08:00').split(':')[0]) >= 12);
  const m = (periodName || '').match(/tiết\s*(\d+)/i);
  let periodNum = m ? Number(m[1]) : 0;
  if (periodNum < 1 || periodNum > 6) {
    const [hh, mm] = (startTime || '08:00').split(':').map(Number);
    const mins = hh * 60 + mm;
    if (!isAfternoon) {
      if (mins < 8 * 60 + 5) periodNum = 1;
      else if (mins < 9 * 60) periodNum = 2;
      else if (mins < 9 * 60 + 55) periodNum = 3;
      else if (mins < 10 * 60 + 45) periodNum = 4;
      else periodNum = 5;
    } else {
      if (mins < 14 * 60 + 20) periodNum = 1;
      else if (mins < 15 * 60 + 15) periodNum = 2;
      else if (mins < 16 * 60 + 10) periodNum = 3;
      else if (mins < 17 * 60) periodNum = 4;
      else periodNum = 5;
    }
  }
  return { session: isAfternoon ? 'afternoon' : 'morning', periodNum };
}

function mergeParsedTimetableResults(
  results: ParsedPdfResult[],
  fallbackMonday: string,
  startedAtMs: number
): ParsedPdfResult {
  const first = results[0];
  let schoolName = '';
  let schoolAddress = '';
  let schoolPhone = '';
  let schoolMapLink = '';
  const detectedSet = new Set<string>();
  const slotMap = new Map<string, ParsedPdfResult['slots'][number]>();

  for (const res of results) {
    const rawName = (res.school?.name || '').trim();
    if (
      !schoolName ||
      (/^trường mới từ/i.test(schoolName) && rawName && !/^trường mới từ/i.test(rawName))
    ) {
      schoolName = rawName;
    }
    if (!schoolAddress && res.school?.address) schoolAddress = res.school.address.trim();
    if (!schoolPhone && res.school?.phone) schoolPhone = res.school.phone.trim();
    if (!schoolMapLink && res.school?.mapLink) schoolMapLink = res.school.mapLink.trim();

    for (const subj of res.detectedSubjects ?? []) {
      const cleaned = subj.trim();
      if (cleaned) detectedSet.add(cleaned);
    }

    for (const slot of res.slots ?? []) {
      const cleanedSubject = (slot.subject || '').trim() || 'English';
      detectedSet.add(cleanedSubject);
      const key = `${slot.className.trim().toLowerCase()}|${slot.slotDate}|${slot.startTime}|${slot.endTime}|${cleanedSubject.toLowerCase()}`;
      const existing = slotMap.get(key);
      if (!existing) {
        slotMap.set(key, { ...slot, subject: cleanedSubject });
      } else {
        if (!existing.teacherName && slot.teacherName) existing.teacherName = slot.teacherName;
        if (!existing.room && slot.room) existing.room = slot.room;
      }
    }
  }

  const mergedSlots = Array.from(slotMap.values()).sort((a, b) => {
    if (a.slotDate !== b.slotDate) return a.slotDate.localeCompare(b.slotDate);
    if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
    if (a.subject !== b.subject) return a.subject.localeCompare(b.subject, 'vi');
    return a.className.localeCompare(b.className, 'vi', { numeric: true });
  });

  const classMap = new Map<string, ParsedPdfResult['classes'][number]>();
  for (const res of results) {
    for (const cls of res.classes ?? []) {
      const key = cls.name.trim().toLowerCase();
      if (key && !classMap.has(key)) {
        classMap.set(key, cls);
      }
    }
  }
  for (const slot of mergedSlots) {
    const key = slot.className.trim().toLowerCase();
    if (key && !classMap.has(key)) {
      const m = slot.className.match(/^(\d{1,2})\b|^(\d{1,2})[A-Za-zÀ-ỹ/_.-]/);
      const num = m ? Number(m[1] || m[2]) : NaN;
      classMap.set(key, {
        name: slot.className,
        gradeLevel: !Number.isNaN(num) && num >= 1 && num <= 12 ? `Khối ${num}` : '',
        room: slot.room || '',
      });
    }
  }

  const classes = Array.from(classMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name, 'vi', { numeric: true })
  );

  const effectiveMondayDate =
    mergedSlots.length > 0
      ? getMondayOfWeek(mergedSlots[0].slotDate)
      : first?.effectiveMondayDate || fallbackMonday;

  return {
    school: {
      name: schoolName || 'Trường mới từ PDF',
      address: schoolAddress,
      phone: schoolPhone,
      mapLink: schoolMapLink,
    },
    classes,
    slots: mergedSlots,
    effectiveMondayDate,
    parseMs: Math.round(performance.now() - startedAtMs),
    detectedSubjects: Array.from(detectedSet),
    skippedSubjects: [],
  };
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  });

  await Promise.all(runners);
  return results;
}

export function PdfImportModal({ open, schools, teachers, onClose, onSuccess }: PdfImportModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [fileKind, setFileKind] = useState<ImportFileKind>('pdf');
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string>('');
  const [dragging, setDragging] = useState(false);
  const [weekStartDate, setWeekStartDate] = useState<string>(getMondayOfWeek(getTodayIso()));
  const [targetSchoolId, setTargetSchoolId] = useState<string>('');
  const [defaultTeacherId, setDefaultTeacherId] = useState<string>('');
  const [defaultAssistantId, setDefaultAssistantId] = useState<string>('');
  const [parsing, setParsing] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [parseSource, setParseSource] = useState<ParseSource | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');
  const [parsed, setParsed] = useState<ParsedPdfResult | null>(null);
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>([]);
  const [editingGridSlot, setEditingGridSlot] = useState<{
    idx: number | null;
    draft: ParsedPdfResult['slots'][number];
  } | null>(null);

  // Pagination: 1 subject / week per page
  const [paginationMode, setPaginationMode] = useState<'paged' | 'all'>('paged');
  const [currentPageIdx, setCurrentPageIdx] = useState<number>(0);
  const [previewLayout, setPreviewLayout] = useState<'grid' | 'table'>('grid');

  useEffect(() => {
    if (open) {
      preloadLocalPdfParser();
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
    };
  }, [imagePreviewUrl]);

  useEffect(() => {
    if (!parsing) return;
    const start = Date.now();
    setElapsedMs(0);
    const id = window.setInterval(() => {
      setElapsedMs(Date.now() - start);
    }, 100);
    return () => window.clearInterval(id);
  }, [parsing]);

  const subjectInfos = useMemo<SubjectItemInfo[]>(() => {
    if (!parsed) return [];
    const map = new Map<string, { name: string; slotCount: number; weeks: Set<string> }>();
    for (const slot of parsed.slots) {
      const displayName = (slot.subject || '').trim() || 'Chưa rõ môn';
      const key = normalizeSubjectKey(displayName);
      const weekMon = /^\d{4}-\d{2}-\d{2}$/.test(slot.slotDate)
        ? getMondayOfWeek(slot.slotDate)
        : weekStartDate;
      const existing = map.get(key);
      if (existing) {
        existing.slotCount += 1;
        existing.weeks.add(weekMon);
      } else {
        map.set(key, { name: displayName, slotCount: 1, weeks: new Set([weekMon]) });
      }
    }
    return Array.from(map.values())
      .map((item) => ({
        name: item.name,
        slotCount: item.slotCount,
        weekCount: item.weeks.size,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [parsed, weekStartDate]);

  const selectedSubjectKeySet = useMemo(
    () => new Set(selectedSubjects.map((s) => normalizeSubjectKey(s))),
    [selectedSubjects]
  );

  const activeSlotEntries = useMemo(() => {
    if (!parsed) return [];
    return parsed.slots
      .map((slot, idx) => ({ slot, idx }))
      .filter(({ slot }) =>
        selectedSubjectKeySet.has(normalizeSubjectKey((slot.subject || '').trim() || 'Chưa rõ môn'))
      );
  }, [parsed, selectedSubjectKeySet]);

  const weekSubjectPages = useMemo(() => {
    if (!parsed) return [];
    const pageMap = new Map<
      string,
      {
        key: string;
        weekMonday: string;
        subject: string;
        slotIndices: number[];
      }
    >();

    activeSlotEntries.forEach(({ slot, idx }) => {
      const weekMonday = /^\d{4}-\d{2}-\d{2}$/.test(slot.slotDate)
        ? getMondayOfWeek(slot.slotDate)
        : weekStartDate;
      const subject = (slot.subject || '').trim() || 'Chưa rõ môn';
      const key = `${weekMonday}|${subject}`;
      const existing = pageMap.get(key);
      if (existing) {
        existing.slotIndices.push(idx);
      } else {
        pageMap.set(key, { key, weekMonday, subject, slotIndices: [idx] });
      }
    });

    return Array.from(pageMap.values()).sort((a, b) => {
      if (a.weekMonday !== b.weekMonday) return a.weekMonday.localeCompare(b.weekMonday);
      return a.subject.localeCompare(b.subject, 'vi');
    });
  }, [parsed, activeSlotEntries, weekStartDate]);

  const uniqueWeeks = useMemo(
    () => Array.from(new Set(weekSubjectPages.map((p) => p.weekMonday))).sort(),
    [weekSubjectPages]
  );

  const uniqueSubjects = useMemo(
    () => Array.from(new Set(weekSubjectPages.map((p) => p.subject))).sort((a, b) => a.localeCompare(b, 'vi')),
    [weekSubjectPages]
  );

  const activeClasses = useMemo(() => {
    if (!parsed) return [];
    const usedKeys = new Set(
      activeSlotEntries.map(({ slot }) => slot.className.trim().toLowerCase()).filter(Boolean)
    );
    const classMap = new Map<string, ParsedPdfResult['classes'][number]>();
    for (const c of parsed.classes) {
      const k = c.name.trim().toLowerCase();
      if (usedKeys.has(k) && !classMap.has(k)) {
        classMap.set(k, c);
      }
    }
    for (const { slot } of activeSlotEntries) {
      const k = slot.className.trim().toLowerCase();
      if (k && !classMap.has(k)) {
        const m = slot.className.match(/^(\d{1,2})\b|^(\d{1,2})[A-Za-zÀ-ỹ/_.-]/);
        const num = m ? Number(m[1] || m[2]) : NaN;
        classMap.set(k, {
          name: slot.className,
          gradeLevel: !Number.isNaN(num) && num >= 1 && num <= 12 ? `Khối ${num}` : '',
          room: slot.room || '',
        });
      }
    }
    return Array.from(classMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'vi', { numeric: true })
    );
  }, [parsed, activeSlotEntries]);

  const safePageIdx =
    weekSubjectPages.length > 0 ? Math.min(currentPageIdx, weekSubjectPages.length - 1) : 0;
  const activePage = weekSubjectPages[safePageIdx] || null;

  const visiblePreviewSlots = useMemo(() => {
    if (!parsed) return [];
    if (paginationMode === 'all' || !activePage) {
      return activeSlotEntries;
    }
    return activePage.slotIndices
      .filter((idx) => Boolean(parsed.slots[idx]))
      .map((idx) => ({ slot: parsed.slots[idx], idx }));
  }, [parsed, paginationMode, activePage, activeSlotEntries]);

  if (!open) return null;

  const mainTeachers = teachers.filter((t) => (t.teacher_type ?? 'main') !== 'assistant');
  const assistantTeachers = teachers.filter((t) => t.teacher_type === 'assistant');

  const applyParsedPreview = (nextParsed: ParsedPdfResult, source: ParseSource) => {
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
    const subjMap = new Map<string, string>();
    for (const s of nextParsed.slots ?? []) {
      const displayName = (s.subject || '').trim() || 'Chưa rõ môn';
      const key = normalizeSubjectKey(displayName);
      if (!subjMap.has(key)) subjMap.set(key, displayName);
    }
    setSelectedSubjects(
      Array.from(subjMap.values()).sort((a, b) => a.localeCompare(b, 'vi'))
    );
    setEditingGridSlot(null);
    setCurrentPageIdx(0);
    setPaginationMode('paged');
    setPreviewLayout('grid');
    setParseSource(source);
    setParsed(nextParsed);
  };

  const uploadForAiParse = async (
    fileOrBlob: Blob,
    fileName: string,
    effectiveMonday: string,
    contextHint?: Record<string, unknown>
  ): Promise<ParsedPdfResult> => {
    const formData = new FormData();
    formData.append('file', fileOrBlob, fileName);
    formData.append('weekStartDate', effectiveMonday);
    if (contextHint) {
      formData.append('contextHint', JSON.stringify(contextHint));
    }
    const res = await apiFetch<{ parsed: ParsedPdfResult }>('/api/pdf/parse-timetable', {
      method: 'POST',
      body: formData,
    });
    return res.parsed;
  };

  const runPdfWithPageImages = async (
    pdfFile: File,
    effectiveMonday: string,
    options?: { onlyPages?: number[]; baseLocalResult?: ParsedPdfResult }
  ): Promise<ParsedPdfResult> => {
    const startedAtMs = performance.now();
    try {
      setProgressMsg('Đang tách từng trang PDF thành ảnh nét cao...');
      const renderedPages = await renderPdfPagesToImages(pdfFile, options?.onlyPages);
      if (renderedPages.length === 0) {
        return await uploadForAiParse(pdfFile, pdfFile.name, effectiveMonday);
      }

      const totalPagesToAi = renderedPages.length;

      if (options?.baseLocalResult) {
        const base = options.baseLocalResult;
        const lastLocalSlot = base.slots[base.slots.length - 1];
        const hint = {
          schoolName: base.school?.name || '',
          effectiveMondayDate: base.effectiveMondayDate || effectiveMonday,
          columnLayoutSummary: base.columnLayoutSummary || '',
          lastSubject: lastLocalSlot?.subject || '',
          lastTeacherName: lastLocalSlot?.teacherName || '',
          totalPages: totalPagesToAi,
        };

        let done = 0;
        setProgressMsg(`Đang đọc song song ${totalPagesToAi} trang scan bằng AI...`);
        const pageResults = await runWithConcurrency(renderedPages, 3, async (pg) => {
          const parsedPg = await uploadForAiParse(
            pg.blob,
            `${pdfFile.name}-page-${pg.pageNumber}.jpg`,
            effectiveMonday,
            { ...hint, pageNumber: pg.pageNumber }
          );
          done += 1;
          setProgressMsg(`Đã đọc xong ${done}/${totalPagesToAi} trang scan...`);
          return parsedPg;
        });

        return mergeParsedTimetableResults([base, ...pageResults], effectiveMonday, startedAtMs);
      }

      // Standard scanned PDF: parse first page to capture header/column layout & school metadata
      const firstPage = renderedPages[0];
      setProgressMsg(
        totalPagesToAi > 1
          ? `Đang đọc trang ${firstPage.pageNumber}/${totalPagesToAi} (lấy tiêu đề cột & trường)...`
          : 'Đang nhận diện toàn bộ thời khóa biểu bằng AI...'
      );

      const firstParsed = await uploadForAiParse(
        firstPage.blob,
        `${pdfFile.name}-page-${firstPage.pageNumber}.jpg`,
        effectiveMonday
      );

      if (renderedPages.length === 1) {
        return {
          ...firstParsed,
          parseMs: Math.round(performance.now() - startedAtMs),
        };
      }

      const restPages = renderedPages.slice(1);
      const hint = {
        schoolName: firstParsed.school?.name || '',
        effectiveMondayDate: firstParsed.effectiveMondayDate || effectiveMonday,
        columnLayoutSummary: firstParsed.columnLayoutSummary || '',
        lastSubject:
          firstParsed.lastSubject ||
          firstParsed.slots[firstParsed.slots.length - 1]?.subject ||
          '',
        lastTeacherName:
          firstParsed.lastTeacherName ||
          firstParsed.slots[firstParsed.slots.length - 1]?.teacherName ||
          '',
        totalPages: totalPagesToAi,
      };

      let completedRest = 0;
      setProgressMsg(`Đang đọc song song ${restPages.length} trang còn lại...`);
      const restResults = await runWithConcurrency(restPages, 3, async (pg) => {
        const parsedPg = await uploadForAiParse(
          pg.blob,
          `${pdfFile.name}-page-${pg.pageNumber}.jpg`,
          effectiveMonday,
          { ...hint, pageNumber: pg.pageNumber }
        );
        completedRest += 1;
        setProgressMsg(
          `Đang đọc song song trang còn lại (${completedRest}/${restPages.length})...`
        );
        return parsedPg;
      });

      return mergeParsedTimetableResults([firstParsed, ...restResults], effectiveMonday, startedAtMs);
    } catch (renderErr) {
      if (options?.baseLocalResult) {
        throw renderErr;
      }
      // Graceful fallback to direct PDF upload if canvas rendering fails
      setProgressMsg('Đang gửi trực tiếp file PDF lên AI...');
      return await uploadForAiParse(pdfFile, pdfFile.name, effectiveMonday);
    }
  };

  const runParseFile = async (selectedFile: File, overrideMonday?: string) => {
    const kind = detectImportFileKind(selectedFile);
    if (kind === 'legacy_doc') {
      setError(
        'File Word định dạng cũ (.doc) chưa đọc trực tiếp được. Vui lòng lưu file sang .docx (Word mới) hoặc xuất ra .pdf rồi tải lên.'
      );
      return;
    }
    if (!kind) {
      setError(
        'Chỉ hỗ trợ hình ảnh (.png, .jpg, .webp...), PDF (.pdf), Word (.docx) hoặc Excel (.xlsx, .xls, .csv).'
      );
      return;
    }

    if (imagePreviewUrl) {
      URL.revokeObjectURL(imagePreviewUrl);
      setImagePreviewUrl('');
    }
    if (kind === 'image') {
      setImagePreviewUrl(URL.createObjectURL(selectedFile));
    }

    setFile(selectedFile);
    setFileKind(kind);
    setError('');
    setProgressMsg('');
    const effectiveMonday = overrideMonday || weekStartDate;

    // 1. Word (.docx) & Excel (.xlsx/.xls/.csv): instant local browser parsing
    if (kind === 'word') {
      try {
        const result = await parseTimetableWordLocally(selectedFile, effectiveMonday);
        applyParsedPreview(result, 'local_word');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Không thể đọc file Word.');
      }
      return;
    }

    if (kind === 'excel') {
      try {
        const result = await parseTimetableExcelLocally(selectedFile, effectiveMonday);
        applyParsedPreview(result, 'local_excel');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Không thể đọc file Excel.');
      }
      return;
    }

    // 2. PDF: instant local browser parsing first (plus hybrid scanned-page handling)
    let hybridScannedPages: number[] | undefined;
    let hybridLocalResult: ParsedPdfResult | undefined;

    if (kind === 'pdf') {
      try {
        const localOutcome = await parseTimetablePdfLocally(selectedFile, effectiveMonday);
        if (!localOutcome.needsAiFallback && localOutcome.parsed) {
          if (localOutcome.scannedPageNumbers && localOutcome.scannedPageNumbers.length > 0) {
            hybridScannedPages = localOutcome.scannedPageNumbers;
            hybridLocalResult = localOutcome.parsed;
          } else {
            applyParsedPreview(localOutcome.parsed, 'local_pdf');
            return;
          }
        }
      } catch {
        // Fall back to server AI parser if local parsing fails unexpectedly
      }
    }

    // 3. Images & Scanned/Hybrid PDFs: page-split parallel AI vision extraction
    setParsing(true);
    try {
      if (kind === 'image') {
        setProgressMsg(`Đang nhận diện thời khóa biểu từ hình ảnh ${selectedFile.name}...`);
        const parsedImg = await uploadForAiParse(selectedFile, selectedFile.name, effectiveMonday);
        applyParsedPreview(parsedImg, 'ai_image');
      } else if (hybridLocalResult && hybridScannedPages && hybridScannedPages.length > 0) {
        const merged = await runPdfWithPageImages(selectedFile, effectiveMonday, {
          onlyPages: hybridScannedPages,
          baseLocalResult: hybridLocalResult,
        });
        applyParsedPreview(merged, 'ai_pdf');
      } else {
        const parsedPdf = await runPdfWithPageImages(selectedFile, effectiveMonday);
        applyParsedPreview(parsedPdf, 'ai_pdf');
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : kind === 'image'
            ? 'Không thể đọc thời khóa biểu từ hình ảnh.'
            : 'Không thể đọc file PDF.'
      );
    } finally {
      setParsing(false);
      setProgressMsg('');
    }
  };

  const handleWeekChangeOnPreview = (newMondayInput: string) => {
    const monday = /^\d{4}-\d{2}-\d{2}$/.test(newMondayInput)
      ? getMondayOfWeek(newMondayInput)
      : weekStartDate;
    const shiftDays =
      /^\d{4}-\d{2}-\d{2}$/.test(weekStartDate) && /^\d{4}-\d{2}-\d{2}$/.test(monday)
        ? diffDaysIso(weekStartDate, monday)
        : 0;
    setWeekStartDate(monday);
    if (parsed) {
      setParsed({
        ...parsed,
        effectiveMondayDate: monday,
        slots: parsed.slots.map((s) => ({
          ...s,
          slotDate:
            shiftDays !== 0 && /^\d{4}-\d{2}-\d{2}$/.test(s.slotDate)
              ? addDaysIso(s.slotDate, shiftDays)
              : addDaysIso(monday, Math.max(0, (s.dayOfWeek || 1) - 1)),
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

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (parsed || parsing) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const pastedFile = item.getAsFile();
        if (pastedFile && detectImportFileKind(pastedFile)) {
          e.preventDefault();
          const namedFile =
            pastedFile.name && pastedFile.name !== 'image.png'
              ? pastedFile
              : new File([pastedFile], `anh-tkb-${Date.now()}.png`, {
                  type: pastedFile.type || 'image/png',
                });
          void runParseFile(namedFile);
          return;
        }
      }
    }
  };

  const runDeepAiParse = async () => {
    if (!file || parsing) return;
    setError('');
    setParsed(null);
    setProgressMsg('');
    setParsing(true);
    try {
      if (fileKind === 'pdf') {
        const result = await runPdfWithPageImages(file, weekStartDate);
        applyParsedPreview(result, 'ai_pdf');
      } else {
        setProgressMsg(`Đang quét sâu bằng AI cho ${file.name}...`);
        const result = await uploadForAiParse(file, file.name, weekStartDate);
        applyParsedPreview(result, fileKind === 'image' ? 'ai_image' : 'ai_pdf');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể phân tích bằng AI.');
    } finally {
      setParsing(false);
      setProgressMsg('');
    }
  };

  const rebuildParsedAfterSlotFilter = (
    baseParsed: ParsedPdfResult,
    nextSlots: ParsedPdfResult['slots']
  ): ParsedPdfResult => {
    const usedClassKeys = new Set(
      nextSlots.map((s) => s.className.trim().toLowerCase()).filter(Boolean)
    );
    const nextClasses = baseParsed.classes.filter((c) =>
      usedClassKeys.has(c.name.trim().toLowerCase())
    );
    const nextDetected = Array.from(
      new Set(nextSlots.map((s) => (s.subject || '').trim()).filter(Boolean))
    );
    return {
      ...baseParsed,
      slots: nextSlots,
      classes: nextClasses,
      detectedSubjects: nextDetected,
    };
  };

  const handleToggleSubject = (subjectName: string) => {
    const key = normalizeSubjectKey(subjectName);
    setSelectedSubjects((prev) => {
      const exists = prev.some((s) => normalizeSubjectKey(s) === key);
      if (exists) {
        return prev.filter((s) => normalizeSubjectKey(s) !== key);
      }
      return [...prev, subjectName];
    });
    setCurrentPageIdx(0);
  };

  const handleSelectOnlySubject = (subjectName: string) => {
    setSelectedSubjects([subjectName]);
    setCurrentPageIdx(0);
  };

  const handleSelectAllSubjects = () => {
    setSelectedSubjects(subjectInfos.map((s) => s.name));
    setCurrentPageIdx(0);
  };

  const handleClearAllSubjects = () => {
    setSelectedSubjects([]);
    setCurrentPageIdx(0);
  };

  const handleDeleteSubject = (subjectName: string) => {
    if (!parsed) return;
    const targetKey = normalizeSubjectKey(subjectName);
    const remainingSlots = parsed.slots.filter(
      (s) => normalizeSubjectKey((s.subject || '').trim() || 'Chưa rõ môn') !== targetKey
    );
    setParsed(rebuildParsedAfterSlotFilter(parsed, remainingSlots));
    setSelectedSubjects((prev) => prev.filter((s) => normalizeSubjectKey(s) !== targetKey));
    setCurrentPageIdx(0);
  };

  const handleDeleteUnselectedSubjects = () => {
    if (!parsed) return;
    const keptSlots = parsed.slots.filter((s) =>
      selectedSubjectKeySet.has(normalizeSubjectKey((s.subject || '').trim() || 'Chưa rõ môn'))
    );
    setParsed(rebuildParsedAfterSlotFilter(parsed, keptSlots));
    setCurrentPageIdx(0);
  };

  const handleCommit = async () => {
    if (!parsed) return;
    const slotsToCommit = activeSlotEntries.map((e) => e.slot);
    if (slotsToCommit.length === 0) {
      setError('Vui lòng chọn ít nhất 1 môn học để lưu vào thời khóa biểu.');
      return;
    }
    setError('');
    setCommitting(true);
    try {
      const commitRes = await apiFetch<{ ok: boolean; schoolId: number }>('/api/pdf/commit-timetable', {
        method: 'POST',
        body: JSON.stringify({
          school: parsed.school,
          classes: activeClasses,
          slots: slotsToCommit,
          targetSchoolId: targetSchoolId ? Number(targetSchoolId) : null,
          defaultTeacherId: defaultTeacherId ? Number(defaultTeacherId) : null,
          defaultAssistantId: defaultAssistantId ? Number(defaultAssistantId) : null,
        }),
      });
      const firstWeekMonday = uniqueWeeks[0] || weekStartDate;
      setParsed(null);
      setSelectedSubjects([]);
      setFile(null);
      if (imagePreviewUrl) {
        URL.revokeObjectURL(imagePreviewUrl);
        setImagePreviewUrl('');
      }
      setDefaultTeacherId('');
      setDefaultAssistantId('');
      setCurrentPageIdx(0);
      onSuccess({
        schoolId: commitRes?.schoolId || (targetSchoolId ? Number(targetSchoolId) : undefined),
        weekStartDate: firstWeekMonday,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khi lưu dữ liệu thời khóa biểu.');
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
    if (key === 'subject') {
      const subjDisplay = String(val || '').trim() || 'Chưa rõ môn';
      const subjKey = normalizeSubjectKey(subjDisplay);
      if (!selectedSubjectKeySet.has(subjKey)) {
        setSelectedSubjects((prev) => [...prev, subjDisplay]);
      }
    }
    setParsed({ ...parsed, slots: nextSlots });
  };

  const removeSlot = (idx: number) => {
    if (!parsed) return;
    setParsed({ ...parsed, slots: parsed.slots.filter((_, i) => i !== idx) });
  };

  const openCreateSlotInGridCell = (
    sessionKey: 'morning' | 'afternoon',
    pNum: number,
    dow: number,
    weekMon: string
  ) => {
    const defaults = DEFAULT_GRID_PERIOD_TIMES[sessionKey][pNum] ?? DEFAULT_GRID_PERIOD_TIMES[sessionKey][1];
    const targetSubj =
      activePage?.subject || selectedSubjects[0] || uniqueSubjects[0] || subjectInfos[0]?.name || 'IC3';
    setEditingGridSlot({
      idx: null,
      draft: {
        className: activeClasses[0]?.name || parsed?.classes[0]?.name || '1A1',
        dayOfWeek: dow,
        slotDate: addDaysIso(weekMon, dow - 1),
        periodName: `${sessionKey === 'afternoon' ? 'Chiều' : 'Sáng'} - Tiết ${pNum}`,
        startTime: defaults.start,
        endTime: defaults.end,
        subject: targetSubj,
        teacherName: '',
        room: '',
      },
    });
  };

  const handleSaveGridSlot = () => {
    if (!parsed || !editingGridSlot) return;
    const cleanedClass = editingGridSlot.draft.className.trim();
    const cleanedSubject = editingGridSlot.draft.subject.trim() || 'Chưa rõ môn';
    if (!cleanedClass) return;

    const normalizedDraft: ParsedPdfResult['slots'][number] = {
      ...editingGridSlot.draft,
      className: cleanedClass,
      subject: cleanedSubject,
      teacherName: editingGridSlot.draft.teacherName.trim(),
      room: editingGridSlot.draft.room.trim(),
    };

    const subjKey = normalizeSubjectKey(cleanedSubject);
    if (!selectedSubjectKeySet.has(subjKey)) {
      setSelectedSubjects((prev) => [...prev, cleanedSubject]);
    }

    const nextSlots = [...parsed.slots];
    if (editingGridSlot.idx === null) {
      nextSlots.push(normalizedDraft);
    } else if (editingGridSlot.idx >= 0 && editingGridSlot.idx < nextSlots.length) {
      nextSlots[editingGridSlot.idx] = normalizedDraft;
    }

    setParsed({ ...parsed, slots: nextSlots });
    setEditingGridSlot(null);
  };

  const matchedTargetSchool = targetSchoolId
    ? schools.find((s) => String(s.id) === targetSchoolId) || null
    : null;

  const parseSourceLabel =
    parseSource === 'local_word'
      ? `Đọc tức thì từ Word (${parsed?.parseMs ?? 0}ms)`
      : parseSource === 'local_excel'
        ? `Đọc tức thì từ Excel (${parsed?.parseMs ?? 0}ms)`
        : parseSource === 'local_pdf'
          ? `Đọc tức thì từ PDF (${parsed?.parseMs ?? 0}ms)`
          : parseSource === 'ai_image'
            ? `Đọc xong từ Hình ảnh${typeof parsed?.parseMs === 'number' ? ` (${(parsed.parseMs / 1000).toFixed(2)}s)` : ''}`
            : `Đọc xong từ PDF scan${typeof parsed?.parseMs === 'number' ? ` (${(parsed.parseMs / 1000).toFixed(2)}s)` : ''}`;

  const renderPaginatedGrid = () => {
    const slotsToRender = visiblePreviewSlots;
    const hasSunday = slotsToRender.some(({ slot }) => slot.dayOfWeek === 7);
    const days = hasSunday
      ? [
          { dow: 1, label: 'THỨ 2' },
          { dow: 2, label: 'THỨ 3' },
          { dow: 3, label: 'THỨ 4' },
          { dow: 4, label: 'THỨ 5' },
          { dow: 5, label: 'THỨ 6' },
          { dow: 6, label: 'THỨ 7' },
          { dow: 7, label: 'CHỦ NHẬT' },
        ]
      : [
          { dow: 1, label: 'THỨ 2' },
          { dow: 2, label: 'THỨ 3' },
          { dow: 3, label: 'THỨ 4' },
          { dow: 4, label: 'THỨ 5' },
          { dow: 5, label: 'THỨ 6' },
          { dow: 6, label: 'THỨ 7' },
        ];

    const renderSessionBlock = (sessionKey: 'morning' | 'afternoon', title: string) => {
      const sessionSlots = slotsToRender.filter(
        ({ slot }) => parseSlotSessionAndPeriod(slot.periodName, slot.startTime).session === sessionKey
      );
      const maxPeriod = Math.max(
        5,
        ...sessionSlots.map(({ slot }) => parseSlotSessionAndPeriod(slot.periodName, slot.startTime).periodNum)
      );
      const periodNums = Array.from({ length: Math.min(6, maxPeriod) }, (_, i) => i + 1);
      const weekMon = activePage?.weekMonday || uniqueWeeks[0] || weekStartDate;

      return (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-800">{title}</span>
            <span className="text-[11px] text-slate-500">
              {sessionSlots.length} tiết · bấm vào tiết để sửa hoặc bấm + để thêm
            </span>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-300">
            <table className="w-full min-w-[680px] table-fixed border-collapse bg-white text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-800">
                  <th className="w-16 border-b border-r border-slate-300 px-2 py-1.5 text-center font-bold">
                    TIẾT
                  </th>
                  {days.map((d) => (
                    <th key={d.dow} className="border-b border-r last:border-r-0 border-slate-300 px-2 py-1.5 text-center font-bold">
                      <div>{d.label}</div>
                      {paginationMode === 'paged' && activePage && (
                        <div className="font-mono-num text-[10px] font-normal text-slate-500">
                          {formatDdMm(addDaysIso(weekMon, d.dow - 1))}
                        </div>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {periodNums.map((pNum) => (
                  <tr key={pNum} className="border-b last:border-b-0 border-slate-200">
                    <td className="border-r border-slate-300 bg-slate-50 px-2 py-2 text-center font-semibold text-slate-700">
                      Tiết {pNum}
                    </td>
                    {days.map((d) => {
                      const items = sessionSlots.filter(({ slot }) => {
                        const meta = parseSlotSessionAndPeriod(slot.periodName, slot.startTime);
                        return slot.dayOfWeek === d.dow && meta.periodNum === pNum;
                      });
                      return (
                        <td
                          key={d.dow}
                          className="group/cell relative border-r last:border-r-0 border-slate-200 px-1.5 py-1.5 text-center align-middle"
                        >
                          {items.length === 0 ? (
                            <button
                              type="button"
                              onClick={() => openCreateSlotInGridCell(sessionKey, pNum, d.dow, weekMon)}
                              title={`Thêm tiết vào ${sessionKey === 'afternoon' ? 'Chiều' : 'Sáng'} Tiết ${pNum} (${d.label})`}
                              className="flex h-10 w-full items-center justify-center rounded border border-transparent text-slate-200 transition-colors hover:border-dashed hover:border-teal-400 hover:bg-teal-50/40 hover:text-teal-700"
                            >
                              <span className="group-hover/cell:hidden">—</span>
                              <Plus className="hidden h-3.5 w-3.5 group-hover/cell:inline-block" />
                            </button>
                          ) : (
                            <div className="space-y-1">
                              {items.map(({ slot, idx }) => (
                                <div
                                  key={idx}
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => setEditingGridSlot({ idx, draft: { ...slot } })}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      setEditingGridSlot({ idx, draft: { ...slot } });
                                    }
                                  }}
                                  title="Bấm để chỉnh sửa chi tiết tiết này"
                                  className="group/card relative cursor-pointer rounded border border-teal-200/80 bg-teal-50/40 px-1.5 py-1 text-center transition-colors hover:border-teal-500 hover:bg-teal-50"
                                >
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      removeSlot(idx);
                                    }}
                                    title="Xóa nhanh tiết này"
                                    aria-label="Xóa nhanh tiết này"
                                    className="absolute right-0.5 top-0.5 hidden rounded p-0.5 text-slate-400 hover:bg-red-100 hover:text-red-600 group-hover/card:inline-flex"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                  <div className="flex items-center justify-center gap-1 pr-3 font-semibold text-slate-900">
                                    <span className="truncate">
                                      {slot.className}
                                      {paginationMode === 'all' && slot.subject ? ` · ${slot.subject}` : ''}
                                    </span>
                                    <Pencil className="hidden h-2.5 w-2.5 shrink-0 text-teal-600 group-hover/card:inline-block" />
                                  </div>
                                  <div className="font-mono-num text-[10px] text-slate-500">
                                    {slot.startTime}–{slot.endTime}
                                    {slot.teacherName ? ` · ${slot.teacherName}` : ''}
                                    {slot.room ? ` · ${slot.room}` : ''}
                                  </div>
                                </div>
                              ))}
                              <button
                                type="button"
                                onClick={() => openCreateSlotInGridCell(sessionKey, pNum, d.dow, weekMon)}
                                title={`Thêm tiết nữa vào ${sessionKey === 'afternoon' ? 'Chiều' : 'Sáng'} Tiết ${pNum} (${d.label})`}
                                className="hidden w-full items-center justify-center gap-0.5 rounded border border-dashed border-slate-200 py-0.5 text-[10px] font-medium text-slate-400 hover:border-teal-400 hover:text-teal-700 group-hover/cell:inline-flex"
                              >
                                <Plus className="h-2.5 w-2.5" />
                                Thêm
                              </button>
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    };

    return (
      <div className="space-y-3">
        {renderSessionBlock('morning', 'Buổi sáng')}
        {renderSessionBlock('afternoon', 'Buổi chiều')}
      </div>
    );
  };

  return (
    <div
      onPaste={handlePaste}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-slate-900">
                Nhập Trường, Lớp &amp; Thời khóa biểu (Ảnh / PDF / Word / Excel)
              </h2>
              <span className="inline-flex items-center gap-1 rounded bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-700">
                <Zap className="h-3 w-3" />
                Đọc đủ mọi môn &amp; phân trang theo tuần
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Đọc tất cả các môn (không bỏ sót môn nào) từ <strong>Hình ảnh (.png, .jpg, Ctrl+V)</strong>, <strong>PDF (.pdf)</strong>,{' '}
              <strong>Word (.docx)</strong>, <strong>Excel (.xlsx, .xls, .csv)</strong> theo tuần (Thứ 2–Thứ 7, Sáng (S) Tiết 1–5 &amp; Chiều (C) Tiết 1–5).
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
                    Tuần áp dụng mặc định (nếu file/ảnh không ghi ngày)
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
                      { value: '', label: 'Tự động nhận diện / Tạo mới trường từ file' },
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
                className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
                  dragging
                    ? 'border-teal-600 bg-teal-50/70'
                    : 'border-slate-300 bg-slate-50 hover:border-teal-500 hover:bg-teal-50/30'
                }`}
              >
                {parsing ? (
                  <>
                    {imagePreviewUrl && (
                      <img
                        src={imagePreviewUrl}
                        alt="Ảnh thời khóa biểu đang đọc"
                        className="mb-3 max-h-36 rounded-lg border border-slate-200 object-contain shadow-xs"
                      />
                    )}
                    <Loader2 className="mb-2 h-9 w-9 animate-spin text-teal-600" />
                    <span className="text-sm font-semibold text-slate-900">
                      {progressMsg ||
                        (fileKind === 'image'
                          ? `Đang trích xuất đầy đủ các môn từ hình ảnh ${file?.name}...`
                          : `PDF dạng ảnh scan — đang nhận diện toàn bộ các môn trong ${file?.name}...`)}{' '}
                      <span className="font-mono-num text-teal-700">
                        ({(elapsedMs / 1000).toFixed(1)}s)
                      </span>
                    </span>
                    <span className="mt-1 text-xs text-slate-500">
                      Tự động tách trang &amp; đọc song song lưới cố định Sáng (S) / Chiều (C) Tiết 1–5 để giữ đủ 100% các môn
                    </span>
                  </>
                ) : (
                  <>
                    <div className="mb-3 flex items-center gap-3">
                      <ImageIcon className="h-8 w-8 text-indigo-600" />
                      <FileUp className="h-9 w-9 text-teal-600" />
                      <FileText className="h-8 w-8 text-blue-600" />
                      <FileSpreadsheet className="h-8 w-8 text-emerald-600" />
                    </div>
                    <span className="text-sm font-semibold text-slate-800">
                      {file ? file.name : 'Kéo thả, bấm chọn file hoặc nhấn Ctrl+V để dán ảnh Thời khóa biểu'}
                    </span>
                    <span className="mt-1 text-xs text-slate-500">
                      Hỗ trợ <strong>Hình ảnh (.png, .jpg, .webp)</strong> · <strong>PDF (.pdf)</strong> ·{' '}
                      <strong>Word (.docx)</strong> · <strong>Excel (.xlsx, .xls, .csv)</strong>
                    </span>
                  </>
                )}
                <input
                  type="file"
                  accept="image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp,.pdf,application/pdf,.docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,.xlsx,.xls,.xlsm,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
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
                    Phân tích lại file ({fileKind.toUpperCase()})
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
                      {parseSourceLabel}
                      {' · '}
                      {uniqueWeeks.length} tuần · {uniqueSubjects.length}/{subjectInfos.length} môn ·{' '}
                      {activeClasses.length} lớp · {activeSlotEntries.length} tiết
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
                      Tên trường từ file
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
                      Tuần bắt đầu (Thứ 2)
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

                <div className="flex flex-col gap-2 border-t border-teal-200/70 pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-slate-700">Lọc &amp; chọn môn học:</span>
                    <SubjectFilterDropdown
                      subjects={subjectInfos}
                      selectedSubjects={selectedSubjects}
                      focusedSubject={activePage?.subject}
                      onToggleSubject={handleToggleSubject}
                      onSelectOnly={handleSelectOnlySubject}
                      onSelectAll={handleSelectAllSubjects}
                      onClearAll={handleClearAllSubjects}
                      onDeleteSubject={handleDeleteSubject}
                      onDeleteUnselected={handleDeleteUnselectedSubjects}
                    />
                  </div>
                  <div className="text-xs text-slate-600">
                    <span className="font-medium text-slate-700">Lớp ({activeClasses.length}):</span>{' '}
                    <span className="font-semibold text-slate-900">
                      {activeClasses.length === 0
                        ? 'Không có'
                        : activeClasses
                            .slice(0, 10)
                            .map((c) => c.name)
                            .join(' · ') +
                          (activeClasses.length > 10 ? ` (+${activeClasses.length - 10} lớp)` : '')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Pagination Bar: 1 Subject / Week per Page */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
                      <button
                        type="button"
                        onClick={() => setPaginationMode('paged')}
                        className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                          paginationMode === 'paged'
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Mỗi trang 1 môn / tuần ({weekSubjectPages.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaginationMode('all')}
                        className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                          paginationMode === 'all'
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Xem tất cả ({activeSlotEntries.length} tiết)
                      </button>
                    </div>

                    <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
                      <button
                        type="button"
                        onClick={() => setPreviewLayout('grid')}
                        className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
                          previewLayout === 'grid'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <CalendarDays className="h-3.5 w-3.5" />
                        Lưới TKB
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewLayout('table')}
                        className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
                          previewLayout === 'table'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <List className="h-3.5 w-3.5" />
                        Bảng chi tiết sửa
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {paginationMode === 'paged' && weekSubjectPages.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        {weekSubjectPages.length > 1 && (
                          <SearchableSelect
                            value={String(safePageIdx)}
                            onChange={(val) => setCurrentPageIdx(Number(val) || 0)}
                            searchPlaceholder="Tìm nhanh trang môn / tuần..."
                            menuMinWidth={240}
                            options={weekSubjectPages.map((pg, idx) => ({
                              value: String(idx),
                              label: `${idx + 1}. ${pg.subject}${uniqueWeeks.length > 1 ? ` · T${formatDdMm(pg.weekMonday)}` : ''} (${pg.slotIndices.length} tiết)`,
                            }))}
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:border-teal-500 max-w-[220px]"
                          />
                        )}
                        <button
                          type="button"
                          disabled={safePageIdx <= 0}
                          onClick={() => setCurrentPageIdx((p) => Math.max(0, p - 1))}
                          className="inline-flex items-center gap-0.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                          Trước
                        </button>
                        <span className="font-mono-num text-xs font-semibold text-slate-800 px-1">
                          Trang {safePageIdx + 1} / {weekSubjectPages.length}
                        </span>
                        <button
                          type="button"
                          disabled={safePageIdx >= weekSubjectPages.length - 1}
                          onClick={() =>
                            setCurrentPageIdx((p) => Math.min(weekSubjectPages.length - 1, p + 1))
                          }
                          className="inline-flex items-center gap-0.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          Sau
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const targetSubj =
                          activePage?.subject ||
                          selectedSubjects[0] ||
                          uniqueSubjects[0] ||
                          subjectInfos[0]?.name ||
                          'IC3';
                        const targetMon = activePage?.weekMonday || weekStartDate;
                        if (previewLayout === 'grid') {
                          openCreateSlotInGridCell('morning', 1, 1, targetMon);
                          return;
                        }
                        const targetKey = normalizeSubjectKey(targetSubj);
                        if (!selectedSubjectKeySet.has(targetKey)) {
                          setSelectedSubjects((prev) => [...prev, targetSubj]);
                        }
                        setParsed({
                          ...parsed,
                          slots: [
                            ...parsed.slots,
                            {
                              className: activeClasses[0]?.name || parsed.classes[0]?.name || '1A1',
                              dayOfWeek: 1,
                              slotDate: targetMon,
                              periodName: `Sáng - Tiết 1`,
                              startTime: '07:15',
                              endTime: '08:00',
                              subject: targetSubj,
                              teacherName: '',
                              room: '',
                            },
                          ],
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {previewLayout === 'grid' ? 'Thêm tiết' : 'Thêm dòng'}
                    </button>
                  </div>
                </div>

                {paginationMode === 'paged' && activePage && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-teal-200/80 bg-white px-3 py-1.5 text-xs">
                    <span className="font-semibold text-teal-900">
                      Trang {safePageIdx + 1}: Môn {activePage.subject}
                    </span>
                    <span className="text-slate-600">
                      Tuần <strong className="font-mono-num">{formatDdMmYyyy(activePage.weekMonday)}</strong> –{' '}
                      <strong className="font-mono-num">
                        {formatDdMmYyyy(addDaysIso(activePage.weekMonday, 6))}
                      </strong>{' '}
                      · {activePage.slotIndices.length} tiết
                    </span>
                  </div>
                )}
              </div>

              {activeSlotEntries.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center text-sm text-slate-500">
                  Chưa có môn học nào được chọn. Hãy mở ô <strong>Môn học</strong> ở trên để tìm kiếm và tích chọn môn cần lưu vào thời khóa biểu.
                </div>
              ) : previewLayout === 'grid' ? (
                renderPaginatedGrid()
              ) : (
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
                      {visiblePreviewSlots.map(({ slot: s, idx }) => (
                        <tr key={idx} className="hover:bg-slate-50/60">
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={s.className}
                              onChange={(e) => updateSlotField(idx, 'className', e.target.value)}
                              className="w-24 rounded border border-slate-200 px-2 py-1"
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
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setParsed(null);
                      setParseSource(null);
                      setFile(null);
                      if (imagePreviewUrl) {
                        URL.revokeObjectURL(imagePreviewUrl);
                        setImagePreviewUrl('');
                      }
                      setEditingGridSlot(null);
                      setCurrentPageIdx(0);
                    }}
                    className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Chọn file khác
                  </button>
                  {file && fileKind === 'pdf' && parseSource === 'local_pdf' && (
                    <button
                      type="button"
                      onClick={() => void runDeepAiParse()}
                      className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                    >
                      Quét sâu bằng AI (nếu thiếu môn)
                    </button>
                  )}
                </div>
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
                    disabled={committing || activeSlotEntries.length === 0}
                    className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {committing && <Loader2 className="h-4 w-4 animate-spin" />}
                    {uniqueSubjects.length < subjectInfos.length
                      ? `Xác nhận & Lưu môn đã chọn (${activeSlotEntries.length} tiết)`
                      : `Xác nhận & Lưu toàn bộ (${activeSlotEntries.length} tiết)`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Inline Slot Editor Modal triggered directly from Lưới TKB */}
      {editingGridSlot && (
        <div
          onClick={() => setEditingGridSlot(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setEditingGridSlot(null);
            }
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
              <div className="flex items-center gap-2">
                <Pencil className="h-4 w-4 text-teal-700" />
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingGridSlot.idx === null ? 'Thêm tiết học mới trên lưới' : 'Chỉnh sửa chi tiết tiết học'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingGridSlot(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSaveGridSlot();
              }}
              className="space-y-3 p-4 text-xs"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Lớp học *</label>
                  <input
                    type="text"
                    required
                    value={editingGridSlot.draft.className}
                    onChange={(e) =>
                      setEditingGridSlot({
                        ...editingGridSlot,
                        draft: { ...editingGridSlot.draft, className: e.target.value },
                      })
                    }
                    placeholder="vd: 6T1, 1/1, 3.5..."
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Môn học *</label>
                  <input
                    type="text"
                    required
                    value={editingGridSlot.draft.subject}
                    onChange={(e) =>
                      setEditingGridSlot({
                        ...editingGridSlot,
                        draft: { ...editingGridSlot.draft, subject: e.target.value },
                      })
                    }
                    placeholder="vd: IC3, Tiếng Anh..."
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Thứ</label>
                  <select
                    value={editingGridSlot.draft.dayOfWeek}
                    onChange={(e) => {
                      const nextDow = Number(e.target.value) || 1;
                      const currMon = /^\d{4}-\d{2}-\d{2}$/.test(editingGridSlot.draft.slotDate)
                        ? getMondayOfWeek(editingGridSlot.draft.slotDate)
                        : activePage?.weekMonday || weekStartDate;
                      setEditingGridSlot({
                        ...editingGridSlot,
                        draft: {
                          ...editingGridSlot.draft,
                          dayOfWeek: nextDow,
                          slotDate: addDaysIso(currMon, nextDow - 1),
                        },
                      });
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  >
                    {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                      <option key={d} value={d}>
                        {DAY_NAMES[d]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Ngày học</label>
                  <input
                    type="date"
                    value={editingGridSlot.draft.slotDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      let nextDow = editingGridSlot.draft.dayOfWeek;
                      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
                        const [y, m, d] = val.split('-').map(Number);
                        const jsDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
                        nextDow = jsDay === 0 ? 7 : jsDay;
                      }
                      setEditingGridSlot({
                        ...editingGridSlot,
                        draft: {
                          ...editingGridSlot.draft,
                          slotDate: val,
                          dayOfWeek: nextDow,
                        },
                      });
                    }}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-mono-num text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              {(() => {
                const meta = parseSlotSessionAndPeriod(
                  editingGridSlot.draft.periodName,
                  editingGridSlot.draft.startTime
                );
                return (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-semibold text-slate-700">Buổi</label>
                      <select
                        value={meta.session}
                        onChange={(e) => {
                          const nextSess = e.target.value as 'morning' | 'afternoon';
                          const pNum = Math.min(6, Math.max(1, meta.periodNum));
                          const defT = DEFAULT_GRID_PERIOD_TIMES[nextSess][pNum];
                          setEditingGridSlot({
                            ...editingGridSlot,
                            draft: {
                              ...editingGridSlot.draft,
                              periodName: `${nextSess === 'afternoon' ? 'Chiều' : 'Sáng'} - Tiết ${pNum}`,
                              startTime: defT.start,
                              endTime: defT.end,
                            },
                          });
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                      >
                        <option value="morning">Buổi Sáng (S)</option>
                        <option value="afternoon">Buổi Chiều (C)</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold text-slate-700">Tiết</label>
                      <select
                        value={meta.periodNum}
                        onChange={(e) => {
                          const nextP = Math.min(6, Math.max(1, Number(e.target.value) || 1));
                          const defT = DEFAULT_GRID_PERIOD_TIMES[meta.session][nextP];
                          setEditingGridSlot({
                            ...editingGridSlot,
                            draft: {
                              ...editingGridSlot.draft,
                              periodName: `${meta.session === 'afternoon' ? 'Chiều' : 'Sáng'} - Tiết ${nextP}`,
                              startTime: defT.start,
                              endTime: defT.end,
                            },
                          });
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                      >
                        {[1, 2, 3, 4, 5, 6].map((n) => (
                          <option key={n} value={n}>
                            Tiết {n}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Giờ bắt đầu</label>
                  <input
                    type="time"
                    value={editingGridSlot.draft.startTime}
                    onChange={(e) =>
                      setEditingGridSlot({
                        ...editingGridSlot,
                        draft: { ...editingGridSlot.draft, startTime: e.target.value },
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-mono-num text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Giờ kết thúc</label>
                  <input
                    type="time"
                    value={editingGridSlot.draft.endTime}
                    onChange={(e) =>
                      setEditingGridSlot({
                        ...editingGridSlot,
                        draft: { ...editingGridSlot.draft, endTime: e.target.value },
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-mono-num text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Giáo viên</label>
                  <input
                    type="text"
                    list="grid-slot-teacher-options"
                    value={editingGridSlot.draft.teacherName}
                    onChange={(e) =>
                      setEditingGridSlot({
                        ...editingGridSlot,
                        draft: { ...editingGridSlot.draft, teacherName: e.target.value },
                      })
                    }
                    placeholder={defaultTeacherId ? 'Theo GV mặc định' : 'Tên giáo viên...'}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                  <datalist id="grid-slot-teacher-options">
                    {mainTeachers.map((t) => (
                      <option key={t.id} value={t.full_name} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Phòng / Ghi chú</label>
                  <input
                    type="text"
                    value={editingGridSlot.draft.room}
                    onChange={(e) =>
                      setEditingGridSlot({
                        ...editingGridSlot,
                        draft: { ...editingGridSlot.draft, room: e.target.value },
                      })
                    }
                    placeholder="vd: P.201..."
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 pt-3">
                <div>
                  {editingGridSlot.idx !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        removeSlot(editingGridSlot.idx!);
                        setEditingGridSlot(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 font-semibold text-red-700 hover:bg-red-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Xóa tiết này
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingGridSlot(null)}
                    className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-teal-700 px-4 py-1.5 font-semibold text-white hover:bg-teal-800"
                  >
                    {editingGridSlot.idx === null ? 'Thêm tiết' : 'Lưu thay đổi'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
