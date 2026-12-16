import { describe, expect, it } from 'vitest';
import { formatUtcAsIstDisplay, renderNotificationTemplate } from './templates.js';

describe('Notification templates & locale fallback', () => {
  it('formats INR paise and IST timestamps in booking_confirmed', () => {
    const dep = formatUtcAsIstDisplay(new Date('2026-12-20T09:00:00.000Z')); // 14:30 IST
    const msg = renderNotificationTemplate('booking_confirmed', 'en', {
      ticketCode: 'TKT-1234',
      routeName: 'Kochi - Thrissur',
      departsAtIst: dep,
      seatsCount: 2,
      amountPaise: 30000,
      ticketPath: '/t/tok123',
    });

    expect(msg.title).toContain('TKT-1234');
    expect(msg.body).toContain('Kochi - Thrissur');
    expect(msg.body).toContain('300');
    expect(msg.smsBody).toContain('/t/tok123');
    expect(dep).toMatch(/2:30/i);
  });

  it('falls back cleanly from ml/hi to en templates until translations are added', () => {
    const mlMsg = renderNotificationTemplate('trip_reminder', 'ml', {
      ticketCode: 'TKT-9999',
      routeName: 'Calicut Express',
      boardingStopName: 'Edappally',
      departsAtIst: '20 Dec, 2:30 PM',
    });
    expect(mlMsg.title).toContain('TKT-9999');
    expect(mlMsg.body).toContain('Edappally');
  });
});
