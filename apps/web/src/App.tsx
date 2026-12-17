import { APP_TIMEZONE } from '@bus-booking/shared';
import { ArrowLeftRight, Bus, Calendar, Clock, Search, Ticket } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { apiRequest } from './api';
import { formatDateShort, formatInrIndian, formatTime12h, t } from './i18n';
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
import { UiPreviewPage } from './pages/UiPreviewPage';
import {
  Badge,
  Button,
  Card,
  DatePicker,
  EmptyState,
  ErrorState,
  IconButton,
  OfflineBanner,
  Skeleton,
  TextField,
} from './ui';

interface PublicTripSummary {
  id: string;
  operatorName: string;
  routeName: string;
  busName: string;
  serviceDate: string;
  departsAt: string;
  boardingDepartsAt: string;
  boardingStop: { name: string } | null;
  alightingStop: { name: string } | null;
  seatsAvailable: number;
  seatsTotal: number;
  farePaise: number;
}

const LAST_SEARCH_KEY = 'busbook_last_search_v1';

const POPULAR_ROUTES = [
  { from: 'Thrissur', to: 'Ernakulam' },
  { from: 'Chalakudy', to: 'Ernakulam' },
  { from: 'Angamaly', to: 'Ernakulam' },
];

function shiftDateString(dateStr: string, daysDelta: number): string {
  const base = dateStr ? new Date(`${dateStr}T00:00:00Z`) : new Date();
  const next = new Date(base.getTime() + daysDelta * 86_400_000);
  return next.toISOString().slice(0, 10);
}

