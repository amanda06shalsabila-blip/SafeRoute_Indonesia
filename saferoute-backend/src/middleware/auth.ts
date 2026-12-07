import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

export type UserRole = 'CITIZEN' | 'OFFICER' | 'ADMIN';

export interface AuthPayload {
  user_id: number;
  full_name: string;
  phone_number: string;
  role: UserRole;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthPayload;
}

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SECRET;
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '12h' });
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Autentikasi diperlukan. Silakan login terlebih dahulu.' });
    return;
  }
  try {
    const token = header.slice('Bearer '.length).trim();
    const decoded = jwt.verify(token, getJwtSecret()) as AuthPayload;
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Token sesi tidak valid atau kedaluwarsa.' });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Autentikasi diperlukan.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: `Akses ditolak. Diperlukan peran: ${roles.join(', ')}.` });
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
  const exp = now + 5 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ code: challengeText, nonce, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', getJwtSecret()).update(payload).digest('base64url');
  return { captchaToken: `${payload}.${sig}`, challengeText };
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
    if (Date.now() > parsed.exp || consumedCaptchaNonces.has(parsed.nonce)) return false;
    if (userInput.replace(/\s+/g, '').trim().toUpperCase() !== parsed.code) return false;
    consumedCaptchaNonces.set(parsed.nonce, parsed.exp);
    return true;
  } catch {
    return false;
  }
}
