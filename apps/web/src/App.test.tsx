import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('Web PWA shell', () => {
  it('renders public trip search and timezone', () => {
    const html = renderToString(<App />);
    expect(html).toContain('Bus Booking Platform');
    expect(html).toContain('Asia/Kolkata');
    expect(html).toContain('Find a Bus');
  });

  it('renders operator portal login when visiting /operator', () => {
    const html = renderToString(<App initialPath="/operator" />);
    expect(html).toContain('Operator Admin Login');
  });

  it('renders my-bookings OTP login when visiting /my-bookings', () => {
    const html = renderToString(<App initialPath="/my-bookings" />);
    expect(html).toContain('My Tickets');
    expect(html).toContain('Send OTP');
  });

  it('renders instant QR booking view when visiting /q/:qrToken', () => {
    const html = renderToString(<App initialPath="/q/qr_test_token_123" />);
    expect(html).toContain('Loading bus departures');
  });

  it('renders standalone ticket view when visiting /t/:ticketToken', () => {
    const html = renderToString(<App initialPath="/t/ticket_test_token_123" />);
    expect(html).toContain('Loading ticket');
  });

  it('renders recurring group view when visiting /booking-groups/:id', () => {
    const html = renderToString(<App initialPath="/booking-groups/group-uuid-1" />);
    expect(html).toContain('Loading booking group');
  });

  it('renders driver login portal when visiting /driver and loading tracking view at /track/:id', () => {
    const driverHtml = renderToString(<App initialPath="/driver" />);
    expect(driverHtml).toContain('Driver Trip Portal');
    const trackHtml = renderToString(<App initialPath="/track/trip-uuid-1" />);
    expect(trackHtml).toContain('Loading live tracking');
  });

  it('renders super admin login portal when visiting /admin', () => {
    const adminHtml = renderToString(<App initialPath="/admin" />);
    expect(adminHtml).toContain('Super Admin Portal Login');
  });

  it('renders legal placeholder pages with explicit TODO(human) notices', () => {
    const termsHtml = renderToString(<App initialPath="/terms" />);
    const privacyHtml = renderToString(<App initialPath="/privacy" />);
    const refundHtml = renderToString(<App initialPath="/refund-policy" />);
    expect(termsHtml).toContain('Terms of Service');
    expect(termsHtml).toContain('TODO(human)');
    expect(privacyHtml).toContain('Privacy Policy');
    expect(privacyHtml).toContain('TODO(human)');
    expect(refundHtml).toContain('Refund Policy');
    expect(refundHtml).toContain('TODO(human)');
  });
});
