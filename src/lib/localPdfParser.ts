import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ParsedPdfResult } from '../types';
import { addDaysIso, getMondayOfWeek } from './api';
import {
  AFTERNOON_PERIOD_TIMES,
  MORNING_PERIOD_TIMES,
  extractMetadataFromLines,
  extractSectionMetadata,
  finalizeParsedResult,
  parseClassGridCellContent,
  parseMultiSubjectCellContent,
  parseSessionLabel,
  parseSingleGridCellContent,
  parseSubjectTeacherBlockLabel,
  parseWeekdayHeader,
} from './timetableMatrixParser';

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

interface TextBox {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
}

function parsePeriodDigit(str: string): number | null {
  const trimmed = str.trim();
  const m = trimmed.match(/^(?:tiết\s*|t\s*|p\.?\s*)?([1-6])\.?$/i) || trimmed.match(/^\(([1-6])\)$/);
  return m ? Number(m[1]) : null;
}

function clusterNumbers(values: number[], tolerance = 3, ascending = false): number[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => (ascending ? a - b : b - a));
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

type Matrix2D = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function extractTableLines(opList: { fnArray: number[]; argsArray: unknown[] }): {
  hLines: number[];
  vLines: number[];
} {
  const OPS = pdfjsLib.OPS;
  const rawYs: number[] = [];
  const rawXs: number[] = [];

  const stack: Matrix2D[] = [];
  let ctm: Matrix2D = [1, 0, 0, 1, 0, 0];

  const recordSegment = (x1: number, y1: number, x2: number, y2: number) => {
    const [tx1, ty1] = applyMatrix(ctm, x1, y1);
    const [tx2, ty2] = applyMatrix(ctm, x2, y2);
    if (Math.abs(ty1 - ty2) < 1.5 && Math.abs(tx2 - tx1) > 15) {
      rawYs.push((ty1 + ty2) / 2);
    }
    if (Math.abs(tx1 - tx2) < 1.5 && Math.abs(ty2 - ty1) > 10) {
      rawXs.push((tx1 + tx2) / 2);
    }
  };

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    if (fn === OPS.save) {
      stack.push([...ctm] as Matrix2D);
      continue;
    }
    if (fn === OPS.restore) {
      if (stack.length > 0) ctm = stack.pop()!;
      continue;
    }
    if (fn === OPS.transform) {
      const m = opList.argsArray[i] as number[] | undefined;
      if (m && m.length >= 6) {
        ctm = multiplyMatrix(ctm, [m[0], m[1], m[2], m[3], m[4], m[5]]);
      }
      continue;
    }

    if (fn === OPS.rectangle) {
      const rect = opList.argsArray[i] as number[] | undefined;
      if (rect && rect.length >= 4) {
        const [rx, ry, rw, rh] = rect;
        recordSegment(rx, ry, rx + rw, ry);
        recordSegment(rx + rw, ry, rx + rw, ry + rh);
        recordSegment(rx + rw, ry + rh, rx, ry + rh);
        recordSegment(rx, ry + rh, rx, ry);
      }
      continue;
    }

    if (fn === OPS.constructPath) {
      const args = opList.argsArray[i] as [unknown, unknown];
      const rawCoords = args?.[1];
      if (!rawCoords) continue;

      const coordsList: Array<ArrayLike<number>> =
        Array.isArray(rawCoords) &&
        rawCoords.length > 0 &&
        typeof (rawCoords as unknown[])[0] !== 'number'
          ? (rawCoords as Array<ArrayLike<number>>)
          : [rawCoords as ArrayLike<number>];

      for (const coords of coordsList) {
        let idx = 0;
        let sx = 0;
        let sy = 0;
        let cx = 0;
        let cy = 0;
        while (idx < coords.length) {
          const cmd = coords[idx++];
          if (cmd === 0) {
            cx = coords[idx++];
            cy = coords[idx++];
            sx = cx;
            sy = cy;
          } else if (cmd === 1) {
            const nx = coords[idx++];
            const ny = coords[idx++];
            recordSegment(cx, cy, nx, ny);
            cx = nx;
            cy = ny;
          } else if (cmd === 2) {
            idx += 6;
          } else if (cmd === 3) {
            idx += 4;
          } else if (cmd === 4) {
            recordSegment(cx, cy, sx, sy);
            cx = sx;
            cy = sy;
          } else {
            break;
          }
        }
      }
    }
  }

  return {
    hLines: clusterNumbers(rawYs, 3, false),
    vLines: clusterNumbers(rawXs, 3, true),
  };
}

