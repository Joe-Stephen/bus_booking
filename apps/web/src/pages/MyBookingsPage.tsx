import type { AuthUser } from '@bus-booking/shared';
import { Bell, Calendar, MapPin, ShieldCheck, Ticket } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest, getAccessToken, setAccessToken } from '../api';
import { formatDateShort, formatInrIndian, plainBookingStatus, t } from '../i18n';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  ErrorState,
  ListItem,
  OTPInput,
  PhoneField,
  Skeleton,
  StatusChip,
  Tabs,
  TextField,
  Toast,
  toE164IndianPhone,
} from '../ui';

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
  const [checkingAuth, setCheckingAuth] = useState(() => Boolean(getAccessToken()));
  const [phoneDigits, setPhoneDigits] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [bookings, setBookings] = useState<MyBookingItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [activeTab, setActiveTab] = useState<'upcoming' | 'past'>('upcoming');
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [prefSaved, setPrefSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBookings = useCallback(async () => {
    setLoadingList(true);
    try {
      const [bookRes, prefRes] = await Promise.all([
        apiRequest<{ items: MyBookingItem[] }>('/me/bookings'),
        apiRequest<{ preferences: NotificationPrefs }>('/me/notification-preferences'),
      ]);
      setBookings(bookRes.items);
      setPrefs(prefRes.preferences);
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (getAccessToken()) {
      void apiRequest<{ user: AuthUser }>('/auth/me')
        .then((res) => {
          setUser(res.user);
          return loadBookings();
        })
        .catch(() => setUser(null))
        .finally(() => setCheckingAuth(false));
    } else {
      setCheckingAuth(false);
    }
  }, [loadBookings]);

  async function requestOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiRequest('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone: toE164IndianPhone(phoneDigits) }),
      });
      setOtpSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request OTP');
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ phone: toE164IndianPhone(phoneDigits), code }),
      });
      setAccessToken(res.accessToken);
      setUser(res.user);
      await loadBookings();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "That OTP didn't match. Check the code and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (checkingAuth) {
    return (
      <section>
        <Skeleton variant="card" />
        <Skeleton variant="card" />
      </section>
    );
  }

  if (!user) {
    return (
      <Card>
        <h2 style={{ marginTop: 0, marginBottom: 'var(--space-1)' }}>{t('nav.myTickets')}</h2>
        <p className="ui-muted" style={{ marginTop: 0, marginBottom: 'var(--space-4)' }}>
          Enter the mobile number you booked with to view tickets, track your bus, or cancel.
        </p>
        {error && <Banner tone="danger">{error}</Banner>}
        {!otpSent ? (
          <form onSubmit={(e) => void requestOtp(e)}>
            <div style={{ marginBottom: 'var(--space-4)', maxWidth: 420 }}>
              <PhoneField
                label={t('booking.phoneLabel')}
                value={phoneDigits}
                onChangeDigits={setPhoneDigits}
              />
            </div>
            <Button type="submit" loading={busy} disabled={phoneDigits.length < 10}>
              {t('booking.otpSend')}
            </Button>
          </form>
        ) : (
          <form onSubmit={(e) => void verifyOtp(e)}>
            <p className="ui-muted" style={{ marginTop: 0 }}>
              {t('booking.otpSentNote', { phone: phoneDigits })}
            </p>
            <div style={{ marginBottom: 'var(--space-4)' }}>
              <OTPInput value={code} onChange={setCode} />
            </div>
            <div className="ui-row-actions">
              <Button type="submit" loading={busy} disabled={code.length < 6}>
                {t('booking.otpVerify')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setOtpSent(false);
                  setCode('');
                }}
              >
                Change number
              </Button>
            </div>
          </form>
        )}
      </Card>
    );
  }

  const upcomingStatuses = new Set(['held', 'pending_payment', 'confirmed']);
  const upcomingBookings = bookings.filter((b) => upcomingStatuses.has(b.status));
  const pastBookings = bookings.filter((b) => !upcomingStatuses.has(b.status));
  const visibleBookings = activeTab === 'upcoming' ? upcomingBookings : pastBookings;

  return (
    <section>
      {error && <ErrorState message={error} onRetry={() => void loadBookings()} />}

      <Card>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 'var(--space-2)',
            marginBottom: 'var(--space-3)',
          }}
        >
          <h2 style={{ margin: 0 }}>{t('nav.myTickets')}</h2>
          <Button variant="secondary" onClick={() => onNavigate('/')}>
            {t('myTickets.findBusCta')}
          </Button>
        </div>

        <Tabs
          label="Ticket categories"
          value={activeTab}
          onChange={setActiveTab}
          items={[
            { id: 'upcoming', label: t('myTickets.upcomingTab'), count: upcomingBookings.length },
            { id: 'past', label: t('myTickets.pastTab'), count: pastBookings.length },
          ]}
        />

        {loadingList ? (
          <>
            <Skeleton variant="card" />
            <Skeleton variant="card" />
          </>
        ) : visibleBookings.length === 0 ? (
          <EmptyState
            title={
              activeTab === 'upcoming' ? t('myTickets.emptyUpcoming') : t('myTickets.emptyPast')
            }
            description={t('search.subheading')}
            action={
              activeTab === 'upcoming' ? (
                <Button onClick={() => onNavigate('/')}>{t('myTickets.findBusCta')}</Button>
              ) : undefined
            }
          />
        ) : (
          visibleBookings.map((b) => (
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
                <div style={{ minWidth: 0, flex: '1 1 220px' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 'var(--space-2)',
                      flexWrap: 'wrap',
                      marginBottom: 'var(--space-1)',
                    }}
                  >
                    <StatusChip status={b.status} label={plainBookingStatus(b.status)} />
                    <span className="ui-muted">
                      <Calendar size={14} aria-hidden="true" style={{ verticalAlign: 'middle' }} />{' '}
                      {formatDateShort(b.serviceDate)}
                    </span>
                  </div>
                  <div style={{ fontWeight: 700 }}>
                    {b.boardingStopName} → {b.alightingStopName}
                  </div>
                  <div className="ui-muted">
                    {b.operatorName} · {b.routeName} · {b.seatsCount} seat(s) · Code{' '}
                    <strong>{b.ticketCode}</strong>
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    gap: 'var(--space-2)',
                  }}
                >
                  <div style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>
                    {formatInrIndian(b.amountPaise)}
                  </div>
                  <div className="ui-row-actions">
                    {b.status === 'confirmed' && (
                      <Button variant="secondary" onClick={() => onNavigate(`/track/${b.tripId}`)}>
                        <MapPin size={16} aria-hidden="true" />
                        <span>{t('ticket.trackBus')}</span>
                      </Button>
                    )}
                    <Button onClick={() => onNavigate(`/bookings/${b.id}`)}>
                      <Ticket size={16} aria-hidden="true" />
                      <span>
                        {b.status === 'pending_payment' ? t('booking.retryPayment') : 'View ticket'}
                      </span>
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => onNavigate(`/booking-groups/${b.groupId}`)}
                    >
                      Pass details
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          ))
        )}
      </Card>

      {prefs && (
        <Card>
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bell size={18} aria-hidden="true" />
            <span>Notification Preferences</span>
          </h3>
          <Toast message={prefSaved} onClose={() => setPrefSaved(null)} />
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
                  setPrefSaved('Notification preferences updated.');
                })
                .catch((err: Error) => setError(err.message));
            }}
          >
            <div className="ui-grid-form">
              <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                <input
                  type="checkbox"
                  checked={prefs.pushEnabled}
                  onChange={(e) => setPrefs({ ...prefs, pushEnabled: e.target.checked })}
                />
                <span>Push alerts (reminders, delays & refunds)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                <input
                  type="checkbox"
                  checked={prefs.smsEnabled}
                  onChange={(e) => setPrefs({ ...prefs, smsEnabled: e.target.checked })}
                />
                <span>SMS confirmation alerts</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                <input
                  type="checkbox"
                  checked={prefs.emailEnabled}
                  onChange={(e) => setPrefs({ ...prefs, emailEnabled: e.target.checked })}
                />
                <span>Email alerts</span>
              </label>
              <TextField
                label="Email address (optional)"
                type="email"
                value={prefs.emailAddress ?? ''}
                onChange={(e) => setPrefs({ ...prefs, emailAddress: e.target.value || null })}
                placeholder="you@example.com"
              />
            </div>
            <Button type="submit" variant="secondary">
              Save Preferences
            </Button>
          </form>
        </Card>
      )}

      <ListItem
        title={
          <span
            className="ui-muted"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <ShieldCheck size={16} aria-hidden="true" />
            <span>{t('booking.trustFooter')}</span>
          </span>
        }
      />
    </section>
  );
}
