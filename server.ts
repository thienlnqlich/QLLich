import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import {
  execQuery,
  getDb,
  getVietnamDateString,
  initDatabase,
  isTursoConfigured,
} from './server/db.ts';
import {
  type AuthedRequest,
  ensureEnvAdminBootstrap,
  hashPassword,
  requireAuth,
  requireRole,
  signAuthToken,
  type UserRole,
  verifyPassword,
} from './server/auth.ts';
import { runDailyAlertChecks } from './server/alerts.ts';
import { parseTimetableFromDocument } from './server/pdfParser.ts';

const PORT = Number(process.env.PORT || 3000);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

function parseTimeToMinutes(timeStr: string): number {
  const m = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return NaN;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return NaN;
  return hh * 60 + mm;
}

function calcDurationHours(startTime: string, endTime: string): number {
  const startMin = parseTimeToMinutes(startTime);
  const endMin = parseTimeToMinutes(endTime);
  if (Number.isNaN(startMin) || Number.isNaN(endMin) || endMin <= startMin) return 0;
  return Number(((endMin - startMin) / 60).toFixed(4));
}

function sanitizeSafeUrl(url: string): string {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function getDayOfWeekMon1(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

async function checkTeacherOverlap(
  teacherId: number,
  slotDate: string,
  startTime: string,
  endTime: string,
  excludeSlotId?: number
): Promise<string | null> {
  const startMin = parseTimeToMinutes(startTime);
  const endMin = parseTimeToMinutes(endTime);
  const rowsRes = await execQuery(
    `SELECT ts.id, ts.start_time, ts.end_time, s.name AS school_name, c.name AS class_name
     FROM timetable_slots ts
     JOIN schools s ON s.id = ts.school_id
     JOIN classes c ON c.id = ts.class_id
     WHERE (
       (ts.teacher_id = ? AND COALESCE(ts.is_teacher_absent, 0) = 0)
       OR (ts.substitute_teacher_id = ? AND COALESCE(ts.is_teacher_absent, 0) = 1)
       OR (ts.assistant_id = ? AND COALESCE(ts.requires_assistant, 1) = 1 AND COALESCE(ts.is_assistant_absent, 0) = 0)
       OR (ts.substitute_assistant_id = ? AND COALESCE(ts.requires_assistant, 1) = 1 AND COALESCE(ts.is_assistant_absent, 0) = 1)
     ) AND ts.slot_date = ? AND COALESCE(ts.is_cancelled, 0) = 0`,
    [teacherId, teacherId, teacherId, teacherId, slotDate]
  );

  for (const r of rowsRes.rows) {
    if (excludeSlotId && Number(r.id) === excludeSlotId) continue;
    const s2 = parseTimeToMinutes(String(r.start_time));
    const e2 = parseTimeToMinutes(String(r.end_time));
    if (startMin < e2 && endMin > s2) {
      return `Nhân sự bị trùng lịch vào ngày ${slotDate} (${String(r.start_time)}–${String(r.end_time)} tại ${String(r.school_name)} - Lớp ${String(r.class_name)})`;
    }
  }
  return null;
}

let initPromise: Promise<void> | null = null;
function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await initDatabase();
      await ensureEnvAdminBootstrap();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export const app = express();
app.use(express.json({ limit: '20mb' }));
app.use('/api', async (_req, _res, next) => {
  try {
    await ensureInitialized();
    next();
  } catch (err) {
    next(err);
  }
});

  // ==================== HEALTH ====================
  app.get('/api/health', async (_req: Request, res: Response) => {
    try {
      const dbRes = await execQuery('SELECT COUNT(*) as cnt FROM schools');
      res.json({
        ok: true,
        databaseEngine: isTursoConfigured() ? 'Turso Cloud (libSQL)' : 'Local SQLite (libSQL)',
        schoolsCount: Number(dbRes.rows[0]?.cnt ?? 0),
        smtpConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
        today: getVietnamDateString(0),
        tomorrow: getVietnamDateString(1),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Database error' });
    }
  });

  // ==================== AUTH ====================
  app.get('/api/auth/status', async (_req: Request, res: Response) => {
    const countRes = await execQuery('SELECT COUNT(*) as cnt FROM users');
    const cnt = Number(countRes.rows[0]?.cnt ?? 0);
    res.json({ initialized: cnt > 0 });
  });

  app.post('/api/auth/setup-admin', async (req: Request, res: Response) => {
    const countRes = await execQuery('SELECT COUNT(*) as cnt FROM users');
    if (Number(countRes.rows[0]?.cnt ?? 0) > 0) {
      res.status(409).json({ error: 'Hệ thống đã được khởi tạo tài khoản quản trị.' });
      return;
    }

    const { username, email, fullName, password } = req.body ?? {};
    const cleanUser = String(username || '').trim().toLowerCase();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(fullName || '').trim();
    const rawPass = String(password || '');

    if (!cleanUser || !cleanEmail || !cleanName || rawPass.length < 6) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ thông tin (mật khẩu tối thiểu 6 ký tự).' });
      return;
    }

    const pwHash = hashPassword(rawPass);
    const insertRes = await execQuery(
      `INSERT INTO users (username, email, full_name, password_hash, role, is_active)
       VALUES (?, ?, ?, ?, 'admin', 1)`,
      [cleanUser, cleanEmail, cleanName, pwHash]
    );
    const userId = Number(insertRes.lastInsertRowid);
    const token = signAuthToken(userId, 'admin');

    res.status(201).json({
      token,
      user: {
        id: userId,
        username: cleanUser,
        email: cleanEmail,
        full_name: cleanName,
        role: 'admin',
        is_active: 1,
      },
    });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    const { identifier, password } = req.body ?? {};
    const cleanId = String(identifier || '').trim().toLowerCase();
    const rawPass = String(password || '');

    if (!cleanId || !rawPass) {
      res.status(400).json({ error: 'Vui lòng nhập tên đăng nhập/email và mật khẩu.' });
      return;
    }

    const userRes = await execQuery(
      `SELECT id, username, email, full_name, password_hash, role, is_active
       FROM users
       WHERE LOWER(username) = ? OR LOWER(email) = ?`,
      [cleanId, cleanId]
    );

    const row = userRes.rows[0];
    if (!row || !verifyPassword(rawPass, String(row.password_hash))) {
      res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác.' });
      return;
    }
    if (Number(row.is_active) !== 1) {
      res.status(403).json({ error: 'Tài khoản này đã bị vô hiệu hóa.' });
      return;
    }

    const role = String(row.role) as UserRole;
    const userId = Number(row.id);
    const token = signAuthToken(userId, role);

    res.json({
      token,
      user: {
        id: userId,
        username: String(row.username),
        email: String(row.email),
        full_name: String(row.full_name),
        role,
        is_active: Number(row.is_active),
      },
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  // ==================== USERS & RBAC (ADMIN ONLY) ====================
  app.get('/api/users', requireAuth, requireRole(['admin']), async (_req: AuthedRequest, res: Response) => {
    const rowsRes = await execQuery(
      'SELECT id, username, email, full_name, role, is_active, created_at FROM users ORDER BY id ASC'
    );
    res.json({ users: rowsRes.rows });
  });

  app.post('/api/users', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res: Response) => {
    const { username, email, fullName, password, role } = req.body ?? {};
    const cleanUser = String(username || '').trim().toLowerCase();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(fullName || '').trim();
    const rawPass = String(password || '');
    const validRoles: UserRole[] = ['admin', 'hr_manager', 'hr_staff'];

    if (!cleanUser || !cleanEmail || !cleanName || rawPass.length < 6 || !validRoles.includes(role)) {
      res.status(400).json({ error: 'Thông tin tài khoản không hợp lệ (mật khẩu tối thiểu 6 ký tự).' });
      return;
    }

    try {
      const insertRes = await execQuery(
        `INSERT INTO users (username, email, full_name, password_hash, role, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`,
        [cleanUser, cleanEmail, cleanName, hashPassword(rawPass), role]
      );
      res.status(201).json({ id: Number(insertRes.lastInsertRowid) });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error && err.message.includes('UNIQUE')
          ? 'Tên đăng nhập hoặc email đã tồn tại.'
          : 'Không thể tạo tài khoản.',
      });
    }
  });

  app.patch('/api/users/:id', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const { fullName, email, role, isActive, password } = req.body ?? {};
    const validRoles: UserRole[] = ['admin', 'hr_manager', 'hr_staff'];

    const existing = await execQuery('SELECT id FROM users WHERE id = ?', [id]);
    if (existing.rows.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }

    if (role && !validRoles.includes(role)) {
      res.status(400).json({ error: 'Vai trò không hợp lệ.' });
      return;
    }

    if (req.user?.id === id && isActive === false) {
      res.status(400).json({ error: 'Không thể tự khóa tài khoản đang đăng nhập.' });
      return;
    }

    await execQuery(
      `UPDATE users
       SET full_name = COALESCE(?, full_name),
           email = COALESCE(?, email),
           role = COALESCE(?, role),
           is_active = COALESCE(?, is_active)
       WHERE id = ?`,
      [
        fullName ? String(fullName).trim() : null,
        email ? String(email).trim().toLowerCase() : null,
        role ?? null,
        typeof isActive === 'boolean' ? (isActive ? 1 : 0) : null,
        id,
      ]
    );

    if (password && String(password).length >= 6) {
      await execQuery('UPDATE users SET password_hash = ? WHERE id = ?', [
        hashPassword(String(password)),
        id,
      ]);
    }

    res.json({ ok: true });
  });

  app.delete('/api/users/:id', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (req.user?.id === id) {
      res.status(400).json({ error: 'Không thể xóa tài khoản đang đăng nhập.' });
      return;
    }
    await execQuery('DELETE FROM users WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  // ==================== DASHBOARD ====================
  app.get('/api/dashboard', requireAuth, async (_req: AuthedRequest, res: Response) => {
    const today = getVietnamDateString(0);
    const tomorrow = getVietnamDateString(1);
    const warningDate = getVietnamDateString(30);

    const [schoolsR, classesR, teachersR, tomorrowUnassignedR, expiringTeachersR, unreadNotifR] = await Promise.all([
      execQuery('SELECT COUNT(*) as cnt FROM schools'),
      execQuery('SELECT COUNT(*) as cnt FROM classes'),
      execQuery("SELECT COUNT(*) as cnt FROM teachers WHERE status = 'active'"),
      execQuery(
        `SELECT ts.id, ts.slot_date, ts.start_time, ts.end_time, ts.period_name, ts.subject,
                ts.teacher_id, ts.is_teacher_absent, ts.substitute_teacher_id,
                ts.requires_assistant, ts.assistant_id, ts.is_assistant_absent, ts.substitute_assistant_id,
                s.name AS school_name, c.name AS class_name
         FROM timetable_slots ts
         JOIN schools s ON s.id = ts.school_id
         JOIN classes c ON c.id = ts.class_id
         WHERE ts.slot_date = ?
           AND COALESCE(ts.is_cancelled, 0) = 0
           AND (
             ts.teacher_id IS NULL
             OR (COALESCE(ts.is_teacher_absent, 0) = 1 AND ts.substitute_teacher_id IS NULL)
             OR (COALESCE(ts.requires_assistant, 1) = 1 AND (
               ts.assistant_id IS NULL
               OR (COALESCE(ts.is_assistant_absent, 0) = 1 AND ts.substitute_assistant_id IS NULL)
             ))
           )
         ORDER BY ts.start_time ASC`,
        [tomorrow]
      ),
      execQuery(
        `SELECT id, full_name, nationality, visa_expiry, work_permit_expiry
         FROM teachers
         WHERE status = 'active'
           AND COALESCE(teacher_type, 'main') = 'main'
           AND ((visa_expiry IS NOT NULL AND visa_expiry <= ?) OR (work_permit_expiry IS NOT NULL AND work_permit_expiry <= ?))`,
        [warningDate, warningDate]
      ),
      execQuery('SELECT COUNT(*) as cnt FROM notifications WHERE is_read = 0'),
    ]);

    res.json({
      today,
      tomorrow,
      counts: {
        schools: Number(schoolsR.rows[0]?.cnt ?? 0),
        classes: Number(classesR.rows[0]?.cnt ?? 0),
        activeTeachers: Number(teachersR.rows[0]?.cnt ?? 0),
        tomorrowUnassigned: tomorrowUnassignedR.rows.length,
        expiringDocuments: expiringTeachersR.rows.length,
        unreadNotifications: Number(unreadNotifR.rows[0]?.cnt ?? 0),
      },
      tomorrowUnassignedList: tomorrowUnassignedR.rows,
      expiringTeachersList: expiringTeachersR.rows,
    });
  });

  // ==================== GEOCODING PROXY ====================
  app.get('/api/geocode', requireAuth, async (req: AuthedRequest, res: Response) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 3) {
      res.status(400).json({ error: 'Vui lòng nhập ít nhất 3 ký tự địa chỉ để tìm kiếm.' });
      return;
    }

    try {
      const targetUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`;
      const upstream = await fetch(targetUrl, {
        headers: {
          'User-Agent': 'EduHR-Schedule-Payroll/1.0',
          'Accept-Language': 'vi,en',
        },
      });
      if (!upstream.ok) {
        res.status(502).json({ error: 'Không thể kết nối dịch vụ tìm kiếm địa chỉ.' });
        return;
      }
      const data = (await upstream.json()) as Array<{
        display_name: string;
        lat: string;
        lon: string;
      }>;
      res.json({
        results: data.map((item) => ({
          displayName: item.display_name,
          lat: Number(item.lat),
          lng: Number(item.lon),
        })),
      });
    } catch {
      res.status(502).json({ error: 'Lỗi khi tìm kiếm tọa độ địa chỉ.' });
    }
  });

  // ==================== SCHOOLS ====================
  app.get('/api/schools', requireAuth, async (_req: AuthedRequest, res: Response) => {
    const rowsRes = await execQuery(
      `SELECT s.*, (SELECT COUNT(*) FROM classes c WHERE c.school_id = s.id) AS class_count
       FROM schools s
       ORDER BY s.id DESC`
    );
    res.json({ schools: rowsRes.rows });
  });

  app.post('/api/schools', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthedRequest, res: Response) => {
    const { name, code, address, phone, latitude, longitude, mapLink, notes } = req.body ?? {};
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      res.status(400).json({ error: 'Tên trường không được để trống.' });
      return;
    }

    const lat = latitude !== null && latitude !== undefined && latitude !== '' ? Number(latitude) : null;
    const lng = longitude !== null && longitude !== undefined && longitude !== '' ? Number(longitude) : null;
    const safeLink = sanitizeSafeUrl(mapLink) || (lat !== null && lng !== null ? `https://www.google.com/maps?q=${lat},${lng}` : '');

    try {
      const cleanCode = String(code || '').trim();
      const cleanAddress = String(address || '').trim();
      const cleanPhone = String(phone || '').trim();
      const safeLat = Number.isFinite(lat) ? lat : null;
      const safeLng = Number.isFinite(lng) ? lng : null;
      const cleanNotes = String(notes || '').trim();

      const insertRes = await execQuery(
        `INSERT INTO schools (name, code, address, phone, latitude, longitude, map_link, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [cleanName, cleanCode, cleanAddress, cleanPhone, safeLat, safeLng, safeLink, cleanNotes]
      );
      const id = Number(insertRes.lastInsertRowid);
      res.status(201).json({
        id,
        school: {
          id,
          name: cleanName,
          code: cleanCode,
          address: cleanAddress,
          phone: cleanPhone,
          latitude: safeLat,
          longitude: safeLng,
          map_link: safeLink,
          notes: cleanNotes,
          class_count: 0,
        },
      });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error && err.message.includes('UNIQUE')
          ? 'Tên trường này đã tồn tại.'
          : 'Không thể thêm trường.',
      });
    }
  });

  app.put('/api/schools/:id', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const { name, code, address, phone, latitude, longitude, mapLink, notes } = req.body ?? {};
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      res.status(400).json({ error: 'Tên trường không được để trống.' });
      return;
    }

    const lat = latitude !== null && latitude !== undefined && latitude !== '' ? Number(latitude) : null;
    const lng = longitude !== null && longitude !== undefined && longitude !== '' ? Number(longitude) : null;
    const safeLink = sanitizeSafeUrl(mapLink) || (lat !== null && lng !== null ? `https://www.google.com/maps?q=${lat},${lng}` : '');
    const cleanCode = String(code || '').trim();
    const cleanAddress = String(address || '').trim();
    const cleanPhone = String(phone || '').trim();
    const safeLat = Number.isFinite(lat) ? lat : null;
    const safeLng = Number.isFinite(lng) ? lng : null;
    const cleanNotes = String(notes || '').trim();

    await execQuery(
      `UPDATE schools
       SET name = ?, code = ?, address = ?, phone = ?, latitude = ?, longitude = ?, map_link = ?, notes = ?
       WHERE id = ?`,
      [cleanName, cleanCode, cleanAddress, cleanPhone, safeLat, safeLng, safeLink, cleanNotes, id]
    );
    res.json({
      ok: true,
      school: {
        id,
        name: cleanName,
        code: cleanCode,
        address: cleanAddress,
        phone: cleanPhone,
        latitude: safeLat,
        longitude: safeLng,
        map_link: safeLink,
        notes: cleanNotes,
      },
    });
  });

  app.post('/api/schools/bulk-import', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthedRequest, res: Response) => {
    const rawSchools = Array.isArray(req.body?.schools) ? req.body.schools : [];
    if (rawSchools.length === 0) {
      res.status(400).json({ error: 'Danh sách trường học nhập từ Excel đang trống.' });
      return;
    }

    const normalizeKey = (val: unknown) =>
      String(val || '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();

    const existingRes = await execQuery('SELECT name FROM schools');
    const seenKeys = new Set<string>(existingRes.rows.map((r) => normalizeKey(r.name)));

    const toInsert: Array<{
      name: string;
      code: string;
      address: string;
      phone: string;
      latitude: number | null;
      longitude: number | null;
      mapLink: string;
      notes: string;
    }> = [];
    const skippedNames: string[] = [];

    for (const item of rawSchools) {
      const cleanName = String(item?.name || '').trim().replace(/\s+/g, ' ');
      if (!cleanName) continue;
      const key = normalizeKey(cleanName);
      if (seenKeys.has(key)) {
        skippedNames.push(cleanName);
        continue;
      }
      seenKeys.add(key);

      const latRaw = item?.latitude;
      const lngRaw = item?.longitude;
      const lat = latRaw !== null && latRaw !== undefined && latRaw !== '' ? Number(latRaw) : null;
      const lng = lngRaw !== null && lngRaw !== undefined && lngRaw !== '' ? Number(lngRaw) : null;
      const safeLat = lat !== null && Number.isFinite(lat) ? lat : null;
      const safeLng = lng !== null && Number.isFinite(lng) ? lng : null;
      const safeLink =
        sanitizeSafeUrl(String(item?.mapLink || '')) ||
        (safeLat !== null && safeLng !== null ? `https://www.google.com/maps?q=${safeLat},${safeLng}` : '');

      toInsert.push({
        name: cleanName,
        code: String(item?.code || '').trim(),
        address: String(item?.address || '').trim(),
        phone: String(item?.phone || '').trim(),
        latitude: safeLat,
        longitude: safeLng,
        mapLink: safeLink,
        notes: String(item?.notes || '').trim(),
      });
    }

    if (toInsert.length === 0) {
      res.status(400).json({
        error:
          skippedNames.length > 0
            ? `Tất cả ${skippedNames.length} trường trong file đã tồn tại hoặc không có tên trường mới hợp lệ.`
            : 'Không tìm thấy tên trường hợp lệ nào trong file Excel.',
      });
      return;
    }

    const db = getDb();
    const CHUNK_SIZE = 80;
    for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
      const chunk = toInsert.slice(i, i + CHUNK_SIZE);
      await db.batch(
        chunk.map((s) => ({
          sql: `INSERT INTO schools (name, code, address, phone, latitude, longitude, map_link, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [s.name, s.code, s.address, s.phone, s.latitude, s.longitude, s.mapLink, s.notes],
        })),
        'write'
      );
    }

    const refreshedRes = await execQuery(
      `SELECT s.*, (SELECT COUNT(*) FROM classes c WHERE c.school_id = s.id) AS class_count
       FROM schools s
       ORDER BY s.id DESC`
    );

    res.status(201).json({
      ok: true,
      createdCount: toInsert.length,
      skippedCount: skippedNames.length,
      skippedNames,
      schools: refreshedRes.rows,
    });
  });

  async function deleteSchoolsCascade(schoolIds: number[]) {
    const placeholders = schoolIds.map(() => '?').join(', ');
    const assignedRes = await execQuery(
      `SELECT teacher_id, assistant_id, substitute_teacher_id, substitute_assistant_id
       FROM timetable_slots
       WHERE school_id IN (${placeholders})`,
      schoolIds
    );

    const assignedTeacherSet = new Set<number>();
    for (const r of assignedRes.rows) {
      for (const col of [r.teacher_id, r.assistant_id, r.substitute_teacher_id, r.substitute_assistant_id]) {
        const n = Number(col);
        if (Number.isFinite(n) && n > 0) {
          assignedTeacherSet.add(n);
        }
      }
    }
    const deletedTeacherIds = Array.from(assignedTeacherSet);

    const db = getDb();
    const stmts: Array<{ sql: string; args: Array<string | number> }> = [
      { sql: 'PRAGMA foreign_keys = ON', args: [] },
      { sql: `DELETE FROM timetable_slots WHERE school_id IN (${placeholders})`, args: schoolIds },
      { sql: `DELETE FROM classes WHERE school_id IN (${placeholders})`, args: schoolIds },
      { sql: `DELETE FROM schools WHERE id IN (${placeholders})`, args: schoolIds },
    ];

    if (deletedTeacherIds.length > 0) {
      const tPlaceholders = deletedTeacherIds.map(() => '?').join(', ');
      stmts.push(
        {
          sql: `DELETE FROM timetable_slots
                WHERE teacher_id IN (${tPlaceholders})
                   OR assistant_id IN (${tPlaceholders})
                   OR substitute_teacher_id IN (${tPlaceholders})
                   OR substitute_assistant_id IN (${tPlaceholders})`,
          args: [
            ...deletedTeacherIds,
            ...deletedTeacherIds,
            ...deletedTeacherIds,
            ...deletedTeacherIds,
          ],
        },
        {
          sql: `DELETE FROM payroll_adjustments WHERE teacher_id IN (${tPlaceholders})`,
          args: deletedTeacherIds,
        },
        {
          sql: `DELETE FROM teachers WHERE id IN (${tPlaceholders})`,
          args: deletedTeacherIds,
        }
      );
    }

    await db.batch(stmts, 'write');
    void runDailyAlertChecks().catch(() => {});
    return { deletedTeacherIds };
  }

  app.delete('/api/schools/:id', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'ID trường không hợp lệ.' });
      return;
    }
    const { deletedTeacherIds } = await deleteSchoolsCascade([id]);
    res.json({ ok: true, deletedTeacherIds });
  });

  app.post('/api/schools/bulk-delete', requireAuth, requireRole(['admin']), async (req: AuthedRequest, res: Response) => {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids: number[] = Array.from(
      new Set<number>(rawIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0))
    );
    if (ids.length === 0) {
      res.status(400).json({ error: 'Chưa chọn trường nào để xóa.' });
      return;
    }
    const { deletedTeacherIds } = await deleteSchoolsCascade(ids);
    res.json({ ok: true, deletedCount: ids.length, deletedTeacherIds });
  });

  // ==================== CLASSES ====================
  app.get('/api/classes', requireAuth, async (req: AuthedRequest, res: Response) => {
    const schoolId = req.query.school_id ? Number(req.query.school_id) : null;
    const rowsRes = schoolId
      ? await execQuery(
          `SELECT c.*, s.name AS school_name
           FROM classes c JOIN schools s ON s.id = c.school_id
           WHERE c.school_id = ?
           ORDER BY c.name ASC`,
          [schoolId]
        )
      : await execQuery(
          `SELECT c.*, s.name AS school_name
           FROM classes c JOIN schools s ON s.id = c.school_id
           ORDER BY s.name ASC, c.name ASC`
        );
    res.json({ classes: rowsRes.rows });
  });

  app.post('/api/classes', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const { schoolId, name, gradeLevel, studentCount, room, hasAssistant } = req.body ?? {};
    const sid = Number(schoolId);
    const cleanName = String(name || '').trim();
    if (!sid || !cleanName) {
      res.status(400).json({ error: 'Vui lòng chọn trường và nhập tên lớp.' });
      return;
    }
    const hasAsst = hasAssistant === false || hasAssistant === 0 ? 0 : 1;

    try {
      const cleanGrade = String(gradeLevel || '').trim();
      const count = Number(studentCount || 0);
      const cleanRoom = String(room || '').trim();
      const insertRes = await execQuery(
        `INSERT INTO classes (school_id, name, grade_level, student_count, room, has_assistant)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [sid, cleanName, cleanGrade, count, cleanRoom, hasAsst]
      );
      const id = Number(insertRes.lastInsertRowid);
      res.status(201).json({
        id,
        classItem: {
          id,
          school_id: sid,
          name: cleanName,
          grade_level: cleanGrade,
          student_count: count,
          room: cleanRoom,
          has_assistant: hasAsst,
        },
      });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error && err.message.includes('UNIQUE')
          ? 'Lớp này đã tồn tại trong trường.'
          : 'Không thể thêm lớp học.',
      });
    }
  });

  app.put('/api/classes/:id', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const { name, gradeLevel, studentCount, room, hasAssistant } = req.body ?? {};
    const existingRes = await execQuery('SELECT * FROM classes WHERE id = ?', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }

    const cleanName = name !== undefined ? String(name || '').trim() : String(existing.name);
    if (!cleanName) {
      res.status(400).json({ error: 'Tên lớp không được để trống.' });
      return;
    }
    const hasAsst =
      hasAssistant !== undefined
        ? hasAssistant === false || hasAssistant === 0
          ? 0
          : 1
        : Number(existing.has_assistant ?? 1);
    const nextGrade = gradeLevel !== undefined ? String(gradeLevel || '').trim() : String(existing.grade_level);
    const nextCount = studentCount !== undefined ? Number(studentCount || 0) : Number(existing.student_count || 0);
    const nextRoom = room !== undefined ? String(room || '').trim() : String(existing.room);

    await execQuery(
      `UPDATE classes SET name = ?, grade_level = ?, student_count = ?, room = ?, has_assistant = ? WHERE id = ?`,
      [cleanName, nextGrade, nextCount, nextRoom, hasAsst, id]
    );
    res.json({
      ok: true,
      classItem: {
        id,
        school_id: Number(existing.school_id),
        name: cleanName,
        grade_level: nextGrade,
        student_count: nextCount,
        room: nextRoom,
        has_assistant: hasAsst,
      },
    });
  });

  app.delete('/api/classes/:id', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'ID lớp không hợp lệ.' });
      return;
    }
    const db = getDb();
    await db.batch(
      [
        { sql: 'PRAGMA foreign_keys = ON', args: [] },
        { sql: 'DELETE FROM classes WHERE id = ?', args: [id] },
      ],
      'write'
    );
    res.json({ ok: true });
  });

  app.post('/api/classes/bulk-delete', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthedRequest, res: Response) => {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids: number[] = Array.from(
      new Set<number>(rawIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0))
    );
    if (ids.length === 0) {
      res.status(400).json({ error: 'Chưa chọn lớp nào để xóa.' });
      return;
    }
    const placeholders = ids.map(() => '?').join(', ');
    const db = getDb();
    await db.batch(
      [
        { sql: 'PRAGMA foreign_keys = ON', args: [] },
        { sql: `DELETE FROM classes WHERE id IN (${placeholders})`, args: ids },
      ],
      'write'
    );
    res.json({ ok: true, deletedCount: ids.length });
  });

  // ==================== FOREIGN TEACHERS (GVNN) & ASSISTANTS (TA) ====================
  app.get('/api/teachers', requireAuth, async (_req: AuthedRequest, res: Response) => {
    const rowsRes = await execQuery('SELECT * FROM teachers ORDER BY id DESC');
    res.json({ teachers: rowsRes.rows });
  });

  app.post('/api/teachers', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const {
      fullName,
      teacherType,
      nationality,
      hourlyRate,
      rateUnit,
      passportNumber,
      visaNumber,
      visaExpiry,
      workPermitNumber,
      workPermitExpiry,
      phone,
      email,
      status,
      notes,
    } = req.body ?? {};

    const cleanName = String(fullName || '').trim();
    const rate = Number(hourlyRate || 0);
    const tType = teacherType === 'assistant' ? 'assistant' : 'main';
    const rUnit = rateUnit === 'period' ? 'period' : 'hour';
    if (!cleanName || !Number.isFinite(rate) || rate < 0) {
      res.status(400).json({ error: 'Vui lòng nhập họ tên nhân sự và đơn giá hợp lệ.' });
      return;
    }

    const cleanNationality = String(nationality || '').trim();
    const cleanPassport = String(passportNumber || '').trim();
    const cleanVisa = String(visaNumber || '').trim();
    const cleanVisaExp = visaExpiry ? String(visaExpiry).trim() : null;
    const cleanWp = String(workPermitNumber || '').trim();
    const cleanWpExp = workPermitExpiry ? String(workPermitExpiry).trim() : null;
    const cleanPhone = String(phone || '').trim();
    const cleanEmail = String(email || '').trim();
    const cleanStatus = status === 'inactive' ? 'inactive' : 'active';
    const cleanNotes = String(notes || '').trim();

    const insertRes = await execQuery(
      `INSERT INTO teachers (full_name, teacher_type, nationality, hourly_rate, rate_unit, passport_number, visa_number, visa_expiry, work_permit_number, work_permit_expiry, phone, email, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        cleanName,
        tType,
        cleanNationality,
        rate,
        rUnit,
        cleanPassport,
        cleanVisa,
        cleanVisaExp,
        cleanWp,
        cleanWpExp,
        cleanPhone,
        cleanEmail,
        cleanStatus,
        cleanNotes,
      ]
    );
    const id = Number(insertRes.lastInsertRowid);
    void runDailyAlertChecks().catch(() => {});
    res.status(201).json({
      id,
      teacher: {
        id,
        full_name: cleanName,
        teacher_type: tType,
        nationality: cleanNationality,
        hourly_rate: rate,
        rate_unit: rUnit,
        passport_number: cleanPassport,
        visa_number: cleanVisa,
        visa_expiry: cleanVisaExp,
        work_permit_number: cleanWp,
        work_permit_expiry: cleanWpExp,
        phone: cleanPhone,
        email: cleanEmail,
        status: cleanStatus,
        notes: cleanNotes,
      },
    });
  });

  app.post('/api/teachers/bulk-import', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const rawTeachers = Array.isArray(req.body?.teachers) ? req.body.teachers : [];
    if (rawTeachers.length === 0) {
      res.status(400).json({ error: 'Danh sách giáo viên / trợ giảng từ Excel đang trống.' });
      return;
    }

    const toInsert: Array<{
      fullName: string;
      teacherType: 'main' | 'assistant';
      nationality: string;
      hourlyRate: number;
      rateUnit: 'hour' | 'period';
      passportNumber: string;
      visaNumber: string;
      visaExpiry: string | null;
      workPermitNumber: string;
      workPermitExpiry: string | null;
      phone: string;
      email: string;
      status: 'active' | 'inactive';
      notes: string;
    }> = [];

    for (let i = 0; i < rawTeachers.length; i++) {
      const item = rawTeachers[i];
      const cleanName = String(item?.fullName || '').trim().replace(/\s+/g, ' ');
      if (!cleanName) continue;
      const rate = Number(item?.hourlyRate ?? 0);
      if (!Number.isFinite(rate) || rate < 0) {
        res.status(400).json({ error: `Dòng ${i + 1} (${cleanName}): Số tiền không hợp lệ.` });
        return;
      }
      toInsert.push({
        fullName: cleanName,
        teacherType: item?.teacherType === 'assistant' ? 'assistant' : 'main',
        nationality: String(item?.nationality || '').trim(),
        hourlyRate: rate,
        rateUnit: item?.rateUnit === 'period' ? 'period' : 'hour',
        passportNumber: String(item?.passportNumber || '').trim(),
        visaNumber: String(item?.visaNumber || '').trim(),
        visaExpiry: item?.visaExpiry ? String(item.visaExpiry).trim() : null,
        workPermitNumber: String(item?.workPermitNumber || '').trim(),
        workPermitExpiry: item?.workPermitExpiry ? String(item.workPermitExpiry).trim() : null,
        phone: String(item?.phone || '').trim(),
        email: String(item?.email || '').trim(),
        status: item?.status === 'inactive' ? 'inactive' : 'active',
        notes: String(item?.notes || '').trim(),
      });
    }

    if (toInsert.length === 0) {
      res.status(400).json({ error: 'Không có dòng giáo viên / trợ giảng hợp lệ nào để lưu.' });
      return;
    }

    const db = getDb();
    const CHUNK_SIZE = 80;
    for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
      const chunk = toInsert.slice(i, i + CHUNK_SIZE);
      await db.batch(
        chunk.map((t) => ({
          sql: `INSERT INTO teachers (full_name, teacher_type, nationality, hourly_rate, rate_unit, passport_number, visa_number, visa_expiry, work_permit_number, work_permit_expiry, phone, email, status, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            t.fullName,
            t.teacherType,
            t.nationality,
            t.hourlyRate,
            t.rateUnit,
            t.passportNumber,
            t.visaNumber,
            t.visaExpiry,
            t.workPermitNumber,
            t.workPermitExpiry,
            t.phone,
            t.email,
            t.status,
            t.notes,
          ],
        })),
        'write'
      );
    }

    const refreshedRes = await execQuery('SELECT * FROM teachers ORDER BY id DESC');
    void runDailyAlertChecks().catch(() => {});
    res.status(201).json({
      ok: true,
      createdCount: toInsert.length,
      teachers: refreshedRes.rows,
    });
  });

  app.put('/api/teachers/:id', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const {
      fullName,
      teacherType,
      nationality,
      hourlyRate,
      rateUnit,
      passportNumber,
      visaNumber,
      visaExpiry,
      workPermitNumber,
      workPermitExpiry,
      phone,
      email,
      status,
      notes,
    } = req.body ?? {};

    const cleanName = String(fullName || '').trim();
    const rate = Number(hourlyRate || 0);
    const tType = teacherType === 'assistant' ? 'assistant' : 'main';
    const rUnit = rateUnit === 'period' ? 'period' : 'hour';
    if (!cleanName || !Number.isFinite(rate) || rate < 0) {
      res.status(400).json({ error: 'Họ tên và đơn giá không hợp lệ.' });
      return;
    }

    const cleanNationality = String(nationality || '').trim();
    const cleanPassport = String(passportNumber || '').trim();
    const cleanVisa = String(visaNumber || '').trim();
    const cleanVisaExp = visaExpiry ? String(visaExpiry).trim() : null;
    const cleanWp = String(workPermitNumber || '').trim();
    const cleanWpExp = workPermitExpiry ? String(workPermitExpiry).trim() : null;
    const cleanPhone = String(phone || '').trim();
    const cleanEmail = String(email || '').trim();
    const cleanStatus = status === 'inactive' ? 'inactive' : 'active';
    const cleanNotes = String(notes || '').trim();

    await execQuery(
      `UPDATE teachers
       SET full_name = ?, teacher_type = ?, nationality = ?, hourly_rate = ?, rate_unit = ?, passport_number = ?, visa_number = ?, visa_expiry = ?,
           work_permit_number = ?, work_permit_expiry = ?, phone = ?, email = ?, status = ?, notes = ?
       WHERE id = ?`,
      [
        cleanName,
        tType,
        cleanNationality,
        rate,
        rUnit,
        cleanPassport,
        cleanVisa,
        cleanVisaExp,
        cleanWp,
        cleanWpExp,
        cleanPhone,
        cleanEmail,
        cleanStatus,
        cleanNotes,
        id,
      ]
    );
    void runDailyAlertChecks().catch(() => {});
    res.json({
      ok: true,
      teacher: {
        id,
        full_name: cleanName,
        teacher_type: tType,
        nationality: cleanNationality,
        hourly_rate: rate,
        rate_unit: rUnit,
        passport_number: cleanPassport,
        visa_number: cleanVisa,
        visa_expiry: cleanVisaExp,
        work_permit_number: cleanWp,
        work_permit_expiry: cleanWpExp,
        phone: cleanPhone,
        email: cleanEmail,
        status: cleanStatus,
        notes: cleanNotes,
      },
    });
  });

  async function deleteTeachersCascade(teacherIds: number[]) {
    const placeholders = teacherIds.map(() => '?').join(', ');
    const db = getDb();
    await db.batch(
      [
        { sql: 'PRAGMA foreign_keys = ON', args: [] },
        {
          sql: `DELETE FROM timetable_slots
                WHERE teacher_id IN (${placeholders})
                   OR assistant_id IN (${placeholders})
                   OR substitute_teacher_id IN (${placeholders})
                   OR substitute_assistant_id IN (${placeholders})`,
          args: [...teacherIds, ...teacherIds, ...teacherIds, ...teacherIds],
        },
        {
          sql: `DELETE FROM payroll_adjustments WHERE teacher_id IN (${placeholders})`,
          args: teacherIds,
        },
        {
          sql: `DELETE FROM teachers WHERE id IN (${placeholders})`,
          args: teacherIds,
        },
      ],
      'write'
    );
    void runDailyAlertChecks().catch(() => {});
  }

  app.delete('/api/teachers/:id', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'ID nhân sự không hợp lệ.' });
      return;
    }
    await deleteTeachersCascade([id]);
    res.json({ ok: true });
  });

  app.post('/api/teachers/bulk-delete', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthedRequest, res: Response) => {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids: number[] = Array.from(
      new Set<number>(rawIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0))
    );
    if (ids.length === 0) {
      res.status(400).json({ error: 'Chưa chọn giáo viên / trợ giảng nào để xóa.' });
      return;
    }
    await deleteTeachersCascade(ids);
    res.json({ ok: true, deletedCount: ids.length });
  });

  // ==================== TIMETABLE ====================
  app.get('/api/timetable', requireAuth, async (req: AuthedRequest, res: Response) => {
    const conditions: string[] = [];
    const args: Array<string | number> = [];

    if (req.query.school_id) {
      conditions.push('ts.school_id = ?');
      args.push(Number(req.query.school_id));
    }
    if (req.query.class_id) {
      conditions.push('ts.class_id = ?');
      args.push(Number(req.query.class_id));
    }
    if (req.query.teacher_id) {
      const tidFilter = Number(req.query.teacher_id);
      conditions.push('(ts.teacher_id = ? OR ts.substitute_teacher_id = ? OR ts.assistant_id = ? OR ts.substitute_assistant_id = ?)');
      args.push(tidFilter, tidFilter, tidFilter, tidFilter);
    }
    if (req.query.start_date) {
      conditions.push('ts.slot_date >= ?');
      args.push(String(req.query.start_date));
    }
    if (req.query.end_date) {
      conditions.push('ts.slot_date <= ?');
      args.push(String(req.query.end_date));
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rowsRes = await execQuery(
      `SELECT ts.*, s.name AS school_name, s.address AS school_address, c.name AS class_name,
              t.full_name AS teacher_name, t.nationality AS teacher_nationality, t.hourly_rate AS teacher_hourly_rate,
              sub.full_name AS substitute_teacher_name, sub.nationality AS substitute_teacher_nationality, sub.hourly_rate AS substitute_teacher_hourly_rate,
              ta.full_name AS assistant_name, ta.nationality AS assistant_nationality, ta.hourly_rate AS assistant_hourly_rate,
              sub_ta.full_name AS substitute_assistant_name, sub_ta.nationality AS substitute_assistant_nationality, sub_ta.hourly_rate AS substitute_assistant_hourly_rate
       FROM timetable_slots ts
       JOIN schools s ON s.id = ts.school_id
       JOIN classes c ON c.id = ts.class_id
       LEFT JOIN teachers t ON t.id = ts.teacher_id
       LEFT JOIN teachers sub ON sub.id = ts.substitute_teacher_id
       LEFT JOIN teachers ta ON ta.id = ts.assistant_id
       LEFT JOIN teachers sub_ta ON sub_ta.id = ts.substitute_assistant_id
       ${whereSql}
       ORDER BY ts.slot_date ASC, ts.start_time ASC, s.name ASC, c.name ASC`,
      args
    );

    res.json({ slots: rowsRes.rows });
  });

  app.post('/api/timetable', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const {
      schoolId,
      classId,
      teacherId,
      assistantId,
      requiresAssistant,
      slotDate,
      periodName,
      startTime,
      endTime,
      subject,
      room,
      notes,
    } = req.body ?? {};

    const sid = Number(schoolId);
    const cid = Number(classId);
    const tid = teacherId ? Number(teacherId) : null;
    const dateStr = String(slotDate || '').trim();
    const sTime = String(startTime || '').trim();
    const eTime = String(endTime || '').trim();

    if (!sid || !cid || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      res.status(400).json({ error: 'Vui lòng chọn trường, lớp và ngày hợp lệ.' });
      return;
    }
    if (calcDurationHours(sTime, eTime) <= 0) {
      res.status(400).json({ error: 'Thời gian kết thúc phải lớn hơn thời gian bắt đầu.' });
      return;
    }

    let reqAsst = 1;
    if (requiresAssistant !== undefined) {
      reqAsst = requiresAssistant === false || requiresAssistant === 0 ? 0 : 1;
    } else {
      const clsRes = await execQuery('SELECT has_assistant FROM classes WHERE id = ?', [cid]);
      reqAsst = Number(clsRes.rows[0]?.has_assistant ?? 1) === 0 ? 0 : 1;
    }

    const aid = reqAsst === 1 && assistantId ? Number(assistantId) : null;
    if (tid && aid && tid === aid) {
      res.status(400).json({ error: 'Giáo viên chính và trợ giảng không được trùng cùng một người.' });
      return;
    }

    if (tid) {
      const conflict = await checkTeacherOverlap(tid, dateStr, sTime, eTime);
      if (conflict) {
        res.status(409).json({ error: conflict });
        return;
      }
    }
    if (aid) {
      const conflict = await checkTeacherOverlap(aid, dateStr, sTime, eTime);
      if (conflict) {
        res.status(409).json({ error: conflict });
        return;
      }
    }

    const dow = getDayOfWeekMon1(dateStr);
    const insertRes = await execQuery(
      `INSERT INTO timetable_slots (school_id, class_id, teacher_id, assistant_id, requires_assistant, slot_date, day_of_week, period_name, start_time, end_time, subject, room, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        sid,
        cid,
        tid,
        aid,
        reqAsst,
        dateStr,
        dow,
        String(periodName || 'Tiết học').trim(),
        sTime,
        eTime,
        String(subject || '').trim(),
        String(room || '').trim(),
        String(notes || '').trim(),
      ]
    );

    await runDailyAlertChecks().catch(() => {});
    res.status(201).json({ id: Number(insertRes.lastInsertRowid) });
  });

  app.put('/api/timetable/school-bulk', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const { schoolId, slots, deletedIds } = req.body ?? {};
    const sid = Number(schoolId);
    if (!sid) {
      res.status(400).json({ error: 'Thiếu thông tin trường học.' });
      return;
    }

    const schoolClassesRes = await execQuery('SELECT id FROM classes WHERE school_id = ?', [sid]);
    const validClassIds = new Set(schoolClassesRes.rows.map((r) => Number(r.id)));

    const incomingSlots = Array.isArray(slots) ? slots : [];
    const removeIds = Array.isArray(deletedIds)
      ? deletedIds.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0)
      : [];

    const batchIds = new Set<number>(removeIds);
    for (const s of incomingSlots) {
      if (s?.id) batchIds.add(Number(s.id));
    }

    // Validate all rows first
    const normalized: Array<{
      id: number | null;
      classId: number;
      teacherId: number | null;
      requiresAssistant: number;
      assistantId: number | null;
      slotDate: string;
      dayOfWeek: number;
      periodName: string;
      startTime: string;
      endTime: string;
      subject: string;
      room: string;
      notes: string;
    }> = [];

    for (let i = 0; i < incomingSlots.length; i++) {
      const s = incomingSlots[i];
      const cid = Number(s?.classId);
      const tid = s?.teacherId ? Number(s.teacherId) : null;
      const reqAsst = s?.requiresAssistant === false || s?.requiresAssistant === 0 ? 0 : 1;
      const aid = reqAsst === 1 && s?.assistantId ? Number(s.assistantId) : null;
      const dateStr = String(s?.slotDate || '').trim();
      const sTime = String(s?.startTime || '').trim();
      const eTime = String(s?.endTime || '').trim();

      if (!validClassIds.has(cid)) {
        res.status(400).json({ error: `Dòng ${i + 1}: Lớp học không thuộc trường đang chọn.` });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        res.status(400).json({ error: `Dòng ${i + 1}: Ngày học không hợp lệ.` });
        return;
      }
      if (calcDurationHours(sTime, eTime) <= 0) {
        res.status(400).json({ error: `Dòng ${i + 1}: Giờ kết thúc phải lớn hơn giờ bắt đầu.` });
        return;
      }
      if (tid && aid && tid === aid) {
        res.status(400).json({ error: `Dòng ${i + 1}: Giáo viên chính và trợ giảng không được trùng nhau.` });
        return;
      }

      normalized.push({
        id: s?.id ? Number(s.id) : null,
        classId: cid,
        teacherId: tid,
        requiresAssistant: reqAsst,
        assistantId: aid,
        slotDate: dateStr,
        dayOfWeek: getDayOfWeekMon1(dateStr),
        periodName: String(s?.periodName || 'Tiết học').trim(),
        startTime: sTime,
        endTime: eTime,
        subject: String(s?.subject || '').trim(),
        room: String(s?.room || '').trim(),
        notes: String(s?.notes || '').trim(),
      });
    }

    // Check internal conflicts within the batch itself and against DB
    for (let i = 0; i < normalized.length; i++) {
      const a = normalized[i];
      const aPeople = [a.teacherId, a.assistantId].filter((x): x is number => Boolean(x));
      if (aPeople.length === 0) continue;
      const aStart = parseTimeToMinutes(a.startTime);
      const aEnd = parseTimeToMinutes(a.endTime);

      for (let j = i + 1; j < normalized.length; j++) {
        const b = normalized[j];
        if (a.slotDate !== b.slotDate) continue;
        const bPeople = [b.teacherId, b.assistantId].filter((x): x is number => Boolean(x));
        const shared = aPeople.some((p) => bPeople.includes(p));
        if (shared) {
          const bStart = parseTimeToMinutes(b.startTime);
          const bEnd = parseTimeToMinutes(b.endTime);
          if (aStart < bEnd && aEnd > bStart) {
            res.status(409).json({
              error: `Trùng lịch nhân sự trong danh sách chỉnh sửa vào ngày ${a.slotDate} (${a.startTime}–${a.endTime} và ${b.startTime}–${b.endTime}).`,
            });
            return;
          }
        }
      }

      for (const personId of aPeople) {
        const dbSlotsRes = await execQuery(
          `SELECT ts.id, ts.start_time, ts.end_time, s.name AS school_name, c.name AS class_name
           FROM timetable_slots ts
           JOIN schools s ON s.id = ts.school_id
           JOIN classes c ON c.id = ts.class_id
           WHERE (
             (ts.teacher_id = ? AND COALESCE(ts.is_teacher_absent, 0) = 0)
             OR (ts.substitute_teacher_id = ? AND COALESCE(ts.is_teacher_absent, 0) = 1)
             OR (ts.assistant_id = ? AND COALESCE(ts.requires_assistant, 1) = 1 AND COALESCE(ts.is_assistant_absent, 0) = 0)
             OR (ts.substitute_assistant_id = ? AND COALESCE(ts.requires_assistant, 1) = 1 AND COALESCE(ts.is_assistant_absent, 0) = 1)
           ) AND ts.slot_date = ? AND COALESCE(ts.is_cancelled, 0) = 0`,
          [personId, personId, personId, personId, a.slotDate]
        );
        for (const r of dbSlotsRes.rows) {
          if (batchIds.has(Number(r.id))) continue;
          const rStart = parseTimeToMinutes(String(r.start_time));
          const rEnd = parseTimeToMinutes(String(r.end_time));
          if (aStart < rEnd && aEnd > rStart) {
            res.status(409).json({
              error: `Nhân sự bị trùng lịch ngày ${a.slotDate} (${String(r.start_time)}–${String(r.end_time)} tại ${String(r.school_name)} - Lớp ${String(r.class_name)}).`,
            });
            return;
          }
        }
      }
    }

    // Execute deletions
    for (const delId of removeIds) {
      await execQuery('DELETE FROM timetable_slots WHERE id = ? AND school_id = ?', [delId, sid]);
    }

    // Execute updates & inserts
    let updatedCount = 0;
    let createdCount = 0;
    for (const item of normalized) {
      if (item.id) {
        await execQuery(
          `UPDATE timetable_slots
           SET class_id = ?, teacher_id = ?, requires_assistant = ?, assistant_id = ?, slot_date = ?, day_of_week = ?, period_name = ?, start_time = ?, end_time = ?, subject = ?, room = ?, notes = ?
           WHERE id = ? AND school_id = ?`,
          [
            item.classId,
            item.teacherId,
            item.requiresAssistant,
            item.assistantId,
            item.slotDate,
            item.dayOfWeek,
            item.periodName,
            item.startTime,
            item.endTime,
            item.subject,
            item.room,
            item.notes,
            item.id,
            sid,
          ]
        );
        updatedCount += 1;
      } else {
        await execQuery(
          `INSERT INTO timetable_slots (school_id, class_id, teacher_id, requires_assistant, assistant_id, slot_date, day_of_week, period_name, start_time, end_time, subject, room, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            sid,
            item.classId,
            item.teacherId,
            item.requiresAssistant,
            item.assistantId,
            item.slotDate,
            item.dayOfWeek,
            item.periodName,
            item.startTime,
            item.endTime,
            item.subject,
            item.room,
            item.notes,
          ]
        );
        createdCount += 1;
      }
    }

    await runDailyAlertChecks().catch(() => {});
    res.json({ ok: true, updatedCount, createdCount, deletedCount: removeIds.length });
  });

  app.put('/api/timetable/bulk-assign-teacher', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const {
      schoolId,
      weekStartDate,
      weekEndDate,
      mode,
      teacherId,
      assistantId,
      requiresAssistant,
      classAssignments,
      onlyUnassigned,
    } = req.body ?? {};

    const sid = Number(schoolId);
    if (!sid || !weekStartDate || !weekEndDate) {
      res.status(400).json({ error: 'Thiếu thông tin trường học hoặc khoảng thời gian tuần.' });
      return;
    }

    if (mode !== 'all_timetable' && mode !== 'by_class') {
      res.status(400).json({ error: 'Chế độ gán giáo viên không hợp lệ.' });
      return;
    }

    const slotsRes = await execQuery(
      `SELECT ts.id, ts.class_id, ts.teacher_id, ts.assistant_id, ts.requires_assistant,
              ts.slot_date, ts.start_time, ts.end_time, ts.period_name, c.name AS class_name
       FROM timetable_slots ts
       JOIN classes c ON c.id = ts.class_id
       WHERE ts.school_id = ? AND ts.slot_date >= ? AND ts.slot_date <= ?
       ORDER BY ts.slot_date ASC, ts.start_time ASC`,
      [sid, String(weekStartDate), String(weekEndDate)]
    );

    let assignedCount = 0;
    const conflicts: string[] = [];

    for (const s of slotsRes.rows) {
      const slotId = Number(s.id);
      const classIdKey = String(s.class_id);

      let nextTeacherId: number | null | undefined = undefined;
      let nextAssistantId: number | null | undefined = undefined;
      let nextReqAsst: number | undefined = undefined;

      if (mode === 'all_timetable') {
        if (teacherId !== '__skip__' && teacherId !== undefined) {
          if (!onlyUnassigned || s.teacher_id === null || s.teacher_id === undefined) {
            nextTeacherId = teacherId ? Number(teacherId) : null;
          }
        }
        if (requiresAssistant !== '__skip__' && requiresAssistant !== undefined) {
          nextReqAsst = requiresAssistant === false || requiresAssistant === 0 ? 0 : 1;
          if (nextReqAsst === 0) {
            nextAssistantId = null;
          }
        }
        if (nextReqAsst !== 0 && assistantId !== '__skip__' && assistantId !== undefined) {
          const effReq = nextReqAsst ?? Number(s.requires_assistant ?? 1);
          if (effReq === 1 && (!onlyUnassigned || s.assistant_id === null || s.assistant_id === undefined)) {
            nextAssistantId = assistantId ? Number(assistantId) : null;
          }
        }
      } else if (classAssignments && Object.prototype.hasOwnProperty.call(classAssignments, classIdKey)) {
        const entry = classAssignments[classIdKey];
        if (entry && typeof entry === 'object') {
          if (entry.teacherId !== '__skip__' && entry.teacherId !== undefined) {
            if (!onlyUnassigned || s.teacher_id === null || s.teacher_id === undefined) {
              nextTeacherId = entry.teacherId ? Number(entry.teacherId) : null;
            }
          }
          if (entry.requiresAssistant !== '__skip__' && entry.requiresAssistant !== undefined) {
            nextReqAsst = entry.requiresAssistant === false || entry.requiresAssistant === 0 ? 0 : 1;
            if (nextReqAsst === 0) {
              nextAssistantId = null;
            }
          }
          if (nextReqAsst !== 0 && entry.assistantId !== '__skip__' && entry.assistantId !== undefined) {
            const effReq = nextReqAsst ?? Number(s.requires_assistant ?? 1);
            if (effReq === 1 && (!onlyUnassigned || s.assistant_id === null || s.assistant_id === undefined)) {
              nextAssistantId = entry.assistantId ? Number(entry.assistantId) : null;
            }
          }
        } else {
          // Legacy scalar format
          if (entry !== '__skip__' && entry !== undefined) {
            if (!onlyUnassigned || s.teacher_id === null || s.teacher_id === undefined) {
              nextTeacherId = entry ? Number(entry) : null;
            }
          }
        }
      }

      if (nextTeacherId === undefined && nextAssistantId === undefined && nextReqAsst === undefined) {
        continue;
      }

      const finalTeacherId = nextTeacherId !== undefined ? nextTeacherId : (s.teacher_id ? Number(s.teacher_id) : null);
      const finalReqAsst = nextReqAsst !== undefined ? nextReqAsst : Number(s.requires_assistant ?? 1);
      const finalAssistantId =
        finalReqAsst === 0
          ? null
          : nextAssistantId !== undefined
            ? nextAssistantId
            : (s.assistant_id ? Number(s.assistant_id) : null);

      if (finalTeacherId && finalAssistantId && finalTeacherId === finalAssistantId) {
        conflicts.push(`Lớp ${String(s.class_name)} (${String(s.slot_date)} ${String(s.start_time)}–${String(s.end_time)}): GV chính và trợ giảng không được trùng cùng một người.`);
        continue;
      }

      let hasConflict = false;
      if (nextTeacherId && nextTeacherId !== Number(s.teacher_id || 0)) {
        const conflict = await checkTeacherOverlap(
          nextTeacherId,
          String(s.slot_date),
          String(s.start_time),
          String(s.end_time),
          slotId
        );
        if (conflict) {
          conflicts.push(`Lớp ${String(s.class_name)} (${String(s.slot_date)} ${String(s.start_time)}–${String(s.end_time)}): ${conflict}`);
          hasConflict = true;
        }
      }
      if (!hasConflict && nextAssistantId && nextAssistantId !== Number(s.assistant_id || 0)) {
        const conflict = await checkTeacherOverlap(
          nextAssistantId,
          String(s.slot_date),
          String(s.start_time),
          String(s.end_time),
          slotId
        );
        if (conflict) {
          conflicts.push(`Lớp ${String(s.class_name)} (${String(s.slot_date)} ${String(s.start_time)}–${String(s.end_time)}): ${conflict}`);
          hasConflict = true;
        }
      }

      if (hasConflict) continue;

      await execQuery(
        `UPDATE timetable_slots
         SET teacher_id = ?, requires_assistant = ?, assistant_id = ?
         WHERE id = ? AND school_id = ?`,
        [finalTeacherId, finalReqAsst, finalAssistantId, slotId, sid]
      );
      assignedCount += 1;
    }

    await runDailyAlertChecks().catch(() => {});
    res.json({ ok: true, assignedCount, conflicts });
  });

  app.put('/api/timetable/:id/absence', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const { isAbsent, absentReason, substituteTeacherId, applyToSameDay, roleType } = req.body ?? {};
    const targetRole: 'main' | 'assistant' = roleType === 'assistant' ? 'assistant' : 'main';

    const existingRes = await execQuery('SELECT * FROM timetable_slots WHERE id = ?', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy tiết học.' });
      return;
    }

    const absentFlag = Boolean(isAbsent);
    const originalPersonId =
      targetRole === 'assistant'
        ? (existing.assistant_id ? Number(existing.assistant_id) : null)
        : (existing.teacher_id ? Number(existing.teacher_id) : null);

    if (absentFlag && !originalPersonId) {
      res.status(400).json({
        error: targetRole === 'assistant'
          ? 'Tiết học chưa có trợ giảng để báo nghỉ.'
          : 'Tiết học chưa có giáo viên chính để báo nghỉ.',
      });
      return;
    }

    const subPersonId = absentFlag && substituteTeacherId ? Number(substituteTeacherId) : null;
    if (absentFlag && subPersonId && subPersonId === originalPersonId) {
      res.status(400).json({ error: 'Người dạy thay phải khác người báo nghỉ.' });
      return;
    }

    const reason = absentFlag ? String(absentReason || '').trim() : '';
    const absentCol = targetRole === 'assistant' ? 'is_assistant_absent' : 'is_teacher_absent';
    const reasonCol = targetRole === 'assistant' ? 'assistant_absent_reason' : 'absent_reason';
    const subCol = targetRole === 'assistant' ? 'substitute_assistant_id' : 'substitute_teacher_id';
    const ownerCol = targetRole === 'assistant' ? 'assistant_id' : 'teacher_id';

    if (applyToSameDay && originalPersonId) {
      const sameDayRes = await execQuery(
        `SELECT ts.*, c.name AS class_name
         FROM timetable_slots ts
         JOIN classes c ON c.id = ts.class_id
         WHERE ts.${ownerCol} = ? AND ts.slot_date = ?
         ORDER BY ts.start_time ASC`,
        [originalPersonId, String(existing.slot_date)]
      );

      let updatedCount = 0;
      const conflicts: string[] = [];

      for (const s of sameDayRes.rows) {
        const sid = Number(s.id);
        let assignedSubForSlot = subPersonId;
        if (absentFlag && assignedSubForSlot) {
          const conflict = await checkTeacherOverlap(
            assignedSubForSlot,
            String(s.slot_date),
            String(s.start_time),
            String(s.end_time),
            sid
          );
          if (conflict) {
            conflicts.push(`Lớp ${String(s.class_name)} (${String(s.start_time)}–${String(s.end_time)}): ${conflict}`);
            assignedSubForSlot = null;
          }
        }

        await execQuery(
          `UPDATE timetable_slots
           SET ${absentCol} = ?, ${reasonCol} = ?, ${subCol} = ?
           WHERE id = ?`,
          [absentFlag ? 1 : 0, reason, absentFlag ? assignedSubForSlot : null, sid]
        );
        updatedCount += 1;
      }

      await runDailyAlertChecks().catch(() => {});
      res.json({ ok: true, updatedCount, conflicts });
      return;
    }

    if (absentFlag && subPersonId) {
      const conflict = await checkTeacherOverlap(
        subPersonId,
        String(existing.slot_date),
        String(existing.start_time),
        String(existing.end_time),
        id
      );
      if (conflict) {
        res.status(409).json({ error: conflict });
        return;
      }
    }

    await execQuery(
      `UPDATE timetable_slots
       SET ${absentCol} = ?, ${reasonCol} = ?, ${subCol} = ?
       WHERE id = ?`,
      [absentFlag ? 1 : 0, reason, absentFlag ? subPersonId : null, id]
    );

    void runDailyAlertChecks().catch(() => {});
    res.json({ ok: true, updatedCount: 1, conflicts: [] });
  });

  app.put('/api/timetable/:id/cancel', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const { isCancelled, cancelReason } = req.body ?? {};
    const existingRes = await execQuery('SELECT * FROM timetable_slots WHERE id = ?', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy tiết học.' });
      return;
    }

    const cancelFlag = Boolean(isCancelled);
    const reason = cancelFlag ? String(cancelReason || '').trim() : '';

    if (!cancelFlag) {
      const dateStr = String(existing.slot_date);
      const sTime = String(existing.start_time);
      const eTime = String(existing.end_time);
      const activeMainId =
        Number(existing.is_teacher_absent || 0) === 1
          ? (existing.substitute_teacher_id ? Number(existing.substitute_teacher_id) : null)
          : (existing.teacher_id ? Number(existing.teacher_id) : null);
      const reqAsst = Number(existing.requires_assistant ?? 1) === 1;
      const activeAsstId = reqAsst
        ? (Number(existing.is_assistant_absent || 0) === 1
            ? (existing.substitute_assistant_id ? Number(existing.substitute_assistant_id) : null)
            : (existing.assistant_id ? Number(existing.assistant_id) : null))
        : null;

      if (activeMainId) {
        const conflict = await checkTeacherOverlap(activeMainId, dateStr, sTime, eTime, id);
        if (conflict) {
          res.status(409).json({ error: conflict });
          return;
        }
      }
      if (activeAsstId) {
        const conflict = await checkTeacherOverlap(activeAsstId, dateStr, sTime, eTime, id);
        if (conflict) {
          res.status(409).json({ error: conflict });
          return;
        }
      }
    }

    await execQuery(
      `UPDATE timetable_slots SET is_cancelled = ?, cancel_reason = ? WHERE id = ?`,
      [cancelFlag ? 1 : 0, reason, id]
    );
    void runDailyAlertChecks().catch(() => {});
    res.json({ ok: true, isCancelled: cancelFlag ? 1 : 0, cancelReason: reason });
  });

  app.put('/api/timetable/:id', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const {
      classId,
      teacherId,
      assistantId,
      requiresAssistant,
      slotDate,
      periodName,
      startTime,
      endTime,
      subject,
      room,
      notes,
      isTeacherAbsent,
      absentReason,
      substituteTeacherId,
    } = req.body ?? {};

    const existingRes = await execQuery('SELECT * FROM timetable_slots WHERE id = ?', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy tiết học.' });
      return;
    }

    const cid = classId ? Number(classId) : Number(existing.class_id);
    const dateStr = slotDate ? String(slotDate).trim() : String(existing.slot_date);
    const sTime = startTime ? String(startTime).trim() : String(existing.start_time);
    const eTime = endTime ? String(endTime).trim() : String(existing.end_time);
    const tid = teacherId === null || teacherId === '' ? null : teacherId !== undefined ? Number(teacherId) : (existing.teacher_id ? Number(existing.teacher_id) : null);

    const nextReqAsst =
      requiresAssistant !== undefined
        ? (requiresAssistant === false || requiresAssistant === 0 ? 0 : 1)
        : Number(existing.requires_assistant ?? 1);

    const aid =
      nextReqAsst === 0
        ? null
        : assistantId === null || assistantId === ''
          ? null
          : assistantId !== undefined
            ? Number(assistantId)
            : (existing.assistant_id ? Number(existing.assistant_id) : null);

    if (tid && aid && tid === aid) {
      res.status(400).json({ error: 'Giáo viên chính và trợ giảng không được trùng cùng một người.' });
      return;
    }

    const nextAbsent =
      tid === null
        ? 0
        : isTeacherAbsent !== undefined
          ? (isTeacherAbsent ? 1 : 0)
          : Number(existing.is_teacher_absent || 0);
    const nextAbsentReason =
      nextAbsent === 0
        ? ''
        : absentReason !== undefined
          ? String(absentReason).trim()
          : String(existing.absent_reason || '');
    const nextSubTid =
      nextAbsent === 0
        ? null
        : substituteTeacherId === null || substituteTeacherId === ''
          ? null
          : substituteTeacherId !== undefined
            ? Number(substituteTeacherId)
            : (existing.substitute_teacher_id ? Number(existing.substitute_teacher_id) : null);

    const nextAsstAbsent = aid === null ? 0 : Number(existing.is_assistant_absent || 0);
    const nextAsstAbsentReason = nextAsstAbsent === 0 ? '' : String(existing.assistant_absent_reason || '');
    const nextSubAid = nextAsstAbsent === 0 ? null : (existing.substitute_assistant_id ? Number(existing.substitute_assistant_id) : null);

    if (calcDurationHours(sTime, eTime) <= 0) {
      res.status(400).json({ error: 'Thời gian kết thúc phải lớn hơn thời gian bắt đầu.' });
      return;
    }

    if (tid && nextAbsent === 0) {
      const conflict = await checkTeacherOverlap(tid, dateStr, sTime, eTime, id);
      if (conflict) {
        res.status(409).json({ error: conflict });
        return;
      }
    }

    if (aid && nextAsstAbsent === 0) {
      const conflict = await checkTeacherOverlap(aid, dateStr, sTime, eTime, id);
      if (conflict) {
        res.status(409).json({ error: conflict });
        return;
      }
    }

    if (nextAbsent === 1 && nextSubTid) {
      if (tid && nextSubTid === tid) {
        res.status(400).json({ error: 'Giáo viên dạy thay phải khác giáo viên báo nghỉ.' });
        return;
      }
      const conflict = await checkTeacherOverlap(nextSubTid, dateStr, sTime, eTime, id);
      if (conflict) {
        res.status(409).json({ error: conflict });
        return;
      }
    }

    const dow = getDayOfWeekMon1(dateStr);
    await execQuery(
      `UPDATE timetable_slots
       SET class_id = ?, teacher_id = ?, assistant_id = ?, requires_assistant = ?, slot_date = ?, day_of_week = ?,
           period_name = ?, start_time = ?, end_time = ?, subject = ?, room = ?, notes = ?,
           is_teacher_absent = ?, absent_reason = ?, substitute_teacher_id = ?,
           is_assistant_absent = ?, assistant_absent_reason = ?, substitute_assistant_id = ?
       WHERE id = ?`,
      [
        cid,
        tid,
        aid,
        nextReqAsst,
        dateStr,
        dow,
        periodName !== undefined ? String(periodName).trim() : String(existing.period_name),
        sTime,
        eTime,
        subject !== undefined ? String(subject).trim() : String(existing.subject),
        room !== undefined ? String(room).trim() : String(existing.room),
        notes !== undefined ? String(notes).trim() : String(existing.notes),
        nextAbsent,
        nextAbsentReason,
        nextSubTid,
        nextAsstAbsent,
        nextAsstAbsentReason,
        nextSubAid,
        id,
      ]
    );

    await runDailyAlertChecks().catch(() => {});
    res.json({ ok: true });
  });

  app.delete('/api/timetable/:id', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    await execQuery('DELETE FROM timetable_slots WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  // Sync 1 week timetable to the entire month
  app.post('/api/timetable/sync-month', requireAuth, requireRole(['admin', 'hr_manager', 'hr_staff']), async (req: AuthedRequest, res: Response) => {
    const { schoolId, classId, weekStartDate, weekEndDate, targetMonth, overwriteExisting } = req.body ?? {};
    const sid = Number(schoolId);
    const cid = Number(classId);

    if (!sid || !cid || !weekStartDate || !weekEndDate || !/^\d{4}-\d{2}$/.test(String(targetMonth || ''))) {
      res.status(400).json({ error: 'Thiếu thông tin tuần nguồn hoặc tháng đồng bộ (YYYY-MM).' });
      return;
    }

    const sourceSlotsRes = await execQuery(
      `SELECT * FROM timetable_slots
       WHERE school_id = ? AND class_id = ? AND slot_date >= ? AND slot_date <= ?
       ORDER BY slot_date ASC, start_time ASC`,
      [sid, cid, String(weekStartDate), String(weekEndDate)]
    );

    if (sourceSlotsRes.rows.length === 0) {
      res.status(400).json({ error: 'Tuần đang chọn chưa có tiết học nào để đồng bộ.' });
      return;
    }

    const [year, month] = String(targetMonth).split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthStart = `${targetMonth}-01`;
    const monthEnd = `${targetMonth}-${String(daysInMonth).padStart(2, '0')}`;

    if (overwriteExisting) {
      // Remove existing slots in target month EXCEPT the source week itself
      await execQuery(
        `DELETE FROM timetable_slots
         WHERE school_id = ? AND class_id = ? AND slot_date >= ? AND slot_date <= ?
           AND NOT (slot_date >= ? AND slot_date <= ?)`,
        [sid, cid, monthStart, monthEnd, String(weekStartDate), String(weekEndDate)]
      );
    }

    let createdCount = 0;
    let skippedCount = 0;

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${targetMonth}-${String(day).padStart(2, '0')}`;
      if (dateStr >= String(weekStartDate) && dateStr <= String(weekEndDate)) continue;

      const dow = getDayOfWeekMon1(dateStr);
      const matchingTemplates = sourceSlotsRes.rows.filter((r) => Number(r.day_of_week) === dow);

      for (const tpl of matchingTemplates) {
        const dupCheck = await execQuery(
          `SELECT id FROM timetable_slots
           WHERE school_id = ? AND class_id = ? AND slot_date = ? AND start_time = ? AND end_time = ?`,
          [sid, cid, dateStr, String(tpl.start_time), String(tpl.end_time)]
        );
        if (dupCheck.rows.length > 0) {
          skippedCount += 1;
          continue;
        }

        let teacherToAssign = tpl.teacher_id ? Number(tpl.teacher_id) : null;
        if (teacherToAssign) {
          const conflict = await checkTeacherOverlap(
            teacherToAssign,
            dateStr,
            String(tpl.start_time),
            String(tpl.end_time)
          );
          if (conflict) {
            teacherToAssign = null;
          }
        }

        const reqAsst = Number(tpl.requires_assistant ?? 1);
        let assistantToAssign = reqAsst === 1 && tpl.assistant_id ? Number(tpl.assistant_id) : null;
        if (assistantToAssign) {
          const conflict = await checkTeacherOverlap(
            assistantToAssign,
            dateStr,
            String(tpl.start_time),
            String(tpl.end_time)
          );
          if (conflict) {
            assistantToAssign = null;
          }
        }

        await execQuery(
          `INSERT INTO timetable_slots (school_id, class_id, teacher_id, assistant_id, requires_assistant, slot_date, day_of_week, period_name, start_time, end_time, subject, room, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            sid,
            cid,
            teacherToAssign,
            assistantToAssign,
            reqAsst,
            dateStr,
            dow,
            String(tpl.period_name),
            String(tpl.start_time),
            String(tpl.end_time),
            String(tpl.subject),
            String(tpl.room),
            String(tpl.notes),
          ]
        );
        createdCount += 1;
      }
    }

    await runDailyAlertChecks().catch(() => {});
    res.json({ ok: true, createdCount, skippedCount });
  });

  // ==================== PDF PARSE & COMMIT ====================
  app.post(
    '/api/pdf/parse-timetable',
    requireAuth,
    requireRole(['admin', 'hr_manager', 'hr_staff']),
    upload.single('file'),
    async (req: AuthedRequest, res: Response) => {
      try {
        if (!req.file) {
          res.status(400).json({ error: 'Vui lòng tải lên file PDF hoặc hình ảnh thời khóa biểu.' });
          return;
        }
        const lowerName = req.file.originalname.toLowerCase();
        const rawMime = (req.file.mimetype || '').toLowerCase();
        let resolvedMime = '';

        if (rawMime === 'application/pdf' || lowerName.endsWith('.pdf')) {
          resolvedMime = 'application/pdf';
        } else if (rawMime === 'image/png' || lowerName.endsWith('.png')) {
          resolvedMime = 'image/png';
        } else if (
          rawMime === 'image/jpeg' ||
          rawMime === 'image/jpg' ||
          lowerName.endsWith('.jpg') ||
          lowerName.endsWith('.jpeg')
        ) {
          resolvedMime = 'image/jpeg';
        } else if (rawMime === 'image/webp' || lowerName.endsWith('.webp')) {
          resolvedMime = 'image/webp';
        } else if (rawMime === 'image/gif' || lowerName.endsWith('.gif')) {
          resolvedMime = 'image/gif';
        } else if (rawMime === 'image/bmp' || lowerName.endsWith('.bmp')) {
          resolvedMime = 'image/bmp';
        }

        if (!resolvedMime) {
          res.status(400).json({
            error: 'Chỉ hỗ trợ file PDF (.pdf) hoặc hình ảnh (.png, .jpg, .jpeg, .webp, .gif, .bmp).',
          });
          return;
        }

        const weekStartDate = String(req.body?.weekStartDate || getVietnamDateString(0));
        const contextHint =
          typeof req.body?.contextHint === 'string' ? req.body.contextHint : undefined;
        const parsed = await parseTimetableFromDocument(
          req.file.buffer,
          resolvedMime,
          weekStartDate,
          contextHint
        );
        res.json({ parsed });
      } catch (err) {
        console.error('Timetable document parse error:', err);
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Không thể đọc nội dung tài liệu thời khóa biểu.',
        });
      }
    }
  );

  app.post(
    '/api/pdf/commit-timetable',
    requireAuth,
    requireRole(['admin', 'hr_manager', 'hr_staff']),
    async (req: AuthedRequest, res: Response) => {
      const startedAt = Date.now();
      const { school, classes, slots, targetSchoolId, defaultTeacherId, defaultAssistantId } = req.body ?? {};

      let schoolId = targetSchoolId ? Number(targetSchoolId) : 0;
      let createdSchool = false;
      let createdClassesCount = 0;
      let createdSlotsCount = 0;

      const normalizeTextKey = (val: unknown) =>
        String(val || '')
          .trim()
          .replace(/\s+/g, ' ')
          .toLowerCase();

      if (!schoolId) {
        const sName = String(school?.name || '').trim().replace(/\s+/g, ' ');
        if (!sName) {
          res.status(400).json({ error: 'Thiếu tên trường học từ dữ liệu PDF.' });
          return;
        }
        const schoolsRes = await execQuery('SELECT id, name FROM schools');
        const targetKey = normalizeTextKey(sName);
        const matched = schoolsRes.rows.find((r) => normalizeTextKey(r.name) === targetKey);
        if (matched) {
          schoolId = Number(matched.id);
        } else {
          const ins = await execQuery(
            `INSERT INTO schools (name, address, phone, map_link, notes) VALUES (?, ?, ?, ?, ?)`,
            [
              sName,
              String(school?.address || '').trim(),
              String(school?.phone || '').trim(),
              sanitizeSafeUrl(String(school?.mapLink || '')),
              'Tạo tự động từ file thời khóa biểu',
            ]
          );
          schoolId = Number(ins.lastInsertRowid);
          createdSchool = true;
        }
      }

      const slotList = Array.isArray(slots) ? slots : [];
      const classList = Array.isArray(classes) ? classes : [];

      const uniqueDates = Array.from(
        new Set(
          slotList
            .map((s) => String(s?.slotDate || getVietnamDateString(0)).trim())
            .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        )
      );

      const [existingClassesRes, teachersRes, existingSlotsRes] = await Promise.all([
        execQuery('SELECT id, name, has_assistant FROM classes WHERE school_id = ?', [schoolId]),
        execQuery('SELECT id, full_name FROM teachers'),
        uniqueDates.length > 0
          ? execQuery(
              `SELECT slot_date, start_time, end_time, teacher_id, substitute_teacher_id, assistant_id, substitute_assistant_id, requires_assistant, is_teacher_absent, is_assistant_absent
               FROM timetable_slots
               WHERE COALESCE(is_cancelled, 0) = 0 AND slot_date IN (${uniqueDates.map(() => '?').join(', ')})`,
              uniqueDates
            )
          : Promise.resolve({ rows: [] }),
      ]);

      const classIdMap = new Map<string, number>();
      const classHasAssistantMap = new Map<number, number>();
      for (const c of existingClassesRes.rows) {
        const cid = Number(c.id);
        classIdMap.set(normalizeTextKey(c.name), cid);
        classHasAssistantMap.set(cid, Number(c.has_assistant ?? 1));
      }

      // Collect all missing classes from both classes[] and slots[]
      const missingClasses = new Map<string, { name: string; gradeLevel: string; room: string }>();
      for (const c of classList) {
        const cName = String(c?.name || '').trim();
        const key = normalizeTextKey(cName);
        if (cName && !classIdMap.has(key) && !missingClasses.has(key)) {
          missingClasses.set(key, {
            name: cName,
            gradeLevel: String(c?.gradeLevel || '').trim(),
            room: String(c?.room || '').trim(),
          });
        }
      }
      for (const s of slotList) {
        const cName = String(s?.className || '').trim();
        const key = normalizeTextKey(cName);
        if (cName && !classIdMap.has(key) && !missingClasses.has(key)) {
          missingClasses.set(key, {
            name: cName,
            gradeLevel: '',
            room: String(s?.room || '').trim(),
          });
        }
      }

      const db = getDb();
      if (missingClasses.size > 0) {
        const classStmts = Array.from(missingClasses.values()).map((c) => ({
          sql: `INSERT INTO classes (school_id, name, grade_level, room, has_assistant) VALUES (?, ?, ?, ?, 1)`,
          args: [schoolId, c.name, c.gradeLevel, c.room],
        }));
        await db.batch(classStmts, 'write');
        createdClassesCount = missingClasses.size;

        const refreshedClasses = await execQuery(
          'SELECT id, name, has_assistant FROM classes WHERE school_id = ?',
          [schoolId]
        );
        for (const c of refreshedClasses.rows) {
          const cid = Number(c.id);
          classIdMap.set(normalizeTextKey(c.name), cid);
          classHasAssistantMap.set(cid, Number(c.has_assistant ?? 1));
        }
      }

      const teacherList = teachersRes.rows.map((t) => ({
        id: Number(t.id),
        name: normalizeTextKey(t.full_name),
      }));

      // Build in-memory occupancy map: `${personId}|${slotDate}` -> Array<[startMin, endMin]>
      const occupiedIntervals = new Map<string, Array<[number, number]>>();
      const addOccupied = (personId: number | null, date: string, sMin: number, eMin: number) => {
        if (!personId) return;
        const key = `${personId}|${date}`;
        const arr = occupiedIntervals.get(key) ?? [];
        arr.push([sMin, eMin]);
        occupiedIntervals.set(key, arr);
      };
      const hasConflict = (personId: number, date: string, sMin: number, eMin: number): boolean => {
        const arr = occupiedIntervals.get(`${personId}|${date}`);
        if (!arr) return false;
        return arr.some(([a, b]) => sMin < b && eMin > a);
      };

      for (const r of existingSlotsRes.rows) {
        const date = String(r.slot_date);
        const sMin = parseTimeToMinutes(String(r.start_time));
        const eMin = parseTimeToMinutes(String(r.end_time));
        if (Number.isNaN(sMin) || Number.isNaN(eMin)) continue;
        const tAbsent = Number(r.is_teacher_absent ?? 0) === 1;
        const aAbsent = Number(r.is_assistant_absent ?? 0) === 1;
        const reqA = Number(r.requires_assistant ?? 1) === 1;
        const activeT = tAbsent ? Number(r.substitute_teacher_id || 0) : Number(r.teacher_id || 0);
        const activeA = reqA ? (aAbsent ? Number(r.substitute_assistant_id || 0) : Number(r.assistant_id || 0)) : 0;
        addOccupied(activeT || null, date, sMin, eMin);
        addOccupied(activeA || null, date, sMin, eMin);
      }

      const fallbackTeacherId = defaultTeacherId ? Number(defaultTeacherId) : null;
      const fallbackAssistantId = defaultAssistantId ? Number(defaultAssistantId) : null;

      const slotStatements: Array<{ sql: string; args: (string | number | null)[] }> = [];
      for (const s of slotList) {
        const cName = String(s?.className || '').trim();
        if (!cName) continue;
        const classId = classIdMap.get(normalizeTextKey(cName));
        if (!classId) continue;

        const slotDate = String(s?.slotDate || getVietnamDateString(0));
        const startTime = String(s?.startTime || '08:00');
        const endTime = String(s?.endTime || '09:30');
        if (calcDurationHours(startTime, endTime) <= 0) continue;

        const sMin = parseTimeToMinutes(startTime);
        const eMin = parseTimeToMinutes(endTime);

        let matchedTeacherId: number | null = null;
        const tName = normalizeTextKey(s?.teacherName);
        if (tName) {
          const strippedTName = tName.replace(/^(thầy|thay|cô|co|mr\.?|ms\.?|mrs\.?|miss)\s+/i, '').trim();
          let found = teacherList.find((t) => t.name === tName || t.name.includes(tName) || tName.includes(t.name));
          if (!found && strippedTName && strippedTName.length >= 2) {
            const candidates = teacherList.filter((t) => {
              const words = t.name.split(' ');
              return (
                t.name === strippedTName ||
                words[words.length - 1] === strippedTName ||
                t.name.endsWith(` ${strippedTName}`)
              );
            });
            if (candidates.length === 1) {
              found = candidates[0];
            }
          }
          if (found && !hasConflict(found.id, slotDate, sMin, eMin)) {
            matchedTeacherId = found.id;
          }
        } else if (fallbackTeacherId && !hasConflict(fallbackTeacherId, slotDate, sMin, eMin)) {
          matchedTeacherId = fallbackTeacherId;
        }

        const reqAsst = classHasAssistantMap.get(classId) ?? 1;
        let matchedAssistantId: number | null = null;
        if (
          reqAsst === 1 &&
          fallbackAssistantId &&
          fallbackAssistantId !== matchedTeacherId &&
          !hasConflict(fallbackAssistantId, slotDate, sMin, eMin)
        ) {
          matchedAssistantId = fallbackAssistantId;
        }

        if (matchedTeacherId) addOccupied(matchedTeacherId, slotDate, sMin, eMin);
        if (matchedAssistantId) addOccupied(matchedAssistantId, slotDate, sMin, eMin);

        const dow = getDayOfWeekMon1(slotDate);
        slotStatements.push({
          sql: `INSERT INTO timetable_slots (school_id, class_id, teacher_id, assistant_id, requires_assistant, slot_date, day_of_week, period_name, start_time, end_time, subject, room, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            schoolId,
            classId,
            matchedTeacherId,
            matchedAssistantId,
            reqAsst,
            slotDate,
            dow,
            String(s?.periodName || 'Tiết học').trim(),
            startTime,
            endTime,
            String(s?.subject || '').trim(),
            String(s?.room || '').trim(),
            'Nhập từ PDF',
          ],
        });
      }

      const CHUNK_SIZE = 100;
      for (let i = 0; i < slotStatements.length; i += CHUNK_SIZE) {
        await db.batch(slotStatements.slice(i, i + CHUNK_SIZE), 'write');
      }
      createdSlotsCount = slotStatements.length;

      await runDailyAlertChecks().catch(() => {});
      res.status(201).json({
        ok: true,
        schoolId,
        createdSchool,
        createdClassesCount,
        createdSlotsCount,
        commitMs: Date.now() - startedAt,
      });
    }
  );

  // ==================== PAYROLL (ACTUAL TEACHING HOURS: MAIN & ASSISTANT) ====================
  app.get('/api/payroll', requireAuth, async (req: AuthedRequest, res: Response) => {
    const startDate = String(req.query.start_date || '').trim();
    const endDate = String(req.query.end_date || '').trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      res.status(400).json({ error: 'Vui lòng chọn khoảng thời gian Từ ngày – Đến ngày hợp lệ.' });
      return;
    }

    const teachersRes = await execQuery('SELECT * FROM teachers ORDER BY full_name ASC');
    const slotsRes = await execQuery(
      `SELECT ts.*, s.name AS school_name, c.name AS class_name,
              t.full_name AS main_teacher_name,
              sub.full_name AS substitute_teacher_name,
              ta.full_name AS main_assistant_name,
              sub_ta.full_name AS substitute_assistant_name
       FROM timetable_slots ts
       JOIN schools s ON s.id = ts.school_id
       JOIN classes c ON c.id = ts.class_id
       LEFT JOIN teachers t ON t.id = ts.teacher_id
       LEFT JOIN teachers sub ON sub.id = ts.substitute_teacher_id
       LEFT JOIN teachers ta ON ta.id = ts.assistant_id
       LEFT JOIN teachers sub_ta ON sub_ta.id = ts.substitute_assistant_id
       WHERE COALESCE(ts.is_cancelled, 0) = 0
         AND (ts.teacher_id IS NOT NULL OR ts.substitute_teacher_id IS NOT NULL OR ts.assistant_id IS NOT NULL OR ts.substitute_assistant_id IS NOT NULL)
         AND ts.slot_date >= ? AND ts.slot_date <= ?
       ORDER BY ts.slot_date ASC, ts.start_time ASC`,
      [startDate, endDate]
    );
    const adjRes = await execQuery(
      `SELECT * FROM payroll_adjustments WHERE period_start = ? AND period_end = ?`,
      [startDate, endDate]
    );

    const adjMap = new Map<number, { bonus: number; deduction: number; note: string }>();
    for (const a of adjRes.rows) {
      adjMap.set(Number(a.teacher_id), {
        bonus: Number(a.bonus || 0),
        deduction: Number(a.deduction || 0),
        note: String(a.note || ''),
      });
    }

    const slotsByTeacher = new Map<number, Array<{
      id: number;
      slotDate: string;
      schoolName: string;
      className: string;
      periodName: string;
      subject: string;
      startTime: string;
      endTime: string;
      hours: number;
      amount: number;
      isSubstitute: boolean;
      isAssistant: boolean;
      replacedTeacherName: string | null;
    }>>();

    const absentSlotsByTeacher = new Map<number, Array<{
      id: number;
      slotDate: string;
      schoolName: string;
      className: string;
      periodName: string;
      subject: string;
      startTime: string;
      endTime: string;
      hours: number;
      absentReason: string;
      substituteTeacherName: string | null;
      isAssistant: boolean;
    }>>();

    const rateByTeacher = new Map<number, number>();
    const rateUnitByTeacher = new Map<number, 'hour' | 'period'>();
    for (const t of teachersRes.rows) {
      const tid = Number(t.id);
      rateByTeacher.set(tid, Number(t.hourly_rate || 0));
      rateUnitByTeacher.set(tid, String(t.rate_unit || 'hour') === 'period' ? 'period' : 'hour');
    }

    const calcSlotAmount = (tid: number, hours: number) => {
      const rate = rateByTeacher.get(tid) ?? 0;
      const unit = rateUnitByTeacher.get(tid) ?? 'hour';
      return unit === 'period' ? Math.round(rate) : Math.round(hours * rate);
    };

    for (const s of slotsRes.rows) {
      const hours = calcDurationHours(String(s.start_time), String(s.end_time));

      // 1. Main Teacher calculation
      const isMainAbsent = Number(s.is_teacher_absent || 0) === 1;
      const mainTid = s.teacher_id ? Number(s.teacher_id) : null;
      const subTid = s.substitute_teacher_id ? Number(s.substitute_teacher_id) : null;

      if (isMainAbsent) {
        if (mainTid) {
          const absArr = absentSlotsByTeacher.get(mainTid) ?? [];
          absArr.push({
            id: Number(s.id),
            slotDate: String(s.slot_date),
            schoolName: String(s.school_name),
            className: String(s.class_name),
            periodName: String(s.period_name),
            subject: String(s.subject),
            startTime: String(s.start_time),
            endTime: String(s.end_time),
            hours,
            absentReason: String(s.absent_reason || ''),
            substituteTeacherName: s.substitute_teacher_name ? String(s.substitute_teacher_name) : null,
            isAssistant: false,
          });
          absentSlotsByTeacher.set(mainTid, absArr);
        }
        if (subTid) {
          const amount = calcSlotAmount(subTid, hours);
          const arr = slotsByTeacher.get(subTid) ?? [];
          arr.push({
            id: Number(s.id),
            slotDate: String(s.slot_date),
            schoolName: String(s.school_name),
            className: String(s.class_name),
            periodName: String(s.period_name),
            subject: String(s.subject),
            startTime: String(s.start_time),
            endTime: String(s.end_time),
            hours,
            amount,
            isSubstitute: true,
            isAssistant: false,
            replacedTeacherName: s.main_teacher_name ? String(s.main_teacher_name) : null,
          });
          slotsByTeacher.set(subTid, arr);
        }
      } else if (mainTid) {
        const amount = calcSlotAmount(mainTid, hours);
        const arr = slotsByTeacher.get(mainTid) ?? [];
        arr.push({
          id: Number(s.id),
          slotDate: String(s.slot_date),
          schoolName: String(s.school_name),
          className: String(s.class_name),
          periodName: String(s.period_name),
          subject: String(s.subject),
          startTime: String(s.start_time),
          endTime: String(s.end_time),
          hours,
          amount,
          isSubstitute: false,
          isAssistant: false,
          replacedTeacherName: null,
        });
        slotsByTeacher.set(mainTid, arr);
      }

      // 2. Teaching Assistant (Trợ giảng) calculation when requires_assistant = 1
      const reqAsst = Number(s.requires_assistant ?? 1) === 1;
      if (reqAsst) {
        const isAsstAbsent = Number(s.is_assistant_absent || 0) === 1;
        const asstId = s.assistant_id ? Number(s.assistant_id) : null;
        const subAsstId = s.substitute_assistant_id ? Number(s.substitute_assistant_id) : null;

        if (isAsstAbsent) {
          if (asstId) {
            const absArr = absentSlotsByTeacher.get(asstId) ?? [];
            absArr.push({
              id: Number(s.id),
              slotDate: String(s.slot_date),
              schoolName: String(s.school_name),
              className: String(s.class_name),
              periodName: String(s.period_name),
              subject: String(s.subject),
              startTime: String(s.start_time),
              endTime: String(s.end_time),
              hours,
              absentReason: String(s.assistant_absent_reason || ''),
              substituteTeacherName: s.substitute_assistant_name ? String(s.substitute_assistant_name) : null,
              isAssistant: true,
            });
            absentSlotsByTeacher.set(asstId, absArr);
          }
          if (subAsstId) {
            const amount = calcSlotAmount(subAsstId, hours);
            const arr = slotsByTeacher.get(subAsstId) ?? [];
            arr.push({
              id: Number(s.id),
              slotDate: String(s.slot_date),
              schoolName: String(s.school_name),
              className: String(s.class_name),
              periodName: String(s.period_name),
              subject: String(s.subject),
              startTime: String(s.start_time),
              endTime: String(s.end_time),
              hours,
              amount,
              isSubstitute: true,
              isAssistant: true,
              replacedTeacherName: s.main_assistant_name ? String(s.main_assistant_name) : null,
            });
            slotsByTeacher.set(subAsstId, arr);
          }
        } else if (asstId) {
          const amount = calcSlotAmount(asstId, hours);
          const arr = slotsByTeacher.get(asstId) ?? [];
          arr.push({
            id: Number(s.id),
            slotDate: String(s.slot_date),
            schoolName: String(s.school_name),
            className: String(s.class_name),
            periodName: String(s.period_name),
            subject: String(s.subject),
            startTime: String(s.start_time),
            endTime: String(s.end_time),
            hours,
            amount,
            isSubstitute: false,
            isAssistant: true,
            replacedTeacherName: null,
          });
          slotsByTeacher.set(asstId, arr);
        }
      }
    }

    const payroll = teachersRes.rows.map((t) => {
      const tid = Number(t.id);
      const rate = Number(t.hourly_rate || 0);
      const rateUnit = String(t.rate_unit || 'hour') === 'period' ? 'period' : 'hour';
      const tType = String(t.teacher_type || 'main') === 'assistant' ? 'assistant' : 'main';
      const teacherSlots = slotsByTeacher.get(tid) ?? [];
      const absentSlots = absentSlotsByTeacher.get(tid) ?? [];
      const subSlots = teacherSlots.filter((item) => item.isSubstitute);
      const totalHours = Number(teacherSlots.reduce((sum, item) => sum + item.hours, 0).toFixed(2));
      const substituteHours = Number(subSlots.reduce((sum, item) => sum + item.hours, 0).toFixed(2));
      const absentHours = Number(absentSlots.reduce((sum, item) => sum + item.hours, 0).toFixed(2));
      const basePay =
        rateUnit === 'period'
          ? Math.round(teacherSlots.length * rate)
          : Math.round(totalHours * rate);
      const adj = adjMap.get(tid) ?? { bonus: 0, deduction: 0, note: '' };
      const netPay = Math.max(0, Math.round(basePay + adj.bonus - adj.deduction));

      return {
        teacherId: tid,
        fullName: String(t.full_name),
        teacherType: tType,
        nationality: String(t.nationality),
        hourlyRate: rate,
        rateUnit,
        sessionCount: teacherSlots.length,
        totalHours,
        substituteSessionCount: subSlots.length,
        substituteHours,
        absentSessionCount: absentSlots.length,
        absentHours,
        basePay,
        bonus: adj.bonus,
        deduction: adj.deduction,
        note: adj.note,
        netPay,
        slots: teacherSlots,
        absentSlots,
      };
    });

    res.json({ startDate, endDate, payroll });
  });

  app.put(
    '/api/payroll/adjustment',
    requireAuth,
    requireRole(['admin', 'hr_manager']),
    async (req: AuthedRequest, res: Response) => {
      const { teacherId, periodStart, periodEnd, bonus, deduction, note } = req.body ?? {};
      const tid = Number(teacherId);
      if (!tid || !periodStart || !periodEnd) {
        res.status(400).json({ error: 'Thiếu thông tin giáo viên hoặc kỳ lương.' });
        return;
      }

      const bonusVal = Math.max(0, Number(bonus || 0));
      const deductionVal = Math.max(0, Number(deduction || 0));

      await execQuery(
        `INSERT INTO payroll_adjustments (teacher_id, period_start, period_end, bonus, deduction, note, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(teacher_id, period_start, period_end)
         DO UPDATE SET bonus = excluded.bonus, deduction = excluded.deduction, note = excluded.note, updated_by = excluded.updated_by, updated_at = datetime('now')`,
        [tid, String(periodStart), String(periodEnd), bonusVal, deductionVal, String(note || '').trim(), req.user?.id ?? null]
      );

      res.json({ ok: true });
    }
  );

  // ==================== NOTIFICATIONS ====================
  app.get('/api/notifications', requireAuth, async (_req: AuthedRequest, res: Response) => {
    const rowsRes = await execQuery('SELECT * FROM notifications ORDER BY id DESC LIMIT 100');
    res.json({ notifications: rowsRes.rows });
  });

  app.post('/api/notifications/check', requireAuth, async (_req: AuthedRequest, res: Response) => {
    const result = await runDailyAlertChecks();
    const rowsRes = await execQuery('SELECT * FROM notifications ORDER BY id DESC LIMIT 100');
    res.json({ ...result, notifications: rowsRes.rows });
  });

  app.patch('/api/notifications/:id/read', requireAuth, async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    await execQuery('UPDATE notifications SET is_read = 1 WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', requireAuth, async (_req: AuthedRequest, res: Response) => {
    await execQuery('UPDATE notifications SET is_read = 1');
    res.json({ ok: true });
  });

// ==================== SERVER STARTUP (LOCAL / NODE) ====================
async function startServer() {
  await ensureInitialized();
  await runDailyAlertChecks().catch((err) => {
    console.error('Initial alert check warning:', err);
  });

  // Periodic background check every 15 minutes
  setInterval(() => {
    runDailyAlertChecks().catch((err) => console.error('Periodic alert check failed:', err));
  }, 15 * 60 * 1000);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EduHR server listening on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default app;
