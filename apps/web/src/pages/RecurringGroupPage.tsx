import { ArrowLeft, Calendar, CheckCircle2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../api';
import { PushPermissionPrompt } from '../components/PushPermissionPrompt';
import { formatDateShort, formatInrIndian, formatTime12h, plainBookingStatus, t } from '../i18n';
import {
  Banner,
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  ListItem,
  Skeleton,
  StatusChip,
  Toast,
} from '../ui';

interface RecurringGroupDetail {
  group: {
    id: string;
    kind: string;
    totalPaise: number;
    status: string;
    operatorName: string;
    routeName: string;
    boardingStopName: string;
    alightingStopName: string;
    razorpayOrderId: string | null;
    razorpayPaymentId: string | null;
    paymentStatus: string | null;
    razorpayKeyId: string;
    createdAt: string;
  };
  bookings: Array<{
    id: string;
    tripId: string;
    serviceDate: string;
    departsAt: string;
    seatsCount: number;
    amountPaise: number;
    status: string;
    ticketCode: string;
    ticketToken: string;
    refund: { amountPaise: number; percentApplied: number; status: string } | null;
  }>;
}

interface RefundPreviewItem {
  percentApplied: number;
  refundPaise: number;
  canCancel: boolean;
}

export function RecurringGroupPage({
  groupId,
  onNavigate,
}: {
  groupId: string;
  onNavigate: (path: string) => void;
}) {
  const [detail, setDetail] = useState<RecurringGroupDetail | null>(null);
  const [previews, setPreviews] = useState<Record<string, RefundPreviewItem>>({});
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadGroup = useCallback(async () => {
    const res = await apiRequest<RecurringGroupDetail>(`/booking-groups/${groupId}`);
    setDetail(res);
    const confirmed = res.bookings.filter((b) => b.status === 'confirmed');
    const previewEntries = await Promise.all(
      confirmed.map(async (b) => {
        const p = await apiRequest<RefundPreviewItem>(`/bookings/${b.id}/refund-preview`);
        return [b.id, p] as const;
      }),
    );
    setPreviews(Object.fromEntries(previewEntries));
  }, [groupId]);

  useEffect(() => {
    void loadGroup().catch((err: Error) => setError(err.message));
  }, [loadGroup]);

  async function syncPayment() {
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/booking-groups/${groupId}/sync-payment`, { method: 'POST' });
      await loadGroup();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh payment status');
    } finally {
      setBusy(false);
    }
  }

  async function cancelSingleDate(bookingId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ refund: { amountPaise: number; status: string } | null }>(
        `/bookings/${bookingId}/cancel`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': `cancel-rec-${bookingId}` },
          body: JSON.stringify({ reason: 'customer_cancelled_date' }),
        },
      );
      setConfirmCancelId(null);
      setNotice(
        res.refund
          ? `Date cancelled. Refund of ${formatInrIndian(res.refund.amountPaise)} (${res.refund.status}).`
          : 'Date booking cancelled.',
      );
      await loadGroup();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancellation failed');
    } finally {
      setBusy(false);
    }
  }

  if (!detail) {
    return error ? (
      <ErrorState
        message={error}
        onRetry={() => {
          setError(null);
          void loadGroup().catch((err: Error) => setError(err.message));
        }}
      />
    ) : (
      <>
        <Skeleton variant="card" />
        <Skeleton variant="card" />
      </>
    );
  }

  const { group, bookings } = detail;
  const confirmTarget = bookings.find((b) => b.id === confirmCancelId) ?? null;
  const confirmPreview = confirmCancelId ? previews[confirmCancelId] : null;

  return (
    <section>
      <Toast message={notice} onClose={() => setNotice(null)} />
      {error && <Banner tone="danger">{error}</Banner>}

      <Card>
        <Button variant="secondary" onClick={() => onNavigate('/my-bookings')}>
          <ArrowLeft size={18} aria-hidden="true" />
          <span>{t('nav.myTickets')}</span>
        </Button>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 'var(--space-2)',
            flexWrap: 'wrap',
            marginTop: 'var(--space-3)',
          }}
        >
          <h2 style={{ margin: 0 }}>
            {group.kind === 'recurring' ? 'Multi-Date Commute Pass' : 'Booking Summary'}
          </h2>
          <StatusChip status={group.status} label={plainBookingStatus(group.status)} />
        </div>

        <ListItem
          title={`${group.boardingStopName} → ${group.alightingStopName}`}
          subtitle={`${group.operatorName} · ${group.routeName}`}
          trailing={<strong>{formatInrIndian(group.totalPaise)}</strong>}
        />

        {group.status === 'pending_payment' && (
          <div style={{ marginTop: 'var(--space-3)' }}>
            <Banner tone="warning" title={t('booking.paymentPendingNotice')}>
              {t('booking.upiPrompt')}
            </Banner>
            <Button variant="secondary" loading={busy} onClick={() => void syncPayment()}>
              <RefreshCw size={16} aria-hidden="true" />
              <span>{t('booking.syncPayment')}</span>
            </Button>
          </div>
        )}

        {(group.status === 'confirmed' || group.status === 'partially_cancelled') && (
          <div style={{ marginTop: 'var(--space-3)' }}>
            <PushPermissionPrompt />
          </div>
        )}
      </Card>

      <Card>
        <h3 style={{ marginTop: 0 }}>Travel Dates ({bookings.length})</h3>
        {bookings.map((b) => {
          const preview = previews[b.id];
          return (
            <Card key={b.id} subtle>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  flexWrap: 'wrap',
                  gap: 'var(--space-3)',
                }}
              >
                <div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 'var(--space-2)',
                      flexWrap: 'wrap',
                      marginBottom: 'var(--space-1)',
                    }}
                  >
                    <Calendar size={16} aria-hidden="true" />
                    <strong>{formatDateShort(b.serviceDate)}</strong>
                    <span className="ui-muted">{formatTime12h(b.departsAt)}</span>
                    <StatusChip status={b.status} label={plainBookingStatus(b.status)} />
                  </div>
                  <div className="ui-muted">
                    {b.seatsCount} seat(s) · Code <strong>{b.ticketCode}</strong> ·{' '}
                    {formatInrIndian(b.amountPaise)}
                  </div>
                  {b.refund && (
                    <div className="ui-muted" style={{ marginTop: 'var(--space-1)' }}>
                      <CheckCircle2
                        size={14}
                        aria-hidden="true"
                        style={{ verticalAlign: 'middle' }}
                      />{' '}
                      Refund {formatInrIndian(b.refund.amountPaise)} ({b.refund.percentApplied}% ·{' '}
                      {b.refund.status})
                    </div>
                  )}
                </div>

                <div className="ui-row-actions">
                  {b.status === 'confirmed' && (
                    <>
                      <a href={`/t/${b.ticketToken}`} className="ui-btn ui-btn--secondary">
                        Open ticket QR
                      </a>
                      {preview?.canCancel && (
                        <Button
                          variant="danger"
                          disabled={busy}
                          onClick={() => setConfirmCancelId(b.id)}
                        >
                          Cancel ({formatInrIndian(preview.refundPaise)} back)
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
      </Card>

      {confirmTarget && confirmPreview && (
        <ConfirmDialog
          open={Boolean(confirmCancelId)}
          title={`Cancel ${formatDateShort(confirmTarget.serviceDate)}?`}
          description={t('ticket.cancelConfirmBody', {
            seats: confirmTarget.seatsCount,
            amount: formatInrIndian(confirmPreview.refundPaise),
            percent: confirmPreview.percentApplied,
          })}
          confirmLabel={t('ticket.cancelConfirmCta')}
          danger
          busy={busy}
          onCancel={() => setConfirmCancelId(null)}
          onConfirm={() => void cancelSingleDate(confirmTarget.id)}
        />
      )}
    </section>
  );
}
