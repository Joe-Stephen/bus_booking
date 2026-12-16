import type { FastifyBaseLogger } from 'fastify';
import { maskPhone } from './pii.js';

export interface SmsSendResult {
  provider: 'console' | 'twilio';
  messageId: string;
}

export interface SmsProvider {
  sendOtp(phone: string, code: string, ttlMinutes: number): Promise<SmsSendResult>;
  sendTransactional(phone: string, body: string): Promise<SmsSendResult>;
}

export class DevConsoleSmsProvider implements SmsProvider {
  private readonly logger: FastifyBaseLogger;
  private readonly isDevelopment: boolean;

  constructor(logger: FastifyBaseLogger, nodeEnv: string) {
    this.logger = logger;
    this.isDevelopment = nodeEnv === 'development';
  }

  async sendOtp(phone: string, code: string, ttlMinutes: number): Promise<SmsSendResult> {
    const maskedPhone = maskPhone(phone);
    if (this.isDevelopment) {
      this.logger.info(
        { channel: 'sms', provider: 'console', phone: maskedPhone, otp: code, ttlMinutes },
        'Dev console OTP dispatched',
      );
    } else {
      this.logger.info(
        { channel: 'sms', provider: 'console', phone: maskedPhone, ttlMinutes },
        'Console SMS OTP dispatched (code redacted outside development)',
      );
    }
    return { provider: 'console', messageId: `dev-${Date.now()}` };
  }

  async sendTransactional(phone: string, _body: string): Promise<SmsSendResult> {
    this.logger.info(
      { channel: 'sms', provider: 'console', phone: maskPhone(phone) },
      'Console transactional SMS dispatched',
    );
    return { provider: 'console', messageId: `dev-${Date.now()}` };
  }
}

export interface TwilioConfig {
  accountSid: string;
  authToken: string;
  fromNumber: string;
}

export class TwilioSmsProvider implements SmsProvider {
  private readonly config: TwilioConfig;
  private readonly logger: FastifyBaseLogger;
  private readonly fetchImpl: typeof fetch;

  constructor(config: TwilioConfig, logger: FastifyBaseLogger, fetchImpl: typeof fetch = fetch) {
    if (!config.accountSid || !config.authToken || !config.fromNumber) {
      throw new Error('TwilioSmsProvider requires accountSid, authToken, and fromNumber');
    }
    this.config = config;
    this.logger = logger;
    this.fetchImpl = fetchImpl;
  }

  async sendOtp(phone: string, code: string, ttlMinutes: number): Promise<SmsSendResult> {
    const body = `Your Bus Booking verification code is ${code}. Valid for ${ttlMinutes} minutes.`;
    return this.sendMessage(phone, body, 'otp');
  }

  async sendTransactional(phone: string, body: string): Promise<SmsSendResult> {
    return this.sendMessage(phone, body, 'transactional');
  }

  private async sendMessage(
    phone: string,
    body: string,
    kind: 'otp' | 'transactional',
  ): Promise<SmsSendResult> {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.config.accountSid)}/Messages.json`;
    const auth = Buffer.from(`${this.config.accountSid}:${this.config.authToken}`).toString(
      'base64',
    );
    const params = new URLSearchParams({
      To: phone,
      From: this.config.fromNumber,
      Body: body,
    });

    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    if (!response.ok) {
      this.logger.error(
        {
          channel: 'sms',
          provider: 'twilio',
          kind,
          phone: maskPhone(phone),
          status: response.status,
        },
        'Twilio SMS delivery failed',
      );
      throw new Error(`Twilio SMS API failed with status ${response.status}`);
    }

    const payload = (await response.json()) as { sid?: string };
    const messageId = payload.sid ?? `twilio-${Date.now()}`;
    this.logger.info(
      { channel: 'sms', provider: 'twilio', kind, phone: maskPhone(phone), messageId },
      'Twilio SMS dispatched',
    );
    return { provider: 'twilio', messageId };
  }
}
