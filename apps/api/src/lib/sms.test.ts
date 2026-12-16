import type { FastifyBaseLogger } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { DevConsoleSmsProvider, TwilioSmsProvider } from './sms.js';

function createMockLogger() {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    trace: vi.fn(),
    silent: vi.fn(),
    child: vi.fn(),
    level: 'info',
  } as unknown as FastifyBaseLogger;
}

describe('SMS providers', () => {
  it('DevConsoleSmsProvider masks phone and only prints OTP in development', async () => {
    const devLogger = createMockLogger();
    const devSms = new DevConsoleSmsProvider(devLogger, 'development');
    await devSms.sendOtp('+919876543210', '654321', 5);
    expect(devLogger.info).toHaveBeenCalledWith(
      expect.objectContaining({ phone: '+91******3210', otp: '654321' }),
      expect.any(String),
    );

    const testLogger = createMockLogger();
    const testSms = new DevConsoleSmsProvider(testLogger, 'test');
    await testSms.sendOtp('+919876543210', '654321', 5);
    const callArg = (testLogger.info as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(callArg['phone']).toBe('+91******3210');
    expect(callArg['otp']).toBeUndefined();
  });

  it('TwilioSmsProvider validates config and dispatches via Twilio REST API', async () => {
    const logger = createMockLogger();
    expect(
      () => new TwilioSmsProvider({ accountSid: '', authToken: 'x', fromNumber: '+1' }, logger),
    ).toThrow();

    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 201,
      json: async () => ({ sid: 'SM123456' }),
    })) as unknown as typeof fetch;

    const twilio = new TwilioSmsProvider(
      { accountSid: 'AC123', authToken: 'secret', fromNumber: '+15005550006' },
      logger,
      mockFetch,
    );
    const res = await twilio.sendOtp('+919876543210', '112233', 5);
    expect(res).toEqual({ provider: 'twilio', messageId: 'SM123456' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ phone: '+91******3210', messageId: 'SM123456' }),
      expect.any(String),
    );
  });
});
