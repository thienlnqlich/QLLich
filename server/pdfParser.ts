import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export interface ParsedTimetableResult {
  school: {
    name: string;
    address: string;
    phone: string;
    mapLink: string;
  };
  classes: Array<{
    name: string;
    gradeLevel: string;
    room: string;
  }>;
  slots: Array<{
    className: string;
    dayOfWeek: number;
    slotDate: string;
    periodName: string;
    startTime: string;
    endTime: string;
    subject: string;
    teacherName: string;
    room: string;
  }>;
  effectiveMondayDate?: string;
  parseMs?: number;
  detectedSubjects?: string[];
  skippedSubjects?: string[];
  columnLayoutSummary?: string;
  lastSubject?: string;
  lastTeacherName?: string;
}

interface ContextHintPayload {
  schoolName?: string;
  effectiveMondayDate?: string;
  columnLayoutSummary?: string;
  lastSubject?: string;
  lastTeacherName?: string;
  pageNumber?: number;
  totalPages?: number;
}

const MORNING_PERIOD_TIMES: Record<number, { start: string; end: string }> = {
  1: { start: '07:15', end: '08:00' },
  2: { start: '08:05', end: '08:50' },
  3: { start: '09:05', end: '09:50' },
  4: { start: '09:55', end: '10:40' },
  5: { start: '10:45', end: '11:30' },
  6: { start: '11:35', end: '12:15' },
};

const AFTERNOON_PERIOD_TIMES: Record<number, { start: string; end: string }> = {
  1: { start: '13:30', end: '14:15' },
  2: { start: '14:20', end: '15:05' },
  3: { start: '15:20', end: '16:05' },
  4: { start: '16:10', end: '16:55' },
  5: { start: '17:00', end: '17:45' },
  6: { start: '17:50', end: '18:30' },
};

const GRID_COLUMNS = [
  { key: 'monS', dow: 1, dayLabel: 'THỨ HAI', colSession: 'morning' },
  { key: 'monC', dow: 1, dayLabel: 'THỨ HAI', colSession: 'afternoon' },
  { key: 'tueS', dow: 2, dayLabel: 'THỨ BA', colSession: 'morning' },
  { key: 'tueC', dow: 2, dayLabel: 'THỨ BA', colSession: 'afternoon' },
  { key: 'wedS', dow: 3, dayLabel: 'THỨ TƯ', colSession: 'morning' },
  { key: 'wedC', dow: 3, dayLabel: 'THỨ TƯ', colSession: 'afternoon' },
  { key: 'thuS', dow: 4, dayLabel: 'THỨ NĂM', colSession: 'morning' },
  { key: 'thuC', dow: 4, dayLabel: 'THỨ NĂM', colSession: 'afternoon' },
  { key: 'friS', dow: 5, dayLabel: 'THỨ SÁU', colSession: 'morning' },
  { key: 'friC', dow: 5, dayLabel: 'THỨ SÁU', colSession: 'afternoon' },
  { key: 'satS', dow: 6, dayLabel: 'THỨ BẢY', colSession: 'morning' },
  { key: 'satC', dow: 6, dayLabel: 'THỨ BẢY', colSession: 'afternoon' },
  { key: 'sunS', dow: 7, dayLabel: 'CHỦ NHẬT', colSession: 'morning' },
  { key: 'sunC', dow: 7, dayLabel: 'CHỦ NHẬT', colSession: 'afternoon' },
] as const;

type GridColKey = (typeof GRID_COLUMNS)[number]['key'];

interface AiGridRow {
  periodNumber?: number;
  rowSession?: string;
  startTime?: string;
  endTime?: string;
  monS?: string;
  monC?: string;
  tueS?: string;
  tueC?: string;
  wedS?: string;
  wedC?: string;
  thuS?: string;
  thuC?: string;
  friS?: string;
  friC?: string;
  satS?: string;
  satC?: string;
  sunS?: string;
  sunC?: string;
}

interface AiGridBlock {
  subject?: string;
  teacherName?: string;
  weekMondayDate?: string;
  tableSession?: string;
  rows?: AiGridRow[];
}

interface RawAiGridResponse {
  schoolName?: string;
  schoolAddress?: string;
  schoolPhone?: string;
  effectiveMondayDate?: string;
  detectedSubjects?: string[];
  blocks?: AiGridBlock[];
}

let cachedAiClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getAiClient(apiKey: string): GoogleGenAI {
  if (!cachedAiClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiClient;
}

function normalizeTime(val: string | undefined, fallback: string): string {
  const m = String(val || '').trim().match(/(\d{1,2})[:hH.](\d{2})/);
  if (!m) return fallback;
  const hh = Math.min(23, Math.max(0, Number(m[1])));
  const mm = Math.min(59, Math.max(0, Number(m[2])));
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function getMondayOfWeekIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function inferGradeLevel(className: string): string {
  const m = className.trim().match(/^(\d{1,2})\b|^(\d{1,2})[A-Za-zÀ-ỹ/_.-]/);
  const num = m ? Number(m[1] || m[2]) : NaN;
  if (!Number.isNaN(num) && num >= 1 && num <= 12) {
    return `Khối ${num}`;
  }
  return '';
}

function isNonTeachingCell(raw: string): boolean {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return true;
  if (/^[-–—_.\\/|*xX]+$/.test(text)) return true;
  const upper = text.toUpperCase();
  if (
    upper === 'HỌP' ||
    upper === 'HOP' ||
    upper === 'HỌP CM' ||
    upper === 'CHÀO CỜ' ||
    upper === 'CHAO CO' ||
    upper === 'SHDC' ||
    upper === 'NGHỈ' ||
    upper === 'NGHI' ||
    upper === 'TRỐNG' ||
    upper === 'TRONG' ||
    upper === 'NULL' ||
    upper === 'NONE'
  ) {
    return true;
  }
  return false;
}

function extractTimeRange(text: string): { startTime?: string; endTime?: string; cleaned: string } {
  const m = text.match(/(\d{1,2}[:hH]\d{2})\s*[-–~]\s*(\d{1,2}[:hH]\d{2})/);
  if (!m) return { cleaned: text };
  const toColon = (t: string) => {
    const parts = t.replace(/[hH]/, ':').split(':');
    return `${String(Number(parts[0])).padStart(2, '0')}:${parts[1]}`;
  };
  const cleaned = text.replace(m[0], ' ').replace(/\s+/g, ' ').trim();
  return {
    startTime: toColon(m[1]),
    endTime: toColon(m[2]),
    cleaned,
  };
}

function parseSubjectTeacherLabel(
  rawSubject: string,
  rawTeacher: string
): { subject: string; teacherName: string } {
  let subject = String(rawSubject || '').replace(/\s+/g, ' ').trim();
  let teacherName = String(rawTeacher || '').replace(/\s+/g, ' ').trim();

  if (!teacherName && subject) {
    const parenMatch = subject.match(/^(?:GV[:\s]*)?(Thầy|Cô|Mr\.?|Ms\.?|Mrs\.?|Miss)\s+([^()]+?)\s*\(([^)]+)\)$/i);
    if (parenMatch) {
      teacherName = `${parenMatch[1].trim()} ${parenMatch[2].trim()}`.trim();
      subject = parenMatch[3].trim();
    }
  }

  return {
    subject: subject || 'Bộ môn',
    teacherName,
  };
}

function parseGridCellContent(
  rawText: string,
  blockSubject: string,
  blockTeacher: string
): {
  className: string;
  subject: string;
  teacherName: string;
  room: string;
  startTime?: string;
  endTime?: string;
} | null {
  const normalized = rawText.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
  if (isNonTeachingCell(normalized)) return null;

  const { startTime, endTime, cleaned: withoutTime } = extractTimeRange(normalized);
  let work = withoutTime;
  let room = '';

  const roomMatch = work.match(/(?:\(|\[)?\b(?:P\.?|Phòng)\s*([A-Z0-9.-]+)\b(?:\)|\])?/i);
  if (roomMatch) {
    room = `P.${roomMatch[1]}`;
    work = work.replace(roomMatch[0], ' ').replace(/\s+/g, ' ').trim();
  }

  let className = work;
  let subject = blockSubject || 'English';

  // Pattern 1: "6/9 - IC3" or "6A1 - Tiếng Anh"
  const dashSplit = work.match(/^([0-9]{1,2}[A-Za-z0-9./_+() -]*?)\s*[-–—]\s*([A-Za-zÀ-ỹ0-9 ._-]+)$/);
  if (dashSplit) {
    className = dashSplit[1].trim();
    subject = dashSplit[2].trim() || subject;
  } else {
    // Pattern 2: "4.9 (IC3)" or "4.9 (Tin QT)" (but keep "(5.8)" or "(12)" as part of className!)
    const parenSubj = work.match(/^(.+?)\s*\(([A-Za-zÀ-ỹ][A-Za-zÀ-ỹ0-9 ._-]*)\)\s*$/);
    if (parenSubj && /\d/.test(parenSubj[1]) && parenSubj[2].trim().length >= 2) {
      className = parenSubj[1].trim();
      subject = parenSubj[2].trim();
    } else {
      // Pattern 3: "4.9 TH", "5.6 CN", "2.10 TNXH", "3.6 ÂN"
      const suffixMatch = work.match(/^([0-9]+(?:[./+][0-9A-Za-z()]+)*)\s+([A-Za-zÀ-ỹ][A-Za-zÀ-ỹ0-9 ._-]*)$/);
      if (suffixMatch) {
        const suffix = suffixMatch[2].trim();
        if (suffix.length >= 2 && !/^(buổi|tiết|t)$/i.test(suffix)) {
          className = suffixMatch[1].trim();
          subject = suffix;
        }
      }
    }
  }

  className = className.replace(/\s+/g, ' ').trim();
  if (!className || isNonTeachingCell(className)) return null;

  return {
    className,
    subject: subject || 'English',
    teacherName: blockTeacher,
    room,
    startTime,
    endTime,
  };
}

function normalizeSessionHint(raw: string | undefined): 'morning' | 'afternoon' | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (
    s === 'afternoon' ||
    s === 'chiều' ||
    s === 'chieu' ||
    s === 'pm' ||
    s === 'c' ||
    s === 'a'
  ) {
    return 'afternoon';
  }
  if (s === 'morning' || s === 'sáng' || s === 'sang' || s === 'am' || s === 's') {
    return 'morning';
  }
  return null;
}