function mergeAdjacentTextBoxes(rawBoxes: TextBox[], vLines: number[]): TextBox[] {
  if (rawBoxes.length <= 1) return rawBoxes;
  const sorted = [...rawBoxes].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: TextBox[][] = [];

  for (const box of sorted) {
    const lastLine = lines[lines.length - 1];
    if (
      lastLine &&
      Math.abs(lastLine[0].y - box.y) <= Math.max(2.5, Math.min(lastLine[0].height, box.height) * 0.35)
    ) {
      lastLine.push(box);
    } else {
      lines.push([box]);
    }
  }

  const merged: TextBox[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    let curr = { ...line[0] };
    for (let i = 1; i < line.length; i++) {
      const next = line[i];
      const currRight = curr.x + curr.width;
      const gap = next.x - currRight;
      const maxGap = Math.max(4.5, Math.min(curr.height, next.height) * 0.55);
      const separatedByVLine = vLines.some((vx) => vx > currRight - 1.5 && vx < next.x + 1.5);

      // Never glue a standalone TIẾT digit (1..6) onto neighboring text
      const currIsBareDigit = /^[1-6]$/.test(curr.str.trim());
      const nextIsBareDigit = /^[1-6]$/.test(next.str.trim());
      const keepDigitSeparate =
        (currIsBareDigit && !/^(tiết|t)$/i.test(next.str.trim())) ||
        (nextIsBareDigit && !/^(tiết|t)$/i.test(curr.str.trim()));

      if (!keepDigitSeparate && !separatedByVLine && gap >= -3 && gap <= maxGap) {
        const nextRight = Math.max(currRight, next.x + next.width);
        const joinedStr = gap <= 1.2 ? `${curr.str}${next.str}` : `${curr.str} ${next.str}`;
        curr = {
          str: joinedStr.replace(/\s+/g, ' ').trim(),
          x: curr.x,
          y: (curr.y + next.y) / 2,
          width: nextRight - curr.x,
          height: Math.max(curr.height, next.height),
          cx: (curr.x + nextRight) / 2,
        };
      } else {
        merged.push(curr);
        curr = { ...next };
      }
    }
    merged.push(curr);
  }

  return merged;
}

interface MatrixColumnBound {
  dow: number;
  session: 'morning' | 'afternoon';
  cx: number;
  minX: number;
  maxX: number;
}

interface CarriedPdfMatrixLayout {
  gvMaxX: number;
  tietMinX: number;
  tietMaxX: number;
  colBounds: MatrixColumnBound[];
}

