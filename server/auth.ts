import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { execQuery } from './db.ts';

export type UserRole = 'admin' | 'hr_manager' | 'hr_staff';

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: number;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

const RUNTIME_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHash] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(originalHash, 'hex');
  if (derived.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derived, originalBuf);
}

export function signAuthToken(userId: number, role: UserRole): string {
  const payload = {
    uid: userId,
    role,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', RUNTIME_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAuthToken(token: string): { uid: number; role: UserRole; exp: number } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', RUNTIME_SECRET).update(encoded).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      uid: number;
      role: UserRole;
      exp: number;
    };
    if (!payload.uid || !payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function ensureEnvAdminBootstrap(): Promise<void> {
  const envPass = process.env.ADMIN_INITIAL_PASSWORD?.trim();
  if (!envPass) return;

  const countRes = await execQuery('SELECT COUNT(*) as cnt FROM users');
  const cnt = Number(countRes.rows[0]?.cnt ?? 0);
  if (cnt === 0) {
    await execQuery(
      `INSERT INTO users (username, email, full_name, password_hash, role, is_active)
       VALUES (?, ?, ?, ?, 'admin', 1)`,
      ['admin', 'admin@eduhr.local', 'Quản trị viên hệ thống', hashPassword(envPass)]
    );
  }
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
    return;
  }

  const token = header.slice(7).trim();
  const decoded = verifyAuthToken(token);
  if (!decoded) {
    res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
    return;
  }

  const userRes = await execQuery(
    'SELECT id, username, email, full_name, role, is_active FROM users WHERE id = ?',
    [decoded.uid]
  );
  const row = userRes.rows[0];
  if (!row || Number(row.is_active) !== 1) {
    res.status(401).json({ error: 'Tài khoản không tồn tại hoặc đã bị khóa.' });
    return;
  }

  req.user = {
    id: Number(row.id),
    username: String(row.username),
    email: String(row.email),
    full_name: String(row.full_name),
    role: String(row.role) as UserRole,
    is_active: Number(row.is_active),
  };
  next();
}

export function requireRole(allowedRoles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Chưa xác thực người dùng.' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'Bạn không có quyền thực hiện chức năng này.' });
      return;
    }
    next();
  };
}
