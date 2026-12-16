import type { FastifyBaseLogger } from 'fastify';

export type AlertSeverity = 'warning' | 'critical';

export interface PlatformMetricsSnapshot {
  uptimeSeconds: number;
  httpRequestsTotal: number;
  httpErrors5xxTotal: number;
  rateLimitedTotal: number;
  webhookFailuresTotal: number;
  refundFailuresTotal: number;
  jobFailuresTotal: number;
  integrityIssuesLastCount: number;
  integrityLastCheckedAt: string | null;
  activeSocketConnections: number;
  activeTrackingViewers: number;
}

export class PlatformMetrics {
  private readonly startedAtMs = Date.now();
  public httpRequestsTotal = 0;
  public httpErrors5xxTotal = 0;
  public rateLimitedTotal = 0;
  public webhookFailuresTotal = 0;
  public refundFailuresTotal = 0;
  public jobFailuresTotal = 0;
  public integrityIssuesLastCount = 0;
  public integrityLastCheckedAt: string | null = null;
  public activeSocketConnections = 0;
  public activeTrackingViewers = 0;

  private readonly errorWebhookUrl: string;
  private readonly logger: FastifyBaseLogger;

  constructor(deps: { errorWebhookUrl?: string; logger: FastifyBaseLogger }) {
    this.errorWebhookUrl = deps.errorWebhookUrl?.trim() ?? '';
    this.logger = deps.logger;
  }

  recordRequest(): void {
    this.httpRequestsTotal += 1;
  }

  record5xx(info: { requestId: string; method: string; url: string; message: string }): void {
    this.httpErrors5xxTotal += 1;
    void this.notifyAlert({
      event: 'http.5xx',
      severity: 'critical',
      message: `${info.method} ${info.url} failed: ${info.message}`,
      meta: { requestId: info.requestId },
    });
  }

  recordRateLimited(): void {
    this.rateLimitedTotal += 1;
  }

  recordWebhookFailure(reason: string): void {
    this.webhookFailuresTotal += 1;
    void this.notifyAlert({
      event: 'payment.webhook_failure',
      severity: 'critical',
      message: reason,
    });
  }

  recordRefundFailure(reason: string): void {
    this.refundFailuresTotal += 1;
    void this.notifyAlert({
      event: 'refund.failure',
      severity: 'warning',
      message: reason,
    });
  }

  recordJobFailure(jobName: string, reason: string): void {
    this.jobFailuresTotal += 1;
    void this.notifyAlert({
      event: 'job.failure',
      severity: 'critical',
      message: `Job ${jobName} failed: ${reason}`,
      meta: { jobName },
    });
  }

  recordIntegrityAudit(issueCount: number): void {
    this.integrityIssuesLastCount = issueCount;
    this.integrityLastCheckedAt = new Date().toISOString();
    if (issueCount > 0) {
      void this.notifyAlert({
        event: 'integrity.mismatch',
        severity: 'critical',
        message: `Data integrity audit detected ${issueCount} issue(s)`,
        meta: { issueCount },
      });
    }
  }

  async notifyAlert(payload: {
    event: string;
    severity: AlertSeverity;
    message: string;
    meta?: Record<string, unknown>;
  }): Promise<void> {
    this.logger.error(
      { alertEvent: payload.event, severity: payload.severity, ...(payload.meta ?? {}) },
      payload.message,
    );
    if (!this.errorWebhookUrl) {
      return;
    }
    try {
      await fetch(this.errorWebhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          timestamp: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(3000),
      });
    } catch (err) {
      this.logger.warn({ err, alertEvent: payload.event }, 'Failed to deliver alert webhook');
    }
  }

  snapshot(): PlatformMetricsSnapshot {
    return {
      uptimeSeconds: Math.floor((Date.now() - this.startedAtMs) / 1000),
      httpRequestsTotal: this.httpRequestsTotal,
      httpErrors5xxTotal: this.httpErrors5xxTotal,
      rateLimitedTotal: this.rateLimitedTotal,
      webhookFailuresTotal: this.webhookFailuresTotal,
      refundFailuresTotal: this.refundFailuresTotal,
      jobFailuresTotal: this.jobFailuresTotal,
      integrityIssuesLastCount: this.integrityIssuesLastCount,
      integrityLastCheckedAt: this.integrityLastCheckedAt,
      activeSocketConnections: this.activeSocketConnections,
      activeTrackingViewers: this.activeTrackingViewers,
    };
  }
}
