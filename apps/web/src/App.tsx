import { APP_TIMEZONE, formatPaiseToInr } from '@bus-booking/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from './api';
import { AdminDashboard } from './pages/AdminDashboard';
import { DriverPage } from './pages/DriverPage';
import { LegalPage } from './pages/LegalPages';
import { MyBookingsPage } from './pages/MyBookingsPage';
import { OperatorDashboard } from './pages/OperatorDashboard';
import { QrBookingPage } from './pages/QrBookingPage';
import { RecurringGroupPage } from './pages/RecurringGroupPage';
import { TicketPage } from './pages/TicketPage';
import { TrackingPage } from './pages/TrackingPage';
import { TripBookingPage } from './pages/TripBookingPage';

interface PublicTripSummary {
  id: string;
  operatorName: string;
  routeName: string;
  busName: string;
  serviceDate: string;
  boardingDepartsAt: string;
  boardingStop: { name: string } | null;
  alightingStop: { name: string } | null;
  seatsAvailable: number;
  seatsTotal: number;
  farePaise: number;
}

export function App({ initialPath }: { initialPath?: string } = {}) {
  const [path, setPath] = useState(
    () => initialPath ?? (typeof window !== 'undefined' ? window.location.pathname : '/'),
  );
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [date, setDate] = useState('');
  const [trips, setTrips] = useState<PublicTripSummary[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  function navigate(next: string) {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', next);
    }
    setPath(next);
  }

  async function searchTrips(e?: FormEvent) {
    if (e) e.preventDefault();
    setSearchError(null);
    const params = new URLSearchParams();
    if (from.trim()) params.set('from', from.trim());
    if (to.trim()) params.set('to', to.trim());
    if (date) params.set('date', date);
    try {
      const res = await apiRequest<{ items: PublicTripSummary[] }>(`/trips?${params.toString()}`);
      setTrips(res.items);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Failed to load trips');
    }
  }

  const tripMatch = /^\/trips\/([^/]+)$/.exec(path);
  const bookingMatch = /^\/bookings\/([^/]+)$/.exec(path);
  const groupMatch = /^\/booking-groups\/([^/]+)$/.exec(path);
  const trackMatch = /^\/track\/([^/?]+)$/.exec(path.split('?')[0] ?? path);
  const qrMatch = /^\/q\/([^/]+)$/.exec(path);
  const ticketMatch = /^\/t\/([^/]+)$/.exec(path);
  const trackTicketToken =
    typeof window !== 'undefined'
      ? (new URLSearchParams(window.location.search).get('ticketToken') ?? undefined)
      : undefined;

  return (
    <main className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="top-nav">
        <div>
          <h1 style={{ margin: 0, fontSize: '1.3rem' }}>Bus Booking Platform</h1>
          <div className="muted">Timezone: {APP_TIMEZONE}</div>
        </div>
        <nav className="nav-links">
          <button
            type="button"
            className={`btn btn-small ${path === '/' ? '' : 'btn-secondary'}`}
            onClick={() => navigate('/')}
          >
            Search Trips
          </button>
          <button
            type="button"
            className={`btn btn-small ${path === '/my-bookings' ? '' : 'btn-secondary'}`}
            onClick={() => navigate('/my-bookings')}
          >
            My Tickets
          </button>
          <button
            type="button"
            className={`btn btn-small ${path.startsWith('/operator') ? '' : 'btn-secondary'}`}
            onClick={() => navigate('/operator')}
          >
            Operator Portal
          </button>
          <button
            type="button"
            className={`btn btn-small ${path.startsWith('/driver') ? '' : 'btn-secondary'}`}
            onClick={() => navigate('/driver')}
          >
            Driver
          </button>
        </nav>
      </header>

      <div id="main-content">
        {path === '/terms' ? (
          <LegalPage kind="terms" />
        ) : path === '/privacy' ? (
          <LegalPage kind="privacy" />
        ) : path === '/refund-policy' ? (
          <LegalPage kind="refund-policy" />
        ) : path.startsWith('/operator') ? (
          <OperatorDashboard />
        ) : path.startsWith('/admin') ? (
          <AdminDashboard />
        ) : path.startsWith('/driver') ? (
          <DriverPage />
        ) : path === '/my-bookings' ? (
          <MyBookingsPage onNavigate={navigate} />
        ) : trackMatch?.[1] ? (
          <TrackingPage tripId={trackMatch[1]} ticketToken={trackTicketToken} />
        ) : tripMatch?.[1] ? (
          <TripBookingPage tripId={tripMatch[1]} onNavigate={navigate} />
        ) : bookingMatch?.[1] ? (
          <TripBookingPage initialBookingId={bookingMatch[1]} onNavigate={navigate} />
        ) : groupMatch?.[1] ? (
          <RecurringGroupPage groupId={groupMatch[1]} onNavigate={navigate} />
        ) : qrMatch?.[1] ? (
          <QrBookingPage qrToken={decodeURIComponent(qrMatch[1])} onNavigate={navigate} />
        ) : ticketMatch?.[1] ? (
          <TicketPage ticketToken={decodeURIComponent(ticketMatch[1])} />
        ) : (
          <section>
            <div className="card">
              <h2>Find a Bus</h2>
              <form onSubmit={(e) => void searchTrips(e)}>
                <div className="form-grid">
                  <label>
                    From Stop
                    <input
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                      placeholder="e.g. Thrissur"
                    />
                  </label>
                  <label>
                    To Stop
                    <input
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                      placeholder="e.g. Ernakulam"
                    />
                  </label>
                  <label>
                    Date
                    <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                  </label>
                </div>
                <button className="btn" type="submit">
                  Search Trips
                </button>
              </form>
            </div>

            {searchError && (
              <div className="alert alert-error" role="status" aria-live="polite">
                {searchError}
              </div>
            )}

            {trips.map((t) => (
              <div key={t.id} className="card">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.5rem',
                  }}
                >
                  <div>
                    <strong>{t.operatorName}</strong> — {t.routeName}
                    <div className="muted">
                      {t.boardingStop?.name ?? 'Origin'} → {t.alightingStop?.name ?? 'Destination'}{' '}
                      | {t.serviceDate}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <strong>{formatPaiseToInr(t.farePaise)}</strong>
                    <div className="muted">
                      {t.seatsAvailable}/{t.seatsTotal} seats left
                    </div>
                    <button
                      type="button"
                      className="btn btn-small"
                      style={{ marginTop: '0.35rem' }}
                      onClick={() => navigate(`/trips/${t.id}`)}
                    >
                      Book Seats
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </section>
        )}
      </div>
      <footer className="footer-legal">
        <span className="muted">Local Private Bus Booking Platform</span>
        <nav aria-label="Legal" className="nav-links">
          <button
            type="button"
            className="btn btn-small btn-secondary"
            onClick={() => navigate('/terms')}
          >
            Terms
          </button>
          <button
            type="button"
            className="btn btn-small btn-secondary"
            onClick={() => navigate('/privacy')}
          >
            Privacy
          </button>
          <button
            type="button"
            className="btn btn-small btn-secondary"
            onClick={() => navigate('/refund-policy')}
          >
            Refund Policy
          </button>
        </nav>
      </footer>
    </main>
  );
}
