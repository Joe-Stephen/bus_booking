import { describe, expect, it } from 'vitest';
import {
  formatDateShort,
  formatInrIndian,
  formatTime12h,
  plainBookingStatus,
  plainTripStatus,
  t,
} from '../i18n';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Design System Tokens WCAG AA Contrast & i18n Formatting', () => {
  it('meets WCAG AA (>= 4.5:1) contrast on all text/background token pairs', () => {
    const pairs: Array<[string, string, string]> = [
      ['primary-contrast on primary', '#FFFFFF', '#0B5CAD'],
      ['text on surface', '#0F172A', '#FFFFFF'],
      ['text on surface-alt', '#0F172A', '#F8FAFC'],
      ['text-muted on surface', '#475569', '#FFFFFF'],
      ['text-muted on surface-alt', '#475569', '#F8FAFC'],
      ['success on success-bg', '#15803D', '#F0FDF4'],
      ['warning on warning-bg', '#B45309', '#FFFBEB'],
      ['danger on danger-bg', '#B91C1C', '#FEF2F2'],
      ['info on info-bg', '#0369A1', '#F0F9FF'],
    ];
    for (const [label, fg, bg] of pairs) {
      expect(contrastRatio(fg, bg), `${label} failed AA 4.5:1`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('formats Indian currency, 12-hour IST times, short dates, and plain statuses', () => {
    expect(formatInrIndian(12500000)).toBe('₹1,25,000');
    expect(formatInrIndian(18000)).toBe('₹180');
    expect(formatInrIndian(18050)).toBe('₹180.50');
    expect(formatTime12h('2026-12-18T01:00:00.000Z')).toBe('6:30 AM');
    expect(formatDateShort('2026-12-18')).toContain('18 Dec');
    expect(plainBookingStatus('pending_payment')).toBe('Payment pending');
    expect(plainTripStatus('in_progress')).toBe('In transit');
    expect(t('search.seatsLeft', { count: 3 })).toBe('3 seats left');
  });
});