function buildMatrixLayoutFromHeader(
  boxes: TextBox[],
  header: { headerY: number; cols: Array<{ dow: number; cx: number }> },
  vLines: number[]
): { layout: CarriedPdfMatrixLayout; subMinY: number } | null {
  const rawSubBoxes = boxes.filter(
    (b) =>
      b.y < header.headerY - 2 &&
      b.y >= header.headerY - 75 &&
      parseSessionLabel(b.str) !== null
  );

  if (rawSubBoxes.length < 4) return null;

  const subRows: TextBox[][] = [];
  for (const sb of [...rawSubBoxes].sort((a, b) => b.y - a.y)) {
    const grp = subRows.find((g) => Math.abs(g[0].y - sb.y) <= 7);
    if (grp) grp.push(sb);
    else subRows.push([sb]);
  }
  const qualifyingSubRows = subRows.filter((g) => g.length >= 4);
  const subBoxes =
    qualifyingSubRows.sort((a, b) => b.length - a.length || b[0].y - a[0].y)[0] || rawSubBoxes;
  const subMinY = subBoxes.reduce((m, b) => Math.min(m, b.y), header.headerY - 18);

  const sortedDays = [...header.cols].sort((a, b) => a.cx - b.cx);
  const subSorted = [...subBoxes].sort((a, b) => a.cx - b.cx);

  const rawCols: Array<{ dow: number; session: 'morning' | 'afternoon'; cx: number }> = [];
  for (const sb of subSorted) {
    const sess = parseSessionLabel(sb.str);
    if (!sess) continue;
    let bestDay = sortedDays[0];
    let bestDist = Infinity;
    for (const d of sortedDays) {
      const dist = Math.abs(sb.cx - d.cx);
      if (dist < bestDist) {
        bestDist = dist;
        bestDay = d;
      }
    }
    rawCols.push({ dow: bestDay.dow, session: sess, cx: sb.cx });
  }

  if (rawCols.length < 4) return null;

  const avgColGap =
    rawCols.length >= 2
      ? (rawCols[rawCols.length - 1].cx - rawCols[0].cx) / (rawCols.length - 1)
      : 48;

  const findVLineBetween = (x1: number, x2: number): number | null => {
    const cands = vLines.filter((vx) => vx > x1 + 2 && vx < x2 - 2);
    if (cands.length === 0) return null;
    const mid = (x1 + x2) / 2;
    return cands.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
  };

  const firstDayLeftVLine = vLines
    .filter((vx) => vx < rawCols[0].cx - 3 && vx >= rawCols[0].cx - avgColGap * 1.1)
    .sort((a, b) => b - a)[0];

  const colBounds: MatrixColumnBound[] = rawCols.map((col, idx) => {
    const prevCx = idx > 0 ? rawCols[idx - 1].cx : col.cx - avgColGap;
    const nextCx = idx < rawCols.length - 1 ? rawCols[idx + 1].cx : col.cx + avgColGap;
    const leftLine = idx > 0 ? findVLineBetween(prevCx, col.cx) : firstDayLeftVLine ?? null;
    const rightLine = idx < rawCols.length - 1 ? findVLineBetween(col.cx, nextCx) : null;
    return {
      dow: col.dow,
      session: col.session,
      cx: col.cx,
      minX: leftLine ?? (prevCx + col.cx) / 2,
      maxX: rightLine ?? (col.cx + nextCx) / 2,
    };
  });

  const firstDayColMinX = colBounds[0].minX;

  const tietHeaderBox = boxes.find(
    (b) =>
      b.cx < firstDayColMinX &&
      b.y <= header.headerY + 15 &&
      b.y >= header.headerY - 75 &&
      /tiết/i.test(b.str)
  );

  // Also locate actual digit boxes (1..6) left of firstDayColMinX
  const digitBoxes = boxes.filter(
    (b) =>
      b.y < subMinY &&
      b.cx < firstDayColMinX - 2 &&
      b.cx > firstDayColMinX - 95 &&
      parsePeriodDigit(b.str) !== null
  );

  let tietMinX: number;
  let tietMaxX: number;

  if (tietHeaderBox) {
    const leftSep = vLines
      .filter((vx) => vx < tietHeaderBox.cx - 3 && vx > 0)
      .sort((a, b) => b - a)[0];
    const rightSep = vLines
      .filter((vx) => vx > tietHeaderBox.cx + 3 && vx <= firstDayColMinX + 4)
      .sort((a, b) => a - b)[0];

    if (leftSep !== undefined) {
      tietMinX = leftSep;
    } else if (digitBoxes.length > 0) {
      const nearDigits = digitBoxes.filter((b) => Math.abs(b.cx - tietHeaderBox.cx) <= 24);
      const refDigits = nearDigits.length > 0 ? nearDigits : digitBoxes;
      const minDigitX = Math.min(...refDigits.map((b) => b.x));
      tietMinX = Math.min(tietHeaderBox.x, minDigitX) - 6;
    } else {
      tietMinX = tietHeaderBox.x - 10;
    }
    tietMaxX = rightSep ?? firstDayColMinX;
  } else if (digitBoxes.length > 0) {
    const xClusters = clusterNumbers(
      digitBoxes.map((b) => b.cx),
      14,
      true
    );
    const avgTietCx = xClusters[xClusters.length - 1];
    tietMinX = avgTietCx - 18;
    tietMaxX = Math.min(firstDayColMinX, avgTietCx + 18);
  } else {
    tietMinX = firstDayColMinX - 36;
    tietMaxX = firstDayColMinX;
  }

  return {
    layout: {
      gvMaxX: Math.max(10, tietMinX),
      tietMinX,
      tietMaxX,
      colBounds,
    },
    subMinY,
  };
}

