import type { AuthUser } from '@bus-booking/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { io, type Socket } from 'socket.io-client';
import { apiRequest, getAccessToken, setAccessToken } from '../api';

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

const OFFLINE_BUFFER_KEY = 'bus_booking_driver_gps_buffer';

export function DriverPage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [trips, setTrips] = useState<DriverTripItem[]>([]);
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [intervalMs, setIntervalMs] = useState(30_000);
  const [gpsStatus, setGpsStatus] = useState<string>('Idle');
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wakeLocked, setWakeLocked] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const lastEmitMsRef = useRef<number>(0);

  const loadTrips = useCallback(async () => {
    const res = await apiRequest<{ items: DriverTripItem[] }>('/driver/trips/today');
    setTrips(res.items);
    const live = res.items.find((t) => t.status === 'in_progress');
    if (live) setActiveTripId(live.id);
  }, []);

  useEffect(() => {
    if (getAccessToken()) {
      void apiRequest<{ user: AuthUser }>('/auth/me')
        .then((res) => {
          if (res.user.role === 'driver') {
            setUser(res.user);
            return loadTrips();
          }
          return undefined;
        })
        .catch(() => setUser(null));
    }
  }, [loadTrips]);

  // Connect driver socket and maintain WakeLock + Geolocation watch when a trip is active
  useEffect(() => {
    if (!user || !activeTripId) return;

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

    // Flush any buffered offline GPS points on reconnect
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

    // Screen Wake Lock warning / handling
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
          setWarning('Keep screen on — mobile browsers pause GPS if screen locks.');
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
          setGpsStatus(
            `Sharing (${Math.round(intervalMs / 1000)}s) • ${ping.lat.toFixed(4)}, ${ping.lng.toFixed(4)}`,
          );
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
            setWarning('GPS permission denied. Enable location access to share bus position.');
          } else {
            setWarning(`GPS signal lost: ${geoErr.message}`);
          }
          setGpsStatus('GPS Error');
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
      );
    } else {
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
    try {
      const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ phone, password }),
      });
      if (res.user.role !== 'driver') {
        setError('This portal is for assigned drivers only.');
        return;
      }
      setAccessToken(res.accessToken);
      setUser(res.user);
      await loadTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Driver login failed');
    }
  }

  async function startTrip(tripId: string) {
    setError(null);
    try {
      await apiRequest(`/driver/trips/${tripId}/start`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setActiveTripId(tripId);
      await loadTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start trip');
    }
  }

  async function endTrip(tripId: string) {
    setError(null);
    try {
      await apiRequest(`/driver/trips/${tripId}/end`, { method: 'POST', body: JSON.stringify({}) });
      setActiveTripId(null);
      setGpsStatus('Idle');
      await loadTrips();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to end trip');
    }
  }

  if (!user) {
    return (
      <section className="card">
        <h2>Driver Trip Portal</h2>
        {error && <div className="alert alert-error">{error}</div>}
        <form onSubmit={(e) => void handleLogin(e)}>
          <div className="form-grid">
            <label>
              Driver Phone
              <input
                type="tel"
                placeholder="+919222222222"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>
          </div>
          <button className="btn" type="submit">
            Driver Sign In
          </button>
        </form>
      </section>
    );
  }

  return (
    <section className="card">
      <h2 style={{ marginTop: 0 }}>Driver Dashboard — {user.name ?? user.phone}</h2>
      <div className="muted" style={{ marginBottom: '0.5rem' }}>
        GPS Status: <strong>{gpsStatus}</strong> | Screen Wake Lock:{' '}
        <strong>{wakeLocked ? 'ON' : 'OFF'}</strong>
      </div>
      {warning && <div className="alert alert-error">{warning}</div>}
      {error && <div className="alert alert-error">{error}</div>}

      {trips.length === 0 && <p className="muted">No trips assigned for today.</p>}
      <div style={{ display: 'grid', gap: '0.75rem', marginTop: '0.75rem' }}>
        {trips.map((t) => (
          <div key={t.id} className="card">
            <div>
              <strong>{t.routeName}</strong> ({t.busRegNo})
            </div>
            <div className="muted">
              Date: {t.serviceDate} | Status: <strong>{t.status}</strong>
            </div>
            <div style={{ marginTop: '0.75rem', display: 'flex', gap: '0.5rem' }}>
              {t.status === 'scheduled' && (
                <button
                  type="button"
                  className="btn"
                  style={{ minHeight: '48px', fontSize: '1rem', width: '100%' }}
                  onClick={() => void startTrip(t.id)}
                >
                  Start Trip & Share GPS
                </button>
              )}
              {t.status === 'in_progress' && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ minHeight: '48px', fontSize: '1rem', width: '100%' }}
                  onClick={() => void endTrip(t.id)}
                >
                  End Trip
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
