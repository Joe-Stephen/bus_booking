import { describe, expect, it } from 'vitest';
import { maskEmail, maskPhone, maskToken } from './pii.js';

describe('PII masking helpers', () => {
  it('masks Indian E.164 and local phone numbers keeping only last 4 digits', () => {
    expect(maskPhone('+919876543210')).toBe('+91******3210');
    expect(maskPhone('9876543210')).toBe('******3210');
    expect(maskPhone('1234')).toBe('****');
  });

  it('masks emails and tokens without exposing raw values', () => {
    expect(maskEmail('operator@example.com')).toBe('o***@example.com');
    expect(maskEmail('invalid')).toBe('***');
    expect(maskToken('tok_1234567890abcdef')).toBe('tok_****cdef');
    expect(maskToken('short')).toBe('****');
  });
});
