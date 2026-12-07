import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db, getSetting } from './db.js';
import type { User, UserRole } from './types.js';

const TOKEN_SECRET = process.env.XIPTV_SECRET || 'xiptv-studio-enterprise-secret-2026-change-me';

export interface AuthContext {
  userId: string;
  username: string;
  role: UserRole;
  via: 'session' | 'apikey';
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function signSessionToken(payload: { userId: string; username: string; role: UserRole }): string {
  const data = Buffer.from(
    JSON.stringify({ ...payload, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): AuthContext | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    return {
      userId: parsed.userId,
      username: parsed.username,
      role: parsed.role,
      via: 'session'
    };
  } catch {
    return null;
  }
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function generateTotpCode(secretHex: string, windowOffset = 0): string {
  const counter = Math.floor(Date.now() / 1000 / 30) + windowOffset;
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', Buffer.from(secretHex, 'hex')).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1000000).toString().padStart(6, '0');
  return code;
}

export function verifyTotp(secretHex: string, code: string): boolean {
  if (!secretHex) return true;
  const clean = code.trim();
  for (const offset of [-1, 0, 1]) {
    if (generateTotpCode(secretHex, offset) === clean) return true;
  }
  return false;
}

export function logAudit(actor: string, action: string, target = '', details = '', ip = ''): void {
  try {
    db.prepare(
      'INSERT INTO audit_logs (id, actor, action, target, details, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(uuidv4(), actor, action, target, details, ip, new Date().toISOString());
  } catch {
    // non-fatal
  }
}

// Simple in-memory sliding-window Rate Limiter (protects API from brute force / flood)
const rateBucket = new Map<string, { count: number; resetAt: number }>();

export function rateLimitMiddleware(maxPerMinute = 240) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const entry = rateBucket.get(ip);
    if (!entry || entry.resetAt < now) {
      rateBucket.set(ip, { count: 1, resetAt: now + 60_000 });
      return next();
    }
    entry.count++;
    if (entry.count > maxPerMinute) {
      return res.status(429).json({ error: 'تم تجاوز الحد المسموح للطلبات — حاول بعد دقيقة' });
    }
    next();
  };
}

// IP Whitelist check (optional, configured via settings.ip_whitelist)
export function ipWhitelistMiddleware(req: Request, res: Response, next: NextFunction) {
  const list = getSetting('ip_whitelist', '').trim();
  if (!list) return next();
  const allowed = list
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.length === 0) return next();

  const clientIp = (req.ip || req.socket.remoteAddress || '').replace('::ffff:', '');
  if (clientIp === '127.0.0.1' || clientIp === '::1' || allowed.includes(clientIp)) {
    return next();
  }
  return res.status(403).json({ error: 'Access denied by IP Whitelist' });
}

// Authentication middleware (supports Bearer Token OR X-API-Key)
export function authenticateRequest(req: Request, res: Response, next: NextFunction) {
  const apiKey = req.header('x-api-key');
  if (apiKey) {
    const hashed = hashApiKey(apiKey);
    const row = db.prepare('SELECT * FROM api_keys WHERE key_hash = ?').get(hashed) as
      | { id: string; name: string; role: UserRole }
      | undefined;
    if (row) {
      db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
      req.auth = { userId: row.id, username: `api:${row.name}`, role: row.role, via: 'apikey' };
      return next();
    }
    return res.status(401).json({ error: 'Invalid API Key' });
  }

  const authHeader = req.header('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (token) {
    const ctx = verifySessionToken(token);
    if (ctx) {
      req.auth = ctx;
      return next();
    }
  }

  // Allow bypass if admin explicitly disabled auth in settings (default: enabled for production!)
  if (getSetting('auth_disabled', '0') === '1') {
    req.auth = { userId: 'local', username: 'admin', role: 'admin', via: 'session' };
    return next();
  }

  return res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً (Unauthorized)' });
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) return res.status(401).json({ error: 'Unauthorized' });
    if (!roles.includes(req.auth.role)) {
      return res.status(403).json({ error: 'ليس لديك صلاحية تنفيذ هذا الإجراء' });
    }
    next();
  };
}

// Guard against SSRF / command injection in external URLs
export function isSafeMediaInput(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  // Block shell metacharacters (FFmpeg is spawned via execFile/spawn array, never shell, plus extra defense)
  if (/[\r\n\0`$|;&]/.test(trimmed)) return false;
  return true;
}

export function findUserByUsername(username: string): User | undefined {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username) as unknown as User | undefined;
}
