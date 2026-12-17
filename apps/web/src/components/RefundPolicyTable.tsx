import type { RefundRule } from '@bus-booking/shared';
import { ShieldCheck } from 'lucide-react';
import { t } from '../i18n';
import { Badge, Card, ListItem } from '../ui';

export function RefundPolicyTable({
  policy,
}: {
  policy: { name: string; rules: RefundRule[] } | null | undefined;
}) {
  if (!policy || policy.rules.length === 0) return null;

  const sorted = [...policy.rules].sort((a, b) => b.minHoursBefore - a.minHoursBefore);
  const smallestNonZeroCutoff =
    sorted.filter((r) => r.minHoursBefore > 0).slice(-1)[0]?.minHoursBefore ?? 24;

  return (
    <Card subtle>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-2)',
          marginBottom: 'var(--space-2)',
        }}
      >
        <ShieldCheck size={18} aria-hidden="true" color="var(--color-primary)" />
        <h3 style={{ margin: 0, fontSize: 'var(--text-md)' }}>{t('booking.refundPolicyTitle')}</h3>
      </div>
      {sorted.map((rule) => (
        <ListItem
          key={`${rule.minHoursBefore}-${rule.refundPercent}`}
          title={
            rule.minHoursBefore > 0
              ? t('booking.refundPolicyBeforeCutoff', {
                  hours: rule.minHoursBefore,
                  percent: rule.refundPercent,
                })
              : t('booking.refundPolicyUnderCutoff', {
                  hours: smallestNonZeroCutoff,
                  percent: rule.refundPercent,
                })
          }
          trailing={
            <Badge
              tone={
                rule.refundPercent >= 75 ? 'success' : rule.refundPercent > 0 ? 'warning' : 'danger'
              }
            >
              {rule.refundPercent}% refund
            </Badge>
          }
        />
      ))}
      <div className="ui-muted" style={{ marginTop: 'var(--space-2)' }}>
        {t('booking.refundPolicyDefaultNote')}
      </div>
    </Card>
  );
}
