import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { AppError } from './errors.js';

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
}

export interface RazorpayPaymentEntity {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: string;
  method: string | null;
  fee: number | null;
  tax: number | null;
  captured: boolean;
}

export interface RazorpayRefundEntity {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  status: string;
  receipt?: string | null;
}

export interface RazorpayClient {
  createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
    notes?: Record<string, string>;
  }): Promise<RazorpayOrder>;
  fetchPayment(paymentId: string): Promise<RazorpayPaymentEntity>;
  fetchOrderPayments(orderId: string): Promise<RazorpayPaymentEntity[]>;
  createRefund(
    paymentId: string,
    input: { amountPaise?: number; receipt?: string; notes?: Record<string, string> },
  ): Promise<RazorpayRefundEntity>;
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  webhookSecret: string,
): boolean {
  if (!signatureHeader || !webhookSecret) {
    return false;
  }
  const expectedHex = createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const actualBuf = Buffer.from(signatureHeader.trim(), 'utf8');
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, actualBuf);
}

export class HttpRazorpayClient implements RazorpayClient {
  private readonly keyId: string;
  private readonly keySecret: string;
  private readonly logger: FastifyBaseLogger;
  private readonly fetchImpl: typeof fetch;

  constructor(
    config: { keyId: string; keySecret: string },
    logger: FastifyBaseLogger,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.keyId = config.keyId;
    this.keySecret = config.keySecret;
    this.logger = logger;
    this.fetchImpl = fetchImpl;
  }

  private assertConfigured(): string {
    if (!this.keyId || !this.keySecret) {
      throw new AppError(
        502,
        'PAYMENT_PROVIDER_ERROR',
        'Razorpay test credentials are not configured',
      );
    }
    return Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64');
  }

  async createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
    notes?: Record<string, string>;
  }): Promise<RazorpayOrder> {
    const auth = this.assertConfigured();
    const response = await this.fetchImpl('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: input.amountPaise,
        currency: input.currency,
        receipt: input.receipt,
        notes: input.notes ?? {},
      }),
    });

    if (!response.ok) {
      this.logger.error(
        { provider: 'razorpay', op: 'createOrder', status: response.status },
        'Razorpay order creation failed',
      );
      throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Failed to create payment order');
    }

    return (await response.json()) as RazorpayOrder;
  }

  async fetchPayment(paymentId: string): Promise<RazorpayPaymentEntity> {
    const auth = this.assertConfigured();
    const response = await this.fetchImpl(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Basic ${auth}` },
      },
    );

    if (!response.ok) {
      this.logger.error(
        { provider: 'razorpay', op: 'fetchPayment', status: response.status },
        'Razorpay payment fetch failed',
      );
      throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Failed to fetch payment details');
    }

    return (await response.json()) as RazorpayPaymentEntity;
  }

  async fetchOrderPayments(orderId: string): Promise<RazorpayPaymentEntity[]> {
    const auth = this.assertConfigured();
    const response = await this.fetchImpl(
      `https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}/payments`,
      {
        method: 'GET',
        headers: { Authorization: `Basic ${auth}` },
      },
    );

    if (!response.ok) {
      this.logger.error(
        { provider: 'razorpay', op: 'fetchOrderPayments', status: response.status },
        'Razorpay order payments fetch failed',
      );
      throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Failed to fetch order payments');
    }

    const body = (await response.json()) as { items?: RazorpayPaymentEntity[] };
    return body.items ?? [];
  }

  async createRefund(
    paymentId: string,
    input: { amountPaise?: number; receipt?: string; notes?: Record<string, string> },
  ): Promise<RazorpayRefundEntity> {
    const auth = this.assertConfigured();
    const response = await this.fetchImpl(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...(input.amountPaise !== undefined ? { amount: input.amountPaise } : {}),
          ...(input.receipt ? { receipt: input.receipt } : {}),
          ...(input.notes ? { notes: input.notes } : {}),
        }),
      },
    );

    if (!response.ok) {
      this.logger.error(
        { provider: 'razorpay', op: 'createRefund', status: response.status },
        'Razorpay refund request failed',
      );
      throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Failed to initiate refund');
    }

    return (await response.json()) as RazorpayRefundEntity;
  }
}
