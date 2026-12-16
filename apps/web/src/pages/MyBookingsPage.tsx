import { formatPaiseToInr, type AuthUser } from '@bus-booking/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, getAccessToken, setAccessToken } from '../api';

interface MyBookingItem {
  id: string;
  tripId: string;
  operatorName: string;
  routeName: string;
  serviceDate: string;
  boardingStopName: string;
  alightingStopName: string;
  seatsCount: number;
  amountPaise: number;
  status: string;
  ticketCode: string;
}

export function MyBookingsPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [phone, setPhone] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [code, setCode] = useState('');
  const [bookings, setBookings] = useState<MyBookingItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadBookings = useCallback(async () => {
    const res = await apiRequest<{ items: MyBookingItem[] }>('/me/bookings');
    setBookings(res.items);
  }, []);

  useEffect(() => {
    if (getAccessToken()) {
      void apiRequest<{ user: AuthUser }>('/auth/me')
        .then((res) => {
          setUser(res.user);
          return loadBookings();
        })
        .catch(() => setUser(null));
    }
  }, [loadBookings]);

  async function requestOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone }),
      });
      setOtpSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request OTP');
    }
  }

  async function verifyOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ phone, code }),
      });
      setAccessToken(res.accessToken);
      setUser(res.user);
      await loadBookings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to verify OTP');
    }
  }

  if (!user) {
    return (
      <section className="card">
        <h2>My Tickets</h2>
        {error && <div className="alert alert-error">{error}</div>}
        {!otpSent ? (
          <form onSubmit={(e) => void requestOtp(e)}>
            <div className="form-grid">
              <label>
                Phone Number
                <input
                  type="tel"
                  placeholder="+919876543210"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                />
              </label>
            </div>
            <button className="btn" type="submit">
              Send OTP
            </button>
          </form>
        ) : (
          <form onSubmit={(e) => void verifyOtp(e)}>
            <div className="form-grid">
              <label>
                6-Digit OTP
                <input value={code} onChange={(e) => setCode(e.target.value)} required />
              </label>
            </div>
            <button className="btn" type="submit">
              Verify & View Tickets
            </button>
          </form>
        )}
      </section>
    );
  }

  return (
    <section>
      <div className="card">
        <h2>My Tickets ({bookings.length})</h2>
        {error && <div className="alert alert-error">{error}</div>}
        {bookings.length === 0 && <p className="muted">No bookings found yet.</p>}
        {bookings.map((b) => (
          <div
            key={b.id}
            style={{
              padding: '0.75rem 0',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.5rem',
            }}
          >
            <div>
              <strong>{b.operatorName}</strong> — {b.routeName}
              <div className="muted">
                {b.boardingStopName} → {b.alightingStopName} | {b.serviceDate} | Code:{' '}
                <strong>{b.ticketCode}</strong>
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div>
                <strong>{formatPaiseToInr(b.amountPaise)}</strong> ({b.status})
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => onNavigate(`/bookings/${b.id}`)}
              >
                {b.status === 'pending_payment' ? 'Resume Payment' : 'View Ticket'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
