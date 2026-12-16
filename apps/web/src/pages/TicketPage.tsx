import { formatPaiseToInr } from '@bus-booking/shared';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../api';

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

  if (error && !ticket) {
    return (
      <section className="card">
        <h2>Bus Ticket</h2>
        <div className="alert alert-error">{error}</div>
      </section>
    );
  }

  if (!ticket) {
    return (
      <section className="card">
        <p>Loading ticket...</p>
      </section>
    );
  }

  return (
    <section className="card">
      <h2 style={{ marginTop: 0 }}>Bus Ticket — {ticket.status.toUpperCase()}</h2>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <p>
        <strong>{ticket.operatorName}</strong> — {ticket.routeName} ({ticket.busRegNo})
      </p>
      <p>
        {ticket.boardingStopName} → {ticket.alightingStopName} | {ticket.serviceDate}
      </p>
      <p>
        Passenger: {ticket.passengerName} ({ticket.passengerPhoneMasked}) | Seats:{' '}
        <strong>{ticket.seatsCount}</strong> | Paid:{' '}
        <strong>{formatPaiseToInr(ticket.amountPaise)}</strong>
      </p>

      {ticket.status === 'confirmed' && (
        <div className="alert alert-success">
          Conductor Ticket Code: <strong style={{ fontSize: '1.2rem' }}>{ticket.ticketCode}</strong>
        </div>
      )}

      {ticket.status === 'pending_payment' && (
        <div className="alert alert-error">
          Payment is pending (Order: {ticket.razorpayOrderId ?? 'pending'}). Complete Razorpay
          checkout before the hold expires.
        </div>
      )}

      {ticket.refund && (
        <div className="alert alert-error">
          Refund: {formatPaiseToInr(ticket.refund.amountPaise)} ({ticket.refund.percentApplied}% —{' '}
          {ticket.refund.status})
        </div>
      )}

      {ticket.status === 'confirmed' ? (
        <p>
          <a
            className="btn btn-secondary"
            href={`/track/${ticket.tripId}?ticketToken=${encodeURIComponent(ticketToken)}`}
          >
            Track Live Bus
          </a>
        </p>
      ) : (
        <p className="muted">Live Bus Tracking is available for confirmed tickets.</p>
      )}

      {ticket.status === 'confirmed' && refundPreview?.canCancel && (
        <div style={{ marginTop: '0.75rem' }}>
          <p className="muted">
            Cancel now for {formatPaiseToInr(refundPreview.refundPaise)} back (
            {refundPreview.percentApplied}%).
          </p>
          {!confirmCancel ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setConfirmCancel(true)}
            >
              Cancel Ticket
            </button>
          ) : (
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setError(null);
                  void apiRequest(`/bookings/${ticket.id}/cancel`, {
                    method: 'POST',
                    headers: {
                      'x-ticket-token': ticketToken,
                      'Idempotency-Key': `ticket-cancel-${ticket.id}`,
                    },
                    body: JSON.stringify({ reason: 'guest_ticket_cancelled' }),
                  })
                    .then(async () => {
                      setConfirmCancel(false);
                      setNotice('Ticket cancelled and refund initiated.');
                      await loadTicket();
                    })
                    .catch((err: Error) => setError(err.message));
                }}
              >
                Confirm Cancel
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmCancel(false)}
              >
                Keep Ticket
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
