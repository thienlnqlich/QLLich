import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ParsedPdfResult } from '../types';
import { addDaysIso, getMondayOfWeek } from './api';

let workerConfigured = false;
let prewarmedWorker: pdfjsLib.PDFWorker | null = null;
let prewarmPromise: Promise<void> | null = null;

const MINIMAL_WARMUP_PDF = new TextEncoder().encode(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 100 100]/Parent 2 0 R>>endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000052 00000 n \n0000000101 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n163\n%%EOF'
);

function ensureWorkerConfigured() {
  if (!workerConfigured) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    workerConfigured = true;
  }
}

export function preloadLocalPdfParser(): void {
  ensureWorkerConfigured();
  if (typeof window === 'undefined' || prewarmPromise) return;
  prewarmPromise = (async () => {
    try {
      prewarmedWorker = new pdfjsLib.PDFWorker();
      const doc = await pdfjsLib.getDocument({
        data: MINIMAL_WARMUP_PDF.slice(),
        worker: prewarmedWorker,
        verbosity: 0,
      }).promise;
      const page = await doc.getPage(1);
      await Promise.all([page.getTextContent(), page.getOperatorList()]);
      await doc.cleanup();
    } catch {
      prewarmedWorker = null;
    }
  })();
}

const MORNING_PERIOD_TIMES: Record<number, { start: string; end: string }> = {
  1: { start: '07:15', end: '08:00' },
  2: { start: '08:05', end: '08:50' },
  3: { start: '09:05', end: '09:50' },
  4: { start: '09:55', end: '10:40' },
  5: { start: '10:45', end: '11:30' },
};

const AFTERNOON_PERIOD_TIMES: Record<number, { start: string; end: string }> = {
  1: { start: '13:30', end: '14:15' },
  2: { start: '14:20', end: '15:05' },
  3: { start: '15:20', end: '16:05' },
  4: { start: '16:10', end: '16:55' },
  5: { start: '17:00', end: '17:45' },
};

interface TextBox {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
}

function inferGradeLevel(className: string): string {
  const m = className.trim().match(/^(\d{1,2})\b|^(\d{1,2})[A-Za-zÀ-ỹ/_-]/);
  const num = m ? Number(m[1] || m[2]) : NaN;
  if (!Number.isNaN(num) && num >= 1 && num <= 12) {
    return `Khối ${num}`;
  }
  return '';
}

function parseWeekdayHeader(text: string): number | null {
  const norm = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^(thứ\s*2|t\s*2|mon(day)?)$/.test(norm)) return 1;
  if (/^(thứ\s*3|t\s*3|tue(sday)?)$/.test(norm)) return 2;
  if (/^(thứ\s*4|t\s*4|wed(nesday)?)$/.test(norm)) return 3;
  if (/^(thứ\s*5|t\s*5|thu(rsday)?)$/.test(norm)) return 4;
  if (/^(thứ\s*6|t\s*6|fri(day)?)$/.test(norm)) return 5;
  if (/^(thứ\s*7|t\s*7|sat(urday)?)$/.test(norm)) return 6;
  if (/^(chủ\s*nhật|cn|sun(day)?)$/.test(norm)) return 7;
  return null;
}

function clusterNumbers(values: number[], tolerance = 3): number[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => b - a); // descending (top to bottom)
  const clusters: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const lastCluster = clusters[clusters.length - 1];
    if (Math.abs(lastCluster[lastCluster.length - 1] - sorted[i]) <= tolerance) {
      lastCluster.push(sorted[i]);
    } else {
      clusters.push([sorted[i]]);
    }
  }
  return clusters.map((c) => c.reduce((sum, v) => sum + v, 0) / c.length);
}

function extractHorizontalLines(opList: { fnArray: number[]; argsArray: unknown[] }): number[] {
  const OPS = pdfjsLib.OPS;
  const rawYs: number[] = [];

  for (let i = 0; i < opList.fnArray.length; i++) {
    if (opList.fnArray[i] === OPS.constructPath) {
      const args = opList.argsArray[i] as [number, ArrayLike<number>[] | undefined];
      const coordsArr = args?.[1];
      if (!Array.isArray(coordsArr)) continue;

      for (const coords of coordsArr) {
        let idx = 0;
        let cx = 0;
        let cy = 0;
        while (idx < coords.length) {
          const cmd = coords[idx++];
          if (cmd === 0) {
            cx = coords[idx++];
            cy = coords[idx++];
          } else if (cmd === 1) {
            const nx = coords[idx++];
            const ny = coords[idx++];
            if (Math.abs(cy - ny) < 1.5 && Math.abs(nx - cx) > 35) {
              rawYs.push(cy);
            }
            cx = nx;
            cy = ny;
          } else if (cmd === 2) {
            idx += 6;
          } else if (cmd === 3) {
            idx += 4;
          } else if (cmd === 4) {
            // closePath
          } else {
            break;
          }
        }
      }
    }
  }

  return clusterNumbers(rawYs, 3);
}

