import { GoogleGenAI, Type } from '@google/genai';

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

function normalizeViSearch(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isTargetTimetableSubject(subject: string): boolean {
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

function normalizeSlotTuple(rawClassAndSubj: { className?: string; subject?: string }): {
  className: string;
  subject: string;
} {
  let className = String(rawClassAndSubj.className || '').trim();
  let subject = String(rawClassAndSubj.subject || '').trim();

  // Handle cases where AI puts "6/9 - IC3" inside className
  if (!subject && className.includes(' - ')) {
    const parts = className.split(' - ');
    className = parts[0].trim();
    subject = parts.slice(1).join(' - ').trim();
  }

  return {
    className,
    subject: subject || 'English',
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableGeminiError(err: unknown): { retryable: boolean; statusCode: number; rawMsg: string } {
  const rawMsg = err instanceof Error ? err.message : String(err || '');
  const anyErr = err as { status?: number; code?: number } | null;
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
    upper.includes('ETIMEDOUT');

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
  return new Error(rawMsg || 'Không thể phân tích tài liệu thời khóa biểu.');
}

function extractJsonText(raw: string | undefined): string {
  const trimmed = (raw ?? '{}').trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

export async function parseTimetableFromDocument(
  fileBuffer: Buffer,
  mimeType: string,
  weekStartDate: string
): Promise<ParsedTimetableResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ. Vui lòng thiết lập trong Settings > Secrets.');
  }

  const startedAt = Date.now();
  const ai = getAiClient(apiKey);
  const base64Data = fileBuffer.toString('base64');
  const isImage = mimeType.startsWith('image/');

  const systemInstruction = `Bạn là hệ thống trích xuất thời khóa biểu trường học Việt Nam (từ PDF hoặc ảnh chụp/ảnh màn hình) chính xác tuyệt đối và KHÔNG ĐƯỢC BỎ SÓT BẤT KỲ MÔN HỌC NÀO.
Quy tắc đọc bảng bắt buộc:
1. PHẢI TRÍCH XUẤT TOÀN BỘ 100% CÁC MÔN HỌC (kể cả IC3, Tin học quốc tế, Tin QT, THQT, TABN, Tiếng Anh Bản Ngữ, Mĩ thuật, Toán - Khoa, KNS, STEM, GDTC, TH-CN...), TẤT CẢ CÁC KHỐI DÒNG, TẤT CẢ CÁC TRANG VÀ TẤT CẢ CÁC TUẦN có trong file/ảnh. Liệt kê tất cả vào detectedSubjects và xuất đầy đủ mọi tiết vào slots. Tuyệt đối KHÔNG cắt bớt, không bỏ qua môn nào, không dừng giữa chừng.
2. Có 2 dạng bảng phổ biến:
   - Dạng 1 (TKB theo buổi): Chia "Buổi sáng" / "Sáng (S)" (session="morning", Tiết 1..5) và "Buổi chiều" / "Chiều (C)" (session="afternoon", Tiết 1..5), các cột là Thứ 2 (Thứ hai) .. Thứ 7 (Thứ bảy).
   - Dạng 2 (Bảng tổng hợp nhiều môn trong tuần): Cột đầu là GV / Bộ môn (vd "THẦY HÒA (Mĩ thuật)", "Toán - Khoa", "KNS", "IC3", "TABN", "STEM", "THẦY VÂN (GDTC)", "THẦY NỞ (GDTC)", "CÔ THỦY (TH-CN)"), cột 2 là TIẾT (1..5), các cột ngày (THỨ HAI..THỨ SÁU/THỨ BẢY) chia 2 cột con SÁNG / S (session="morning") và CHIỀU / C (session="afternoon"). Trang sau hoặc phần dưới có thể nối tiếp các khối GV/Môn khác mà không lặp lại tiêu đề Thứ — PHẢI đọc tiếp toàn bộ.
3. Căn theo đường kẻ cột để xác định chính xác dayOfWeek: THỨ HAI / THỨ 2 / T2 = 1, THỨ BA / THỨ 3 / T3 = 2, THỨ TƯ / THỨ 4 / T4 = 3, THỨ NĂM / THỨ 5 / T5 = 4, THỨ SÁU / THỨ 6 / T6 = 5, THỨ BẢY / THỨ 7 / T7 = 6, CHỦ NHẬT / CN = 7. Tuyệt đối KHÔNG bỏ qua cột trống khiến lệch thứ.
4. Căn theo cột/hàng TIẾT để xác định periodNumber (1..5, hoặc 6 nếu có) cho cả Sáng (S) và Chiều (C), kể cả khi ô trống ở phía trên.
5. Nếu ô là "6/9 - IC3" tách thành className="6/9", subject="IC3". Nếu ô ở dạng 2 ghi "1.9", "3.8+3.7", "4.9+4.8/(5.8)", "5.7 (5.8)", "1.10+1.11/2.9" thì giữ nguyên tên lớp ghép đó vào className và lấy subject của khối dòng đó; nếu trong ô có mã môn hậu tố (vd "4.9 TH", "5.6 CN", "2.10 TNXH", "3.6 ÂN") thì tách className="4.9", subject="TH" (hoặc giữ nguyên tên môn hậu tố). Bỏ qua ô trống, ô tô đen hoặc chữ "HỌP" / "CHÀO CỜ".
6. ĐỌC THEO TUẦN: Nếu tài liệu có nhiều tuần hoặc ghi ngày hiệu lực cho từng bảng/tuần (vd "từ tuần 14 – 30/11/2026", "Tuần 15 – 07/12/2026", hoặc ngày ở tiêu đề cột Thứ), chuyển thành YYYY-MM-DD (ngày Thứ 2 của tuần đó) cho weekMondayDate ở từng slot (và effectiveMondayDate chung là Thứ 2 của tuần đầu tiên); nếu không ghi ngày thì dùng "${weekStartDate}".
7. Chỉ điền startTime/endTime (HH:MM) nếu trong tài liệu ghi rõ giờ; nếu không ghi thì bỏ trống "".
8. Tách tên thầy/cô trong khối GV (vd "THẦY HÒA (Mĩ thuật)" -> teacherName="Thầy Hòa", subject="Mĩ thuật"; "CÔ THỦY (TH-CN)" -> teacherName="Cô Thủy", subject="TH-CN"); nếu khối chỉ ghi tên môn ("IC3", "KNS", "TABN", "STEM", "Toán - Khoa", "Tin học quốc tế", "Tin QT", "THQT", "Tiếng Anh Bản Ngữ") thì giữ đúng subject đó và để teacherName="".`;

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
      slots: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            className: { type: Type.STRING },
            dayOfWeek: { type: Type.INTEGER },
            weekMondayDate: { type: Type.STRING },
            session: { type: Type.STRING },
            periodNumber: { type: Type.INTEGER },
            subject: { type: Type.STRING },
            startTime: { type: Type.STRING },
            endTime: { type: Type.STRING },
            teacherName: { type: Type.STRING },
            room: { type: Type.STRING },
          },
          required: ['className', 'dayOfWeek', 'session', 'periodNumber', 'subject'],
        },
      },
    },
    required: ['schoolName', 'detectedSubjects', 'slots'],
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
          ? 'Bước 1: Liệt kê TẤT CẢ các môn học xuất hiện trong ảnh vào detectedSubjects (không sót môn nào). Bước 2: Đọc từ trên xuống dưới, trái sang phải theo tuần (Thứ 2..Thứ 7, Sáng (S) Tiết 1..5, Chiều (C) Tiết 1..5) để trích xuất ĐẦY ĐỦ 100% các tiết học của MỌI MÔN vào slots.'
          : 'Bước 1: Liệt kê TẤT CẢ các môn học xuất hiện trên mọi trang PDF vào detectedSubjects (không sót môn nào). Bước 2: Đọc toàn bộ từng trang từ trên xuống dưới theo tuần (Thứ 2..Thứ 7, Sáng (S) Tiết 1..5, Chiều (C) Tiết 1..5) để trích xuất ĐẦY ĐỦ 100% các tiết học của MỌI MÔN và MỌI TUẦN vào slots.',
      },
    ],
  };

  const attempts: Array<{ model: string; delayBeforeMs: number }> = [
    { model: 'gemini-4-hydrogen', delayBeforeMs: 0 },
    { model: 'gemini-3.1-flash-lite', delayBeforeMs: 350 },
    { model: 'gemini-4-hydrogen', delayBeforeMs: 900 },
    { model: 'gemini-3.1-flash-lite', delayBeforeMs: 1400 },
  ];

  let responseText: string | undefined;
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
          maxOutputTokens: 65536,
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
      responseText = response.text;
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      const { retryable } = isRetryableGeminiError(err);
      if (!retryable) {
        throw formatFriendlyGeminiError(err);
      }
      console.warn(
        `Gemini timetable parse retry (${attempt.model}) due to transient error:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  if (lastErr !== null) {
    throw formatFriendlyGeminiError(lastErr);
  }

  const rawText = extractJsonText(responseText);
  const parsed = JSON.parse(rawText) as {
    schoolName?: string;
    schoolAddress?: string;
    schoolPhone?: string;
    effectiveMondayDate?: string;
    detectedSubjects?: string[];
    slots?: Array<{
      className?: string;
      dayOfWeek?: number;
      weekMondayDate?: string;
      session?: string;
      periodNumber?: number;
      subject?: string;
      startTime?: string;
      endTime?: string;
      teacherName?: string;
      room?: string;
    }>;
  };

  const fallbackMonday = /^\d{4}-\d{2}-\d{2}$/.test(weekStartDate)
    ? getMondayOfWeekIso(weekStartDate)
    : weekStartDate;
  const baseMonday = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.effectiveMondayDate || '').trim())
    ? getMondayOfWeekIso(String(parsed.effectiveMondayDate).trim())
    : fallbackMonday;

  const detectedSet = new Set<string>(
    (parsed.detectedSubjects ?? []).map((s) => String(s || '').trim()).filter(Boolean)
  );

  const seenSlotKeys = new Set<string>();
  const normalizedSlots: ParsedTimetableResult['slots'] = [];

  for (let idx = 0; idx < (parsed.slots ?? []).length; idx++) {
    const s = parsed.slots![idx];
    const dow = Math.min(7, Math.max(1, Math.round(Number(s.dayOfWeek || 1))));
    const sessStr = String(s.session || '').trim().toLowerCase();
    const isAfternoon =
      sessStr === 'afternoon' ||
      sessStr === 'chiều' ||
      sessStr === 'chieu' ||
      sessStr === 'pm' ||
      sessStr === 'c' ||
      sessStr === 'a';
    const periodNum = Math.min(6, Math.max(1, Math.round(Number(s.periodNumber || 1))));
    const defaults = isAfternoon ? AFTERNOON_PERIOD_TIMES[periodNum] : MORNING_PERIOD_TIMES[periodNum];

    const { className, subject } = normalizeSlotTuple(s);
    if (!className) continue;
    detectedSet.add(subject);

    const rawSlotMonday = String(s.weekMondayDate || '').trim();
    const slotMonday = /^\d{4}-\d{2}-\d{2}$/.test(rawSlotMonday)
      ? getMondayOfWeekIso(rawSlotMonday)
      : baseMonday;

    const startTime = normalizeTime(s.startTime, defaults.start);
    const endTime = normalizeTime(s.endTime, defaults.end);
    const slotDate = addDaysIso(slotMonday, dow - 1);
    const periodLabel = `${isAfternoon ? 'Chiều' : 'Sáng'} - Tiết ${periodNum}`;

    const dedupKey = `${className.toLowerCase()}|${slotDate}|${startTime}|${endTime}|${subject.toLowerCase()}`;
    if (seenSlotKeys.has(dedupKey)) continue;
    seenSlotKeys.add(dedupKey);

    normalizedSlots.push({
      className,
      dayOfWeek: dow,
      slotDate,
      periodName: periodLabel,
      startTime,
      endTime,
      subject,
      teacherName: String(s.teacherName || '').trim(),
      room: String(s.room || '').trim(),
    });
  }

  const detectedSubjects = Array.from(detectedSet);
  const skippedSubjects: string[] = [];

  // Sort chronologically by slotDate -> dayOfWeek -> startTime -> subject -> className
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

  return {
    school: {
      name: String(parsed.schoolName || (isImage ? 'Trường mới từ Hình ảnh' : 'Trường mới từ PDF')).trim(),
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
  };
}

export async function parseTimetableFromPdf(
  pdfBuffer: Buffer,
  weekStartDate: string
): Promise<ParsedTimetableResult> {
  return parseTimetableFromDocument(pdfBuffer, 'application/pdf', weekStartDate);
}
