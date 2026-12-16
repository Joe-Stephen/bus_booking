import { describe, expect, it } from 'vitest';
import {
  generateOtpCode,
  hashOtp,
  hashPassword,
  parseCookies,
  serializeHttpOnlyCookie,
  signAccessToken,
  verifyAccessToken,
  verifyOtpHash,
  verifyPassword,
} from './crypto.js';

const SECRET = 'test-secret-key-at-least-32-characters-long';

describe('crypto helpers', () => {
  it('hashes and verifies passwords with scrypt', async () => {
    const hash = await hashPassword('CorrectHorseBattery99');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(hash).not.toContain('CorrectHorseBattery99');
    expect(await verifyPassword('CorrectHorseBattery99', hash)).toBe(true);
    expect(await verifyPassword('WrongPassword', hash)).toBe(false);
  });

  it('generates 6-digit OTPs and verifies HMAC hashes', () => {
    const code = generateOtpCode();
    expect(code).toMatch(/^\d{6}$/);
    const hashed = hashOtp(code, SECRET);
    expect(hashed).not.toContain(code);
    expect(verifyOtpHash(code, hashed, SECRET)).toBe(true);
    expect(verifyOtpHash('000000', hashed, SECRET)).toBe(code === '000000');
  });

  it('signs and verifies HS256 JWTs and rejects expired or tampered tokens', () => {
    const token = signAccessToken(
      { sub: 'user-1', role: 'operator_admin', operatorId: 'op-1' },
      SECRET,
      900,
      1000,
    );

    const claims = verifyAccessToken(token, SECRET, 1500);
    expect(claims).toMatchObject({ sub: 'user-1', role: 'operator_admin', operatorId: 'op-1' });
    expect(verifyAccessToken(token, SECRET, 1900)).toBeNull();
    expect(verifyAccessToken(`${token}tamper`, SECRET, 1500)).toBeNull();
  });

  it('serializes and parses httpOnly cookies', () => {
    const cookie = serializeHttpOnlyCookie('bb_refresh_token', 'abc123', {
      maxAgeSeconds: 3600,
      secure: true,
    });
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');

    const parsed = parseCookies('foo=bar; bb_refresh_token=abc123');
    expect(parsed['bb_refresh_token']).toBe('abc123');
  });
});
