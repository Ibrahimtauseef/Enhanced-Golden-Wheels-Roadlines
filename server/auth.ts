import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Role, User } from './types';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
function getJwtSecret(): string {
  return process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length > 0
    ? process.env.JWT_SECRET
    : EPHEMERAL_SECRET;
}

export interface JwtPayload {
  sub: string;
  role: Role;
  companyId: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): Buffer {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

export function signToken(user: User): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      role: user.role,
      companyId: user.companyId,
      iat: now,
      exp: now + 60 * 60 * 24,
    } satisfies JwtPayload)
  );
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${header}.${payload}`)
    .digest();
  return `${header}.${payload}.${base64UrlEncode(sig)}`;
}

export function verifyToken(token: string): JwtPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    const expected = crypto
      .createHmac('sha256', getJwtSecret())
      .update(`${header}.${payload}`)
      .digest();
    const actual = base64UrlDecode(signature);
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(payload).toString('utf8')) as JwtPayload;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

interface OtpEntry {
  hash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}

const otpStore = new Map<string, OtpEntry>();

export function normalizeIndianPhone(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `+91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
    return `+${digits}`;
  }
  return null;
}

export function createOtpForPhone(phone: string): { code: string; retryAfterSec?: number } {
  const now = Date.now();
  const existing = otpStore.get(phone);
  if (existing && now - existing.lastSentAt < 10_000) {
    return { code: '', retryAfterSec: Math.ceil((10_000 - (now - existing.lastSentAt)) / 1000) };
  }
  const code = String(crypto.randomInt(100000, 999999));
  const hash = crypto.createHash('sha256').update(`${phone}:${code}`).digest('hex');
  otpStore.set(phone, {
    hash,
    expiresAt: now + 5 * 60 * 1000,
    attempts: 0,
    lastSentAt: now,
  });
  return { code };
}

export function verifyOtpForPhone(phone: string, code: string): { ok: boolean; error?: string } {
  const entry = otpStore.get(phone);
  if (!entry) return { ok: false, error: 'No OTP requested for this phone number.' };
  if (Date.now() > entry.expiresAt) {
    otpStore.delete(phone);
    return { ok: false, error: 'OTP expired. Please request a new code.' };
  }
  if (entry.attempts >= 5) {
    return { ok: false, error: 'Too many failed attempts. Request a new OTP.' };
  }
  const expectedHash = Buffer.from(entry.hash, 'hex');
  const candidateHash = crypto.createHash('sha256').update(`${phone}:${code}`).digest();
  if (
    expectedHash.length !== candidateHash.length ||
    !crypto.timingSafeEqual(expectedHash, candidateHash)
  ) {
    entry.attempts += 1;
    return { ok: false, error: 'Invalid 6-digit OTP code.' };
  }
  otpStore.delete(phone);
  return { ok: true };
}

export interface AuthedRequest extends Request {
  auth?: JwtPayload;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Authentication required.' });
    return;
  }
  const token = header.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ message: 'Session expired or invalid token.' });
    return;
  }
  req.auth = payload;
  next();
}

export function requireRole(...roles: Role[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ message: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ message: `Access restricted to ${roles.join(' or ')} accounts.` });
      return;
    }
    next();
  };
}