function parseCellContent(rawText: string): {
  className: string;
  subject: string;
  startTime?: string;
  endTime?: string;
  room?: string;
} | null {
  let text = rawText.replace(/\s+/g, ' ').trim();
  if (!text) return null;

  // Ignore stray header or period labels
  if (/^(thứ\s*[2-7]|chủ\s*nhật|buổi\s*(sáng|chiều)|sáng|chiều|tiết\s*\d+|\d{1,2})$/i.test(text)) {
    return null;
  }

  let startTime: string | undefined;
  let endTime: string | undefined;
  const timeMatch = text.match(/(\d{1,2}[:hH.]\d{2})\s*[-–~]\s*(\d{1,2}[:hH.]\d{2})/);
  if (timeMatch) {
    const normT = (t: string) => {
      const m = t.match(/(\d{1,2})[:hH.](\d{2})/);
      return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
    };
    startTime = normT(timeMatch[1]);
    endTime = normT(timeMatch[2]);
    text = text.replace(timeMatch[0], '').trim();
  }

  let room = '';
  const roomMatch = text.match(/\(([^)]+)\)|\b(?:Phòng|P\.?)\s*([A-Za-z0-9.-]+)/i);
  if (roomMatch) {
    room = (roomMatch[1] || roomMatch[2] || '').trim();
  }

  // Split "6/9 - IC3" or "8/10 – English"
  const dashIdx = text.search(/\s*[-–|:]\s*/);
  if (dashIdx > 0) {
    const sepMatch = text.match(/\s*[-–|:]\s*/);
    const sepLen = sepMatch ? sepMatch[0].length : 1;
    const left = text.slice(0, dashIdx).trim();
    const right = text.slice(dashIdx + sepLen).trim();
    if (left) {
      return {
        className: left,
        subject: right || 'English',
        startTime,
        endTime,
        room,
      };
    }
  }

  // Fallback: "6/9 IC3"
  const spaceMatch = text.match(/^([0-9]{1,2}[A-Za-zÀ-ỹ/_-]*[0-9A-Za-zÀ-ỹ]*)\s+(.+)$/);
  if (spaceMatch) {
    return {
      className: spaceMatch[1].trim(),
      subject: spaceMatch[2].trim(),
      startTime,
      endTime,
      room,
    };
  }

  return {
    className: text,
    subject: 'English',
    startTime,
    endTime,
    room,
  };
}

