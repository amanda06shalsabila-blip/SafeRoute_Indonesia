import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { UserRole } from '../types.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SECRET;
}

export interface AuthPayload {
  user_id: number;
  full_name: string;
  phone_number: string;
  role: UserRole;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthPayload;
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '12h' });
}

export function verifyToken(token: string): AuthPayload | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (
      typeof decoded === 'object' &&
      decoded !== null &&
      typeof decoded.user_id === 'number' &&
      typeof decoded.role === 'string'
    ) {
      return decoded as AuthPayload;
    }
    return null;
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Autentikasi diperlukan. Silakan login terlebih dahulu.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sesi login tidak valid atau telah kedaluwarsa.' });
    return;
  }
  req.user = payload;
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Autentikasi diperlukan.' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: `Akses ditolak. Fitur ini hanya tersedia untuk peran: ${allowedRoles.join(', ')}.`,
      });
      return;
    }
    next();
  };
}

const CAPTCHA_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const consumedCaptchaNonces = new Map<string, number>();

export function createCaptchaChallenge(): { captchaToken: string; challengeText: string } {
  const now = Date.now();
  for (const [nonce, exp] of consumedCaptchaNonces.entries()) {
    if (exp < now) consumedCaptchaNonces.delete(nonce);
  }

  let challengeText = '';
  for (let i = 0; i < 5; i++) {
    challengeText += CAPTCHA_ALPHABET[crypto.randomInt(0, CAPTCHA_ALPHABET.length)];
  }
  const nonce = crypto.randomBytes(8).toString('hex');
  const exp = now + 5 * 60 * 1000; // 5 minutes
  const payload = Buffer.from(JSON.stringify({ code: challengeText, nonce, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', getJwtSecret()).update(payload).digest('base64url');
  return {
    captchaToken: `${payload}.${sig}`,
    challengeText,
  };
}

export function verifyCaptchaChallenge(captchaToken: string, userInput: string): boolean {
  if (typeof captchaToken !== 'string' || typeof userInput !== 'string') return false;
  const parts = captchaToken.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  const expectedSig = crypto.createHmac('sha256', getJwtSecret()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      code?: string;
      nonce?: string;
      exp?: number;
    };
    if (!parsed.code || !parsed.nonce || !parsed.exp) return false;
    if (Date.now() > parsed.exp) return false;
    if (consumedCaptchaNonces.has(parsed.nonce)) return false;

    const cleanInput = userInput.replace(/\s+/g, '').trim().toUpperCase();
    if (cleanInput !== parsed.code) return false;

    consumedCaptchaNonces.set(parsed.nonce, parsed.exp);
    return true;
  } catch {
    return false;
  }
}
