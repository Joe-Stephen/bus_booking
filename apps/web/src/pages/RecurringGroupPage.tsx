import { formatPaiseToInr } from '@bus-booking/shared';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../api';
import { PushPermissionPrompt } from '../components/PushPermissionPrompt';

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
      setError(err instanceof Error ? err.message : 'Failed to refresh group status');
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
          ? `Date cancelled. Refund of ${formatPaiseToInr(res.refund.amountPaise)} (${res.refund.status}).`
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
    return (
      <section className="card">
        {error ? <div className="alert alert-error">{error}</div> : <p>Loading booking group...</p>}
      </section>
    );
  }

  const { group, bookings } = detail;

  return (
    <section className="card">
      <button
        type="button"
        className="btn btn-secondary btn-small"
        onClick={() => onNavigate('/my-bookings')}
      >
        ← My Tickets
      </button>
      <h2 style={{ marginTop: '0.75rem' }}>
        {group.kind === 'recurring' ? 'Recurring Multi-Date Pass' : 'Booking Group'} —{' '}
        {group.status.replace('_', ' ').toUpperCase()}
      </h2>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <p>
        <strong>{group.operatorName}</strong> — {group.routeName}
      </p>
      <p>
        {group.boardingStopName} → {group.alightingStopName} | Total Paid:{' '}
        <strong>{formatPaiseToInr(group.totalPaise)}</strong> ({bookings.length} date
        {bookings.length > 1 ? 's' : ''})
      </p>

      {group.status === 'pending_payment' && (
        <div style={{ marginBottom: '0.75rem' }}>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => void syncPayment()}
          >
            Check Payment Status
          </button>
        </div>
      )}

      {(group.status === 'confirmed' || group.status === 'partially_cancelled') && (
        <PushPermissionPrompt />
      )}

      <div style={{ marginTop: '1rem', display: 'grid', gap: '0.75rem' }}>
        {bookings.map((b) => {
          const preview = previews[b.id];
          return (
            <div key={b.id} className="card">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                }}
              >
                <div>
                  <strong>{b.serviceDate}</strong> | Code: <strong>{b.ticketCode}</strong>
                  <div className="muted">
                    {b.seatsCount} seat(s) | {formatPaiseToInr(b.amountPaise)} | Status:{' '}
                    <strong>{b.status}</strong>
                  </div>
                  {b.refund && (
                    <div className="muted">
                      Refund: {formatPaiseToInr(b.refund.amountPaise)} ({b.refund.percentApplied}% —{' '}
                      {b.refund.status})
                    </div>
                  )}
                </div>
                <div
                  style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}
                >
                  <a className="btn btn-secondary btn-small" href={`/t/${b.ticketToken}`}>
                    Ticket Link
                  </a>
                  {preview?.canCancel &&
                    (confirmCancelId !== b.id ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        disabled={busy}
                        onClick={() => setConfirmCancelId(b.id)}
                      >
                        Cancel Date
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={busy}
                        onClick={() => void cancelSingleDate(b.id)}
                      >
                        Confirm ({formatPaiseToInr(preview.refundPaise)} back)
                      </button>
                    ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
