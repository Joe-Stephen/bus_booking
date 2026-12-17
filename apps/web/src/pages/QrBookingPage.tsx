import { formatPaiseToInr, type AuthUser, type RefundRule } from '@bus-booking/shared';
import { QrCode, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { apiRequest, getAccessToken, setAccessToken } from '../api';
import { RefundPolicyTable } from '../components/RefundPolicyTable';
import { formatDateShort, formatInrIndian, formatTime12h, t } from '../i18n';
import {
  Badge,
  Banner,
  BusLiveryEmblem,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LiveSeatPill,
  OTPInput,
  PhoneField,
  PriceBreakdown,
  SelectField,
  Skeleton,
  Stepper,
  StickyActionBar,
  TextField,
  normalizeIndianPhoneDigits,
  toE164IndianPhone,
} from '../ui';

interface QrTripOption {
  id: string;
  routeName: string;
  busName: string;
  serviceDate: string;
  departsAt: string;
  seatsAvailable: number;
  seatsTotal: number;
  baseFarePaise: number;
  stops: Array<{ stopId: string; name: string; seq: number; estimatedAt: string }>;
  stopFares: Array<{ fromStopId: string; toStopId: string; farePaise: number }>;
  refundPolicy?: { name: string; rules: RefundRule[] } | null;
}

interface QrResolution {
  targetType: 'bus' | 'route';
  operatorName: string;
  trips: QrTripOption[];
}

export function QrBookingPage({
  qrToken,
  onNavigate,
}: {
  qrToken: string;
  onNavigate: (path: string) => void;
}) {
  const [data, setData] = useState<QrResolution | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState('');
  const [showAllDates, setShowAllDates] = useState(false);
  const [selectedTripId, setSelectedTripId] = useState('');
  const [boardingStopId, setBoardingStopId] = useState('');
  const [alightingStopId, setAlightingStopId] = useState('');
  const [seatsCount, setSeatsCount] = useState(1);
  const [passengerName, setPassengerName] = useState('');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [authedUser, setAuthedUser] = useState<AuthUser | null>(null);
  const [resumableTicketPath, setResumableTicketPath] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return window.sessionStorage.getItem(`qr_resume_${qrToken}`);
  });
  const [idempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `qr-${Date.now()}`,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (getAccessToken()) {
      void apiRequest<{ user: AuthUser }>('/auth/me')
        .then((res) => {
          setAuthedUser(res.user);
          if (res.user.name) setPassengerName((prev) => prev || res.user.name || '');
          if (res.user.phone) {
            setPhoneDigits((prev) => prev || normalizeIndianPhoneDigits(res.user.phone));
          }
        })
        .catch(() => setAuthedUser(null));
    }
  }, []);

  const loadQrData = useCallback(() => {
    setLoading(true);
    setError(null);
    void apiRequest<QrResolution>(`/q/${encodeURIComponent(qrToken)}`)
      .then((res) => {
        setData(res);
        const firstTrip = res.trips[0];
        if (firstTrip) {
          setSelectedDate(firstTrip.serviceDate);
          setSelectedTripId(firstTrip.id);
          const firstStop = firstTrip.stops[0];
          const lastStop = firstTrip.stops[firstTrip.stops.length - 1];
          if (firstStop && lastStop) {
            setBoardingStopId(firstStop.stopId);
            setAlightingStopId(lastStop.stopId);
          }
        }
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [qrToken]);

  useEffect(() => {
    loadQrData();
  }, [loadQrData]);

  const uniqueDates = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.trips.map((tr) => tr.serviceDate)));
  }, [data]);

  const visibleDates = useMemo(
    () => (showAllDates ? uniqueDates : uniqueDates.slice(0, 5)),
    [uniqueDates, showAllDates],
  );

  const tripsForSelectedDate = useMemo(() => {
    if (!data) return [];
    const activeDate = selectedDate || uniqueDates[0] || '';
    return data.trips.filter((tr) => tr.serviceDate === activeDate);
  }, [data, selectedDate, uniqueDates]);

  const selectedTrip = useMemo(
    () => data?.trips.find((tr) => tr.id === selectedTripId) ?? null,
    [data, selectedTripId],
  );

  const boardingOptions = useMemo(() => selectedTrip?.stops.slice(0, -1) ?? [], [selectedTrip]);

  const alightingOptions = useMemo(() => {
    if (!selectedTrip) return [];
    const boardingSeq =
      selectedTrip.stops.find((b) => b.stopId === boardingStopId)?.seq ??
      selectedTrip.stops[0]?.seq ??
      0;
    return selectedTrip.stops.filter((s) => s.seq > boardingSeq);
  }, [selectedTrip, boardingStopId]);

  function handleSelectTrip(trip: QrTripOption) {
    setSelectedTripId(trip.id);
    if (trip.stops[0] && trip.stops[trip.stops.length - 1]) {
      setBoardingStopId(trip.stops[0].stopId);
      setAlightingStopId(trip.stops[trip.stops.length - 1]!.stopId);
    }
    setSeatsCount((prev) => Math.max(1, Math.min(prev, Math.max(1, trip.seatsAvailable))));
  }

  function handleSelectDate(nextDate: string) {
    setSelectedDate(nextDate);
    const firstForDate = data?.trips.find((tr) => tr.serviceDate === nextDate);
    if (firstForDate) {
      handleSelectTrip(firstForDate);
    }
  }

  function handleBoardingChange(nextStopId: string) {
    setBoardingStopId(nextStopId);
    if (!selectedTrip) return;
    const nextSeq = selectedTrip.stops.find((s) => s.stopId === nextStopId)?.seq ?? 0;
    const currentAlightingSeq =
      selectedTrip.stops.find((s) => s.stopId === alightingStopId)?.seq ?? 0;
    if (currentAlightingSeq <= nextSeq) {
      const validNext = selectedTrip.stops.find((s) => s.seq > nextSeq);
      if (validNext) setAlightingStopId(validNext.stopId);
    }
  }

  const unitFarePaise = useMemo(() => {
    if (!selectedTrip) return 0;
    const match = selectedTrip.stopFares.find(
      (sf) => sf.fromStopId === boardingStopId && sf.toStopId === alightingStopId,
    );
    return match ? match.farePaise : selectedTrip.baseFarePaise;
  }, [selectedTrip, boardingStopId, alightingStopId]);

  const totalPaise = unitFarePaise * seatsCount;
  const fullPhone = toE164IndianPhone(phoneDigits);
  const currentStep =
    !selectedTrip || !boardingStopId || !alightingStopId ? 1 : !authedUser ? 2 : 3;

  async function requestOtp() {
    if (!fullPhone) return;
    setError(null);
    setOtpBusy(true);
    try {
      await apiRequest('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone: fullPhone, purpose: 'guest_checkout' }),
      });
      setOtpSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP request failed');
    } finally {
      setOtpBusy(false);
    }
  }

  async function verifyOtp() {
    if (!fullPhone || otpCode.length !== 6) return;
    setError(null);
    setOtpBusy(true);
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone: fullPhone,
          code: otpCode,
          name: passengerName.trim() || undefined,
        }),
      });
      setAccessToken(res.accessToken);
      setAuthedUser(res.user);
      setOtpSent(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed');
    } finally {
      setOtpBusy(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedTrip || !authedUser || !fullPhone) return;
    setBusy(true);
    setError(null);
    try {
      const created = await apiRequest<{
        booking: { id: string; ticketToken: string };
      }>('/bookings', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          tripId: selectedTrip.id,
          boardingStopId,
          alightingStopId,
          seatsCount,
          passengerName: passengerName.trim(),
          passengerPhone: fullPhone,
        }),
      });
      const ticketPath = `/t/${created.booking.ticketToken}`;
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(`qr_resume_${qrToken}`, ticketPath);
      }
      setResumableTicketPath(ticketPath);
      onNavigate(ticketPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Booking failed');
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) {
    return <Skeleton variant="trip-detail" />;
  }

  if (error && !data) {
    return (
      <section>
        <ErrorState
          message={`${t('qr.invalidTitle')}: ${error}. ${t('qr.invalidBody')}`}
          onRetry={loadQrData}
        />
        <div style={{ marginTop: 'var(--space-3)' }}>
          <Button variant="secondary" onClick={() => onNavigate('/')}>
            {t('myTickets.findBusCta')}
          </Button>
        </div>
      </section>
    );
  }

  if (!data) return null;

  return (
    <section className="ui-has-sticky-bar">
      <div className="ui-dispatch-board">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 'var(--space-3)',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
            <BusLiveryEmblem />
            <div>
              <div
                className="ui-muted"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontWeight: 600,
                }}
              >
                <QrCode size={15} aria-hidden="true" />
                <span>
                  {data.targetType === 'bus' ? 'Bus Sticker Booking' : 'Route Stop Booking'}
                </span>
              </div>
              <h2
                style={{
                  margin: '2px 0 0 0',
                  fontSize: 'var(--text-xl)',
                  color: 'var(--color-ink-board-text)',
                }}
              >
                {t('qr.headerTitle', { operator: data.operatorName })}
              </h2>
            </div>
          </div>
          <Button variant="secondary" onClick={() => onNavigate('/')}>
            {t('nav.search')}
          </Button>
        </div>

        <ol
          aria-label="Booking steps"
          style={{
            listStyle: 'none',
            padding: 0,
            margin: 'var(--space-3) 0 0 0',
            display: 'flex',
            gap: 'var(--space-2)',
            flexWrap: 'wrap',
          }}
        >
          {[
            { step: 1, label: t('qr.stepTrip') },
            { step: 2, label: t('qr.stepDetails') },
            { step: 3, label: t('qr.stepPay') },
          ].map((item) => {
            const active = currentStep === item.step;
            const done = currentStep > item.step;
            return (
              <li key={item.step}>
                <Badge tone={done ? 'success' : active ? 'warning' : 'neutral'}>{item.label}</Badge>
              </li>
            );
          })}
        </ol>
      </div>

      {resumableTicketPath && (
        <Banner
          tone="info"
          title={t('qr.resumeBanner')}
          action={
            <Button variant="secondary" onClick={() => onNavigate(resumableTicketPath)}>
              {t('qr.resumeCta')}
            </Button>
          }
        >
          Tap Open my ticket to finish your payment or show your boarding code.
        </Banner>
      )}

      {error && <Banner tone="danger">{error}</Banner>}

      {data.trips.length === 0 ? (
        <EmptyState
          title="No upcoming departures on this QR code"
          description="This bus or route has no open trips scheduled right now."
          action={
            <Button variant="secondary" onClick={() => onNavigate('/')}>
              {t('myTickets.findBusCta')}
            </Button>
          }
        />
      ) : (
        <form id="qr-booking-form" onSubmit={(e) => void handleSubmit(e)}>
          <Card>
            <h3 style={{ marginTop: 0 }}>{t('qr.stepTrip')}</h3>

            {uniqueDates.length > 1 && (
              <div className="ui-field" style={{ marginBottom: 'var(--space-3)' }}>
                <span className="ui-label">Travel date</span>
                <div className="ui-row-actions">
                  {visibleDates.map((d) => (
                    <button
                      key={d}
                      type="button"
                      className={`ui-chip ${selectedDate === d ? 'ui-chip--active' : ''}`}
                      onClick={() => handleSelectDate(d)}
                    >
                      {formatDateShort(d)}
                    </button>
                  ))}
                  {uniqueDates.length > 5 && (
                    <button
                      type="button"
                      className="ui-chip"
                      onClick={() => setShowAllDates((v) => !v)}
                    >
                      {showAllDates ? 'Fewer dates' : `+${uniqueDates.length - 5} more dates`}
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="ui-field">
              <span className="ui-label">Available departures ({tripsForSelectedDate.length})</span>
              <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
                {tripsForSelectedDate.map((trip) => {
                  const selected = trip.id === selectedTripId;
                  const soldOut = trip.seatsAvailable < 1;
                  return (
                    <button
                      key={trip.id}
                      type="button"
                      onClick={() => handleSelectTrip(trip)}
                      aria-pressed={selected}
                      style={{
                        textAlign: 'left',
                        width: '100%',
                        padding: 'var(--space-3)',
                        borderRadius: 'var(--radius-md)',
                        border: selected
                          ? '2px solid var(--color-primary)'
                          : '1px solid var(--color-border)',
                        borderLeft: selected
                          ? '5px solid var(--color-primary)'
                          : '1px solid var(--color-border)',
                        background: selected ? 'var(--color-primary-soft)' : 'var(--color-surface)',
                        color: 'var(--color-text)',
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 'var(--space-3)',
                        flexWrap: 'wrap',
                        minHeight: '58px',
                      }}
                    >
                      <div>
                        <div
                          className="ui-display ui-tabular"
                          style={{ fontWeight: 700, fontSize: 'var(--text-lg)' }}
                        >
                          {formatTime12h(trip.departsAt)} · {formatDateShort(trip.serviceDate)}
                        </div>
                        <div className="ui-muted">
                          {trip.routeName} ({trip.busName})
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                        <LiveSeatPill
                          seatsAvailable={trip.seatsAvailable}
                          label={
                            soldOut
                              ? t('search.soldOut')
                              : t('search.seatsLeft', { count: trip.seatsAvailable })
                          }
                        />
                        <strong className="ui-display ui-tabular">
                          {formatPaiseToInr(trip.baseFarePaise)}
                        </strong>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedTrip && (
              <div className="ui-grid-form" style={{ marginTop: 'var(--space-3)' }}>
                <SelectField
                  label={t('booking.boardingLabel')}
                  value={boardingStopId}
                  onChange={(e) => handleBoardingChange(e.target.value)}
                >
                  {boardingOptions.map((s) => (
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
                  {alightingOptions.map((s) => (
                    <option key={s.stopId} value={s.stopId}>
                      {s.name} ({formatTime12h(s.estimatedAt)})
                    </option>
                  ))}
                </SelectField>

                <Stepper
                  label={t('booking.seatsLabel')}
                  value={seatsCount}
                  min={1}
                  max={Math.max(1, Math.min(20, selectedTrip.seatsAvailable))}
                  onChange={setSeatsCount}
                />
              </div>
            )}

            {selectedTrip?.refundPolicy && (
              <div style={{ marginTop: 'var(--space-3)' }}>
                <RefundPolicyTable policy={selectedTrip.refundPolicy} />
              </div>
            )}
          </Card>

          <Card>
            <h3 style={{ marginTop: 0 }}>{t('qr.stepDetails')}</h3>
            <div className="ui-grid-form">
              <TextField
                label={t('booking.passengerNameLabel')}
                placeholder={t('booking.passengerNamePlaceholder')}
                value={passengerName}
                onChange={(e) => setPassengerName(e.target.value)}
                required
              />
              <PhoneField
                label={t('booking.phoneLabel')}
                value={phoneDigits}
                onChangeDigits={(next) => {
                  setPhoneDigits(next);
                  setOtpSent(false);
                }}
                required
              />
            </div>

            {authedUser ? (
              <Banner tone="success" title={`Verified mobile: ${authedUser.phone}`}>
                You are ready to reserve your seat and pay.
              </Banner>
            ) : (
              <div
                style={{
                  padding: 'var(--space-3)',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--color-surface-subtle)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 'var(--space-2)' }}>
                  {t('booking.otpVerifyHeading')}
                </div>
                {!otpSent ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void requestOtp()}
                    loading={otpBusy}
                    disabled={phoneDigits.length !== 10}
                  >
                    {t('booking.otpSend')}
                  </Button>
                ) : (
                  <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
                    <div className="ui-muted">
                      {t('booking.otpSentNote', { phone: phoneDigits })}
                    </div>
                    <OTPInput label="Enter 6-digit OTP" value={otpCode} onChange={setOtpCode} />
                    <div className="ui-row-actions">
                      <Button
                        type="button"
                        onClick={() => void verifyOtp()}
                        loading={otpBusy}
                        disabled={otpCode.length !== 6}
                      >
                        {t('booking.otpVerify')}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => void requestOtp()}
                        disabled={otpBusy}
                      >
                        {t('booking.otpResend')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>

          <Card>
            <h3 style={{ marginTop: 0 }}>{t('qr.stepPay')}</h3>
            <PriceBreakdown
              unitFarePaise={unitFarePaise}
              seatsCount={seatsCount}
              totalPaise={totalPaise}
              defaultExpanded
            />
            <div
              className="ui-muted"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                marginTop: 'var(--space-3)',
              }}
            >
              <ShieldCheck size={16} aria-hidden="true" />
              <span>
                Seats are held for 5 minutes once you continue · {t('booking.trustFooter')}
              </span>
            </div>
          </Card>

          <StickyActionBar
            summaryTitle={formatInrIndian(totalPaise)}
            summarySubtitle={`${seatsCount} seat${seatsCount === 1 ? '' : 's'} · ${selectedTrip?.routeName ?? ''}`}
            action={
              <Button
                type="submit"
                variant="accent"
                fullWidth
                loading={busy}
                disabled={
                  !authedUser ||
                  !selectedTrip ||
                  selectedTrip.seatsAvailable < 1 ||
                  !passengerName.trim() ||
                  phoneDigits.length !== 10
                }
              >
                {t('booking.reservePayCta', { amount: formatPaiseToInr(totalPaise) })}
              </Button>
            }
          />
        </form>
      )}
    </section>
  );
}
