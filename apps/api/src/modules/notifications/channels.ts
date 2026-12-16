import { createSign } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { maskEmail, maskToken } from '../../lib/pii.js';

export interface PushSendInput {
  token: string;
  platform: 'web' | 'android' | 'ios';
  subscriptionJson: Record<string, unknown> | null;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushSendResult {
  ok: boolean;
  provider: 'console' | 'fcm' | 'webpush';
  providerMessageId?: string;
  invalidToken?: boolean;
  error?: string;
}

export interface PushProvider {
  send(input: PushSendInput): Promise<PushSendResult>;
}

export interface EmailSendInput {
  to: string;
  subject: string;
  text: string;
}

export interface EmailSendResult {
  ok: boolean;
  provider: 'console' | 'webhook';
  providerMessageId?: string;
  error?: string;
}

export interface EmailProvider {
  send(input: EmailSendInput): Promise<EmailSendResult>;
}

export class DevConsolePushProvider implements PushProvider {
  private readonly logger: FastifyBaseLogger;

  constructor(logger: FastifyBaseLogger) {
    this.logger = logger;
  }

  async send(input: PushSendInput): Promise<PushSendResult> {
    this.logger.info(
      {
        channel: 'push',
        provider: 'console',
        platform: input.platform,
        token: maskToken(input.token),
        title: input.title,
      },
      'Console push notification dispatched',
    );
    return { ok: true, provider: 'console', providerMessageId: `console-push-${Date.now()}` };
  }
}

interface FcmServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

function createVapidJwt(
  audience: string,
  subject: string,
  vapidPrivateKeyPemOrBase64: string,
): string | null {
  if (!vapidPrivateKeyPemOrBase64.includes('BEGIN PRIVATE KEY')) {
    // Only sign when standard PKCS8 PEM is provided; raw P-256 scalar keys are handled by callers/web-push gateway
    return null;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ aud: audience, exp: nowSec + 12 * 3600, sub: subject }),
  ).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const signer = createSign('SHA256');
  signer.update(unsigned);
  signer.end();
  const sig = signer.sign({ key: vapidPrivateKeyPemOrBase64, dsaEncoding: 'ieee-p1363' });
  return `${unsigned}.${sig.toString('base64url')}`;
}

export class FcmWebPushProvider implements PushProvider {
  private readonly fcmCreds: FcmServiceAccount | null;
  private readonly vapidPublicKey: string;
  private readonly vapidPrivateKey: string;
  private readonly vapidSubject: string;
  private readonly logger: FastifyBaseLogger;
  private readonly fetchImpl: typeof fetch;
  private cachedAccessToken: { token: string; expiresAtMs: number } | null = null;