function parseMultiSubjectPageWithLayout(
  boxes: TextBox[],
  hLines: number[],
  layout: CarriedPdfMatrixLayout,
  topBoundaryY: number,
  bottomBoundaryY: number,
  baseMonday: string,
  defaultTeacherName: string,
  carriedBlock?: { subject: string; teacherName: string }
): {
  slots: ParsedPdfResult['slots'];
  lastBlock: { subject: string; teacherName: string };
} {
  const pageSlots: ParsedPdfResult['slots'] = [];
  let lastBlock = carriedBlock ? { ...carriedBlock } : { subject: '', teacherName: '' };

  // Find TIẾT numbers (1..6) inside [bottomBoundaryY, topBoundaryY] & [tietMinX, tietMaxX]
  const tietBoxes = boxes
    .filter(
      (b) =>
        b.y < topBoundaryY &&
        b.y > bottomBoundaryY &&
        b.cx >= layout.tietMinX - 8 &&
        b.cx <= layout.tietMaxX + 8 &&
        parsePeriodDigit(b.str) !== null
    )
    .sort((a, b) => b.y - a.y);

  if (tietBoxes.length === 0) return { slots: pageSlots, lastBlock };

  const tietBoxSet = new Set(tietBoxes);

  // Deduplicate TIẾT boxes that sit on almost the exact same Y
  const dedupTietRows: Array<{ periodNum: number; y: number; height: number }> = [];
  for (const tb of tietBoxes) {
    const pNum = parsePeriodDigit(tb.str);
    if (pNum === null) continue;
    const last = dedupTietRows[dedupTietRows.length - 1];
    if (last && Math.abs(last.y - tb.y) <= 4) continue;
    dedupTietRows.push({ periodNum: pNum, y: tb.y, height: tb.height || 10 });
  }

  if (dedupTietRows.length === 0) return { slots: pageSlots, lastBlock };

  // Estimate typical row height
  const diffs: number[] = [];
  for (let i = 0; i < dedupTietRows.length - 1; i++) {
    const d = dedupTietRows[i].y - dedupTietRows[i + 1].y;
    if (d >= 10 && d <= 120) diffs.push(d);
  }
  const medianRowHeight =
    diffs.length > 0
      ? [...diffs].sort((a, b) => a - b)[Math.floor(diffs.length / 2)]
      : 24;

  const findHLineBetween = (upperY: number, lowerY: number): number | null => {
    const cands = hLines.filter((ly) => ly < upperY - 2 && ly > lowerY + 2);
    if (cands.length === 0) return null;
    const mid = (upperY + lowerY) / 2;
    return cands.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
  };

  const rowBands = dedupTietRows.map((row, idx) => {
    let topY: number;
    if (idx === 0) {
      const aboveLine = hLines
        .filter(
          (ly) =>
            ly > row.y + 2 &&
            ly <= Math.min(topBoundaryY + 6, row.y + Math.max(medianRowHeight * 1.6, 55))
        )
        .sort((a, b) => a - b)[0];
      topY = aboveLine ?? Math.min(topBoundaryY, row.y + medianRowHeight * 0.65);
    } else {
      const prevRow = dedupTietRows[idx - 1];
      topY = findHLineBetween(prevRow.y, row.y) ?? (prevRow.y + row.y) / 2;
    }

    let bottomY: number;
    if (idx === dedupTietRows.length - 1) {
      const belowLine = hLines
        .filter(
          (ly) =>
            ly < row.y - 2 &&
            ly >= Math.max(bottomBoundaryY, row.y - Math.max(medianRowHeight * 2.2, 75))
        )
        .sort((a, b) => b - a)[0];
      bottomY = belowLine ?? Math.max(bottomBoundaryY, row.y - medianRowHeight * 0.65);
    } else {
      const nextRow = dedupTietRows[idx + 1];
      bottomY = findHLineBetween(row.y, nextRow.y) ?? (row.y + nextRow.y) / 2;
    }

    return {
      periodNum: row.periodNum,
      midY: row.y,
      topY,
      bottomY,
    };
  });

  // Group rowBands into subject/teacher blocks (resets when periodNum <= prevPeriodNum)
  const blocks: Array<{
    rows: typeof rowBands;
    topY: number;
    bottomY: number;
    subject: string;
    teacherName: string;
  }> = [];

  let currentRows: typeof rowBands = [];
  for (let i = 0; i < rowBands.length; i++) {
    const rb = rowBands[i];
    const prev = currentRows[currentRows.length - 1];
    if (prev && rb.periodNum <= prev.periodNum) {
      blocks.push({
        rows: currentRows,
        topY: currentRows[0].topY,
        bottomY: currentRows[currentRows.length - 1].bottomY,
        subject: '',
        teacherName: '',
      });
      currentRows = [rb];
    } else {
      currentRows.push(rb);
    }
  }
  if (currentRows.length > 0) {
    blocks.push({
      rows: currentRows,
      topY: currentRows[0].topY,
      bottomY: currentRows[currentRows.length - 1].bottomY,
      subject: '',
      teacherName: '',
    });
  }

  // Extract GV / Subject label for each block from left column (excluding TIẾT digit boxes)
  for (let blkIdx = 0; blkIdx < blocks.length; blkIdx++) {
    const blk = blocks[blkIdx];
    const gvMaxBound = layout.tietMinX > 25 ? layout.tietMinX - 1 : layout.gvMaxX + 10;
    const gvBoxes = boxes
      .filter(
        (b) =>
          !tietBoxSet.has(b) &&
          b.cx <= gvMaxBound &&
          b.y <= blk.topY + 5 &&
          b.y >= blk.bottomY - 5
      )
      .sort((a, b) => b.y - a.y || a.x - b.x);

    const labelText = gvBoxes.map((b) => b.str).join(' ');
    const parsedLabel = parseSubjectTeacherBlockLabel(labelText);

    if (parsedLabel.subject) {
      blk.subject = parsedLabel.subject;
      blk.teacherName = parsedLabel.teacherName || defaultTeacherName;
      lastBlock = { subject: blk.subject, teacherName: blk.teacherName };
    } else if (blkIdx === 0 && lastBlock.subject) {
      blk.subject = lastBlock.subject;
      blk.teacherName = lastBlock.teacherName || defaultTeacherName;
    } else {
      blk.subject = 'Bộ môn';
      blk.teacherName = defaultTeacherName;
    }
  }

  // Extract cells for every row inside every block
  for (const blk of blocks) {
    for (const rb of blk.rows) {
      const rowBoxes = boxes.filter((b) => {
        if (tietBoxSet.has(b) || b.cx < layout.colBounds[0].minX - 2) return false;
        const textMidY = b.y + b.height * 0.3;
        return textMidY <= rb.topY + 2 && textMidY >= rb.bottomY - 2;
      });

      if (rowBoxes.length === 0) continue;

      const byCol = new Map<number, TextBox[]>();
      for (const b of rowBoxes) {
        let bestColIdx = -1;
        let bestDist = Infinity;
        for (let ci = 0; ci < layout.colBounds.length; ci++) {
          const col = layout.colBounds[ci];
          if (b.cx >= col.minX - 1.5 && b.cx <= col.maxX + 1.5) {
            const dist = Math.abs(b.cx - col.cx);
            if (dist < bestDist) {
              bestDist = dist;
              bestColIdx = ci;
            }
          }
        }
        if (bestColIdx >= 0) {
          const list = byCol.get(bestColIdx);
          if (list) list.push(b);
          else byCol.set(bestColIdx, [b]);
        }
      }

      for (const [ci, cellBoxes] of byCol.entries()) {
        const col = layout.colBounds[ci];
        cellBoxes.sort((a, b) => b.y - a.y || a.x - b.x);
        const rawCellText = cellBoxes.map((b) => b.str).join(' ');
        const parsedCell = parseMultiSubjectCellContent(
          rawCellText,
          blk.subject,
          blk.teacherName
        );
        if (!parsedCell) continue;

        const timeMap =
          col.session === 'afternoon' ? AFTERNOON_PERIOD_TIMES : MORNING_PERIOD_TIMES;
        const defaults = timeMap[rb.periodNum] ?? timeMap[1];

        pageSlots.push({
          className: parsedCell.className,
          dayOfWeek: col.dow,
          slotDate: addDaysIso(baseMonday, col.dow - 1),
          periodName: `${col.session === 'afternoon' ? 'Chiều' : 'Sáng'} - Tiết ${rb.periodNum}`,
          startTime: parsedCell.startTime || defaults.start,
          endTime: parsedCell.endTime || defaults.end,
          subject: parsedCell.subject,
          teacherName: parsedCell.teacherName,
          room: parsedCell.room || '',
        });
      }
    }
  }

  return { slots: pageSlots, lastBlock };
}