function extractHeaderMetadata(boxes: TextBox[], topLimitY: number, fallbackMonday: string) {
  const headerBoxes = boxes
    .filter((b) => b.y >= topLimitY)
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const lines: string[] = [];
  for (const b of headerBoxes) {
    lines.push(b.str.trim());
  }
  const fullHeaderText = lines.join('\n');

  // School name: prefer explicit school keywords
  let schoolName = '';
  for (const b of headerBoxes) {
    const s = b.str.trim();
    if (/^(trường|thcs|thpt|tiểu học|mầm non|trung tâm|school)/i.test(s)) {
      schoolName = s;
      break;
    }
  }
  if (!schoolName && headerBoxes.length > 0) {
    const candidate = headerBoxes.find(
      (b) => !/^(thời khoá biểu|thời khóa biểu|năm học|học kỳ|số\s*\d+|thực hiện)/i.test(b.str.trim())
    );
    schoolName = candidate?.str.trim() || 'Trường mới từ PDF';
  }

  // Effective date: "Thực hiện từ ngày 30 tháng 11 năm 2026" or "dd/mm/yyyy"
  let effectiveMondayDate = /^\d{4}-\d{2}-\d{2}$/.test(fallbackMonday)
    ? getMondayOfWeek(fallbackMonday)
    : fallbackMonday;

  const vnDateMatch = fullHeaderText.match(
    /ngày\s+(\d{1,2})\s+tháng\s+(\d{1,2})\s+năm\s+(\d{4})/i
  );
  if (vnDateMatch) {
    const dd = String(Number(vnDateMatch[1])).padStart(2, '0');
    const mm = String(Number(vnDateMatch[2])).padStart(2, '0');
    const yyyy = vnDateMatch[3];
    effectiveMondayDate = getMondayOfWeek(`${yyyy}-${mm}-${dd}`);
  } else {
    const slashMatch = fullHeaderText.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
    if (slashMatch) {
      const dd = String(Number(slashMatch[1])).padStart(2, '0');
      const mm = String(Number(slashMatch[2])).padStart(2, '0');
      const yyyy = slashMatch[3];
      effectiveMondayDate = getMondayOfWeek(`${yyyy}-${mm}-${dd}`);
    }
  }

  const phoneMatch = fullHeaderText.match(/(?:ĐT|SĐT|Điện thoại|Tel)[:\s]*([0-9.\s-]{8,15})/i);
  const addressMatch = fullHeaderText.match(/(?:Địa chỉ|ĐC)[:\s]*([^\n]+)/i);

  let defaultTeacherName = '';
  const teacherMatch = fullHeaderText.match(/Giáo viên\s*[:\-]\s*([^\n]+)/i);
  if (teacherMatch) {
    const cand = teacherMatch[1].trim();
    if (!/^(ic3|tiếng anh|english|tin học|nước ngoài|bộ môn)$/i.test(cand)) {
      defaultTeacherName = cand;
    }
  }

  return {
    school: {
      name: schoolName || 'Trường mới từ PDF',
      address: addressMatch ? addressMatch[1].trim() : '',
      phone: phoneMatch ? phoneMatch[1].trim() : '',
      mapLink: '',
    },
    effectiveMondayDate,
    defaultTeacherName,
  };
}

export interface LocalPdfParseOutcome {
  parsed: ParsedPdfResult | null;
  needsAiFallback: boolean;
  reason?: string;
}

