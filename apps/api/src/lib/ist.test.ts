import { describe, expect, it } from 'vitest';
import {
  addDaysToDateString,
  getIstDayOfWeek,
  istDateAndTimeToUtc,
  toIstDateString,
} from './ist.js';

describe('Asia/Kolkata date and time helpers', () => {
  it('converts IST post-midnight and pre-midnight times accurately to UTC', () => {
    const postMidnight = istDateAndTimeToUtc('2026-12-21', '00:15');
    expect(postMidnight.toISOString()).toBe('2026-12-20T18:45:00.000Z');
    expect(toIstDateString(postMidnight)).toBe('2026-12-21');

    const preMidnight = istDateAndTimeToUtc('2026-12-21', '23:45');
    expect(preMidnight.toISOString()).toBe('2026-12-21T18:15:00.000Z');
    expect(toIstDateString(preMidnight)).toBe('2026-12-21');
  });

  it('computes IST day-of-week and adds calendar days safely', () => {
    // 2026-12-21 is a Monday (1)
    expect(getIstDayOfWeek('2026-12-21')).toBe(1);
    expect(addDaysToDateString('2026-12-30', 3)).toBe('2027-01-02');
  });
});