export interface LocalPdfParseOutcome {
  parsed: ParsedPdfResult | null;
  needsAiFallback: boolean;
  reason?: string;
  scannedPageNumbers?: number[];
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
  let schoolMeta: ReturnType<typeof extractMetadataFromLines> | null = null;
  let activeMondayDate = /^\d{4}-\d{2}-\d{2}$/.test(weekStartDate)
    ? getMondayOfWeek(weekStartDate)
    : weekStartDate;
  let activeDefaultTeacher = '';
  let activeClassicSubject = '';
  let activeClassicClassName = '';

  const allSlots: ParsedPdfResult['slots'] = [];
  const scannedPageNumbers: number[] = [];
  let carriedMatrixLayout: CarriedPdfMatrixLayout | null = null;
  let carriedMatrixBlock: { subject: string; teacherName: string } | undefined;

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    const page = await doc.getPage(pageNum);
    const [textContent, opList] = await Promise.all([
      page.getTextContent(),
      page.getOperatorList(),
    ]);

    const rawBoxes: TextBox[] = [];
    for (const item of textContent.items) {
      if (!('str' in item)) continue;
      const str = item.str.trim();
      if (!str) continue;
      const x = item.transform[4];
      const y = item.transform[5];
      const width = item.width || 0;
      const height = item.height || 10;
      rawBoxes.push({ str, x, y, width, height, cx: x + width / 2 });
    }