export function App({ initialPath }: { initialPath?: string } = {}) {
  const [path, setPath] = useState(
    () => initialPath ?? (typeof window !== 'undefined' ? window.location.pathname : '/'),
  );
  const [from, setFrom] = useState(() => {
    if (typeof window === 'undefined') return '';
    try {
      const saved = JSON.parse(window.localStorage.getItem(LAST_SEARCH_KEY) ?? '{}') as {
        from?: string;
      };
      return saved.from ?? '';
    } catch {
      return '';
    }
  });
  const [to, setTo] = useState(() => {
    if (typeof window === 'undefined') return '';
    try {
      const saved = JSON.parse(window.localStorage.getItem(LAST_SEARCH_KEY) ?? '{}') as {
        to?: string;
      };
      return saved.to ?? '';
    } catch {
      return '';
    }
  });
  const [date, setDate] = useState('');
  const [trips, setTrips] = useState<PublicTripSummary[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'earliest' | 'cheapest'>('earliest');
  const [availableOnly, setAvailableOnly] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  function navigate(next: string) {
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', next);
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setPath(next);
  }

  async function runSearch(nextFrom: string, nextTo: string, nextDate: string) {
    setSearching(true);
    setSearchError(null);
    setHasSearched(true);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(
        LAST_SEARCH_KEY,
        JSON.stringify({ from: nextFrom.trim(), to: nextTo.trim() }),
      );
    }
    const params = new URLSearchParams();
    if (nextFrom.trim()) params.set('from', nextFrom.trim());
    if (nextTo.trim()) params.set('to', nextTo.trim());
    if (nextDate) params.set('date', nextDate);
    try {
      const res = await apiRequest<{ items: PublicTripSummary[] }>(`/trips?${params.toString()}`);
      setTrips(res.items);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Failed to load buses');
    } finally {
      setSearching(false);
    }
  }

  function handleSearchSubmit(e?: FormEvent) {
    if (e) e.preventDefault();
    void runSearch(from, to, date);
  }

  const displayedTrips = useMemo(() => {
    const filtered = availableOnly ? trips.filter((tr) => tr.seatsAvailable > 0) : trips;
    return [...filtered].sort((a, b) => {
      if (sortBy === 'cheapest') {
        return a.farePaise - b.farePaise;
      }
      return (
        new Date(a.boardingDepartsAt || a.departsAt).getTime() -
        new Date(b.boardingDepartsAt || b.departsAt).getTime()
      );
    });
  }, [trips, sortBy, availableOnly]);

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

  const isQrFlow = Boolean(qrMatch?.[1]);
  const isDriverFlow = path.startsWith('/driver');
  const isMinimalChrome = isQrFlow || isDriverFlow;
  const hasStickyFooterPadding = Boolean(tripMatch?.[1]) || Boolean(qrMatch?.[1]);

  return (
    <main className={`ui-shell ${hasStickyFooterPadding ? 'ui-shell--has-sticky' : ''}`.trim()}>
      <a className="ui-skip-link" href="#main-content">
        {t('app.skipToContent')}
      </a>

      <OfflineBanner />

      {!isMinimalChrome && (
        <header className="ui-header">
          <div>
            <h1
              className="ui-brand-title"
              style={{ display: 'flex', alignItems: 'center', gap: 8 }}
            >
              <Bus size={22} aria-hidden="true" color="var(--color-primary)" />
              <span>{t('app.title')}</span>
            </h1>
            <div className="ui-muted">
              {t('app.tagline')} · {t('app.timezoneNote', { tz: APP_TIMEZONE })}
            </div>
          </div>
          <nav className="ui-nav" aria-label="Primary">
            <Button variant={path === '/' ? 'primary' : 'secondary'} onClick={() => navigate('/')}>
              <Search size={18} aria-hidden="true" />
              <span>{t('nav.search')}</span>
            </Button>
            <Button
              variant={path === '/my-bookings' ? 'primary' : 'secondary'}
              onClick={() => navigate('/my-bookings')}
            >
              <Ticket size={18} aria-hidden="true" />
              <span>{t('nav.myTickets')}</span>
            </Button>
          </nav>
        </header>
      )}

      <div id="main-content">
        {import.meta.env.DEV && path === '/ui-preview' ? (
          <UiPreviewPage />
        ) : path === '/terms' ? (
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
            <Card>
              <h2 style={{ marginTop: 0, marginBottom: 'var(--space-1)' }}>
                {t('search.heading')}
              </h2>
              <p className="ui-muted" style={{ marginTop: 0, marginBottom: 'var(--space-4)' }}>
                {t('search.subheading')}
              </p>

              <form onSubmit={handleSearchSubmit}>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: 'var(--space-3)',
                    alignItems: 'end',
                    marginBottom: 'var(--space-3)',
                  }}
                >
                  <TextField
                    label={t('search.fromLabel')}
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                    placeholder={t('search.fromPlaceholder')}
                  />
                  <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'end' }}>
                    <IconButton
                      label={t('search.swapStops')}
                      onClick={() => {
                        const prevFrom = from;
                        setFrom(to);
                        setTo(prevFrom);
                      }}
                    >
                      <ArrowLeftRight size={18} aria-hidden="true" />
                    </IconButton>
                    <div style={{ flex: 1 }}>
                      <TextField
                        label={t('search.toLabel')}
                        value={to}
                        onChange={(e) => setTo(e.target.value)}
                        placeholder={t('search.toPlaceholder')}
                      />
                    </div>
                  </div>
                </div>

                <div style={{ marginBottom: 'var(--space-4)' }}>
                  <DatePicker label={t('search.dateLabel')} value={date} onChange={setDate} />
                </div>

                <Button type="submit" fullWidth loading={searching}>
                  <Search size={18} aria-hidden="true" />
                  <span>{t('search.submit')}</span>
                </Button>
              </form>

              <div style={{ marginTop: 'var(--space-4)' }}>
                <div className="ui-muted" style={{ marginBottom: 'var(--space-2)' }}>
                  {t('search.popularRoutes')}
                </div>
                <div className="ui-row-actions">
                  {POPULAR_ROUTES.map((route) => (
                    <button
                      key={`${route.from}-${route.to}`}
                      type="button"
                      className="ui-chip"
                      onClick={() => {
                        setFrom(route.from);
                        setTo(route.to);
                        void runSearch(route.from, route.to, date);
                      }}
                    >
                      {route.from} → {route.to}
                    </button>
                  ))}
                </div>
              </div>
            </Card>

            {searchError && (
              <ErrorState message={searchError} onRetry={() => void runSearch(from, to, date)} />
            )}

            {searching && (
              <>
                <Skeleton variant="card" />
                <Skeleton variant="card" />
              </>
            )}

            {!searching && hasSearched && !searchError && (
              <>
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
                  <strong aria-live="polite">
                    {t('search.resultsCount', { count: displayedTrips.length })}
                  </strong>
                  <div className="ui-row-actions">
                    <button
                      type="button"
                      className={`ui-chip ${sortBy === 'earliest' ? 'ui-chip--active' : ''}`}
                      onClick={() => setSortBy('earliest')}
                    >
                      <Clock size={15} aria-hidden="true" />
                      <span>{t('search.sortEarliest')}</span>
                    </button>
                    <button
                      type="button"
                      className={`ui-chip ${sortBy === 'cheapest' ? 'ui-chip--active' : ''}`}
                      onClick={() => setSortBy('cheapest')}
                    >
                      <span>{t('search.sortCheapest')}</span>
                    </button>
                    <button
                      type="button"
                      className={`ui-chip ${availableOnly ? 'ui-chip--active' : ''}`}
                      onClick={() => setAvailableOnly((v) => !v)}
                    >
                      <span>{t('search.filterSeatsOnly')}</span>
                    </button>
                  </div>
                </div>

                {displayedTrips.length === 0 ? (
                  <EmptyState
                    title={t('search.emptyTitle', {
                      date: date ? formatDateShort(date) : 'selected dates',
                    })}
                    description={t('search.emptyBody')}
                    action={
                      <div className="ui-row-actions" style={{ justifyContent: 'center' }}>
                        <Button
                          variant="secondary"
                          onClick={() => {
                            const prev = shiftDateString(date, -1);
                            setDate(prev);
                            void runSearch(from, to, prev);
                          }}
                        >
                          <Calendar size={16} aria-hidden="true" />
                          <span>{t('search.prevDay')}</span>
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() => {
                            const next = shiftDateString(date, 1);
                            setDate(next);
                            void runSearch(from, to, next);
                          }}
                        >
                          <Calendar size={16} aria-hidden="true" />
                          <span>{t('search.nextDay')}</span>
                        </Button>
                      </div>
                    }
                  />
                ) : (
                  displayedTrips.map((tripItem) => {
                    const seatTone =
                      tripItem.seatsAvailable === 0
                        ? 'danger'
                        : tripItem.seatsAvailable <= 5
                          ? 'warning'
                          : 'success';
                    const departTime = formatTime12h(
                      tripItem.boardingDepartsAt || tripItem.departsAt,
                    );
                    return (
                      <Card key={tripItem.id}>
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
                                alignItems: 'baseline',
                                gap: 'var(--space-2)',
                                flexWrap: 'wrap',
                              }}
                            >
                              <span
                                style={{
                                  fontSize: 'var(--text-xl)',
                                  fontWeight: 700,
                                  color: 'var(--color-text)',
                                }}
                              >
                                {departTime || formatDateShort(tripItem.serviceDate)}
                              </span>
                              <span className="ui-muted">
                                {formatDateShort(tripItem.serviceDate)}
                              </span>
                            </div>
                            <div style={{ fontWeight: 600, marginTop: 'var(--space-1)' }}>
                              {tripItem.boardingStop?.name ?? 'Origin'} →{' '}
                              {tripItem.alightingStop?.name ?? 'Destination'}
                            </div>
                            <div className="ui-muted">
                              {tripItem.operatorName} · {tripItem.busName} ({tripItem.routeName})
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
                            <div style={{ fontSize: 'var(--text-xl)', fontWeight: 700 }}>
                              {formatInrIndian(tripItem.farePaise)}
                            </div>
                            <Badge tone={seatTone}>
                              {tripItem.seatsAvailable === 0
                                ? t('search.soldOut')
                                : t('search.seatsLeft', { count: tripItem.seatsAvailable })}
                            </Badge>
                            <Button
                              disabled={tripItem.seatsAvailable === 0}
                              onClick={() => navigate(`/trips/${tripItem.id}`)}
                            >
                              {tripItem.seatsAvailable === 0
                                ? t('search.soldOut')
                                : t('search.bookAction')}
                            </Button>
                          </div>
                        </div>
                      </Card>
                    );
                  })
                )}
              </>
            )}
          </section>
        )}
      </div>

      {!isMinimalChrome && (
        <footer className="ui-footer">
          <div className="ui-muted">{t('app.tagline')}</div>
          <nav aria-label="Footer" className="ui-nav">
            <Button variant="ghost" onClick={() => navigate('/terms')}>
              {t('nav.terms')}
            </Button>
            <Button variant="ghost" onClick={() => navigate('/privacy')}>
              {t('nav.privacy')}
            </Button>
            <Button variant="ghost" onClick={() => navigate('/refund-policy')}>
              {t('nav.refundPolicy')}
            </Button>
            <Button variant="ghost" onClick={() => navigate('/operator')}>
              {t('nav.operator')}
            </Button>
            <Button variant="ghost" onClick={() => navigate('/driver')}>
              {t('nav.driver')}
            </Button>
          </nav>
        </footer>
      )}
    </main>
  );
}
