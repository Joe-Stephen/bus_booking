import type { AuthUser, RefundRule } from '@bus-booking/shared';
import {
  ArrowLeft,
  Calendar,
  Clock,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { io } from 'socket.io-client';
import { apiRequest, getAccessToken, setAccessToken } from '../api';
import { PushPermissionPrompt } from '../components/PushPermissionPrompt';
import { RefundPolicyTable } from '../components/RefundPolicyTable';
import { formatDateShort, formatInrIndian, formatTime12h, plainBookingStatus, t } from '../i18n';
import { renderQrSvg } from '../lib/qr-svg';
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  ListItem,
  OTPInput,
  PhoneField,
  PriceBreakdown,
  SelectField,
  Skeleton,
  StatusChip,
  Stepper,
  StickyActionBar,
  Tabs,
  TextField,
  Timeline,
  Toast,
  toE164IndianPhone,
} from '../ui';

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
  refundPolicy?: { name: string; rules: RefundRule[] } | null;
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

export function loadRazorpayCheckoutScript(): Promise<boolean> {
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

function formatCountdown(secondsTotal: number): string {
  const s = Math.max(0, Math.floor(secondsTotal));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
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

  const [otpRequested, setOtpRequested] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [authedUser, setAuthedUser] = useState<AuthUser | null>(null);

  const [bookingMode, setBookingMode] = useState<'single' | 'recurring'>('single');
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
  const [nowMs, setNowMs] = useState(() => Date.now());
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
        .then((res) => {
          setAuthedUser(res.user);
          if (res.user.name) setPassengerName((prev) => prev || res.user.name || '');
          if (res.user.phone) setPassengerPhone((prev) => prev || res.user.phone || '');
        })
        .catch(() => setAuthedUser(null));
    }
  }, []);

  useEffect(() => {
    if (initialBookingId) {
      void loadBooking(initialBookingId).catch((err: Error) => setError(err.message));
    }
  }, [initialBookingId, loadBooking]);

  useEffect(() => {
    if (!activeBooking || activeBooking.status !== 'pending_payment') return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [activeBooking]);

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
    setBusy(true);
    try {
      await apiRequest('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({
          phone: toE164IndianPhone(passengerPhone),
          purpose: 'guest_checkout',
        }),
      });
      setOtpRequested(true);
      setNotice('OTP sent. Enter the 6-digit code below.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send OTP. Check mobile number.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtp() {
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone: toE164IndianPhone(passengerPhone),
          code: otpCode,
          name: passengerName,
        }),
      });
      setAccessToken(res.accessToken);
      setAuthedUser(res.user);
      setOtpRequested(false);
      setNotice('Mobile number verified.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "That OTP didn't match. Check the code and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function openRazorpayCheckout(booking: BookingDetailView) {
    if (!booking.razorpayOrderId || !booking.razorpayKeyId) {
      setNotice('Reservation created. Complete payment or refresh status.');
      return;
    }

    const loaded = await loadRazorpayCheckoutScript();
    if (!loaded || !window.Razorpay) {
      setError('Could not load Razorpay Checkout. Check your connection and retry.');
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
        setNotice('Payment submitted — confirming your seat...');
        void syncBookingStatus(booking.id);
      },
      modal: {
        ondismiss: () => {
          setNotice(
            'Payment window closed. Your seats remain reserved until the timer expires — tap Retry Payment anytime.',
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
      await loadBooking(bookingId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check payment status right now.');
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
      setError(err instanceof Error ? err.message : 'Could not check date availability.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecurringBookSubmit(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!trip || selectedDates.length === 0) return;
    if (!authedUser) {
      setError('Verify your mobile number via OTP first.');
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
          passengerPhone: toE164IndianPhone(passengerPhone),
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
          description: `Multi-date pass (${selectedDates.length} dates)`,
          order_id: created.razorpayOrder.id,
          prefill: { name: passengerName, contact: toE164IndianPhone(passengerPhone) },
          handler: () => {
            void apiRequest(`/booking-groups/${created.group.id}/sync-payment`, { method: 'POST' });
          },
          modal: { ondismiss: () => {} },
        });
        rz.open();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reserve multiple dates.');
    } finally {
      setBusy(false);
    }
  }

  async function handleBookSubmit(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!trip) return;
    if (!authedUser) {
      setError('Verify your mobile number via OTP first.');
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
          passengerPhone: toE164IndianPhone(passengerPhone),
        }),
      });
      const detail = await loadBooking(created.booking.id);
      onNavigate(`/bookings/${detail.id}`);
      await openRazorpayCheckout(detail);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Seats may have just sold out. Refreshing live availability.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (activeBooking) {
    const holdRemSec = activeBooking.holdExpiresAt
      ? Math.max(0, Math.floor((new Date(activeBooking.holdExpiresAt).getTime() - nowMs) / 1000))
      : 0;
    const isPendingTimedOut = activeBooking.status === 'pending_payment' && holdRemSec === 0;
    const qrSvg = renderQrSvg(activeBooking.ticketCode, 140);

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
            <h2 style={{ margin: 0 }}>Booking Summary</h2>
            <StatusChip
              status={activeBooking.status}
              label={plainBookingStatus(activeBooking.status)}
            />
          </div>

          <ListItem
            title={`${activeBooking.boardingStopName} → ${activeBooking.alightingStopName}`}
            subtitle={`${formatDateShort(activeBooking.serviceDate)} · ${formatTime12h(activeBooking.departsAt)}`}
          />
          <ListItem
            title={activeBooking.operatorName}
            subtitle={`${activeBooking.routeName} · ${activeBooking.seatsCount} seat(s)`}
            trailing={<strong>{formatInrIndian(activeBooking.amountPaise)}</strong>}
          />

          {activeBooking.status === 'pending_payment' && !isPendingTimedOut && (
            <div style={{ marginTop: 'var(--space-4)' }}>
              <Banner
                tone="warning"
                title={t('booking.holdTimerNotice', { time: formatCountdown(holdRemSec) })}
              >
                <div>{t('booking.upiPrompt')}</div>
                <div className="ui-muted" style={{ marginTop: 'var(--space-1)' }}>
                  {t('booking.paymentPendingNotice')}
                </div>
              </Banner>
              <div className="ui-row-actions">
                <Button loading={busy} onClick={() => void openRazorpayCheckout(activeBooking)}>
                  <Smartphone size={18} aria-hidden="true" />
                  <span>
                    {t('booking.payCta', { amount: formatInrIndian(activeBooking.amountPaise) })}
                  </span>
                </Button>
                <Button
                  variant="secondary"
                  loading={busy}
                  onClick={() => void syncBookingStatus(activeBooking.id)}
                >
                  <RefreshCw size={16} aria-hidden="true" />
                  <span>{t('booking.syncPayment')}</span>
                </Button>
              </div>
            </div>
          )}

          {(activeBooking.status === 'expired' || isPendingTimedOut) && (
            <div style={{ marginTop: 'var(--space-4)' }}>
              <Banner tone="danger" title={t('booking.holdExpiredTitle')}>
                {t('booking.holdExpiredBody')}
              </Banner>
              <div className="ui-row-actions">
                <Button onClick={() => onNavigate(`/trips/${activeBooking.tripId}`)}>
                  {t('booking.recheckAvailability')}
                </Button>
                <Button
                  variant="secondary"
                  loading={busy}
                  onClick={() => void syncBookingStatus(activeBooking.id)}
                >
                  {t('booking.syncPayment')}
                </Button>
              </div>
            </div>
          )}

          {activeBooking.status === 'failed' && (
            <div style={{ marginTop: 'var(--space-4)' }}>
              <Banner tone="danger" title={t('booking.paymentFailedNotice')}>
                If money was debited by your bank/UPI app, Razorpay refunds it automatically.
              </Banner>
              <Button onClick={() => onNavigate(`/trips/${activeBooking.tripId}`)}>
                {t('booking.recheckAvailability')}
              </Button>
            </div>
          )}

          {activeBooking.status === 'confirmed' && (
            <div style={{ marginTop: 'var(--space-4)' }}>
              <div
                style={{
                  padding: 'var(--space-4)',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--color-success-bg)',
                  border: '1px solid var(--color-success-border)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 'var(--space-4)',
                  flexWrap: 'wrap',
                  marginBottom: 'var(--space-4)',
                }}
              >
                <div>
                  <div className="ui-muted">{t('ticket.conductorCode')}</div>
                  <div
                    style={{
                      fontSize: 'var(--text-3xl)',
                      fontWeight: 800,
                      letterSpacing: '0.06em',
                      color: 'var(--color-success)',
                    }}
                  >
                    {activeBooking.ticketCode}
                  </div>
                </div>
                <div
                  style={{
                    background: 'var(--color-surface)',
                    padding: 'var(--space-2)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--color-border)',
                  }}
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
              </div>

              <div className="ui-row-actions">
                <Button onClick={() => onNavigate(`/track/${activeBooking.tripId}`)}>
                  <MapPin size={18} aria-hidden="true" />
                  <span>{t('ticket.trackBus')}</span>
                </Button>
                {refundPreview?.canCancel && (
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() => setConfirmCancelOpen(true)}
                  >
                    {t('ticket.cancelTicket')}
                  </Button>
                )}
              </div>

              {refundPreview?.canCancel && (
                <p className="ui-muted" style={{ marginTop: 'var(--space-2)' }}>
                  {t('ticket.cancelPreview', {
                    amount: formatInrIndian(refundPreview.refundPaise),
                    percent: refundPreview.percentApplied,
                  })}
                </p>
              )}

              <div style={{ marginTop: 'var(--space-3)' }}>
                <PushPermissionPrompt />
              </div>
            </div>
          )}

          {activeBooking.status === 'cancelled' && (
            <div style={{ marginTop: 'var(--space-4)' }}>
              <Banner tone="info" title="Booking cancelled">
                {refundPreview?.existingRefund
                  ? `Refund: ${formatInrIndian(refundPreview.existingRefund.amountPaise)} (${refundPreview.existingRefund.percentApplied}% — ${refundPreview.existingRefund.status}).`
                  : 'This seat reservation has been released.'}
              </Banner>
            </div>
          )}

          <div
            className="ui-muted"
            style={{
              marginTop: 'var(--space-4)',
              paddingTop: 'var(--space-3)',
              borderTop: '1px solid var(--color-border)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <ShieldCheck size={16} aria-hidden="true" />
            <span>{t('booking.trustFooter')}</span>
          </div>
        </Card>

        {refundPreview && (
          <ConfirmDialog
            open={confirmCancelOpen}
            title={t('ticket.cancelConfirmTitle')}
            description={t('ticket.cancelConfirmBody', {
              seats: activeBooking.seatsCount,
              amount: formatInrIndian(refundPreview.refundPaise),
              percent: refundPreview.percentApplied,
            })}
            confirmLabel={t('ticket.cancelConfirmCta')}
            danger
            busy={busy}
            onCancel={() => setConfirmCancelOpen(false)}
            onConfirm={() => {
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
                      ? `Booking cancelled. Refund of ${formatInrIndian(res.refund.amountPaise)} (${res.refund.status}).`
                      : 'Booking cancelled.',
                  );
                  await loadBooking(activeBooking.id);
                })
                .catch((err: Error) => setError(err.message))
                .finally(() => setBusy(false));
            }}
          />
        )}
      </section>
    );
  }

  if (!trip) {
    return error ? (
      <ErrorState message={error} onRetry={() => onNavigate('/')} />
    ) : (
      <>
        <Skeleton variant="card" />
        <Skeleton variant="card" />
      </>
    );
  }

  const maxSelectableSeats = Math.max(1, Math.min(10, trip.seatsAvailable));
  const totalSinglePaise = unitFarePaise * seatsCount;
  const totalRecurringPaise = recurringPreview
    ? recurringPreview.totalPaise
    : totalSinglePaise * selectedDates.length;
  const activeTotalPaise = bookingMode === 'recurring' ? totalRecurringPaise : totalSinglePaise;
  const canSubmit =
    !busy &&
    Boolean(authedUser) &&
    Boolean(passengerName.trim()) &&
    normalizeDigitsLen(passengerPhone) >= 10 &&
    (bookingMode === 'recurring' ? selectedDates.length > 0 : trip.seatsAvailable >= 1);

  return (
    <section>
      <Toast message={notice} onClose={() => setNotice(null)} />
      {error && <Banner tone="danger">{error}</Banner>}

      <Card>
        <Button variant="secondary" onClick={() => onNavigate('/')}>
          <ArrowLeft size={18} aria-hidden="true" />
          <span>{t('booking.backToSearch')}</span>
        </Button>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 'var(--space-3)',
            flexWrap: 'wrap',
            marginTop: 'var(--space-3)',
          }}
        >
          <div>
            <h2 style={{ margin: 0 }}>
              {trip.operatorName} · {trip.routeName}
            </h2>
            <div className="ui-muted" style={{ marginTop: 'var(--space-1)' }}>
              {trip.busName} · {formatDateShort(trip.serviceDate)} · {formatTime12h(trip.departsAt)}
            </div>
          </div>
          <Badge
            tone={
              trip.seatsAvailable === 0
                ? 'danger'
                : trip.seatsAvailable <= 5
                  ? 'warning'
                  : 'success'
            }
          >
            <span aria-live="polite">
              {t('booking.liveSeatsLabel', {
                available: trip.seatsAvailable,
                total: trip.seatsTotal,
              })}
            </span>
          </Badge>
        </div>

        <div style={{ marginTop: 'var(--space-4)' }}>
          <h3 style={{ marginTop: 0, fontSize: 'var(--text-md)' }}>
            {t('booking.routeTimelineTitle')}
          </h3>
          <Timeline
            items={trip.stops.map((s) => ({
              id: s.stopId,
              title: s.name,
              timeLabel: formatTime12h(s.estimatedAt),
              highlighted: s.stopId === boardingStopId || s.stopId === alightingStopId,
              subtitle:
                s.stopId === boardingStopId
                  ? 'Selected boarding stop'
                  : s.stopId === alightingStopId
                    ? 'Selected drop-off stop'
                    : undefined,
            }))}
          />
        </div>
      </Card>

      <RefundPolicyTable policy={trip.refundPolicy} />

      <Card>
        <Tabs
          label="Booking mode"
          value={bookingMode}
          onChange={(mode) => {
            setBookingMode(mode);
            setRecurringPreview(null);
          }}
          items={[
            { id: 'single', label: t('booking.modeSingle') },
            { id: 'recurring', label: t('booking.modeRecurring') },
          ]}
        />

        {bookingMode === 'recurring' && (
          <Card subtle>
            <div className="ui-row-actions" style={{ marginBottom: 'var(--space-3)' }}>
              <Button variant="secondary" onClick={() => applyPreset('next7')}>
                <Calendar size={16} aria-hidden="true" />
                <span>{t('recurring.next7Days')}</span>
              </Button>
              <Button variant="secondary" onClick={() => applyPreset('weekdays14')}>
                <span>{t('recurring.weekdaysOnly')}</span>
              </Button>
            </div>
            <div className="ui-row-actions" style={{ marginBottom: 'var(--space-2)' }}>
              <input
                type="date"
                aria-label="Custom commute date"
                className="ui-input"
                style={{ maxWidth: 200 }}
                value={customDateInput}
                onChange={(e) => setCustomDateInput(e.target.value)}
              />
              <Button
                variant="secondary"
                onClick={() => {
                  if (customDateInput && !selectedDates.includes(customDateInput)) {
                    setSelectedDates([...selectedDates, customDateInput].sort().slice(0, 31));
                    setRecurringPreview(null);
                  }
                }}
              >
                {t('recurring.addDate')}
              </Button>
              <Button
                variant="secondary"
                disabled={selectedDates.length === 0 || busy}
                onClick={() => void handlePreviewRecurring()}
              >
                Check availability ({selectedDates.length})
              </Button>
            </div>
            {selectedDates.length > 0 && (
              <div className="ui-row-actions" style={{ marginTop: 'var(--space-2)' }}>
                {selectedDates.map((d) => {
                  const statusItem = recurringPreview?.dates.find((x) => x.date === d);
                  const tone = statusItem
                    ? statusItem.available
                      ? 'success'
                      : 'danger'
                    : 'neutral';
                  return (
                    <Badge key={d} tone={tone}>
                      {formatDateShort(d)}
                    </Badge>
                  );
                })}
              </div>
            )}
            {recurringPreview && recurringPreview.unavailableDates.length > 0 && (
              <div style={{ marginTop: 'var(--space-3)' }}>
                <Banner
                  tone="warning"
                  title={t('recurring.summaryDates', {
                    available: recurringPreview.availableDates.length,
                    total: recurringPreview.dates.length,
                  })}
                  action={
                    recurringPreview.availableDates.length > 0 ? (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setSelectedDates(recurringPreview.availableDates);
                          setRecurringPreview(null);
                        }}
                      >
                        Keep available dates
                      </Button>
                    ) : undefined
                  }
                >
                  Unavailable:{' '}
                  {recurringPreview.unavailableDates
                    .map((u) => `${formatDateShort(u.date)} (${u.reason})`)
                    .join(', ')}
                </Banner>
              </div>
            )}
          </Card>
        )}

        <form
          id="trip-booking-form"
          onSubmit={(e) =>
            void (bookingMode === 'recurring' ? handleRecurringBookSubmit(e) : handleBookSubmit(e))
          }
        >
          <div className="ui-grid-form">
            <SelectField
              label={t('booking.boardingLabel')}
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
                  {s.name} ({formatTime12h(s.estimatedAt)})
                </option>
              ))}
            </SelectField>

            <SelectField
              label={t('booking.alightingLabel')}
              value={alightingStopId}
              onChange={(e) => setAlightingStopId(e.target.value)}
            >
              {validAlightingStops.map((s) => (
                <option key={s.stopId} value={s.stopId}>
                  {s.name} ({formatTime12h(s.estimatedAt)})
                </option>
              ))}
            </SelectField>

            <Stepper
              label={t('booking.seatsLabel')}
              value={seatsCount}
              min={1}
              max={maxSelectableSeats}
              onChange={setSeatsCount}
            />

            <TextField
              label={t('booking.passengerNameLabel')}
              placeholder={t('booking.passengerNamePlaceholder')}
              autoComplete="name"
              value={passengerName}
              onChange={(e) => setPassengerName(e.target.value)}
              required
            />

            <PhoneField
              label={t('booking.phoneLabel')}
              value={passengerPhone}
              onChangeDigits={setPassengerPhone}
            />
          </div>

          {!authedUser && (
            <Card subtle>
              <h3 style={{ marginTop: 0, fontSize: 'var(--text-md)' }}>
                {t('booking.otpVerifyHeading')}
              </h3>
              {!otpRequested ? (
                <Button
                  variant="secondary"
                  loading={busy}
                  disabled={normalizeDigitsLen(passengerPhone) < 10}
                  onClick={() => void handleRequestOtp()}
                >
                  {t('booking.otpSend')}
                </Button>
              ) : (
                <>
                  <p className="ui-muted" style={{ marginTop: 0 }}>
                    {t('booking.otpSentNote', { phone: passengerPhone })}
                  </p>
                  <div style={{ marginBottom: 'var(--space-3)' }}>
                    <OTPInput value={otpCode} onChange={setOtpCode} />
                  </div>
                  <div className="ui-row-actions">
                    <Button
                      loading={busy}
                      disabled={otpCode.length < 6}
                      onClick={() => void handleVerifyOtp()}
                    >
                      {t('booking.otpVerify')}
                    </Button>
                    <Button variant="ghost" onClick={() => void handleRequestOtp()}>
                      {t('booking.otpResend')}
                    </Button>
                  </div>
                </>
              )}
            </Card>
          )}

          <PriceBreakdown
            unitFarePaise={unitFarePaise}
            seatsCount={
              bookingMode === 'recurring' ? seatsCount * selectedDates.length : seatsCount
            }
            totalPaise={activeTotalPaise}
          />

          <div
            className="ui-muted"
            style={{
              marginTop: 'var(--space-3)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Clock size={16} aria-hidden="true" />
            <span>{t('booking.trustFooter')}</span>
          </div>
        </form>
      </Card>

      <StickyActionBar
        summaryTitle={formatInrIndian(activeTotalPaise)}
        summarySubtitle={t('booking.perSeat', { fare: formatInrIndian(unitFarePaise) })}
        action={
          <Button type="submit" form="trip-booking-form" loading={busy} disabled={!canSubmit}>
            {bookingMode === 'recurring'
              ? `${t('booking.payCta', { amount: formatInrIndian(activeTotalPaise) })} (${selectedDates.length} dates)`
              : trip.seatsAvailable < 1
                ? t('search.soldOut')
                : t('booking.reservePayCta', { amount: formatInrIndian(activeTotalPaise) })}
          </Button>
        }
      />
    </section>
  );
}

function normalizeDigitsLen(val: string): number {
  const d = val.replace(/\D/g, '');
  if (d.startsWith('91') && d.length > 10) return d.slice(-10).length;
  return d.length;
}