    totalTextItems += rawBoxes.length;
    if (rawBoxes.length < 5) {
      scannedPageNumbers.push(pageNum);
    }
    if (rawBoxes.length === 0) continue;

    const { hLines, vLines } = extractTableLines(
      opList as unknown as { fnArray: number[]; argsArray: unknown[] }
    );
    const boxes = mergeAdjacentTextBoxes(rawBoxes, vLines);
    const maxPageY = boxes.reduce((m, b) => Math.max(m, b.y + b.height), 0) + 12;

    // Find weekday header rows on this page
    const weekdayCandidates: Array<{ box: TextBox; dow: number }> = [];
    for (const b of boxes) {
      const dow = parseWeekdayHeader(b.str);
      if (dow !== null) {
        weekdayCandidates.push({ box: b, dow });
      }
    }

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

    const headerCutoffY = validHeaders.length > 0 ? validHeaders[0].headerY + 8 : 0;
    const pageTopLines = boxes
      .filter((b) => (headerCutoffY > 0 ? b.y >= headerCutoffY : true))
      .sort((a, b) => b.y - a.y || a.x - b.x)
      .slice(0, headerCutoffY > 0 ? 50 : 12)
      .map((b) => b.str.trim());

    if (!schoolMeta) {
      const fallbackSchoolName = file.name.replace(/\.[^.]+$/, '').trim() || 'Trường mới từ PDF';
      schoolMeta = extractMetadataFromLines(pageTopLines, weekStartDate, fallbackSchoolName);
      activeMondayDate = schoolMeta.effectiveMondayDate;
      activeDefaultTeacher = schoolMeta.defaultTeacherName;
    }

    // Page continuation for multi-subject matrix when subsequent page omits weekday headers
    if (validHeaders.length === 0) {
      const pageSecMeta = extractSectionMetadata(
        pageTopLines,
        activeMondayDate,
        activeClassicSubject,
        activeDefaultTeacher,
        '',
        activeClassicClassName
      );
      activeMondayDate = pageSecMeta.effectiveMondayDate;
      activeClassicSubject = pageSecMeta.subject;
      activeClassicClassName = pageSecMeta.className;
      activeDefaultTeacher = pageSecMeta.teacherName;

      if (carriedMatrixLayout) {
        const contRes = parseMultiSubjectPageWithLayout(
          boxes,
          hLines,
          carriedMatrixLayout,
          maxPageY,
          -1000,
          activeMondayDate,
          activeDefaultTeacher,
          carriedMatrixBlock
        );
        allSlots.push(...contRes.slots);
        if (contRes.lastBlock.subject) {
          carriedMatrixBlock = contRes.lastBlock;
        }
      }
      continue;
    }

    const sectionMarkers = boxes
      .filter((b) => /buổi\s*(sáng|chiều)|sáng|chiều/i.test(b.str))
      .map((b) => ({
        y: b.y,
        cx: b.cx,
        session: /chiều/i.test(b.str) ? ('afternoon' as const) : ('morning' as const),
      }));

    // Process EVERY weekday header table on this page (supports multiple stacked tables per page)
    let prevSectionFloorY = maxPageY;

