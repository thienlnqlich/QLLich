import { createClient, type Client, type InValue } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';

let clientInstance: Client | null = null;

export function isTursoConfigured(): boolean {
  return Boolean(process.env.TURSO_DATABASE_URL && process.env.TURSO_DATABASE_URL.trim().length > 0);
}

export function getDb(): Client {
  if (clientInstance) return clientInstance;

  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  const tursoToken = process.env.TURSO_AUTH_TOKEN?.trim();

  if (tursoUrl) {
    clientInstance = createClient({
      url: tursoUrl,
      authToken: tursoToken || undefined,
    });
  } else {
    const dataDir = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const dbFile = path.join(dataDir, 'eduhr.db');
    clientInstance = createClient({
      url: `file:${dbFile}`,
    });
  }

  return clientInstance;
}

export async function execQuery(sql: string, args: InValue[] = []) {
  const db = getDb();
  await db.execute('PRAGMA foreign_keys = ON');
  return db.execute({ sql, args });
}

export function getVietnamDateString(offsetDays = 0): string {
  const now = new Date();
  // Format in Asia/Ho_Chi_Minh timezone
  const vnString = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  const [y, m, d] = vnString.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().slice(0, 10);
}

export async function initDatabase(): Promise<void> {
  const db = getDb();
  await db.execute('PRAGMA foreign_keys = ON');

  const statements = [
    `CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'hr_manager', 'hr_staff')),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS schools (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      code TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      map_link TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      school_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      grade_level TEXT NOT NULL DEFAULT '',
      student_count INTEGER NOT NULL DEFAULT 0,
      room TEXT NOT NULL DEFAULT '',
      has_assistant INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
      UNIQUE(school_id, name)
    )`,
    `CREATE TABLE IF NOT EXISTS teachers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      teacher_type TEXT NOT NULL DEFAULT 'main' CHECK(teacher_type IN ('main', 'assistant')),
      nationality TEXT NOT NULL DEFAULT '',
      hourly_rate REAL NOT NULL DEFAULT 0,
      passport_number TEXT NOT NULL DEFAULT '',
      visa_number TEXT NOT NULL DEFAULT '',
      visa_expiry TEXT,
      work_permit_number TEXT NOT NULL DEFAULT '',
      work_permit_expiry TEXT,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS timetable_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      school_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      teacher_id INTEGER,
      assistant_id INTEGER,
      requires_assistant INTEGER NOT NULL DEFAULT 1,
      slot_date TEXT NOT NULL,
      day_of_week INTEGER NOT NULL CHECK(day_of_week BETWEEN 1 AND 7),
      period_name TEXT NOT NULL DEFAULT '',
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      room TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_teacher_absent INTEGER NOT NULL DEFAULT 0,
      absent_reason TEXT NOT NULL DEFAULT '',
      substitute_teacher_id INTEGER,
      is_assistant_absent INTEGER NOT NULL DEFAULT 0,
      assistant_absent_reason TEXT NOT NULL DEFAULT '',
      substitute_assistant_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL,
      FOREIGN KEY (assistant_id) REFERENCES teachers(id) ON DELETE SET NULL,
      FOREIGN KEY (substitute_teacher_id) REFERENCES teachers(id) ON DELETE SET NULL,
      FOREIGN KEY (substitute_assistant_id) REFERENCES teachers(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS payroll_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      teacher_id INTEGER NOT NULL,
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      bonus REAL NOT NULL DEFAULT 0,
      deduction REAL NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      updated_by INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
      FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
      UNIQUE(teacher_id, period_start, period_end)
    )`,
    `CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      target_role TEXT NOT NULL DEFAULT 'hr_manager,hr_staff',
      related_date TEXT,
      related_entity_id INTEGER,
      email_sent INTEGER NOT NULL DEFAULT 0,
      email_recipient TEXT NOT NULL DEFAULT '',
      email_status TEXT NOT NULL DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_timetable_date ON timetable_slots(slot_date)`,
    `CREATE INDEX IF NOT EXISTS idx_timetable_school_class ON timetable_slots(school_id, class_id)`,
    `CREATE INDEX IF NOT EXISTS idx_timetable_teacher ON timetable_slots(teacher_id)`,
  ];

  for (const sql of statements) {
    await db.execute(sql);
  }

  // Idempotent migration for existing databases lacking absence/substitute/assistant columns
  const classColsRes = await db.execute(`PRAGMA table_info(classes)`);
  const existingClassCols = new Set(classColsRes.rows.map((r) => String(r.name)));
  if (!existingClassCols.has('has_assistant')) {
    await db.execute(`ALTER TABLE classes ADD COLUMN has_assistant INTEGER NOT NULL DEFAULT 1`);
  }

  const teacherColsRes = await db.execute(`PRAGMA table_info(teachers)`);
  const existingTeacherCols = new Set(teacherColsRes.rows.map((r) => String(r.name)));
  if (!existingTeacherCols.has('teacher_type')) {
    await db.execute(
      `ALTER TABLE teachers ADD COLUMN teacher_type TEXT NOT NULL DEFAULT 'main' CHECK(teacher_type IN ('main', 'assistant'))`
    );
  }

  const colsRes = await db.execute(`PRAGMA table_info(timetable_slots)`);
  const existingCols = new Set(colsRes.rows.map((r) => String(r.name)));
  if (!existingCols.has('is_teacher_absent')) {
    await db.execute(`ALTER TABLE timetable_slots ADD COLUMN is_teacher_absent INTEGER NOT NULL DEFAULT 0`);
  }
  if (!existingCols.has('absent_reason')) {
    await db.execute(`ALTER TABLE timetable_slots ADD COLUMN absent_reason TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingCols.has('substitute_teacher_id')) {
    await db.execute(
      `ALTER TABLE timetable_slots ADD COLUMN substitute_teacher_id INTEGER REFERENCES teachers(id) ON DELETE SET NULL`
    );
  }
  if (!existingCols.has('assistant_id')) {
    await db.execute(
      `ALTER TABLE timetable_slots ADD COLUMN assistant_id INTEGER REFERENCES teachers(id) ON DELETE SET NULL`
    );
  }
  if (!existingCols.has('requires_assistant')) {
    await db.execute(`ALTER TABLE timetable_slots ADD COLUMN requires_assistant INTEGER NOT NULL DEFAULT 1`);
  }
  if (!existingCols.has('is_assistant_absent')) {
    await db.execute(`ALTER TABLE timetable_slots ADD COLUMN is_assistant_absent INTEGER NOT NULL DEFAULT 0`);
  }
  if (!existingCols.has('assistant_absent_reason')) {
    await db.execute(`ALTER TABLE timetable_slots ADD COLUMN assistant_absent_reason TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingCols.has('substitute_assistant_id')) {
    await db.execute(
      `ALTER TABLE timetable_slots ADD COLUMN substitute_assistant_id INTEGER REFERENCES teachers(id) ON DELETE SET NULL`
    );
  }
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_timetable_substitute ON timetable_slots(substitute_teacher_id)`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_timetable_assistant ON timetable_slots(assistant_id)`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_timetable_sub_assistant ON timetable_slots(substitute_assistant_id)`);

  await seedInitialOperationalData(db);
}

async function seedInitialOperationalData(db: Client): Promise<void> {
  const schoolCountRes = await db.execute('SELECT COUNT(*) as cnt FROM schools');
  const schoolCount = Number(schoolCountRes.rows[0]?.cnt ?? 0);
  if (schoolCount > 0) return;

  // Seed realistic schools, classes, teachers, and sample timetable for immediate demonstration
  await db.execute({
    sql: `INSERT INTO schools (name, code, address, phone, latitude, longitude, map_link, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      'Trường Tiểu học Quốc tế Á Châu - Cơ sở Quận 3',
      'AIS-Q3',
      '41/3-41/5Bis Trần Nhật Duật, Phường Tân Định, Quận 1, TP.HCM',
      '028 3848 0088',
      10.7915,
      106.6889,
      'https://www.google.com/maps?q=10.7915,106.6889',
      'Cơ sở chính khu vực trung tâm',
    ],
  });

  await db.execute({
    sql: `INSERT INTO schools (name, code, address, phone, latitude, longitude, map_link, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      'Trường THCS & THPT Song ngữ Horizon',
      'HORIZON-TD',
      '6-6A-8 Đường 44, Thảo Điền, Thành phố Thủ Đức, TP.HCM',
      '028 5402 2482',
      10.8056,
      106.7347,
      'https://www.google.com/maps?q=10.8056,106.7347',
      'Chương trình Cambridge & ESL',
    ],
  });

  const schoolsRes = await db.execute('SELECT id, code FROM schools ORDER BY id ASC');
  const school1Id = Number(schoolsRes.rows[0]?.id ?? 1);
  const school2Id = Number(schoolsRes.rows[1]?.id ?? 2);

  await db.execute({
    sql: `INSERT INTO classes (school_id, name, grade_level, student_count, room) VALUES (?, ?, ?, ?, ?)`,
    args: [school1Id, '1A1', 'Khối 1', 24, 'P.101'],
  });
  await db.execute({
    sql: `INSERT INTO classes (school_id, name, grade_level, student_count, room) VALUES (?, ?, ?, ?, ?)`,
    args: [school1Id, '2A2', 'Khối 2', 26, 'P.202'],
  });
  await db.execute({
    sql: `INSERT INTO classes (school_id, name, grade_level, student_count, room) VALUES (?, ?, ?, ?, ?)`,
    args: [school2Id, '6B1', 'Khối 6', 28, 'B-301'],
  });
  await db.execute({
    sql: `INSERT INTO classes (school_id, name, grade_level, student_count, room) VALUES (?, ?, ?, ?, ?)`,
    args: [school2Id, '8B2', 'Khối 8', 25, 'B-402'],
  });

  const today = getVietnamDateString(0);
  const tomorrow = getVietnamDateString(1);
  const in14Days = getVietnamDateString(14);
  const in25Days = getVietnamDateString(25);
  const in180Days = getVietnamDateString(180);
  const in300Days = getVietnamDateString(300);

  await db.execute({
    sql: `INSERT INTO teachers (full_name, nationality, hourly_rate, passport_number, visa_number, visa_expiry, work_permit_number, work_permit_expiry, phone, email, status, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    args: [
      'David William Harrison',
      'United Kingdom',
      550000,
      'UK8842109',
      'VN-LD-2026-019',
      in180Days,
      'WP-HCM-44012',
      in300Days,
      '0903 112 456',
      'david.harrison@eduhr.local',
      'IELTS & Cambridge Primary specialist',
    ],
  });

  await db.execute({
    sql: `INSERT INTO teachers (full_name, nationality, hourly_rate, passport_number, visa_number, visa_expiry, work_permit_number, work_permit_expiry, phone, email, status, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    args: [
      'Sarah Elizabeth Miller',
      'United States',
      520000,
      'US5510923',
      'VN-LD-2025-882',
      in14Days,
      'WP-HCM-39104',
      in25Days,
      '0908 776 321',
      'sarah.miller@eduhr.local',
      'Cần gia hạn Visa trong 2 tuần tới',
    ],
  });

  await db.execute({
    sql: `INSERT INTO teachers (full_name, nationality, hourly_rate, passport_number, visa_number, visa_expiry, work_permit_number, work_permit_expiry, phone, email, status, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    args: [
      'Liam Alexander Reid',
      'Australia',
      480000,
      'AU3391842',
      'VN-LD-2026-310',
      in300Days,
      'WP-HCM-51029',
      in300Days,
      '0912 345 890',
      'liam.reid@eduhr.local',
      'Science & Phonics',
    ],
  });

  const classesRes = await db.execute('SELECT id, school_id, name, room FROM classes ORDER BY id ASC');
  const teachersRes = await db.execute('SELECT id FROM teachers ORDER BY id ASC');

  const c1 = classesRes.rows[0];
  const c2 = classesRes.rows[1];
  const c3 = classesRes.rows[2];
  const t1Id = Number(teachersRes.rows[0]?.id ?? 1);
  const t2Id = Number(teachersRes.rows[1]?.id ?? 2);
  const t3Id = Number(teachersRes.rows[2]?.id ?? 3);

  const getDow = (isoDate: string): number => {
    const [yy, mm, dd] = isoDate.split('-').map(Number);
    const d = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
    return d === 0 ? 7 : d;
  };

  // Slots for today and tomorrow (including 1 unassigned slot tomorrow to demonstrate 1-day-prior alert!)
  const seedSlots = [
    [Number(c1.school_id), Number(c1.id), t1Id, today, getDow(today), 'Tiết 1', '08:00', '09:30', 'English Phonics', String(c1.room), ''],
    [Number(c1.school_id), Number(c1.id), t2Id, today, getDow(today), 'Tiết 2', '09:45', '11:15', 'Speaking & Listening', String(c1.room), ''],
    [Number(c2.school_id), Number(c2.id), t3Id, today, getDow(today), 'Tiết 1', '13:30', '15:00', 'Cambridge Science', String(c2.room), ''],
    [Number(c1.school_id), Number(c1.id), null, tomorrow, getDow(tomorrow), 'Tiết 1', '08:00', '09:30', 'English Phonics', String(c1.room), 'Cần xếp giáo viên thay thế'],
    [Number(c3.school_id), Number(c3.id), t1Id, tomorrow, getDow(tomorrow), 'Tiết 2', '10:00', '11:30', 'Academic Writing', String(c3.room), ''],
  ];

  for (const s of seedSlots) {
    await db.execute({
      sql: `INSERT INTO timetable_slots (school_id, class_id, teacher_id, slot_date, day_of_week, period_name, start_time, end_time, subject, room, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: s as InValue[],
    });
  }
}
