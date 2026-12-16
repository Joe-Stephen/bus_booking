import { formatPaiseToInr, type AuthUser } from '@bus-booking/shared';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { apiRequest, getAccessToken, setAccessToken } from '../api';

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
  const [selectedTripId, setSelectedTripId] = useState('');
  const [boardingStopId, setBoardingStopId] = useState('');
  const [alightingStopId, setAlightingStopId] = useState('');
  const [seatsCount, setSeatsCount] = useState(1);
  const [passengerName, setPassengerName] = useState('');
  const [passengerPhone, setPassengerPhone] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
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
        .then((res) => setAuthedUser(res.user))
        .catch(() => setAuthedUser(null));
    }
  }, []);

  useEffect(() => {
    void apiRequest<QrResolution>(`/q/${encodeURIComponent(qrToken)}`)
      .then((res) => {
        setData(res);
        const firstTrip = res.trips[0];
        if (firstTrip) {
          setSelectedTripId(firstTrip.id);
          const firstStop = firstTrip.stops[0];
          const lastStop = firstTrip.stops[firstTrip.stops.length - 1];
          if (firstStop && lastStop) {
            setBoardingStopId(firstStop.stopId);
            setAlightingStopId(lastStop.stopId);
          }
        }
      })
      .catch((err: Error) => setError(err.message));
  }, [qrToken]);

  const selectedTrip = useMemo(
    () => data?.trips.find((t) => t.id === selectedTripId) ?? null,
    [data, selectedTripId],
  );

  const unitFarePaise = useMemo(() => {
    if (!selectedTrip) return 0;
    const match = selectedTrip.stopFares.find(
      (sf) => sf.fromStopId === boardingStopId && sf.toStopId === alightingStopId,
    );
    return match ? match.farePaise : selectedTrip.baseFarePaise;
  }, [selectedTrip, boardingStopId, alightingStopId]);

  async function requestOtp() {
    setError(null);
    try {
      await apiRequest('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone: passengerPhone, purpose: 'guest_checkout' }),
      });
      setOtpSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP request failed');
    }
  }

  async function verifyOtp() {
    setError(null);
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ phone: passengerPhone, code: otpCode, name: passengerName }),
      });
      setAccessToken(res.accessToken);
      setAuthedUser(res.user);
      setOtpSent(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed');
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedTrip || !authedUser) return;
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
          passengerName,
          passengerPhone,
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

  if (error && !data) {
    return (
      <section className="card">
        <h2>QR Booking</h2>
        <div className="alert alert-error">{error}</div>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="card">
        <p>Loading bus departures...</p>
      </section>
    );
  }

  return (
    <section>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>{data.operatorName} — Quick QR Booking</h2>
        <p className="muted">Book without installing an app.</p>
        {resumableTicketPath && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigate(resumableTicketPath)}
          >
            Resume Recent Ticket / Payment
          </button>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {data.trips.length === 0 ? (
        <div className="card">
          <p className="muted">No upcoming departures found for this QR code.</p>
        </div>
      ) : (
        <div className="card">
          <form onSubmit={(e) => void handleSubmit(e)}>
            <div className="form-grid">
              <label>
                Select Departure
                <select
                  value={selectedTripId}
                  onChange={(e) => {
                    const next = data.trips.find((t) => t.id === e.target.value);
                    setSelectedTripId(e.target.value);
                    if (next?.stops[0] && next.stops[next.stops.length - 1]) {
                      setBoardingStopId(next.stops[0].stopId);
                      setAlightingStopId(next.stops[next.stops.length - 1]!.stopId);
                    }
                  }}
                >
                  {data.trips.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.serviceDate} — {t.routeName} ({t.seatsAvailable} seats left)
                    </option>
                  ))}
                </select>
              </label>

              {selectedTrip && (
                <>
                  <label>
                    Boarding Stop
                    <select
                      value={boardingStopId}
                      onChange={(e) => setBoardingStopId(e.target.value)}
                    >
                      {selectedTrip.stops.slice(0, -1).map((s) => (
                        <option key={s.stopId} value={s.stopId}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Alighting Stop
                    <select
                      value={alightingStopId}
                      onChange={(e) => setAlightingStopId(e.target.value)}
                    >
                      {selectedTrip.stops
                        .filter(
                          (s) =>
                            s.seq >
                            (selectedTrip.stops.find((b) => b.stopId === boardingStopId)?.seq ?? 0),
                        )
                        .map((s) => (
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
                      max={Math.max(1, Math.min(20, selectedTrip.seatsAvailable))}
                      value={seatsCount}
                      onChange={(e) => setSeatsCount(Number(e.target.value))}
                      required
                    />
                  </label>
                </>
              )}

              <label>
                Your Name
                <input
                  value={passengerName}
                  onChange={(e) => setPassengerName(e.target.value)}
                  required
                />
              </label>

              <label>
                Mobile Phone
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
                {!otpSent ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void requestOtp()}
                    disabled={!passengerPhone}
                  >
                    Send OTP
                  </button>
                ) : (
                  <div
                    style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap' }}
                  >
                    <label>
                      Enter 6-digit OTP
                      <input value={otpCode} onChange={(e) => setOtpCode(e.target.value)} />
                    </label>
                    <button type="button" className="btn" onClick={() => void verifyOtp()}>
                      Verify OTP
                    </button>
                  </div>
                )}
              </div>
            )}

            <div style={{ marginBottom: '0.75rem' }}>
              <strong>Total: {formatPaiseToInr(unitFarePaise * seatsCount)}</strong>
            </div>

            <button
              className="btn"
              type="submit"
              disabled={busy || !authedUser || !selectedTrip || selectedTrip.seatsAvailable < 1}
            >
              Proceed to Ticket & Pay
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
