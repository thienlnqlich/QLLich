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

function inferGradeLevel(className: string): string {
  const m = className.trim().match(/^(\d{1,2})\b|^(\d{1,2})[A-Za-zÀ-ỹ/_-]/);
  const num = m ? Number(m[1] || m[2]) : NaN;
  if (!Number.isNaN(num) && num >= 1 && num <= 12) {
    return `Khối ${num}`;
  }
  return '';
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
      'Máy chủ AI Gemini đang quá tải tạm thời (503). Hệ thống đã tự thử lại nhưng vẫn chưa thông suốt — vui lòng bấm "Phân tích lại file PDF" sau vài giây.'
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
      'GEMINI_API_KEY không hợp lệ hoặc chưa đủ quyền. Vui lòng kiểm tra lại trong Settings > Secrets (hoặc Environment Variables trên Vercel).'
    );
  }
  return new Error(rawMsg || 'Không thể phân tích file PDF.');
}

function extractJsonText(raw: string | undefined): string {
  const trimmed = (raw ?? '{}').trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

export async function parseTimetableFromPdf(
  pdfBuffer: Buffer,
  weekStartDate: string
): Promise<ParsedTimetableResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ. Vui lòng thiết lập trong Settings > Secrets.');
  }

  const startedAt = Date.now();
  const ai = getAiClient(apiKey);
  const base64Pdf = pdfBuffer.toString('base64');

  const systemInstruction = `Bạn là bộ trích xuất thời khóa biểu PDF trường học Việt Nam tốc độ cao và chính xác tuyệt đối.
Quy tắc đọc bảng:
1. Bảng TKB thường chia 2 phần: "Buổi sáng" (session="morning") và "Buổi chiều" (session="afternoon").
2. Căn theo đường kẻ cột để xác định chính xác dayOfWeek: THỨ 2=1, THỨ 3=2, THỨ 4=3, THỨ 5=4, THỨ 6=5, THỨ 7=6, CHỦ NHẬT=7. Không được bỏ qua cột trống khiến lệch thứ.
3. Căn theo đường kẻ hàng trong mỗi buổi để xác định periodNumber (1..5), kể cả khi hàng trên trống.
4. Ô dạng "6/9 - IC3" tách thành className="6/9", subject="IC3". Bỏ qua ô trống.
5. Nếu tiêu đề có ngày hiệu lực (vd "Thực hiện từ ngày 30 tháng 11 năm 2026"), đổi thành YYYY-MM-DD vào effectiveMondayDate; nếu không có dùng "${weekStartDate}".
6. Chỉ điền startTime/endTime (HH:MM) nếu trong file ghi rõ giờ; nếu không ghi thì bỏ trống "".
7. Chỉ điền teacherName nếu ghi tên người cụ thể; nếu ghi chung chung như "Giáo viên IC3" thì để "".`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      schoolName: { type: Type.STRING },
      schoolAddress: { type: Type.STRING },
      schoolPhone: { type: Type.STRING },
      effectiveMondayDate: { type: Type.STRING },
      slots: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            className: { type: Type.STRING },
            dayOfWeek: { type: Type.INTEGER },
            session: { type: Type.STRING },
            periodNumber: { type: Type.INTEGER },
            subject: { type: Type.STRING },
            startTime: { type: Type.STRING },
            endTime: { type: Type.STRING },
            teacherName: { type: Type.STRING },
            room: { type: Type.STRING },
          },
          required: ['className', 'dayOfWeek', 'session', 'periodNumber'],
        },
      },
    },
    required: ['schoolName', 'slots'],
  };

  const contents = {
    parts: [
      {
        inlineData: {
          mimeType: 'application/pdf',
          data: base64Pdf,
        },
      },
      {
        text: 'Trích xuất nhanh tên trường, ngày hiệu lực và danh sách các tiết có dữ liệu từ file PDF này.',
      },
    ],
  };

  const attempts: Array<{ model: string; useLowThinking: boolean; delayBeforeMs: number }> = [
    { model: 'gemini-4-hydrogen', useLowThinking: true, delayBeforeMs: 0 },
    { model: 'gemini-3.1-flash-lite', useLowThinking: false, delayBeforeMs: 350 },
    { model: 'gemini-4-hydrogen', useLowThinking: true, delayBeforeMs: 900 },
    { model: 'gemini-3.1-flash-lite', useLowThinking: false, delayBeforeMs: 1400 },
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
          ...(attempt.useLowThinking
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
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
        `Gemini PDF parse retry (${attempt.model}) due to transient error:`,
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
    slots?: Array<{
      className?: string;
      dayOfWeek?: number;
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

  const dateCache = new Map<number, string>();
  const computeDateFromDow = (dow: number): string => {
    const cached = dateCache.get(dow);
    if (cached) return cached;
    const [y, m, d] = baseMonday.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + (dow - 1)));
    const iso = dt.toISOString().slice(0, 10);
    dateCache.set(dow, iso);
    return iso;
  };

  const seenSlotKeys = new Set<string>();
  const normalizedSlots: ParsedTimetableResult['slots'] = [];

  for (let idx = 0; idx < (parsed.slots ?? []).length; idx++) {
    const s = parsed.slots![idx];
    const dow = Math.min(7, Math.max(1, Math.round(Number(s.dayOfWeek || 1))));
    const sessStr = String(s.session || '').trim().toLowerCase();
    const isAfternoon = sessStr === 'afternoon' || sessStr === 'chiều' || sessStr === 'pm' || sessStr === 'a';
    const periodNum = Math.min(5, Math.max(1, Math.round(Number(s.periodNumber || 1))));
    const defaults = isAfternoon ? AFTERNOON_PERIOD_TIMES[periodNum] : MORNING_PERIOD_TIMES[periodNum];

    const { className, subject } = normalizeSlotTuple(s);
    if (!className) continue;

    const startTime = normalizeTime(s.startTime, defaults.start);
    const endTime = normalizeTime(s.endTime, defaults.end);
    const slotDate = computeDateFromDow(dow);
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

  // Sort chronologically by dayOfWeek -> startTime -> className
  normalizedSlots.sort((a, b) => {
    if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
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

  return {
    school: {
      name: String(parsed.schoolName || 'Trường mới từ PDF').trim(),
      address: String(parsed.schoolAddress || '').trim(),
      phone: String(parsed.schoolPhone || '').trim(),
      mapLink: '',
    },
    classes,
    slots: normalizedSlots,
    effectiveMondayDate: baseMonday,
    parseMs: Date.now() - startedAt,
  };
}
