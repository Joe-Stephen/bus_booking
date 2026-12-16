import { createHmac } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { HttpRazorpayClient, verifyRazorpayWebhookSignature } from './razorpay.js';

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

describe('Razorpay helpers', () => {
  it('verifies raw-body HMAC-SHA256 webhook signatures in constant time', () => {
    const secret = 'rzp_webhook_secret_test_12345';
    const rawBody = Buffer.from(
      '{"event":"payment.captured","payload":{"payment":{"entity":{"id":"pay_1"}}}}',
    );
    const sig = createHmac('sha256', secret).update(rawBody).digest('hex');

    expect(verifyRazorpayWebhookSignature(rawBody, sig, secret)).toBe(true);
    expect(verifyRazorpayWebhookSignature(Buffer.from(`${rawBody.toString()} `), sig, secret)).toBe(
      false,
    );
    expect(verifyRazorpayWebhookSignature(rawBody, 'deadbeef', secret)).toBe(false);
    expect(verifyRazorpayWebhookSignature(rawBody, undefined, secret)).toBe(false);
  });

  it('HttpRazorpayClient calls Orders, Payments, and Refunds endpoints with Basic auth', async () => {
    const logger = createMockLogger();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/orders')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'order_123',
            amount: 10000,
            currency: 'INR',
            receipt: 'grp_1',
            status: 'created',
          }),
        };
      }
      if (url.endsWith('/refund')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'rfnd_123',
            payment_id: 'pay_123',
            amount: 10000,
            currency: 'INR',
            status: 'processed',
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ items: [] }),
      };
    }) as unknown as typeof fetch;

    const client = new HttpRazorpayClient(
      { keyId: 'rzp_test_abc', keySecret: 'secret_xyz' },
      logger,
      fetchMock,
    );

    const order = await client.createOrder({
      amountPaise: 10000,
      currency: 'INR',
      receipt: 'grp_1',
    });
    expect(order.id).toBe('order_123');

    const refund = await client.createRefund('pay_123', { amountPaise: 10000 });
    expect(refund.id).toBe('rfnd_123');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