function parseContextHint(contextHint?: string): ContextHintPayload | null {
  if (!contextHint || !contextHint.trim()) return null;
  try {
    const parsed = JSON.parse(contextHint) as ContextHintPayload;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableGeminiError(err: unknown): { retryable: boolean; statusCode: number; rawMsg: string } {
  const rawMsg = err instanceof Error ? err.message : String(err || '');
  const anyErr = err as { status?: number; code?: number; isRetryableJsonError?: boolean } | null;
  if (anyErr?.isRetryableJsonError) {
    return { retryable: true, statusCode: 0, rawMsg };
  }
  const statusFromProp = Number(anyErr?.status || anyErr?.code || 0);
  const statusMatch = rawMsg.match(/"code"\s*:\s*(\d{3})/) || rawMsg.match(/\b(429|500|502|503|504)\b/);
  const statusCode = statusFromProp || (statusMatch ? Number(statusMatch[1]) : 0);

  const upper = rawMsg.toUpperCase();
  const retryable =
    statusCode === 503 ||
    statusCode === 429 ||
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 504 ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('OVERLOADED') ||
    upper.includes('ECONNRESET') ||
    upper.includes('ETIMEDOUT') ||
    upper.includes('UNTERMINATED STRING IN JSON') ||
    upper.includes('UNEXPECTED END OF JSON');

  return { retryable, statusCode, rawMsg };
}

function formatFriendlyGeminiError(err: unknown): Error {
  const { statusCode, rawMsg } = isRetryableGeminiError(err);
  const upper = rawMsg.toUpperCase();

  if (statusCode === 503 || upper.includes('UNAVAILABLE') || upper.includes('HIGH DEMAND')) {
    return new Error(
      'Máy chủ AI Gemini đang quá tải tạm thời (503). Hệ thống đã tự thử lại nhưng vẫn chưa thông suốt — vui lòng bấm "Phân tích lại" sau vài giây.'
    );
  }
  if (statusCode === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA')) {
    return new Error(
      'API Gemini đang chạm giới hạn lượt gọi (429). Vui lòng đợi một lát rồi thử lại hoặc kiểm tra gói API Key trong Settings > Secrets.'
    );
  }
  if (
    statusCode === 400 ||
    statusCode === 403 ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('PERMISSION_DENIED')
  ) {
    return new Error(
      'GEMINI_API_KEY không hợp lệ hoặc chưa đủ quyền. Vui lòng kiểm tra lại trong Settings > Secrets (hoặc Environment Variables).'
    );
  }
  if (upper.includes('UNTERMINATED STRING IN JSON') || upper.includes('UNEXPECTED END OF JSON')) {
    return new Error(
      'Phản hồi AI bị ngắt giữa chừng do bảng quá dày hoặc lặp ký tự. Vui lòng bấm "Phân tích lại" hoặc tách file ít trang hơn.'
    );
  }
  return new Error(rawMsg || 'Không thể phân tích tài liệu thời khóa biểu.');
}

function extractJsonText(raw: string | undefined): string {
  const trimmed = (raw ?? '{}').trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

/**
 * Attempts to salvage a truncated JSON response (e.g., if the model hit MAX_TOKENS
 * near the end of `blocks`) by trimming back to the last complete block/row object
 * and closing remaining open arrays/objects.
 */
function tryRepairTruncatedJson(rawText: string): RawAiGridResponse | null {
  try {
    return JSON.parse(rawText) as RawAiGridResponse;
  } catch {
    // Walk characters to record safe closing points right after complete `}` inside `"blocks"`
    let inString = false;
    let escapeNext = false;
    const stack: string[] = [];
    const safeBlockCutPoints: number[] = [];

    for (let i = 0; i < rawText.length; i++) {
      const ch = rawText[i];
      if (inString) {
        if (escapeNext) {
          escapeNext = false;
        } else if (ch === '\\') {
          escapeNext = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{' || ch === '[') {
        stack.push(ch);
      } else if (ch === '}' || ch === ']') {
        stack.pop();
        // Depth 2 (`{ -> [ -> block }`) means a complete block object just closed
        if (ch === '}' && stack.length === 2 && stack[0] === '{' && stack[1] === '[') {
          safeBlockCutPoints.push(i + 1);
        }
      }
    }

    for (let idx = safeBlockCutPoints.length - 1; idx >= 0; idx--) {
      const cutPos = safeBlockCutPoints[idx];
      const candidate = `${rawText.slice(0, cutPos)}]}`;
      try {
        const repaired = JSON.parse(candidate) as RawAiGridResponse;
        if (Array.isArray(repaired.blocks) && repaired.blocks.length > 0) {
          return repaired;
        }
      } catch {
        // Keep trying earlier cut point
      }
    }
    return null;
  }
}

function buildColumnLayoutSummary(blocks: AiGridBlock[]): string {
  const maxDow = blocks.reduce((acc, blk) => {
    let m = acc;
    for (const r of blk.rows ?? []) {
      for (const col of GRID_COLUMNS) {
        const val = String(r[col.key] || '').trim();
        if (val && !isNonTeachingCell(val)) {
          m = Math.max(m, col.dow);
        }
      }
    }
    return m;
  }, 5);

  const dayNames = ['', 'THỨ HAI', 'THỨ BA', 'THỨ TƯ', 'THỨ NĂM', 'THỨ SÁU', 'THỨ BẢY', 'CHỦ NHẬT'];
  const isSplit = blocks.some((b) => normalizeSessionHint(b.tableSession) === null);
  const labels: string[] = [];
  for (let d = 1; d <= Math.max(5, maxDow); d++) {
    labels.push(isSplit ? `${dayNames[d]} (S/C)` : dayNames[d]);
  }
  return labels.join(', ');
}

export async function parseTimetableFromDocument(
  fileBuffer: Buffer,
  mimeType: string,
  weekStartDate: string,
  contextHint?: string
): Promise<ParsedTimetableResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ. Vui lòng thiết lập trong Settings > Secrets.');
  }

  const startedAt = Date.now();
  const ai = getAiClient(apiKey);
  const base64Data = fileBuffer.toString('base64');
  const isImage = mimeType.startsWith('image/');
  const hint = parseContextHint(contextHint);

  const continuationGuidance = hint
    ? `\nNGỮ CẢNH TRANG NỐI TIẾP (đây là trang ${hint.pageNumber ?? '?'} / ${hint.totalPages ?? '?'}):
- Tên trường từ trang trước: "${hint.schoolName || ''}"
- Tuần áp dụng mặc định từ trang trước: "${hint.effectiveMondayDate || weekStartDate}"
- Cấu trúc cột tiêu đề của bảng từ trang 1 (trái -> phải): "${hint.columnLayoutSummary || 'THỨ HAI (S/C), THỨ BA (S/C), THỨ TƯ (S/C), THỨ NĂM (S/C), THỨ SÁU (S/C)'}"
- Nếu khối dòng đầu tiên ở đầu trang bị cắt ngang từ trang trước và không in lại ô GV/Môn bên trái, dùng môn "${hint.lastSubject || ''}" và giáo viên "${hint.lastTeacherName || ''}".
- TUYỆT ĐỐI căn đúng vị trí cột trái -> phải theo cấu trúc cột ở trên (kể cả khi trang nối tiếp không lặp lại hàng tiêu đề Thứ / Sáng / Chiều).`
    : '';

  const systemInstruction = `Bạn là hệ thống trích xuất thời khóa biểu trường học Việt Nam từ PDF/ảnh chụp với ĐỘ CHÍNH XÁC CỘT & BUỔI 100% và KHÔNG BỎ SÓT BẤT KỲ MÔN HỌC NÀO.

QUY TẮC BẮT BUỘC:
1. ĐỌC TOÀN BỘ 100% CÁC MÔN HỌC (IC3, Tin học quốc tế, Tin QT, THQT, TABN, Tiếng Anh Bản Ngữ, Mĩ thuật, Toán - Khoa, KNS, STEM, GDTC, TH-CN...), TẤT CẢ KHỐI DÒNG từ trên xuống dưới, không cắt bớt khối cuối.
2. XUẤT JSON GỌN SẠCH: Không bao giờ lặp lại khoảng trắng, dấu xuống dòng hay chuỗi ký tự dài. Mỗi trường chỉ ghi nội dung ngắn gọn đúng như trong ô. Các ô trống hoặc không có dữ liệu thì để "" (hoặc bỏ qua key không bắt buộc).
3. XUẤT THEO ĐỊNH DẠNG LƯỚI CỐ ĐỊNH (blocks -> rows) để KHÔNG BAO GIỜ LỆCH CỘT SÁNG/CHIỀU:
   Mỗi dòng tiết trong bảng có các ô cột cố định theo Thứ & Buổi:
   - Thứ 2 (Thứ hai): monS (Sáng/S), monC (Chiều/C)
   - Thứ 3 (Thứ ba): tueS (Sáng/S), tueC (Chiều/C)
   - Thứ 4 (Thứ tư): wedS (Sáng/S), wedC (Chiều/C)
   - Thứ 5 (Thứ năm): thuS (Sáng/S), thuC (Chiều/C)
   - Thứ 6 (Thứ sáu): friS (Sáng/S), friC (Chiều/C)
   - Thứ 7 (Thứ bảy): satS (Sáng/S), satC (Chiều/C)
   - Chủ nhật (CN): sunS (Sáng/S), sunC (Chiều/C)
4. CÁCH PHÂN BIỆT 2 DẠNG BẢNG:
   - Dạng 2 (Bảng tổng hợp nhiều môn/GV, mỗi ngày chia 2 cột con SÁNG và CHIỀU):
     Đặt tableSession="split", rowSession="". Dựa theo ĐƯỜNG KẺ DỌC từ trên xuống: ô dưới cột SÁNG/S ghi vào *S; ô dưới cột CHIỀU/C ghi vào *C.
     CHÚ Ý CỘT TRỐNG: Cột SÁNG hay bỏ trống còn cột CHIỀU có lớp — PHẢI đặt đúng vào monC / thuC và KHÔNG điền vào monS / thuS. Ô tô đen hoặc "HỌP" / "CHÀO CỜ" -> bỏ qua hoặc để "".
   - Dạng 1 (Bảng mỗi ngày chỉ có 1 cột Thứ 2..Thứ 7, chia khối "Buổi sáng" / "Sáng (S)" và "Buổi chiều" / "Chiều (C)"):
     Bảng riêng Buổi Sáng -> tableSession="morning", ghi vào *S (rowSession="morning").
     Bảng riêng Buổi Chiều -> tableSession="afternoon", ghi vào *C (rowSession="afternoon").
     Cùng 1 bảng có cả Sáng (Tiết 1..5) và Chiều (Tiết 1..5) -> tableSession="split", hàng Sáng ghi rowSession="morning" vào *S, hàng Chiều ghi rowSession="afternoon" vào *C.
5. GIỮ NGUYÊN NỘI DUNG Ô: Ví dụ "1.9", "3.8+3.7", "4.9+4.8/(5.8)", "1.10+1.11/2.9", "4.9 TH", "5.6 CN", "2.10 TNXH", "3.6 ÂN", "6/9 - IC3". Nhiều dòng trong 1 ô nối bằng 1 dấu cách.
6. TÁCH GV & MÔN Ở CỘT TRÁI:
   - "THẦY HÒA (Mĩ thuật)" -> teacherName="Thầy Hòa", subject="Mĩ thuật"
   - "CÔ THỦY (TH-CN)" -> teacherName="Cô Thủy", subject="TH-CN"
   - Chỉ ghi tên môn -> subject=tên môn, teacherName="".
7. ĐỌC THEO TUẦN: Chuyển ngày hiệu lực thành YYYY-MM-DD (ngày Thứ 2 của tuần đó) cho weekMondayDate / effectiveMondayDate; nếu không có -> "${hint?.effectiveMondayDate || weekStartDate}".
8. Chỉ điền startTime/endTime (HH:MM) khi bảng ghi rõ giờ cụ thể.${continuationGuidance}`;

  const rowSchema = {
    type: Type.OBJECT,
    properties: {
      periodNumber: { type: Type.INTEGER },
      rowSession: { type: Type.STRING },
      startTime: { type: Type.STRING },
      endTime: { type: Type.STRING },
      monS: { type: Type.STRING },
      monC: { type: Type.STRING },
      tueS: { type: Type.STRING },
      tueC: { type: Type.STRING },
      wedS: { type: Type.STRING },
      wedC: { type: Type.STRING },
      thuS: { type: Type.STRING },
      thuC: { type: Type.STRING },
      friS: { type: Type.STRING },
      friC: { type: Type.STRING },
      satS: { type: Type.STRING },
      satC: { type: Type.STRING },
      sunS: { type: Type.STRING },
      sunC: { type: Type.STRING },
    },
    required: ['periodNumber'],
  };

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      schoolName: { type: Type.STRING },
      schoolAddress: { type: Type.STRING },
      schoolPhone: { type: Type.STRING },
      effectiveMondayDate: { type: Type.STRING },
      detectedSubjects: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      blocks: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            subject: { type: Type.STRING },
            teacherName: { type: Type.STRING },
            weekMondayDate: { type: Type.STRING },
            tableSession: { type: Type.STRING },
            rows: {
              type: Type.ARRAY,
              items: rowSchema,
            },
          },
          required: ['subject', 'rows'],
        },
      },
    },
    required: ['schoolName', 'detectedSubjects', 'blocks'],
  };

  const contents = {
    parts: [
      {
        inlineData: {
          mimeType,
          data: base64Data,
        },
      },
      {
        text: isImage
          ? 'Bước 1: Liệt kê TẤT CẢ các môn học trong ảnh vào detectedSubjects (tên ngắn gọn, không sót môn nào). Bước 2: Điền ĐẦY ĐỦ từng khối GV/Môn vào blocks -> rows[] theo các cột cố định (monS..sunC), căn đúng Sáng (S) / Chiều (C) và Tiết 1..5. Bỏ qua các cột trống không có tiết.'
          : 'Bước 1: Liệt kê TẤT CẢ các môn học trên mọi trang vào detectedSubjects (tên ngắn gọn, không sót môn nào). Bước 2: Đọc toàn bộ từng trang từ trên xuống dưới, điền ĐẦY ĐỦ từng khối GV/Môn vào blocks -> rows[] theo các cột cố định (monS..sunC), căn đúng Sáng (S) / Chiều (C), Tiết 1..5 và đúng tuần.',
      },
    ],
  };

  const attempts: Array<{ model: string; delayBeforeMs: number; thinkingLevel: ThinkingLevel }> = [
    { model: 'gemini-4-hydrogen', delayBeforeMs: 0, thinkingLevel: ThinkingLevel.MEDIUM },
    { model: 'gemini-3.1-flash-lite', delayBeforeMs: 250, thinkingLevel: ThinkingLevel.LOW },
    { model: 'gemini-4-hydrogen', delayBeforeMs: 800, thinkingLevel: ThinkingLevel.LOW },
    { model: 'gemini-3.1-flash-lite', delayBeforeMs: 1200, thinkingLevel: ThinkingLevel.LOW },
  ];

  let parsed: RawAiGridResponse | null = null;
  let lastSalvageableRaw = '';
  let lastErr: unknown = null;

  for (const attempt of attempts) {
    if (attempt.delayBeforeMs > 0) {
      await sleep(attempt.delayBeforeMs);
    }
    try {
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents,
        config: {
          systemInstruction,
          maxOutputTokens: isImage ? 16384 : 32768,
          thinkingConfig: {
            thinkingLevel: attempt.thinkingLevel,
          },
          responseMimeType: 'application/json',
          responseSchema,
        },
      });

      const rawText = extractJsonText(response.text);
      const finishReason = response.candidates?.[0]?.finishReason;

      try {
        const candidateParsed = JSON.parse(rawText) as RawAiGridResponse;
        if (finishReason === 'MAX_TOKENS') {
          lastSalvageableRaw = rawText;
          const truncErr = new Error('JSON output hit MAX_TOKENS limit') as Error & {
            isRetryableJsonError?: boolean;
          };
          truncErr.isRetryableJsonError = true;
          throw truncErr;
        }
        parsed = candidateParsed;
        lastErr = null;
        break;
      } catch (jsonErr) {
        lastSalvageableRaw = rawText;
        const wrapped = (jsonErr instanceof Error
          ? jsonErr
          : new Error(String(jsonErr))) as Error & { isRetryableJsonError?: boolean };
        wrapped.isRetryableJsonError = true;
        throw wrapped;
      }
    } catch (err) {
      lastErr = err;
      const { retryable } = isRetryableGeminiError(err);
      if (!retryable) {
        throw formatFriendlyGeminiError(err);
      }
      console.warn(
        `Gemini timetable parse retry (${attempt.model}) due to transient/JSON error:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  if (!parsed && lastSalvageableRaw) {
    parsed = tryRepairTruncatedJson(lastSalvageableRaw);
  }

  if (!parsed) {
    throw formatFriendlyGeminiError(lastErr);
  }

  const hintMonday =
    hint?.effectiveMondayDate && /^\d{4}-\d{2}-\d{2}$/.test(hint.effectiveMondayDate)
      ? getMondayOfWeekIso(hint.effectiveMondayDate)
      : '';

  const fallbackMonday = /^\d{4}-\d{2}-\d{2}$/.test(weekStartDate)
    ? getMondayOfWeekIso(weekStartDate)
    : hintMonday || weekStartDate;

  const baseMonday = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.effectiveMondayDate || '').trim())
    ? getMondayOfWeekIso(String(parsed.effectiveMondayDate).trim())
    : hintMonday || fallbackMonday;

  const detectedSet = new Set<string>(
    (parsed.detectedSubjects ?? []).map((s) => String(s || '').trim()).filter(Boolean)
  );

  const seenSlotKeys = new Set<string>();
  const normalizedSlots: ParsedTimetableResult['slots'] = [];
  let lastSubject = hint?.lastSubject || '';
  let lastTeacherName = hint?.lastTeacherName || '';

  for (const block of parsed.blocks ?? []) {
    const labelMeta = parseSubjectTeacherLabel(
      String(block.subject || ''),
      String(block.teacherName || '')
    );

    const blockSubject =
      labelMeta.subject === 'Bộ môn' && lastSubject ? lastSubject : labelMeta.subject;
    const blockTeacher = labelMeta.teacherName || (blockSubject === lastSubject ? lastTeacherName : '');

    if (blockSubject && blockSubject !== 'Bộ môn') {
      lastSubject = blockSubject;
      lastTeacherName = blockTeacher;
      detectedSet.add(blockSubject);
    }

    const rawBlockMonday = String(block.weekMondayDate || '').trim();
    const blockMonday = /^\d{4}-\d{2}-\d{2}$/.test(rawBlockMonday)
      ? getMondayOfWeekIso(rawBlockMonday)
      : baseMonday;

    const tableSessionHint = normalizeSessionHint(block.tableSession);
    const rows = block.rows ?? [];

    let hasAnyMorningCol = false;
    let hasAnyAfternoonCol = false;
    for (const r of rows) {
      for (const col of GRID_COLUMNS) {
        const val = String(r[col.key] || '').trim();
        if (!val || isNonTeachingCell(val)) continue;
        if (col.colSession === 'morning') hasAnyMorningCol = true;
        else hasAnyAfternoonCol = true;
      }
    }

    for (const r of rows) {
      const periodNum = Math.min(6, Math.max(1, Math.round(Number(r.periodNumber || 1))));
      const rowSessionHint = normalizeSessionHint(r.rowSession);

      for (const col of GRID_COLUMNS) {
        const rawCell = String(r[col.key as GridColKey] || '').trim();
        if (!rawCell) continue;

        const parsedCell = parseGridCellContent(rawCell, blockSubject, blockTeacher);
        if (!parsedCell) continue;

        let effectiveSession: 'morning' | 'afternoon' = col.colSession;
        if (rowSessionHint && !(hasAnyMorningCol && hasAnyAfternoonCol)) {
          effectiveSession = rowSessionHint;
        } else if (tableSessionHint === 'afternoon' && !hasAnyAfternoonCol && col.colSession === 'morning') {
          effectiveSession = 'afternoon';
        } else if (tableSessionHint === 'morning' && !hasAnyMorningCol && col.colSession === 'afternoon') {
          effectiveSession = 'morning';
        }

        const isAfternoon = effectiveSession === 'afternoon';
        const defaults = isAfternoon
          ? AFTERNOON_PERIOD_TIMES[periodNum] ?? AFTERNOON_PERIOD_TIMES[1]
          : MORNING_PERIOD_TIMES[periodNum] ?? MORNING_PERIOD_TIMES[1];

        const startTime = normalizeTime(parsedCell.startTime || r.startTime, defaults.start);
        const endTime = normalizeTime(parsedCell.endTime || r.endTime, defaults.end);
        const slotDate = addDaysIso(blockMonday, col.dow - 1);
        const periodLabel = `${isAfternoon ? 'Chiều' : 'Sáng'} - Tiết ${periodNum}`;

        detectedSet.add(parsedCell.subject);

        const dedupKey = `${parsedCell.className.toLowerCase()}|${slotDate}|${startTime}|${endTime}|${parsedCell.subject.toLowerCase()}`;
        if (seenSlotKeys.has(dedupKey)) continue;
        seenSlotKeys.add(dedupKey);

        normalizedSlots.push({
          className: parsedCell.className,
          dayOfWeek: col.dow,
          slotDate,
          periodName: periodLabel,
          startTime,
          endTime,
          subject: parsedCell.subject,
          teacherName: parsedCell.teacherName,
          room: parsedCell.room,
        });
      }
    }
  }

  const detectedSubjects = Array.from(detectedSet);
  const skippedSubjects: string[] = [];

  normalizedSlots.sort((a, b) => {
    if (a.slotDate !== b.slotDate) return a.slotDate.localeCompare(b.slotDate);
    if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
    if (a.subject !== b.subject) return a.subject.localeCompare(b.subject, 'vi');
    return a.className.localeCompare(b.className, 'vi', { numeric: true });
  });

  const classMap = new Map<string, { name: string; gradeLevel: string; room: string }>();
  for (const s of normalizedSlots) {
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

  const effectiveMondayDate =
    normalizedSlots.length > 0 ? getMondayOfWeekIso(normalizedSlots[0].slotDate) : baseMonday;

  const resolvedSchoolName =
    String(parsed.schoolName || '').trim() ||
    hint?.schoolName ||
    (isImage ? 'Trường mới từ Hình ảnh' : 'Trường mới từ PDF');

  const computedLayoutSummary =
    buildColumnLayoutSummary(parsed.blocks ?? []) || hint?.columnLayoutSummary || '';

  return {
    school: {
      name: resolvedSchoolName,
      address: String(parsed.schoolAddress || '').trim(),
      phone: String(parsed.schoolPhone || '').trim(),
      mapLink: '',
    },
    classes,
    slots: normalizedSlots,
    effectiveMondayDate,
    parseMs: Date.now() - startedAt,
    detectedSubjects,
    skippedSubjects,
    columnLayoutSummary: computedLayoutSummary,
    lastSubject,
    lastTeacherName,
  };
}

export async function parseTimetableFromPdf(
  pdfBuffer: Buffer,
  weekStartDate: string
): Promise<ParsedTimetableResult> {
  return parseTimetableFromDocument(pdfBuffer, 'application/pdf', weekStartDate);
}