    for (let hIdx = 0; hIdx < validHeaders.length; hIdx++) {
      const header = validHeaders[hIdx];
      const nextHeaderY = hIdx < validHeaders.length - 1 ? validHeaders[hIdx + 1].headerY + 8 : -1000;

      const headingUpperY = hIdx === 0 ? maxPageY : Math.min(prevSectionFloorY, header.headerY + 120);
      const headingLines = boxes
        .filter((b) => b.y > header.headerY + 6 && b.y <= headingUpperY)
        .sort((a, b) => b.y - a.y || a.x - b.x)
        .map((b) => b.str.trim());

      const isAfternoonCont =
        hIdx > 0 &&
        /buổi\s*chiều|\bchiều\b/i.test(headingLines.join(' ')) &&
        !/\bmôn\b/i.test(headingLines.join(' '));

      const secMeta = extractSectionMetadata(
        headingLines,
        activeMondayDate,
        isAfternoonCont ? activeClassicSubject : '',
        activeDefaultTeacher,
        '',
        activeClassicClassName
      );
      activeMondayDate = secMeta.effectiveMondayDate;
      activeClassicClassName = secMeta.className;
      if (secMeta.subject) {
        activeClassicSubject = secMeta.subject;
      } else if (!isAfternoonCont) {
        activeClassicSubject = '';
      }
      activeDefaultTeacher = secMeta.teacherName;

      // Check if this header belongs to a Multi-Subject Matrix (SÁNG / CHIỀU sub-columns)
      const matrixDetection = buildMatrixLayoutFromHeader(boxes, header, vLines);
      if (matrixDetection) {
        carriedMatrixLayout = matrixDetection.layout;
        const matrixRes = parseMultiSubjectPageWithLayout(
          boxes,
          hLines,
          matrixDetection.layout,
          matrixDetection.subMinY - 2,
          nextHeaderY,
          activeMondayDate,
          activeDefaultTeacher,
          undefined
        );
        allSlots.push(...matrixRes.slots);
        carriedMatrixBlock = matrixRes.lastBlock.subject ? matrixRes.lastBlock : undefined;
        prevSectionFloorY = nextHeaderY;
        continue;
      }

      // Classic Single-Subject Weekly Grid (1 column per day)
      carriedMatrixLayout = null;
      carriedMatrixBlock = undefined;

      const sortedCols = [...header.cols].sort((a, b) => a.cx - b.cx);
      const avgColGap =
        sortedCols.length >= 2
          ? (sortedCols[sortedCols.length - 1].cx - sortedCols[0].cx) / (sortedCols.length - 1)
          : 120;

      const colBounds = sortedCols.map((col, idx) => {
        const prevCx = idx > 0 ? sortedCols[idx - 1].cx : col.cx - avgColGap;
        const nextCx = idx < sortedCols.length - 1 ? sortedCols[idx + 1].cx : col.cx + avgColGap;
        return {
          dow: col.dow,
          minX: (prevCx + col.cx) / 2,
          maxX: (col.cx + nextCx) / 2,
        };
      });

      const nearbyMarker = sectionMarkers
        .filter((m) => m.y >= header.headerY && m.y <= header.headerY + 55)
        .sort((a, b) => a.y - b.y)[0];
      const baseSession: 'morning' | 'afternoon' =
        nearbyMarker?.session ?? (isAfternoonCont ? 'afternoon' : 'morning');

      const headerBottomLine =
        hLines.find((ly) => ly < header.headerY - 2 && ly > header.headerY - 20) ??
        header.headerY - 8;

      const sectionLines = hLines.filter((ly) => ly <= headerBottomLine + 2 && ly >= nextHeaderY);
      const rowLines: number[] = [];
      for (const ly of sectionLines) {
        if (rowLines.length === 0 || rowLines[rowLines.length - 1] - ly >= 12) {
          rowLines.push(ly);
        }
      }

      const inlineAfternoonMarker =
        baseSession === 'morning'
          ? sectionMarkers
              .filter((m) => m.session === 'afternoon' && m.y < headerBottomLine - 20 && m.y > nextHeaderY)
              .sort((a, b) => b.y - a.y)[0]
          : undefined;

      const rowBands: Array<{
        periodNum: number;
        session: 'morning' | 'afternoon';
        topY: number;
        bottomY: number;
        midY: number;
      }> = [];

      const firstDayColX = colBounds[0].minX;

      if (rowLines.length >= 2) {
        let morningCounter = 0;
        let afternoonCounter = 0;
        let currentRowSession: 'morning' | 'afternoon' = baseSession;
        for (let r = 0; r < rowLines.length - 1; r++) {
          const topY = rowLines[r];
          const bottomY = rowLines[r + 1];
          const midY = (topY + bottomY) / 2;

          // Check left-of-days boxes for explicit S/Sáng/C/Chiều & Tiết 1..6
          const leftRowBoxes = boxes.filter(
            (b) => b.cx < firstDayColX + 2 && b.y + b.height * 0.3 <= topY + 3 && b.y + b.height * 0.3 >= bottomY - 3
          );
          let explicitSession: 'morning' | 'afternoon' | null = null;
          let explicitPeriod: number | null = null;
          for (const lb of leftRowBoxes) {
            const ps = parseSessionLabel(lb.str);
            if (ps) explicitSession = ps;
            const pd = parsePeriodDigit(lb.str);
            if (pd !== null) explicitPeriod = pd;
          }

          if (explicitSession) {
            currentRowSession = explicitSession;
          } else if (inlineAfternoonMarker && midY < inlineAfternoonMarker.y) {
            currentRowSession = 'afternoon';
          } else if (
            currentRowSession === 'morning' &&
            morningCounter >= 4 &&
            explicitPeriod === 1
          ) {
            currentRowSession = 'afternoon';
          }

          if (currentRowSession === 'morning') {
            morningCounter = explicitPeriod ?? morningCounter + 1;
            if (morningCounter <= 6) {
              rowBands.push({ periodNum: morningCounter, session: 'morning', topY, bottomY, midY });
            }
          } else {
            afternoonCounter = explicitPeriod ?? afternoonCounter + 1;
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
        const sectionBoxes = boxes.filter(
          (b) => b.y < header.headerY - 8 && b.y > nextHeaderY && b.cx >= colBounds[0].minX
        );
        const yClusters = clusterNumbers(
          sectionBoxes.map((b) => b.y),
          8,
          false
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
      prevSectionFloorY = tableBottomY;

      const cellMap = new Map<
        string,
        { boxes: TextBox[]; session: 'morning' | 'afternoon'; periodNum: number; dow: number }
      >();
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

      const isPerClassGrid = Boolean(activeClassicClassName) && !activeClassicSubject;

      for (const cell of cellMap.values()) {
        const ordered = [...cell.boxes].sort((a, b) => b.y - a.y || a.x - b.x);
        const rawCellText = ordered.map((x) => x.str).join(' ');

        const timeMap = cell.session === 'afternoon' ? AFTERNOON_PERIOD_TIMES : MORNING_PERIOD_TIMES;
        const defaults = timeMap[cell.periodNum] ?? timeMap[1];
        const slotDate = addDaysIso(activeMondayDate, cell.dow - 1);
        const periodName = `${cell.session === 'afternoon' ? 'Chiều' : 'Sáng'} - Tiết ${cell.periodNum}`;

        if (isPerClassGrid) {
          const parsedClassCell = parseClassGridCellContent(rawCellText, activeDefaultTeacher);
          if (!parsedClassCell) continue;
          allSlots.push({
            className: activeClassicClassName,
            dayOfWeek: cell.dow,
            slotDate,
            periodName,
            startTime: parsedClassCell.startTime || defaults.start,
            endTime: parsedClassCell.endTime || defaults.end,
            subject: parsedClassCell.subject,
            teacherName: parsedClassCell.teacherName,
            room: parsedClassCell.room || '',
          });
          continue;
        }

        const parsedCell = parseSingleGridCellContent(rawCellText);
        if (!parsedCell) continue;

        const startTime = parsedCell.startTime || defaults.start;
        const endTime = parsedCell.endTime || defaults.end;

        const resolvedSubject =
          parsedCell.subject && parsedCell.subject !== 'English'
            ? parsedCell.subject
            : activeClassicSubject || parsedCell.subject;

        allSlots.push({
          className: parsedCell.className,
          dayOfWeek: cell.dow,
          slotDate,
          periodName,
          startTime,
          endTime,
          subject: resolvedSubject,
          teacherName: activeDefaultTeacher,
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
      scannedPageNumbers: scannedPageNumbers.length > 0 ? scannedPageNumbers : undefined,
    };
  }

  const finalized = finalizeParsedResult(schoolMeta, allSlots, startedAt);
  const earliestSlot = [...finalized.slots].sort((a, b) => a.slotDate.localeCompare(b.slotDate))[0];
  if (earliestSlot) {
    finalized.effectiveMondayDate = getMondayOfWeek(earliestSlot.slotDate);
  }

  return {
    parsed: finalized,
    needsAiFallback: false,
    scannedPageNumbers: scannedPageNumbers.length > 0 ? scannedPageNumbers : undefined,
  };
}

export async function renderPdfPagesToImages(
  file: File,
  pageNumbers?: number[]
): Promise<Array<{ pageNumber: number; blob: Blob }>> {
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

  try {
    const pagesToRender =
      pageNumbers && pageNumbers.length > 0
        ? pageNumbers.filter((p) => p >= 1 && p <= doc.numPages)
        : Array.from({ length: doc.numPages }, (_, i) => i + 1);

    const rendered: Array<{ pageNumber: number; blob: Blob }> = [];

    for (const pageNum of pagesToRender) {
      const page = await doc.getPage(pageNum);
      try {
        const baseVp = page.getViewport({ scale: 1 });
        const maxSide = Math.max(baseVp.width, baseVp.height, 1);
        const targetScale = Math.min(2.6, Math.max(1.6, 2000 / maxSide));
        const viewport = page.getViewport({ scale: targetScale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Không thể khởi tạo canvas để tách trang PDF.');
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvas, canvasContext: ctx, viewport }).promise;

        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error(`Không thể xuất ảnh trang ${pageNum}.`))),
            'image/jpeg',
            0.88
          );
        });

        rendered.push({ pageNumber: pageNum, blob });
      } finally {
        page.cleanup();
      }
    }

    return rendered;
  } finally {
    await doc.cleanup();
  }
}
