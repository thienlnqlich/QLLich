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

function normalizeTime(val: string | undefined, fallback: string): string {
  const m = String(val || '').trim().match(/(\d{1,2})[:hH.](\d{2})/);
  if (!m) return fallback;
  const hh = Math.min(23, Math.max(0, Number(m[1])));
  const mm = Math.min(59, Math.max(0, Number(m[2])));
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export async function parseTimetableFromPdf(
  pdfBuffer: Buffer,
  weekStartDate: string
): Promise<ParsedTimetableResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ. Vui lòng thiết lập trong Settings > Secrets.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const base64Pdf = pdfBuffer.toString('base64');

  const prompt = `Bạn là chuyên gia trích xuất dữ liệu thời khóa biểu trường học Việt Nam từ file PDF.
File PDF thường có cấu trúc:
- Tiêu đề: Tên trường (vd: Trường THCS Hoàng Lê Kha), Năm học, Học kỳ, Tiêu đề (vd: THỜI KHOÁ BIỂU Giáo viên IC3), ngày hiệu lực (vd: Thực hiện từ ngày 30 tháng 11 năm 2026).
- Hai bảng: "Buổi sáng" và "Buổi chiều". Mỗi bảng có các cột THỨ 2, THỨ 3, THỨ 4, THỨ 5, THỨ 6, THỨ 7 (và có thể có Chủ nhật) cùng 5 hàng tương ứng Tiết 1 đến Tiết 5 của buổi đó.
- Mỗi ô có nội dung dạng "6/9 - IC3" hoặc "8/10 - English" (trong đó phần trước dấu gạch là tên lớp như "6/9", phần sau là môn học như "IC3").

Hãy đọc thật chính xác từng hàng, từng cột của cả Buổi sáng và Buổi chiều và trích xuất thành JSON:
1. school: { name, address, phone, mapLink }
2. effectiveMondayDate: Nếu có dòng "Thực hiện từ ngày DD tháng MM năm YYYY", chuyển thành YYYY-MM-DD (nếu không có, dùng ${weekStartDate}).
3. classes: Tất cả tên lớp duy nhất xuất hiện trong các ô (ví dụ "6/9", "8/9", "6/7", "8/7", "6/10", "6/6", "6/8", "8/10", "8/11", "8/8").
4. slots: Danh sách tất cả các tiết có dữ liệu (bỏ qua ô trống):
   - className: tên lớp (vd "6/9").
   - dayOfWeek: 1=Thứ 2, 2=Thứ 3, 3=Thứ 4, 4=Thứ 5, 5=Thứ 6, 6=Thứ 7, 7=Chủ nhật.
   - session: "morning" (nếu nằm trong bảng Buổi sáng) hoặc "afternoon" (nếu nằm trong bảng Buổi chiều).
   - periodNumber: số thứ tự hàng từ 1 đến 5 trong buổi đó.
   - periodName: ví dụ "Sáng - Tiết 1" hoặc "Chiều - Tiết 2".
   - startTime: HH:MM nếu file có ghi rõ giờ, nếu không ghi để chuỗi rỗng "".
   - endTime: HH:MM nếu file có ghi rõ giờ, nếu không ghi để chuỗi rỗng "".
   - subject: tên môn học (vd "IC3").
   - teacherName: tên giáo viên nếu có, nếu tiêu đề ghi "Giáo viên IC3" chung chung thì để "".
   - room: phòng học nếu có.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: 'application/pdf',
            data: base64Pdf,
          },
        },
        { text: prompt },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          school: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              address: { type: Type.STRING },
              phone: { type: Type.STRING },
              mapLink: { type: Type.STRING },
            },
            required: ['name'],
          },
          effectiveMondayDate: { type: Type.STRING },
          classes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                gradeLevel: { type: Type.STRING },
                room: { type: Type.STRING },
              },
              required: ['name'],
            },
          },
          slots: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                className: { type: Type.STRING },
                dayOfWeek: { type: Type.INTEGER },
                session: { type: Type.STRING },
                periodNumber: { type: Type.INTEGER },
                slotDate: { type: Type.STRING },
                periodName: { type: Type.STRING },
                startTime: { type: Type.STRING },
                endTime: { type: Type.STRING },
                subject: { type: Type.STRING },
                teacherName: { type: Type.STRING },
                room: { type: Type.STRING },
              },
              required: ['className', 'dayOfWeek'],
            },
          },
        },
        required: ['school', 'classes', 'slots'],
      },
    },
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as {
    school?: { name?: string; address?: string; phone?: string; mapLink?: string };
    effectiveMondayDate?: string;
    classes?: Array<{ name?: string; gradeLevel?: string; room?: string }>;
    slots?: Array<{
      className?: string;
      dayOfWeek?: number;
      session?: string;
      periodNumber?: number;
      slotDate?: string;
      periodName?: string;
      startTime?: string;
      endTime?: string;
      subject?: string;
      teacherName?: string;
      room?: string;
    }>;
  };

  const baseMonday = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.effectiveMondayDate || ''))
    ? String(parsed.effectiveMondayDate)
    : weekStartDate;

  const computeDateFromDow = (dow: number): string => {
    const [y, m, d] = baseMonday.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + (dow - 1)));
    return dt.toISOString().slice(0, 10);
  };

  const normalizedSlots = (parsed.slots ?? []).map((s, idx) => {
    const dow = Math.min(7, Math.max(1, Number(s.dayOfWeek || 1)));
    const isAfternoon =
      String(s.session || '').toLowerCase() === 'afternoon' ||
      String(s.periodName || '').toLowerCase().includes('chiều');
    const periodNum = Math.min(5, Math.max(1, Number(s.periodNumber || 1)));
    const defaults = isAfternoon ? AFTERNOON_PERIOD_TIMES[periodNum] : MORNING_PERIOD_TIMES[periodNum];

    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(String(s.slotDate || ''))
      ? String(s.slotDate)
      : computeDateFromDow(dow);

    const periodLabel = s.periodName?.trim()
      ? s.periodName.trim()
      : `${isAfternoon ? 'Chiều' : 'Sáng'} - Tiết ${periodNum}`;

    return {
      className: String(s.className || `Lớp ${idx + 1}`).trim(),
      dayOfWeek: dow,
      slotDate: validDate,
      periodName: periodLabel,
      startTime: normalizeTime(s.startTime, defaults.start),
      endTime: normalizeTime(s.endTime, defaults.end),
      subject: String(s.subject || 'English').trim(),
      teacherName: String(s.teacherName || '').trim(),
      room: String(s.room || '').trim(),
    };
  });

  const classMap = new Map<string, { name: string; gradeLevel: string; room: string }>();
  for (const c of parsed.classes ?? []) {
    const name = String(c.name || '').trim();
    if (name) {
      classMap.set(name.toLowerCase(), {
        name,
        gradeLevel: String(c.gradeLevel || '').trim(),
        room: String(c.room || '').trim(),
      });
    }
  }
  for (const s of normalizedSlots) {
    if (!classMap.has(s.className.toLowerCase())) {
      classMap.set(s.className.toLowerCase(), {
        name: s.className,
        gradeLevel: '',
        room: s.room,
      });
    }
  }

  return {
    school: {
      name: String(parsed.school?.name || 'Trường mới từ PDF').trim(),
      address: String(parsed.school?.address || '').trim(),
      phone: String(parsed.school?.phone || '').trim(),
      mapLink: String(parsed.school?.mapLink || '').trim(),
    },
    classes: Array.from(classMap.values()),
    slots: normalizedSlots,
  };
}
