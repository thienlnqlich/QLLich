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
      rate_unit TEXT NOT NULL DEFAULT 'hour' CHECK(rate_unit IN ('hour', 'period')),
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
      is_cancelled INTEGER NOT NULL DEFAULT 0,
      cancel_reason TEXT NOT NULL DEFAULT '',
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
  if (!existingTeacherCols.has('rate_unit')) {
    await db.execute(
      `ALTER TABLE teachers ADD COLUMN rate_unit TEXT NOT NULL DEFAULT 'hour' CHECK(rate_unit IN ('hour', 'period'))`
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
  if (!existingCols.has('is_cancelled')) {
    await db.execute(`ALTER TABLE timetable_slots ADD COLUMN is_cancelled INTEGER NOT NULL DEFAULT 0`);
  }
  if (!existingCols.has('cancel_reason')) {
    await db.execute(`ALTER TABLE timetable_slots ADD COLUMN cancel_reason TEXT NOT NULL DEFAULT ''`);
  }
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_timetable_substitute ON timetable_slots(substitute_teacher_id)`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_timetable_assistant ON timetable_slots(assistant_id)`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_timetable_sub_assistant ON timetable_slots(substitute_assistant_id)`);
}
