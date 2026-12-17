import { Writable } from 'node:stream';
import { renderToPipeableStream } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';

function renderAppHtml(initialPath?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const writable = new Writable({
      write(chunk, _enc, callback) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        callback();
      },
    });
    writable.on('finish', () => resolve(Buffer.concat(chunks).toString('utf8')));
    writable.on('error', reject);

    const { pipe } = renderToPipeableStream(<App initialPath={initialPath} />, {
      onAllReady() {
        pipe(writable);
      },
      onError(err) {
        reject(err);
      },
    });
  });
}

describe('Web PWA shell', () => {
  it('renders public trip search and timezone', async () => {
    const html = await renderAppHtml();
    expect(html).toContain('BusBook');
    expect(html).toContain('Asia/Kolkata');
    expect(html).toContain('Where are you travelling?');
    expect(html).toContain('Find Buses');
  });

  it('renders dev ui preview showcase when visiting /ui-preview', async () => {
    const html = await renderAppHtml('/ui-preview');
    expect(html).toContain('UI Component &amp; Motion Gallery');
    expect(html).toContain('Direction 1: Chalo Livery');
  });

  it('renders operator portal login when visiting /operator', async () => {
    const html = await renderAppHtml('/operator');
    expect(html).toContain('Operator Admin Login');
  });

  it('renders my-bookings OTP login when visiting /my-bookings', async () => {
    const html = await renderAppHtml('/my-bookings');
    expect(html).toContain('My Tickets');
    expect(html).toContain('Send OTP');
  });

  it('renders instant QR booking view when visiting /q/:qrToken', async () => {
    const html = await renderAppHtml('/q/qr_test_token_123');
    expect(html).toContain('ui-skeleton');
  });

  it('renders standalone ticket view when visiting /t/:ticketToken', async () => {
    const html = await renderAppHtml('/t/ticket_test_token_123');
    expect(html).toContain('ui-skeleton');
  });

  it('renders recurring group view when visiting /booking-groups/:id', async () => {
    const html = await renderAppHtml('/booking-groups/group-uuid-1');
    expect(html).toContain('ui-skeleton');
  });

  it('renders driver login portal when visiting /driver and loading tracking view at /track/:id', async () => {
    const driverHtml = await renderAppHtml('/driver');
    expect(driverHtml).toContain('Driver Trip Control');
    const trackHtml = await renderAppHtml('/track/trip-uuid-1');
    expect(trackHtml).toContain('ui-skeleton');
  });

  it('renders super admin login portal when visiting /admin', async () => {
    const adminHtml = await renderAppHtml('/admin');
    expect(adminHtml).toContain('Super Admin Portal Login');
  });

  it('renders legal placeholder pages with explicit TODO(human) notices', async () => {
    const termsHtml = await renderAppHtml('/terms');
    const privacyHtml = await renderAppHtml('/privacy');
    const refundHtml = await renderAppHtml('/refund-policy');
    expect(termsHtml).toContain('Terms of Service');
    expect(termsHtml).toContain('TODO(human)');
    expect(privacyHtml).toContain('Privacy Policy');
    expect(privacyHtml).toContain('TODO(human)');
    expect(refundHtml).toContain('Refund Policy');
    expect(refundHtml).toContain('TODO(human)');
  });
});