export async function parseTimetablePdfLocally(
  file: File,
  weekStartDate: string
): Promise<LocalPdfParseOutcome> {
  const startedAt = performance.now();
  ensureWorkerConfigured();

  const arrayBuffer = await file.arrayBuffer();
  let doc;
  try {
    doc = await pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      worker: prewarmedWorker ?? undefined,
      verbosity: 0,
    }).promise;
  } catch {
    prewarmedWorker = null;
    const retryBuf = await file.arrayBuffer();
    doc = await pdfjsLib.getDocument({
      data: new Uint8Array(retryBuf),
      verbosity: 0,
    }).promise;
  }

  let totalTextItems = 0;
  let schoolMeta: ReturnType<typeof extractHeaderMetadata> | null = null;
  const allSlots: ParsedPdfResult['slots'] = [];
  const seenKeys = new Set<string>();

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    const page = await doc.getPage(pageNum);
    const [textContent, opList] = await Promise.all([
      page.getTextContent(),
      page.getOperatorList(),
    ]);

    const boxes: TextBox[] = [];
    for (const item of textContent.items) {
      if (!('str' in item)) continue;
      const str = item.str.trim();
      if (!str) continue;
      const x = item.transform[4];
      const y = item.transform[5];
      const width = item.width || 0;
      const height = item.height || 10;
      boxes.push({ str, x, y, width, height, cx: x + width / 2 });
    }

    totalTextItems += boxes.length;
    if (boxes.length === 0) continue;

    const hLines = extractHorizontalLines(
      opList as unknown as { fnArray: number[]; argsArray: unknown[] }
    );

    // Find weekday header rows on this page
    const weekdayCandidates: Array<{ box: TextBox; dow: number }> = [];
    for (const b of boxes) {
      const dow = parseWeekdayHeader(b.str);
      if (dow !== null) {
        weekdayCandidates.push({ box: b, dow });
      }
    }

    // Group weekday headers by y-coordinate (±6pt)
    const headerGroups: Array<{ headerY: number; cols: Array<{ dow: number; cx: number }> }> = [];
    for (const cand of weekdayCandidates.sort((a, b) => b.box.y - a.box.y)) {
      let group = headerGroups.find((g) => Math.abs(g.headerY - cand.box.y) <= 6);
      if (!group) {
        group = { headerY: cand.box.y, cols: [] };
        headerGroups.push(group);
      }
      if (!group.cols.some((c) => c.dow === cand.dow)) {
        group.cols.push({ dow: cand.dow, cx: cand.box.cx });
      }
    }

    const validHeaders = headerGroups
      .filter((g) => g.cols.length >= 2)
      .sort((a, b) => b.headerY - a.headerY);

    if (validHeaders.length === 0) continue;

    if (!schoolMeta) {
      schoolMeta = extractHeaderMetadata(boxes, validHeaders[0].headerY + 12, weekStartDate);
    }

    const sectionMarkers = boxes
      .filter((b) => /buổi\s*(sáng|chiều)|sáng|chiều/i.test(b.str))
      .map((b) => ({
        y: b.y,
        session: /chiều/i.test(b.str) ? ('afternoon' as const) : ('morning' as const),
      }));

    for (let hIdx = 0; hIdx < validHeaders.length; hIdx++) {
      const header = validHeaders[hIdx];
      const sortedCols = [...header.cols].sort((a, b) => a.cx - b.cx);
      const avgColGap =
        sortedCols.length >= 2
          ? (sortedCols[sortedCols.length - 1].cx - sortedCols[0].cx) / (sortedCols.length - 1)
          : 120;

      // Compute column x-intervals using midpoints between column centers
      const colBounds = sortedCols.map((col, idx) => {
        const prevCx = idx > 0 ? sortedCols[idx - 1].cx : col.cx - avgColGap;
        const nextCx = idx < sortedCols.length - 1 ? sortedCols[idx + 1].cx : col.cx + avgColGap;
        return {
          dow: col.dow,
          minX: (prevCx + col.cx) / 2,
          maxX: (col.cx + nextCx) / 2,
        };
      });

      // Determine session ('morning' | 'afternoon')
      const nearbyMarker = sectionMarkers
        .filter((m) => m.y >= header.headerY && m.y <= header.headerY + 55)
        .sort((a, b) => a.y - b.y)[0];
      const baseSession: 'morning' | 'afternoon' =
        nearbyMarker?.session ?? (hIdx === 0 ? 'morning' : 'afternoon');

      const nextHeaderY = hIdx < validHeaders.length - 1 ? validHeaders[hIdx + 1].headerY + 25 : -100;

      // Determine table grid row boundaries using horizontal lines below headerY
      const headerBottomLine =
        hLines.find((ly) => ly < header.headerY - 2 && ly > header.headerY - 20) ??
        header.headerY - 8;

      const sectionLines = hLines.filter((ly) => ly <= headerBottomLine + 2 && ly >= nextHeaderY);
      // Filter lines separated by at least 12pt (row heights are typically ~24-45pt)
      const rowLines: number[] = [];
      for (const ly of sectionLines) {
        if (rowLines.length === 0 || rowLines[rowLines.length - 1] - ly >= 12) {
          rowLines.push(ly);
        }
      }

      // Check if a single-header table contains an inline "Buổi chiều" split marker
      const inlineAfternoonMarker =
        validHeaders.length === 1 && baseSession === 'morning'
          ? sectionMarkers
              .filter((m) => m.session === 'afternoon' && m.y < headerBottomLine - 40)
              .sort((a, b) => b.y - a.y)[0]
          : undefined;

      const rowBands: Array<{
        periodNum: number;
        session: 'morning' | 'afternoon';
        topY: number;
        bottomY: number;
        midY: number;
      }> = [];

      if (rowLines.length >= 2) {
        let morningCounter = 0;
        let afternoonCounter = 0;
        for (let r = 0; r < rowLines.length - 1; r++) {
          const topY = rowLines[r];
          const bottomY = rowLines[r + 1];
          const midY = (topY + bottomY) / 2;
          const rowSession: 'morning' | 'afternoon' =
            inlineAfternoonMarker && midY < inlineAfternoonMarker.y ? 'afternoon' : baseSession;

          if (rowSession === 'morning') {
            morningCounter += 1;
            if (morningCounter <= 6) {
              rowBands.push({ periodNum: morningCounter, session: 'morning', topY, bottomY, midY });
            }
          } else {
            afternoonCounter += 1;
            if (afternoonCounter <= 6) {
              rowBands.push({
                periodNum: afternoonCounter,
                session: 'afternoon',
                topY,
                bottomY,
                midY,
              });
            }
          }
        }
      } else {
        // Fallback for borderless tables: cluster y positions below header
        const sectionBoxes = boxes.filter(
          (b) => b.y < header.headerY - 8 && b.y > nextHeaderY && b.cx >= colBounds[0].minX
        );
        const yClusters = clusterNumbers(
          sectionBoxes.map((b) => b.y),
          8
        );
        const step = yClusters.length >= 2 ? Math.max(18, Math.abs(yClusters[0] - yClusters[1])) : 26;
        for (let r = 0; r < 5; r++) {
          const topY = headerBottomLine - r * step;
          const bottomY = topY - step;
          rowBands.push({
            periodNum: r + 1,
            session: baseSession,
            topY,
            bottomY,
            midY: (topY + bottomY) / 2,
          });
        }
      }

      const tableBottomY =
        rowBands.length > 0 ? rowBands[rowBands.length - 1].bottomY - 4 : nextHeaderY;

      // Group text boxes into cells
      const cellMap = new Map<string, { boxes: TextBox[]; session: 'morning' | 'afternoon'; periodNum: number; dow: number }>();
      for (const b of boxes) {
        if (b.y >= headerBottomLine - 1 || b.y < tableBottomY) continue;
        const col = colBounds.find((c) => b.cx >= c.minX && b.cx <= c.maxX);
        if (!col) continue;

        const textMidY = b.y + b.height * 0.35;
        let bestBand: (typeof rowBands)[number] | null = null;
        let bestDist = Infinity;
        for (const rb of rowBands) {
          if (textMidY <= rb.topY + 3 && textMidY >= rb.bottomY - 3) {
            const dist = Math.abs(textMidY - rb.midY);
            if (dist < bestDist) {
              bestDist = dist;
              bestBand = rb;
            }
          }
        }
        if (!bestBand) continue;

        const key = `${bestBand.session}|${bestBand.periodNum}|${col.dow}`;
        const existing = cellMap.get(key);
        if (existing) {
          existing.boxes.push(b);
        } else {
          cellMap.set(key, {
            boxes: [b],
            session: bestBand.session,
            periodNum: bestBand.periodNum,
            dow: col.dow,
          });
        }
      }

      const baseMonday = schoolMeta.effectiveMondayDate;

      for (const cell of cellMap.values()) {
        const ordered = [...cell.boxes].sort((a, b) => b.y - a.y || a.x - b.x);
        const rawCellText = ordered.map((x) => x.str).join(' ');
        const parsedCell = parseCellContent(rawCellText);
        if (!parsedCell) continue;

        const timeMap = cell.session === 'afternoon' ? AFTERNOON_PERIOD_TIMES : MORNING_PERIOD_TIMES;
        const defaults = timeMap[cell.periodNum] ?? timeMap[1];
        const startTime = parsedCell.startTime || defaults.start;
        const endTime = parsedCell.endTime || defaults.end;
        const slotDate = addDaysIso(baseMonday, cell.dow - 1);
        const periodName = `${cell.session === 'afternoon' ? 'Chiều' : 'Sáng'} - Tiết ${cell.periodNum}`;

        const dedupKey = `${parsedCell.className.toLowerCase()}|${slotDate}|${startTime}|${endTime}|${parsedCell.subject.toLowerCase()}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);

        allSlots.push({
          className: parsedCell.className,
          dayOfWeek: cell.dow,
          slotDate,
          periodName,
          startTime,
          endTime,
          subject: parsedCell.subject,
          teacherName: schoolMeta.defaultTeacherName,
          room: parsedCell.room || '',
        });
      }
    }
  }

  if (totalTextItems < 5 || allSlots.length === 0 || !schoolMeta) {
    return {
      parsed: null,
      needsAiFallback: true,
      reason: totalTextItems < 5 ? 'scanned_pdf' : 'unstructured_layout',
    };
  }

  allSlots.sort((a, b) => {
    if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
    return a.className.localeCompare(b.className, 'vi', { numeric: true });
  });

  const classMap = new Map<string, { name: string; gradeLevel: string; room: string }>();
  for (const s of allSlots) {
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
    parsed: {
      school: schoolMeta.school,
      classes,
      slots: allSlots,
      effectiveMondayDate: schoolMeta.effectiveMondayDate,
      parseMs: Math.round(performance.now() - startedAt),
    },
    needsAiFallback: false,
  };
}
