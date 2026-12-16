import {
  createHmac,
  createHash,
  randomBytes,
  randomInt,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import type { UserRole } from '@bus-booking/shared';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      SCRYPT_KEYLEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }
  const saltHex = parts[4];
  const hashHex = parts[5];
  if (!saltHex || !hashHex) {
    return false;
  }
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scryptAsync(password, salt);
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

export function generateOtpCode(): string {
  return String(randomInt(100_000, 1_000_000));
}

export function hashOtp(otp: string, secret: string, saltHex?: string): string {
  const salt = saltHex ?? randomBytes(16).toString('hex');
  const digest = createHmac('sha256', secret).update(`${salt}:${otp}`).digest('hex');
  return `${salt}:${digest}`;
}

export function verifyOtpHash(otp: string, storedHash: string, secret: string): boolean {
  const sep = storedHash.indexOf(':');
  if (sep <= 0) {
    return false;
  }
  const salt = storedHash.slice(0, sep);
  const expectedHex = storedHash.slice(sep + 1);
  const actualDigest = createHmac('sha256', secret).update(`${salt}:${otp}`).digest();
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualDigest.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualDigest, expectedBuf);
}

export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateSignedQrToken(secret: string): string {
  const payload = randomBytes(24).toString('base64url');
  const sig = createHmac('sha256', secret).update(`qr:${payload}`).digest('base64url').slice(0, 22);
  return `${payload}.${sig}`;
}

export function verifySignedQrToken(token: string, secret: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig || payload.length < 20) return false;
  const expectedSig = createHmac('sha256', secret)
    .update(`qr:${payload}`)
    .digest('base64url')
    .slice(0, 22);
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
  operatorId: string | null;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export function signAccessToken(
  payload: { sub: string; role: UserRole; operatorId: string | null },
  secret: string,
  ttlSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims: AccessTokenClaims = {
    sub: payload.sub,
    role: payload.role,
    operatorId: payload.operatorId,
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
  };
  const body = base64UrlEncode(JSON.stringify(claims));
  const signingInput = `${header}.${body}`;
  const sig = createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${sig}`;
}

export function verifyAccessToken(
  token: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): AccessTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [header, body, sig] = parts;
  if (!header || !body || !sig) {
    return null;
  }

  const signingInput = `${header}.${body}`;
  const expectedSig = createHmac('sha256', secret).update(signingInput).digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  try {
    const parsedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as {
      alg?: unknown;
      typ?: unknown;
    };
    if (parsedHeader.alg !== 'HS256' || parsedHeader.typ !== 'JWT') {
      return null;
    }
    const claims = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8'),
    ) as Partial<AccessTokenClaims>;
    if (
      typeof claims.sub !== 'string' ||
      typeof claims.role !== 'string' ||
      (claims.operatorId !== null && typeof claims.operatorId !== 'string') ||
      typeof claims.iat !== 'number' ||
      typeof claims.exp !== 'number'
    ) {
      return null;
    }
    if (claims.exp <= nowSeconds) {
      return null;
    }
    return claims as AccessTokenClaims;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }
  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) {
      continue;
    }
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (name) {
      cookies[name] = decodeURIComponent(val);
    }
  }
  return cookies;
}

export function serializeHttpOnlyCookie(
  name: string,
  value: string,
  options: {
    maxAgeSeconds: number;
    secure: boolean;
    path?: string;
    sameSite?: 'Lax' | 'Strict';
  },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path ?? '/auth'}`,
    `Max-Age=${options.maxAgeSeconds}`,
    'HttpOnly',
    `SameSite=${options.sameSite ?? 'Lax'}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}
