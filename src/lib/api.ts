import type { UserRole } from '../types';

let authToken: string | null = null;
let unauthorizedHandler: ((message: string) => void) | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(handler: ((message: string) => void) | null) {
  unauthorizedHandler = handler;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.method && options.method !== 'GET') {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Lỗi máy chủ (${res.status})`;

    const isAuthEndpoint = url.startsWith('/api/auth/login') || url.startsWith('/api/auth/setup-admin');
    if (res.status === 401 && authToken && !isAuthEndpoint) {
      authToken = null;
      unauthorizedHandler?.(errMsg);
    }

    throw new Error(errMsg);
  }

  return data as T;
}

export function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(Math.round(amount || 0));
}

export function formatHours(hours: number): string {
  return `${Number(hours || 0).toFixed(2)} giờ`;
}

export function calcDurationHours(startTime: string, endTime: string): number {
  const m1 = startTime.match(/^(\d{1,2}):(\d{2})$/);
  const m2 = endTime.match(/^(\d{1,2}):(\d{2})$/);
  if (!m1 || !m2) return 0;
  const start = Number(m1[1]) * 60 + Number(m1[2]);
  const end = Number(m2[1]) * 60 + Number(m2[2]);
  if (end <= start) return 0;
  return Number(((end - start) / 60).toFixed(2));
}

export function getRoleLabel(role: UserRole): string {
  switch (role) {
    case 'admin':
      return 'Quản trị hệ thống';
    case 'hr_manager':
      return 'Trưởng phòng nhân sự';
    case 'hr_staff':
      return 'Nhân sự phòng NS';
  }
}

export function getTodayIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function getMondayOfWeek(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun..6=Sat
  const diff = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function buildValidIso(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseQuickDateToIso(raw: string, fallbackYear?: number): string | null {
  const text = raw.trim();
  if (!text) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (isoMatch) {
    return buildValidIso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // DD/MM/YYYY or D/M/YYYY or DD-MM-YYYY
  const dmyMatch = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmyMatch) {
    return buildValidIso(Number(dmyMatch[3]), Number(dmyMatch[2]), Number(dmyMatch[1]));
  }

  // DDMMYYYY (8 digits)
  const compactMatch = text.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (compactMatch) {
    return buildValidIso(Number(compactMatch[3]), Number(compactMatch[2]), Number(compactMatch[1]));
  }

  // MM/YYYY or M/YYYY -> 1st day of that month
  const myMatch = text.match(/^(\d{1,2})[-/.](\d{4})$/);
  if (myMatch) {
    return buildValidIso(Number(myMatch[2]), Number(myMatch[1]), 1);
  }

  // DD/MM or D/M -> uses fallbackYear (or current year)
  const dmMatch = text.match(/^(\d{1,2})[-/.](\d{1,2})$/);
  if (dmMatch) {
    const yr = fallbackYear || new Date().getFullYear();
    return buildValidIso(yr, Number(dmMatch[2]), Number(dmMatch[1]));
  }

  return null;
}

export function getDaysRemaining(targetIso: string | null): number | null {
  if (!targetIso) return null;
  const todayIso = getTodayIso();
  const [y1, m1, d1] = todayIso.split('-').map(Number);
  const [y2, m2, d2] = targetIso.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / (1000 * 60 * 60 * 24));
}

export function extractCoordsFromMapLink(input: string): { lat: number; lng: number } | null {
  const text = input.trim();
  if (!text) return null;

  // Match @lat,lng (Google Maps URLs)
  const atMatch = text.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    return { lat: Number(atMatch[1]), lng: Number(atMatch[2]) };
  }

  // Match !3dlat!4dlng
  const pbMatch = text.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (pbMatch) {
    return { lat: Number(pbMatch[1]), lng: Number(pbMatch[2]) };
  }

  // Match q=lat,lng or ll=lat,lng
  const queryMatch = text.match(/[?&](?:q|ll|center)=(-?\d+\.\d+)(?:,|%2C)(-?\d+\.\d+)/i);
  if (queryMatch) {
    return { lat: Number(queryMatch[1]), lng: Number(queryMatch[2]) };
  }

  // Match raw "lat, lng"
  const rawMatch = text.match(/^(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)$/);
  if (rawMatch) {
    const lat = Number(rawMatch[1]);
    const lng = Number(rawMatch[2]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng };
    }
  }

  return null;
}

export function getSafeExternalUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
