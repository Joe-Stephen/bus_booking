import type { AuthUser } from '@bus-booking/shared';
import { Bus, LogOut, Navigation, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { io, type Socket } from 'socket.io-client';
import { apiRequest, getAccessToken, setAccessToken } from '../api';
import { formatDateShort, plainTripStatus, t } from '../i18n';
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  PhoneField,
  StatusChip,
  TextField,
  normalizeIndianPhoneDigits,
  toE164IndianPhone,
} from '../ui';

interface DriverTripItem {
  id: string;
  routeName: string;
  busRegNo: string;
  busName: string;
  serviceDate: string;
  departsAt: string;
  status: string;
}

interface QueuedPing {
  tripId: string;
  lat: number;
  lng: number;
  speed: number | null;
  heading: number | null;
  accuracy: number | null;
  ts: number;
}

const OFFLINE_BUFFER_KEY = 'driver_gps_buffer_v1';

export function DriverPage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [phoneDigits, setPhoneDigits] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [trips, setTrips] = useState<DriverTripItem[]>([]);
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [gpsState, setGpsState] = useState<'idle' | 'sharing' | 'denied' | 'error'>('idle');
  const [gpsCoords, setGpsCoords] = useState<string | null>(null);
  const [intervalMs, setIntervalMs] = useState(5000);
  const [wakeLocked, setWakeLocked] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [confirmEndTrip, setConfirmEndTrip] = useState<DriverTripItem | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const lastEmitMsRef = useRef(0);

  const loadTrips = useCallback(async () => {
    const res = await apiRequest<{ items: DriverTripItem[] }>('/driver/trips/today');
    setTrips(res.items);
    const live = res.items.find((item) => item.status === 'in_progress');
    setActiveTripId(live ? live.id : null);
  }, []);

  useEffect(() => {
    if (getAccessToken()) {
      void apiRequest<{ user: AuthUser }>('/auth/me')
        .then((res) => {
          if (res.user.role === 'driver') {
            setUser(res.user);
            setPhoneDigits(normalizeIndianPhoneDigits(res.user.phone));
            return loadTrips();
          }
          return undefined;
        })
        .catch(() => setUser(null));
    }
  }, [loadTrips]);

  useEffect(() => {
    if (!user || !activeTripId) {
      setGpsState('idle');
      setGpsCoords(null);
      return undefined;
    }

    const socket = io({
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      auth: { token: getAccessToken() ?? undefined },
    });
    socketRef.current = socket;
    socket.emit('driver:join', { tripId: activeTripId });

    socket.on('driver:config', (cfg: { tripId: string; intervalMs: number }) => {
      if (cfg.tripId === activeTripId) {
        setIntervalMs(cfg.intervalMs);
      }
    });
    socket.on('driver:error', (err: { message?: string }) => {
      if (err.message) setWarning(err.message);
    });

    socket.on('connect', () => {
      socket.emit('driver:join', { tripId: activeTripId });
      try {
        const raw = localStorage.getItem(OFFLINE_BUFFER_KEY);
        const queued: QueuedPing[] = raw ? (JSON.parse(raw) as QueuedPing[]) : [];
        if (queued.length > 0) {
          for (const ping of queued.slice(-10)) {
            socket.emit('driver:location', ping);
          }
          localStorage.removeItem(OFFLINE_BUFFER_KEY);
        }
      } catch {
        // Ignore storage errors
      }
    });

    let wakeSentinel: { release: () => Promise<void> } | null = null;
    const navAny = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (navAny.wakeLock) {
      void navAny.wakeLock
        .request('screen')
        .then((sentinel) => {
          wakeSentinel = sentinel;
          setWakeLocked(true);
        })
        .catch(() => {
          setWakeLocked(false);
          setWarning(t('driver.wakeLockOff'));
        });
    }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setWarning('App backgrounded — mobile browsers may suspend live GPS updates.');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    let watchId: number | null = null;
    if ('geolocation' in navigator) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const now = Date.now();
          if (now - lastEmitMsRef.current < intervalMs - 500) return;
          lastEmitMsRef.current = now;

          const ping: QueuedPing = {
            tripId: activeTripId,
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            speed: pos.coords.speed,
            heading: pos.coords.heading,
            accuracy: pos.coords.accuracy,
            ts: now,
          };
          setGpsState('sharing');
          setGpsCoords(`${ping.lat.toFixed(4)}, ${ping.lng.toFixed(4)}`);
          setWarning(null);

          if (socket.connected) {
            socket.emit('driver:location', ping);
          } else {
            try {
              const raw = localStorage.getItem(OFFLINE_BUFFER_KEY);
              const prev: QueuedPing[] = raw ? (JSON.parse(raw) as QueuedPing[]) : [];
              localStorage.setItem(OFFLINE_BUFFER_KEY, JSON.stringify([...prev.slice(-19), ping]));
            } catch {
              // Ignore storage errors
            }
          }
        },
        (geoErr) => {
          if (geoErr.code === 1) {
            setGpsState('denied');
            setWarning(null);
          } else {
            setGpsState('error');
            setWarning(`GPS signal lost: ${geoErr.message}`);
          }
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
      );
    } else {
      setGpsState('error');
      setWarning('Geolocation is not supported in this browser.');
    }

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (watchId !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchId);
      }
      void wakeSentinel?.release();
      setWakeLocked(false);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user, activeTripId, intervalMs]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoginBusy(true);
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone: toE164IndianPhone(phoneDigits), password }),
      });
      if (res.user.role !== 'driver') {
        setError('This portal is for assigned drivers only.');
        return;
      }
      setAccessToken(res.accessToken);
      setUser(res.user);
      await loadTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Driver sign in failed');
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    await apiRequest('/auth/logout', { method: 'POST' });
    setAccessToken(null);
    setUser(null);
    setActiveTripId(null);
    setTrips([]);
  }

  async function startTrip(tripId: string) {
    setError(null);
    setActionBusy(true);
    try {
      await apiRequest(`/driver/trips/${tripId}/start`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setActiveTripId(tripId);
      await loadTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start trip');
    } finally {
      setActionBusy(false);
    }
  }

  async function endTrip(tripId: string) {
    setError(null);
    setActionBusy(true);
    try {
      await apiRequest(`/driver/trips/${tripId}/end`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setConfirmEndTrip(null);
      setActiveTripId(null);
      setGpsState('idle');
      setGpsCoords(null);
      await loadTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to end trip');
    } finally {
      setActionBusy(false);
    }
  }

  if (!user) {
    return (
      <section className="ui-stack">
        <div className="ui-dispatch-board">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <Bus size={22} aria-hidden="true" color="var(--color-sunlight-bg)" />
            <h2 style={{ margin: 0, fontSize: 'var(--text-xl)' }}>{t('driver.title')}</h2>
          </div>
          <p style={{ margin: 'var(--space-1) 0 0', opacity: 0.9, fontSize: 'var(--text-sm)' }}>
            High-contrast driving screen for live GPS trip updates.
          </p>
        </div>

        <Card>
          {error && <Banner tone="danger">{error}</Banner>}

          <form onSubmit={(e) => void handleLogin(e)}>
            <div className="ui-grid-form">
              <PhoneField
                label="Driver mobile number"
                value={phoneDigits}
                onChangeDigits={setPhoneDigits}
                required
              />
              <TextField
                label="Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <div style={{ marginTop: 'var(--space-3)' }}>
              <Button
                sunlight
                type="submit"
                fullWidth
                loading={loginBusy}
                style={{ minHeight: '60px' }}
              >
                Driver Sign In
              </Button>
            </div>
          </form>
        </Card>
      </section>
    );
  }

  const gpsTitle =
    gpsState === 'denied'
      ? t('driver.gpsDenied')
      : gpsState === 'error'
        ? t('driver.gpsWaiting')
        : activeTripId
          ? gpsState === 'sharing'
            ? t('driver.gpsActive')
            : t('driver.gpsWaiting')
          : 'GPS ready — start a trip below to broadcast live location';

  return (
    <section className="ui-stack">
      <div className="ui-dispatch-board">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 'var(--space-2)',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 'var(--text-xl)' }}>{t('driver.title')}</h2>
            <div style={{ opacity: 0.88, fontSize: 'var(--text-sm)', marginTop: '2px' }}>
              {user.name ?? user.phone}
            </div>
          </div>
          <Button
            variant="secondary"
            onClick={() => void handleLogout()}
            style={{
              background: 'rgba(255,255,255,0.14)',
              borderColor: 'rgba(255,255,255,0.34)',
              color: '#ffffff',
            }}
          >
            <LogOut size={16} aria-hidden="true" />
            <span>{t('common.logout')}</span>
          </Button>
        </div>
      </div>

      <Card>
        <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
          <Banner
            tone={
              gpsState === 'denied' || gpsState === 'error'
                ? 'danger'
                : activeTripId && gpsState === 'sharing'
                  ? 'success'
                  : 'info'
            }
          >
            <strong>{gpsTitle}</strong>
          </Banner>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              flexWrap: 'wrap',
            }}
          >
            {gpsCoords && (
              <Badge tone="neutral">
                <Navigation size={13} aria-hidden="true" />
                <span>
                  {Math.round(intervalMs / 1000)}s · {gpsCoords}
                </span>
              </Badge>
            )}
            <Badge tone={wakeLocked ? 'success' : 'warning'}>
              <Smartphone size={13} aria-hidden="true" />
              <span>{wakeLocked ? t('driver.wakeLockOn') : t('driver.wakeLockOff')}</span>
            </Badge>
          </div>

          {warning && <Banner tone="warning">{warning}</Banner>}
          {error && <Banner tone="danger">{error}</Banner>}
        </div>
      </Card>

      {trips.length === 0 ? (
        <EmptyState
          title={t('driver.noTripsToday')}
          description="Check with your operator admin if a trip needs to be assigned to your bus."
        />
      ) : (
        <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
          {trips.map((trip) => (
            <Card key={trip.id}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 'var(--space-2)',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>
                    {trip.routeName}
                  </div>
                  <div className="ui-muted">
                    {trip.busRegNo} ({trip.busName}) · {formatDateShort(trip.serviceDate)}
                  </div>
                </div>
                <StatusChip status={trip.status} label={plainTripStatus(trip.status)} />
              </div>

              <div style={{ marginTop: 'var(--space-3)' }}>
                {trip.status === 'scheduled' && (
                  <Button
                    sunlight
                    fullWidth
                    loading={actionBusy}
                    style={{ minHeight: '60px', fontSize: 'var(--text-md)' }}
                    onClick={() => void startTrip(trip.id)}
                  >
                    {t('driver.startTrip')}
                  </Button>
                )}
                {trip.status === 'in_progress' && (
                  <Button
                    variant="danger"
                    fullWidth
                    style={{ minHeight: '60px', fontSize: 'var(--text-md)' }}
                    onClick={() => setConfirmEndTrip(trip)}
                  >
                    {t('driver.endTrip')}
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmEndTrip)}
        title={t('driver.endConfirmTitle')}
        description={t('driver.endConfirmBody', { route: confirmEndTrip?.routeName ?? '' })}
        confirmLabel={t('driver.endConfirmCta')}
        danger
        busy={actionBusy}
        onCancel={() => setConfirmEndTrip(null)}
        onConfirm={() => {
          if (confirmEndTrip) void endTrip(confirmEndTrip.id);
        }}
      />
    </section>
  );
}
