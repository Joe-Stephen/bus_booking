import { describe, expect, it } from 'vitest';
import {
  generateOpaqueToken,
  generateSignedQrToken,
  hashOpaqueToken,
  verifySignedQrToken,
} from './crypto.js';

describe('Signed QR token & opaque ticket token crypto helpers', () => {
  const secret = 'test-secret-key-at-least-32-characters-long';

  it('generates and verifies HMAC-signed QR tokens', () => {
    const token = generateSignedQrToken(secret);
    expect(token).toContain('.');
    expect(verifySignedQrToken(token, secret)).toBe(true);
  });

  it('rejects tampered, malformed, or wrong-secret QR tokens', () => {
    const token = generateSignedQrToken(secret);
    expect(verifySignedQrToken(`${token}x`, secret)).toBe(false);
    expect(verifySignedQrToken(token.replace('.', ''), secret)).toBe(false);
    expect(verifySignedQrToken('short.sig', secret)).toBe(false);
    expect(verifySignedQrToken(token, 'wrong-secret-key-at-least-32-characters')).toBe(false);
  });

  it('produces high-entropy opaque ticket tokens and deterministic SHA-256 hashes', () => {
    const a = generateOpaqueToken();
    const b = generateOpaqueToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(hashOpaqueToken(a)).toHaveLength(64);
    expect(hashOpaqueToken(a)).toBe(hashOpaqueToken(a));
    expect(hashOpaqueToken(a)).not.toBe(hashOpaqueToken(b));
  });
});
