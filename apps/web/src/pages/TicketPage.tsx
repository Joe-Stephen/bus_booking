import { MapPin, Share2, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../api';
import { PushPermissionPrompt } from '../components/PushPermissionPrompt';
import { formatDateShort, formatInrIndian, formatTime12h, plainBookingStatus, t } from '../i18n';
import { renderQrSvg } from '../lib/qr-svg';
import {
  AnimatedNumber,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  ListItem,
  PaymentWaitingCard,
  PrintedTicketCard,
  Skeleton,
  StatusChip,
  Toast,
} from '../ui';

interface TicketView {
  id: string;
  tripId: string;
  operatorName: string;
  routeName: string;
  busName: string;
  busRegNo: string;
  serviceDate: string;
  departsAt: string;
  boardingStopName: string;
  alightingStopName: string;
  passengerName: string;
  passengerPhoneMasked: string;
  seatsCount: number;
  amountPaise: number;
  status: string;
  ticketCode: string;
  ticketToken: string;
  razorpayOrderId: string | null;
  razorpayKeyId: string;
  refund: { amountPaise: number; percentApplied: number; status: string } | null;
  trackingAvailable: boolean;
}

export function TicketPage({ ticketToken }: { ticketToken: string }) {
  const [ticket, setTicket] = useState<TicketView | null>(null);
  const [refundPreview, setRefundPreview] = useState<{
    percentApplied: number;
    refundPaise: number;
    canCancel: boolean;
  } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadTicket = useCallback(async () => {
    const res = await apiRequest<{ ticket: TicketView }>(`/t/${encodeURIComponent(ticketToken)}`);
    setTicket(res.ticket);
    if (res.ticket.status === 'confirmed') {
      const preview = await apiRequest<{
        percentApplied: number;
        refundPaise: number;
        canCancel: boolean;
      }>(
        `/bookings/${res.ticket.id}/refund-preview?ticketToken=${encodeURIComponent(ticketToken)}`,
      );
      setRefundPreview(preview);
    } else {
      setRefundPreview(null);
    }
  }, [ticketToken]);

  useEffect(() => {
    void loadTicket().catch((err: Error) => setError(err.message));
  }, [loadTicket]);

  async function handleShare() {
    if (typeof window === 'undefined') return;
    const url = window.location.href;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: `${ticket?.operatorName ?? 'BusBook'} Ticket (${ticket?.ticketCode ?? ''})`,
          url,
        });
        return;
      } catch {
        // Fallback to clipboard
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(url);
      setNotice(t('ticket.copiedLink'));
    }
  }

  async function handleConfirmCancel() {
    if (!ticket) return;
    setCancelling(true);
    setError(null);
    try {
      await apiRequest(`/bookings/${ticket.id}/cancel`, {
        method: 'POST',
        headers: {
          'x-ticket-token': ticketToken,
          'Idempotency-Key': `ticket-cancel-${ticket.id}`,
        },
        body: JSON.stringify({ reason: 'guest_ticket_cancelled' }),
      });
      setConfirmCancel(false);
      setNotice('Booking cancelled. Your refund is on the way.');
      await loadTicket();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel right now. Try again.');
    } finally {
      setCancelling(false);
    }
  }

  if (error && !ticket) {
    return (
      <section>
        <ErrorState
          message={error}
          onRetry={() => {
            setError(null);
            void loadTicket().catch((err: Error) => setError(err.message));
          }}
        />
      </section>
    );
  }

  if (!ticket) {
    return <Skeleton variant="ticket" />;
  }

  const ticketQrMarkup = renderQrSvg(ticket.ticketCode, 136);
  const trackUrl = `/track/${ticket.tripId}?ticketToken=${encodeURIComponent(ticketToken)}`;

  const ticketSummaryHeader = (
    <>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 'var(--space-2)',
          flexWrap: 'wrap',
          marginBottom: 'var(--space-3)',
        }}
      >
        <h2 style={{ margin: 0 }}>{t('ticket.title')}</h2>
        <StatusChip status={ticket.status} label={plainBookingStatus(ticket.status)} />
      </div>

      <ListItem
        title={`${ticket.boardingStopName} → ${ticket.alightingStopName}`}
        subtitle={`${formatDateShort(ticket.serviceDate)} · ${formatTime12h(ticket.departsAt)}`}
      />
      <ListItem
        title={`${ticket.operatorName} (${ticket.busName})`}
        subtitle={`${ticket.routeName} · ${ticket.busRegNo}`}
      />
      <ListItem
        title={`${ticket.passengerName} (${ticket.passengerPhoneMasked})`}
        subtitle={`${ticket.seatsCount} seat(s)`}
        trailing={<strong className="ui-tabular">{formatInrIndian(ticket.amountPaise)}</strong>}
      />
    </>
  );

  const ticketFooterActions = (
    <>
      {ticket.refund && (
        <Banner tone="info" title="Refund update">
          {formatInrIndian(ticket.refund.amountPaise)} ({ticket.refund.percentApplied}% —{' '}
          {ticket.refund.status}). Usually settles in 5–7 business days.
        </Banner>
      )}

      <div className="ui-row-actions">
        {ticket.status === 'confirmed' && (
          <a href={trackUrl} className="ui-btn ui-btn--primary">
            <MapPin size={18} aria-hidden="true" />
            <span>{t('ticket.trackBus')}</span>
          </a>
        )}
        <Button variant="secondary" onClick={() => void handleShare()}>
          <Share2 size={18} aria-hidden="true" />
          <span>{t('ticket.shareTicket')}</span>
        </Button>
        {ticket.status === 'confirmed' && refundPreview?.canCancel && (
          <Button variant="danger" onClick={() => setConfirmCancel(true)}>
            {t('ticket.cancelTicket')}
          </Button>
        )}
      </div>

      {ticket.status === 'confirmed' && refundPreview?.canCancel && (
        <p className="ui-muted" style={{ marginBottom: 0, marginTop: 'var(--space-3)' }}>
          Cancel now for{' '}
          <strong>
            <AnimatedNumber
              value={refundPreview.refundPaise}
              formatter={(p) => formatInrIndian(Math.round(p))}
            />
          </strong>{' '}
          refund ({refundPreview.percentApplied}% back).
        </p>
      )}

      {ticket.status === 'confirmed' && <PushPermissionPrompt />}

      <div
        className="ui-muted"
        style={{
          marginTop: 'var(--space-4)',
          paddingTop: 'var(--space-3)',
          borderTop: '1px solid var(--color-border)',
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-2)',
        }}
      >
        <ShieldCheck size={16} aria-hidden="true" />
        <span>{t('booking.trustFooter')}</span>
      </div>
    </>
  );

  return (
    <section>
      <Toast message={notice} onClose={() => setNotice(null)} />
      {error && <Banner tone="danger">{error}</Banner>}

      {ticket.status === 'confirmed' ? (
        <PrintedTicketCard
          animateIssue
          header={ticketSummaryHeader}
          stubCodeLabel={t('ticket.conductorCode')}
          ticketCode={ticket.ticketCode}
          qrSvgMarkup={ticketQrMarkup}
          footer={ticketFooterActions}
        />
      ) : (
        <>
          <Card>
            {ticketSummaryHeader}
            {ticket.status === 'pending_payment' && (
              <div style={{ marginTop: 'var(--space-4)' }}>
                <PaymentWaitingCard
                  holdSecondsRemaining={240}
                  step={2}
                  amountLabel={formatInrIndian(ticket.amountPaise)}
                  busy={cancelling}
                  onSyncClick={() => void loadTicket()}
                />
              </div>
            )}
            <div style={{ marginTop: 'var(--space-4)' }}>{ticketFooterActions}</div>
          </Card>
        </>
      )}

      {ticket && refundPreview && (
        <ConfirmDialog
          open={confirmCancel}
          title={t('ticket.cancelConfirmTitle')}
          description={t('ticket.cancelConfirmBody', {
            seats: ticket.seatsCount,
            amount: formatInrIndian(refundPreview.refundPaise),
            percent: refundPreview.percentApplied,
          })}
          confirmLabel={t('ticket.cancelConfirmCta')}
          danger
          busy={cancelling}
          onCancel={() => setConfirmCancel(false)}
          onConfirm={() => void handleConfirmCancel()}
        />
      )}
    </section>
  );
}
