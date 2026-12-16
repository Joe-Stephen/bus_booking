import { formatPaiseToInr, type AuthUser } from '@bus-booking/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, getAccessToken, setAccessToken } from '../api';

interface MyBookingItem {
  id: string;
  groupId: string;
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

interface NotificationPrefs {
  pushEnabled: boolean;
  emailEnabled: boolean;
  smsEnabled: boolean;
  emailAddress: string | null;
  locale: 'en' | 'ml' | 'hi';
}

export function MyBookingsPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [phone, setPhone] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [code, setCode] = useState('');
  const [bookings, setBookings] = useState<MyBookingItem[]>([]);
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [prefSaved, setPrefSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBookings = useCallback(async () => {
    const [bookRes, prefRes] = await Promise.all([
      apiRequest<{ items: MyBookingItem[] }>('/me/bookings'),
      apiRequest<{ preferences: NotificationPrefs }>('/me/notification-preferences'),
    ]);
    setBookings(bookRes.items);
    setPrefs(prefRes.preferences);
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
              <div
                style={{
                  display: 'flex',
                  gap: '0.4rem',
                  justifyContent: 'flex-end',
                  flexWrap: 'wrap',
                }}
              >
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => onNavigate(`/bookings/${b.id}`)}
                >
                  {b.status === 'pending_payment' ? 'Resume Payment' : 'View Ticket'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => onNavigate(`/booking-groups/${b.groupId}`)}
                >
                  Group / Pass
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {prefs && (
        <div className="card">
          <h3>Notification Preferences</h3>
          {prefSaved && <div className="alert alert-success">{prefSaved}</div>}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              setPrefSaved(null);
              void apiRequest<{ preferences: NotificationPrefs }>('/me/notification-preferences', {
                method: 'PUT',
                body: JSON.stringify(prefs),
              })
                .then((res) => {
                  setPrefs(res.preferences);
                  setPrefSaved('Preferences saved.');
                })
                .catch((err: Error) => setError(err.message));
            }}
          >
            <div className="form-grid">
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input
                  type="checkbox"
                  checked={prefs.pushEnabled}
                  onChange={(e) => setPrefs({ ...prefs, pushEnabled: e.target.checked })}
                />
                Push Alerts (Reminders, Delays & Refunds)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input
                  type="checkbox"
                  checked={prefs.smsEnabled}
                  onChange={(e) => setPrefs({ ...prefs, smsEnabled: e.target.checked })}
                />
                SMS Confirmation Alerts
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input
                  type="checkbox"
                  checked={prefs.emailEnabled}
                  onChange={(e) => setPrefs({ ...prefs, emailEnabled: e.target.checked })}
                />
                Email Alerts
              </label>
              <label>
                Email Address (optional)
                <input
                  type="email"
                  value={prefs.emailAddress ?? ''}
                  onChange={(e) => setPrefs({ ...prefs, emailAddress: e.target.value || null })}
                  placeholder="you@example.com"
                />
              </label>
            </div>
            <button type="submit" className="btn btn-secondary btn-small">
              Save Preferences
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
