import { formatPaiseToInr, type AuthUser } from '@bus-booking/shared';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { io } from 'socket.io-client';
import { apiRequest, getAccessToken, setAccessToken } from '../api';
import { PushPermissionPrompt } from '../components/PushPermissionPrompt';

interface TripStop {
  stopId: string;
  name: string;
  seq: number;
  estimatedAt: string;
}

interface TripDetail {
  id: string;
  operatorName: string;
  routeName: string;
  busName: string;
  serviceDate: string;
  departsAt: string;
  seatsTotal: number;
  seatsAvailable: number;
  baseFarePaise: number;
  minFarePaise: number;
  status: string;
  stops: TripStop[];
  stopFares: Array<{ fromStopId: string; toStopId: string; farePaise: number }>;
}

export interface BookingDetailView {
  id: string;
  tripId: string;
  operatorName: string;
  routeName: string;
  serviceDate: string;
  departsAt: string;
  boardingStopName: string;
  alightingStopName: string;
  passengerName: string;
  passengerPhone: string;
  seatsCount: number;
  amountPaise: number;
  status: string;
  holdExpiresAt: string;
  ticketCode: string;
  razorpayOrderId: string | null;
  razorpayKeyId: string;
}

interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: { name?: string; contact?: string };
  handler: () => void;
  modal?: { ondismiss?: () => void };
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => { open: () => void };
  }
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function TripBookingPage({
  tripId,
  initialBookingId,
  onNavigate,
}: {
  tripId?: string;
  initialBookingId?: string;
  onNavigate: (path: string) => void;
}) {
  const [trip, setTrip] = useState<TripDetail | null>(null);
  const [boardingStopId, setBoardingStopId] = useState('');
  const [alightingStopId, setAlightingStopId] = useState('');
  const [seatsCount, setSeatsCount] = useState(1);
  const [passengerName, setPassengerName] = useState('');
  const [passengerPhone, setPassengerPhone] = useState('');

  // Inline OTP verification for guest/customer checkout
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [authedUser, setAuthedUser] = useState<AuthUser | null>(null);

  // Recurring booking mode & date selection
  const [recurringMode, setRecurringMode] = useState(false);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [customDateInput, setCustomDateInput] = useState('');
  const [recurringPreview, setRecurringPreview] = useState<{
    dates: Array<{
      date: string;
      available: boolean;
      seatsAvailable: number;
      farePaise: number;
      reason?: string;
    }>;
    availableDates: string[];
    unavailableDates: Array<{ date: string; reason: string }>;
    allAvailable: boolean;
    totalPaise: number;
  } | null>(null);

  const [activeBooking, setActiveBooking] = useState<BookingDetailView | null>(null);
  const [refundPreview, setRefundPreview] = useState<{
    percentApplied: number;
    refundPaise: number;
    canCancel: boolean;
    existingRefund: { amountPaise: number; percentApplied: number; status: string } | null;
  } | null>(null);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [idempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `bk-${Date.now()}-${Math.random()}`,
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadBooking = useCallback(async (id: string) => {
    const res = await apiRequest<{ booking: BookingDetailView }>(`/bookings/${id}`);
    setActiveBooking(res.booking);
    if (res.booking.status === 'confirmed' || res.booking.status === 'cancelled') {
      const preview = await apiRequest<{
        percentApplied: number;
        refundPaise: number;
        canCancel: boolean;
        existingRefund: { amountPaise: number; percentApplied: number; status: string } | null;
      }>(`/bookings/${id}/refund-preview`);
      setRefundPreview(preview);
    } else {
      setRefundPreview(null);
    }
    return res.booking;
  }, []);

  useEffect(() => {
    if (getAccessToken()) {
      void apiRequest<{ user: AuthUser }>('/auth/me')
        .then((res) => setAuthedUser(res.user))
        .catch(() => setAuthedUser(null));
    }
  }, []);

  useEffect(() => {
    if (initialBookingId) {
      void loadBooking(initialBookingId).catch((err: Error) => setError(err.message));
    }
  }, [initialBookingId, loadBooking]);

  useEffect(() => {
    if (!tripId) return;
    let cancelled = false;

    void apiRequest<{ trip: TripDetail }>(`/trips/${tripId}`)
      .then((res) => {
        if (cancelled) return;
        setTrip(res.trip);
        const first = res.trip.stops[0];
        const last = res.trip.stops[res.trip.stops.length - 1];
        if (first && last) {
          setBoardingStopId(first.stopId);
          setAlightingStopId(last.stopId);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });

    const socket = io({ path: '/socket.io', transports: ['websocket', 'polling'] });
    socket.emit('trip:subscribe', { tripId });
    socket.on('seats:update', (payload: { tripId: string; seatsAvailable: number }) => {
      if (payload.tripId === tripId) {
        setTrip((prev) => (prev ? { ...prev, seatsAvailable: payload.seatsAvailable } : prev));
      }
    });

    return () => {
      cancelled = true;
      socket.emit('trip:unsubscribe', { tripId });
      socket.disconnect();
    };
  }, [tripId]);

  const unitFarePaise = useMemo(() => {
    if (!trip || !boardingStopId || !alightingStopId) return 0;
    const match = trip.stopFares.find(
      (sf) => sf.fromStopId === boardingStopId && sf.toStopId === alightingStopId,
    );
    return match ? match.farePaise : trip.baseFarePaise;
  }, [trip, boardingStopId, alightingStopId]);

  const validAlightingStops = useMemo(() => {
    if (!trip) return [];
    const boardingSeq = trip.stops.find((s) => s.stopId === boardingStopId)?.seq ?? 0;
    return trip.stops.filter((s) => s.seq > boardingSeq);
  }, [trip, boardingStopId]);

  async function handleRequestOtp() {
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone: passengerPhone, purpose: 'guest_checkout' }),
      });
      setOtpRequested(true);
      setNotice('OTP sent. Enter the 6-digit code to continue.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send OTP');
    }
  }

  async function handleVerifyOtp() {
    setError(null);
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ phone: passengerPhone, code: otpCode, name: passengerName }),
      });
      setAccessToken(res.accessToken);
      setAuthedUser(res.user);
      setOtpRequested(false);
      setNotice('Phone verified.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed');
    }
  }

  async function openRazorpayCheckout(booking: BookingDetailView) {
    if (!booking.razorpayOrderId || !booking.razorpayKeyId) {
      setNotice(
        'Order created in test mode. Complete payment via Razorpay Checkout or webhook simulation.',
      );
      return;
    }

    const loaded = await loadRazorpayCheckoutScript();
    if (!loaded || !window.Razorpay) {
      setError(
        'Could not load Razorpay Checkout script. You can retry or check payment status below.',
      );
      return;
    }

    const rz = new window.Razorpay({
      key: booking.razorpayKeyId,
      amount: booking.amountPaise,
      currency: 'INR',
      name: booking.operatorName,
      description: `${booking.boardingStopName} → ${booking.alightingStopName} (${booking.seatsCount} seat${booking.seatsCount > 1 ? 's' : ''})`,
      order_id: booking.razorpayOrderId,
      prefill: { name: booking.passengerName, contact: booking.passengerPhone },
      handler: () => {
        setNotice('Payment submitted — verifying confirmation with server...');
        void syncBookingStatus(booking.id);
      },
      modal: {
        ondismiss: () => {
          setNotice(
            'Checkout closed. Your seat hold remains active until expiry — click Resume Payment anytime before it expires.',
          );
        },
      },
    });
    rz.open();
  }

  async function syncBookingStatus(bookingId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ booking: BookingDetailView }>(
        `/bookings/${bookingId}/sync-payment`,
        { method: 'POST' },
      );
      setActiveBooking(res.booking);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh booking status');
    } finally {
      setBusy(false);
    }
  }

  function applyPreset(preset: 'next7' | 'weekdays14') {
    if (!trip) return;
    const base = new Date(`${trip.serviceDate}T12:00:00Z`);
    const next: string[] = [];
    const span = preset === 'next7' ? 7 : 14;
    for (let i = 0; i < span; i++) {
      const d = new Date(base.getTime() + i * 86_400_000);
      const day = d.getUTCDay();
      if (preset === 'weekdays14' && (day === 0 || day === 6)) continue;
      next.push(d.toISOString().slice(0, 10));
    }
    setSelectedDates(next);
    setRecurringPreview(null);
  }

  async function handlePreviewRecurring() {
    if (!trip || selectedDates.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<NonNullable<typeof recurringPreview>>(
        '/bookings/recurring/preview',
        {
          method: 'POST',
          body: JSON.stringify({
            baseTripId: trip.id,
            boardingStopId,
            alightingStopId,
            seatsCount,
            dates: selectedDates,
          }),
        },
      );
      setRecurringPreview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecurringBookSubmit(e: FormEvent) {
    e.preventDefault();
    if (!trip || selectedDates.length === 0) return;
    if (!authedUser) {
      setError('Please verify your phone number via OTP first.');
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await apiRequest<{
        group: { id: string };
        razorpayOrder: { id: string; amountPaise: number; keyId: string };
      }>('/bookings/recurring', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          baseTripId: trip.id,
          boardingStopId,
          alightingStopId,
          seatsCount,
          passengerName,
          passengerPhone,
          dates: selectedDates,
        }),
      });
      onNavigate(`/booking-groups/${created.group.id}`);
      if (
        created.razorpayOrder.id &&
        created.razorpayOrder.keyId &&
        (await loadRazorpayCheckoutScript()) &&
        window.Razorpay
      ) {
        const rz = new window.Razorpay({
          key: created.razorpayOrder.keyId,
          amount: created.razorpayOrder.amountPaise,
          currency: 'INR',
          name: trip.operatorName,
          description: `Recurring pass (${selectedDates.length} dates)`,
          order_id: created.razorpayOrder.id,
          prefill: { name: passengerName, contact: passengerPhone },
          handler: () => {
            void apiRequest(`/booking-groups/${created.group.id}/sync-payment`, { method: 'POST' });
          },
          modal: { ondismiss: () => {} },
        });
        rz.open();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recurring booking failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleBookSubmit(e: FormEvent) {
    e.preventDefault();
    if (!trip) return;
    if (!authedUser) {
      setError('Please verify your phone number via OTP first.');
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await apiRequest<{
        booking: { id: string };
        razorpayOrder: { id: string; keyId: string };
      }>('/bookings', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          tripId: trip.id,
          boardingStopId,
          alightingStopId,
          seatsCount,
          passengerName,
          passengerPhone,
        }),
      });
      const detail = await loadBooking(created.booking.id);
      onNavigate(`/bookings/${detail.id}`);
      await openRazorpayCheckout(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Booking failed');
    } finally {
      setBusy(false);
    }
  }

  if (activeBooking) {
    return (
      <section className="card">
        <button
          type="button"
          className="btn btn-secondary btn-small"
          onClick={() => onNavigate('/my-bookings')}
        >
          ← My Bookings
        </button>
        <h2 style={{ marginTop: '0.75rem' }}>
          Booking {activeBooking.status === 'confirmed' ? 'Confirmed' : activeBooking.status}
        </h2>
        {error && <div className="alert alert-error">{error}</div>}
        {notice && <div className="alert alert-success">{notice}</div>}

        <p>
          <strong>{activeBooking.operatorName}</strong> — {activeBooking.routeName}
        </p>
        <p>
          {activeBooking.boardingStopName} → {activeBooking.alightingStopName} |{' '}
          {activeBooking.serviceDate}
        </p>
        <p>
          Seats: <strong>{activeBooking.seatsCount}</strong> | Total:{' '}
          <strong>{formatPaiseToInr(activeBooking.amountPaise)}</strong>
        </p>

        {activeBooking.status === 'confirmed' && (
          <>
            <div className="alert alert-success">
              Ticket Code: <strong>{activeBooking.ticketCode}</strong> (show to conductor on
              boarding)
            </div>
            <div style={{ marginTop: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onNavigate(`/track/${activeBooking.tripId}`)}
              >
                Track Live Bus
              </button>
            </div>
            <PushPermissionPrompt />

            {refundPreview?.canCancel && (
              <div style={{ marginTop: '0.75rem' }}>
                <p className="muted">
                  Cancellation preview: You will get{' '}
                  <strong>{formatPaiseToInr(refundPreview.refundPaise)}</strong> back (
                  {refundPreview.percentApplied}%).
                </p>
                {!confirmCancelOpen ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => setConfirmCancelOpen(true)}
                  >
                    Cancel Booking
                  </button>
                ) : (
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        setError(null);
                        void apiRequest<{ refund: { amountPaise: number; status: string } | null }>(
                          `/bookings/${activeBooking.id}/cancel`,
                          {
                            method: 'POST',
                            headers: { 'Idempotency-Key': `cancel-${activeBooking.id}` },
                            body: JSON.stringify({ reason: 'customer_cancelled' }),
                          },
                        )
                          .then(async (res) => {
                            setConfirmCancelOpen(false);
                            setNotice(
                              res.refund
                                ? `Booking cancelled. Refund of ${formatPaiseToInr(res.refund.amountPaise)} (${res.refund.status}).`
                                : 'Booking cancelled.',
                            );
                            await loadBooking(activeBooking.id);
                          })
                          .catch((err: Error) => setError(err.message))
                          .finally(() => setBusy(false));
                      }}
                    >
                      Confirm Cancel & Refund {formatPaiseToInr(refundPreview.refundPaise)}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy}
                      onClick={() => setConfirmCancelOpen(false)}
                    >
                      Keep Booking
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {activeBooking.status === 'cancelled' && (
          <div className="alert alert-error">
            Booking cancelled.{' '}
            {refundPreview?.existingRefund
              ? `Refund: ${formatPaiseToInr(refundPreview.existingRefund.amountPaise)} (${refundPreview.existingRefund.percentApplied}% — ${refundPreview.existingRefund.status}).`
              : ''}
          </div>
        )}

        {activeBooking.status === 'pending_payment' && (
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void openRazorpayCheckout(activeBooking)}
            >
              Resume Razorpay Checkout
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => void syncBookingStatus(activeBooking.id)}
            >
              Check Payment Status
            </button>
          </div>
        )}

        {(activeBooking.status === 'expired' || activeBooking.status === 'failed') && (
          <div className="alert alert-error">
            This booking hold {activeBooking.status}. Please search again to create a new booking.
          </div>
        )}
      </section>
    );
  }

  if (!trip) {
    return (
      <section className="card">
        {error ? <div className="alert alert-error">{error}</div> : <p>Loading trip...</p>}
      </section>
    );
  }

  return (
    <section>
      <div className="card">
        <button
          type="button"
          className="btn btn-secondary btn-small"
          onClick={() => onNavigate('/')}
        >
          ← Back to Search
        </button>
        <h2 style={{ marginTop: '0.75rem' }}>
          {trip.operatorName} — {trip.routeName}
        </h2>
        <div className="muted">
          Bus: {trip.busName} | Date: {trip.serviceDate} | Live seats available:{' '}
          <strong>
            {trip.seatsAvailable}/{trip.seatsTotal}
          </strong>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <div className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem',
          }}
        >
          <h3 style={{ margin: 0 }}>
            {recurringMode ? 'Book Multiple Dates (Recurring)' : 'Book Seats'}
          </h3>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => {
              setRecurringMode((prev) => !prev);
              setRecurringPreview(null);
            }}
          >
            {recurringMode ? 'Switch to Single Date' : 'Book Multiple Dates'}
          </button>
        </div>

        {recurringMode && (
          <div
            style={{
              margin: '0.75rem 0',
              padding: '0.75rem',
              border: '1px solid #e2e8f0',
              borderRadius: '6px',
            }}
          >
            <div
              style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}
            >
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => applyPreset('next7')}
              >
                Next 7 Days
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => applyPreset('weekdays14')}
              >
                Weekdays (Next 14 Days)
              </button>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="date"
                value={customDateInput}
                onChange={(e) => setCustomDateInput(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => {
                  if (customDateInput && !selectedDates.includes(customDateInput)) {
                    setSelectedDates([...selectedDates, customDateInput].sort().slice(0, 31));
                    setRecurringPreview(null);
                  }
                }}
              >
                Add Date
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-small"
                disabled={selectedDates.length === 0 || busy}
                onClick={() => void handlePreviewRecurring()}
              >
                Check Availability ({selectedDates.length})
              </button>
            </div>
            {selectedDates.length > 0 && (
              <div className="muted" style={{ marginTop: '0.4rem' }}>
                Dates: {selectedDates.join(', ')}
              </div>
            )}
            {recurringPreview && (
              <div style={{ marginTop: '0.5rem' }}>
                <div>
                  <strong>Available: {recurringPreview.availableDates.length}</strong> |
                  Unavailable: <strong>{recurringPreview.unavailableDates.length}</strong> | Total:{' '}
                  <strong>{formatPaiseToInr(recurringPreview.totalPaise)}</strong>
                </div>
                {recurringPreview.unavailableDates.length > 0 && (
                  <div className="alert alert-error" style={{ marginTop: '0.4rem' }}>
                    Unavailable dates:{' '}
                    {recurringPreview.unavailableDates
                      .map((u) => `${u.date} (${u.reason})`)
                      .join(', ')}{' '}
                    {recurringPreview.availableDates.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        style={{ marginLeft: '0.5rem' }}
                        onClick={() => {
                          setSelectedDates(recurringPreview.availableDates);
                          setRecurringPreview(null);
                        }}
                      >
                        Use Available Dates Only
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <form
          onSubmit={(e) =>
            void (recurringMode ? handleRecurringBookSubmit(e) : handleBookSubmit(e))
          }
        >
          <div className="form-grid">
            <label>
              Boarding Stop
              <select
                value={boardingStopId}
                onChange={(e) => {
                  const nextBoarding = e.target.value;
                  setBoardingStopId(nextBoarding);
                  const bSeq = trip.stops.find((s) => s.stopId === nextBoarding)?.seq ?? 0;
                  const nextValid = trip.stops.filter((s) => s.seq > bSeq);
                  if (nextValid[0] && !nextValid.some((s) => s.stopId === alightingStopId)) {
                    setAlightingStopId(nextValid[nextValid.length - 1]!.stopId);
                  }
                }}
              >
                {trip.stops.slice(0, -1).map((s) => (
                  <option key={s.stopId} value={s.stopId}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Alighting Stop
              <select value={alightingStopId} onChange={(e) => setAlightingStopId(e.target.value)}>
                {validAlightingStops.map((s) => (
                  <option key={s.stopId} value={s.stopId}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Seats
              <input
                type="number"
                min={1}
                max={Math.max(1, Math.min(20, trip.seatsAvailable))}
                value={seatsCount}
                onChange={(e) => setSeatsCount(Number(e.target.value))}
                required
              />
            </label>

            <label>
              Passenger Name
              <input
                value={passengerName}
                onChange={(e) => setPassengerName(e.target.value)}
                required
              />
            </label>

            <label>
              Passenger Phone
              <input
                type="tel"
                placeholder="+919876543210"
                value={passengerPhone}
                onChange={(e) => setPassengerPhone(e.target.value)}
                required
              />
            </label>
          </div>

          {!authedUser && (
            <div style={{ marginBottom: '0.75rem' }}>
              {!otpRequested ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleRequestOtp()}
                  disabled={!passengerPhone}
                >
                  Verify Phone with OTP
                </button>
              ) : (
                <div
                  style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'end' }}
                >
                  <label>
                    6-Digit OTP
                    <input
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="123456"
                    />
                  </label>
                  <button type="button" className="btn" onClick={() => void handleVerifyOtp()}>
                    Confirm OTP
                  </button>
                </div>
              )}
            </div>
          )}

          <div style={{ marginBottom: '0.75rem' }}>
            <strong>Total Fare: {formatPaiseToInr(unitFarePaise * seatsCount)}</strong>{' '}
            <span className="muted">({formatPaiseToInr(unitFarePaise)} per seat)</span>
          </div>

          <button
            className="btn"
            type="submit"
            disabled={
              busy ||
              !authedUser ||
              (recurringMode ? selectedDates.length === 0 : trip.seatsAvailable < 1)
            }
          >
            {recurringMode
              ? `Hold & Pay Once (${selectedDates.length} dates)`
              : trip.seatsAvailable < 1
                ? 'Sold Out'
                : 'Hold Seats & Pay'}
          </button>
        </form>
      </div>
    </section>
  );
}