  constructor(deps: {
    fcmCredentialsJson: string;
    vapidPublicKey: string;
    vapidPrivateKey: string;
    vapidSubject: string;
    logger: FastifyBaseLogger;
    fetchImpl?: typeof fetch;
  }) {
    this.fcmCreds = deps.fcmCredentialsJson
      ? (JSON.parse(deps.fcmCredentialsJson) as FcmServiceAccount)
      : null;
    this.vapidPublicKey = deps.vapidPublicKey;
    this.vapidPrivateKey = deps.vapidPrivateKey;
    this.vapidSubject = deps.vapidSubject;
    this.logger = deps.logger;
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  private async getFcmAccessToken(creds: FcmServiceAccount): Promise<string> {
    if (this.cachedAccessToken && this.cachedAccessToken.expiresAtMs > Date.now() + 30_000) {
      return this.cachedAccessToken.token;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(
      JSON.stringify({
        iss: creds.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: creds.token_uri ?? 'https://oauth2.googleapis.com/token',
        iat: nowSec,
        exp: nowSec + 3600,
      }),
    ).toString('base64url');
    const unsigned = `${header}.${claim}`;
    const signer = createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const sig = signer.sign(creds.private_key).toString('base64url');
    const assertion = `${unsigned}.${sig}`;

    const res = await this.fetchImpl(creds.token_uri ?? 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });
    if (!res.ok) {
      throw new Error(`FCM OAuth token request failed with HTTP ${res.status}`);
    }
    const body = (await res.json()) as { access_token: string; expires_in?: number };
    this.cachedAccessToken = {
      token: body.access_token,
      expiresAtMs: Date.now() + (body.expires_in ?? 3600) * 1000,
    };
    return body.access_token;
  }

  async send(input: PushSendInput): Promise<PushSendResult> {
    const endpoint =
      input.subscriptionJson && typeof input.subscriptionJson.endpoint === 'string'
        ? input.subscriptionJson.endpoint
        : null;

    if (input.platform === 'web' && endpoint && !this.fcmCreds) {
      const origin = new URL(endpoint).origin;
      const headers: Record<string, string> = {
        TTL: '2419200',
        'content-type': 'application/json',
      };
      const jwt = this.vapidPrivateKey
        ? createVapidJwt(origin, this.vapidSubject, this.vapidPrivateKey)
        : null;
      if (jwt && this.vapidPublicKey) {
        headers.Authorization = `vapid t=${jwt}, k=${this.vapidPublicKey}`;
      }
      const res = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: input.title, body: input.body, data: input.data ?? {} }),
      });
      if (res.status === 404 || res.status === 410) {
        return {
          ok: false,
          provider: 'webpush',
          invalidToken: true,
          error: `Web Push endpoint expired (${res.status})`,
        };
      }
      if (!res.ok) {
        return { ok: false, provider: 'webpush', error: `Web Push HTTP ${res.status}` };
      }
      return { ok: true, provider: 'webpush', providerMessageId: `webpush-${Date.now()}` };
    }

    if (!this.fcmCreds) {
      this.logger.info(
        {
          channel: 'push',
          provider: 'console',
          platform: input.platform,
          token: maskToken(input.token),
          title: input.title,
        },
        'FCM credentials absent; logged push notification in dev mode',
      );
      return { ok: true, provider: 'console', providerMessageId: `console-push-${Date.now()}` };
    }

    const accessToken = await this.getFcmAccessToken(this.fcmCreds);
    const url = `https://fcm.googleapis.com/v1/projects/${this.fcmCreds.project_id}/messages:send`;
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token: input.token,
          notification: { title: input.title, body: input.body },
          data: input.data ?? {},
        },
      }),
    });

    if (res.ok) {
      const json = (await res.json()) as { name?: string };
      return { ok: true, provider: 'fcm', providerMessageId: json.name };
    }

    const errText = await res.text();
    const invalidToken =
      res.status === 404 || errText.includes('UNREGISTERED') || errText.includes('NOT_FOUND');
    return {
      ok: false,
      provider: 'fcm',
      invalidToken,
      error: `FCM error ${res.status}: ${errText.slice(0, 200)}`,
    };
  }
}

export class DevConsoleEmailProvider implements EmailProvider {
  private readonly logger: FastifyBaseLogger;

  constructor(logger: FastifyBaseLogger) {
    this.logger = logger;
  }

  async send(input: EmailSendInput): Promise<EmailSendResult> {
    this.logger.info(
      {
        channel: 'email',
        provider: 'console',
        to: maskEmail(input.to),
        subject: input.subject,
      },
      'Console email dispatched',
    );
    return { ok: true, provider: 'console', providerMessageId: `console-email-${Date.now()}` };
  }
}

export class WebhookEmailProvider implements EmailProvider {
  private readonly webhookUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(webhookUrl: string, fetchImpl: typeof fetch = fetch) {
    this.webhookUrl = webhookUrl;
    this.fetchImpl = fetchImpl;
  }

  async send(input: EmailSendInput): Promise<EmailSendResult> {
    const res = await this.fetchImpl(this.webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      return { ok: false, provider: 'webhook', error: `Email webhook HTTP ${res.status}` };
    }
    return { ok: true, provider: 'webhook', providerMessageId: `webhook-email-${Date.now()}` };
  }
}
