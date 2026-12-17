import { Clock, LocateFixed, MapPin, Radio, Route } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { apiRequest, getAccessToken } from '../api';
import { MapView, type MapStopMarker } from '../components/MapView';
import { formatDateShort, formatRelativeAge, formatTime12h, plainTripStatus, t } from '../i18n';
import {
  AnimatedNumber,
  Badge,
  Banner,
  BottomSheet,
  Button,
  Card,
  ErrorState,
  Skeleton,
  StatusChip,
  Timeline,
} from '../ui';

interface TrackingPayload {
  trip: {
    id: string;
    operatorName: string;
    routeName: string;
    busRegNo: string;
    busName: string;
    serviceDate: string;
    departsAt: string;
    status: string;
  };
  stops: Array<{ stopId: string; name: string; seq: number; lat: number; lng: number }>;
  latestLocation: {
    tripId: string;
    lat: number;
    lng: number;
    speed: number | null;
    heading: number | null;
    ts: number;
  } | null;
  eta: {
    tripId: string;
    nextStopId: string;
    nextStopName: string;
    etaSeconds: number;
    computedAt: string;
    stale: boolean;
  } | null;
  staleAfterSeconds: number;
}

export function TrackingPage({ tripId, ticketToken }: { tripId: string; ticketToken?: string }) {
  const [data, setData] = useState<TrackingPayload | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [stopsSheetOpen, setStopsSheetOpen] = useState(false);

  const loadSnapshot = useCallback(async () => {
    setError(null);
    const query = ticketToken ? `?ticketToken=${encodeURIComponent(ticketToken)}` : '';
    const res = await apiRequest<TrackingPayload>(`/tracking/trips/${tripId}${query}`);
    setData(res);
  }, [tripId, ticketToken]);

  useEffect(() => {
    void loadSnapshot().catch((err: Error) => setError(err.message));

    const tick = setInterval(() => setNowMs(Date.now()), 5000);
    const socket = io({
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      auth: {
        token: getAccessToken() ?? undefined,
        ticketToken: ticketToken ?? undefined,
      },
    });

    socket.emit('tracking:subscribe', { tripId, ticketToken });

    socket.on('trip:location', (loc: NonNullable<TrackingPayload['latestLocation']>) => {
      if (loc.tripId !== tripId) return;
      setData((prev) => (prev ? { ...prev, latestLocation: loc } : prev));
    });
    socket.on('trip:eta', (eta: NonNullable<TrackingPayload['eta']>) => {
      if (eta.tripId !== tripId) return;
      setData((prev) => (prev ? { ...prev, eta } : prev));
    });
    socket.on('trip:status', (ev: { tripId: string; status: string }) => {
      if (ev.tripId !== tripId) return;
      setData((prev) => (prev ? { ...prev, trip: { ...prev.trip, status: ev.status } } : prev));
    });
    socket.on('tracking:error', (ev: { message?: string }) => {
      if (ev.message) setError(ev.message);
    });

    return () => {
      clearInterval(tick);
      socket.emit('tracking:unsubscribe', { tripId });
      socket.disconnect();
    };
  }, [tripId, ticketToken, loadSnapshot]);

  if (error && !data) {
    return (
      <section>
        <ErrorState
          message={error}
          onRetry={() => void loadSnapshot().catch((err: Error) => setError(err.message))}
        />
      </section>
    );
  }

  if (!data) {
    return (
      <section>
        <Skeleton variant="card" />
        <Skeleton variant="card" />
      </section>
    );
  }

  const staleByAge =
    data.latestLocation !== null && nowMs - data.latestLocation.ts > data.staleAfterSeconds * 1000;
  const isStale = staleByAge || Boolean(data.eta?.stale);

  const stopMarkers: MapStopMarker[] = data.stops.map((s) => ({
    id: s.stopId,
    name: s.name,
    lat: s.lat,
    lng: s.lng,
    highlighted: data.eta?.nextStopId === s.stopId,
  }));

  const buses = data.latestLocation
    ? [
        {
          id: data.trip.id,
          label: `${data.trip.busRegNo} (${data.trip.busName})`,
          lat: data.latestLocation.lat,
          lng: data.latestLocation.lng,
          heading: data.latestLocation.heading,
        },
      ]
    : [];

  const lastSeenLabel = data.latestLocation
    ? formatRelativeAge(data.latestLocation.ts, nowMs)
    : null;

  const etaMinutes = data.eta ? Math.max(1, Math.round(data.eta.etaSeconds / 60)) : null;

  return (
    <section>
      <div className="ui-dispatch-board">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 'var(--space-3)',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
              <Radio size={18} aria-hidden="true" color="var(--color-accent)" />
              <h2
                style={{
                  margin: 0,
                  fontSize: 'var(--text-xl)',
                  color: 'var(--color-ink-board-text)',
                }}
              >
                {t('track.title')}
              </h2>
            </div>
            <div className="ui-muted" style={{ marginTop: 'var(--space-1)' }}>
              <strong>{data.trip.operatorName}</strong> · {data.trip.routeName} ·{' '}
              {data.trip.busRegNo}
            </div>
            <div className="ui-muted">
              {formatDateShort(data.trip.serviceDate)} · {formatTime12h(data.trip.departsAt)}
            </div>
          </div>

          <div className="ui-row-actions">
            <StatusChip status={data.trip.status} label={plainTripStatus(data.trip.status)} />
          </div>
        </div>
      </div>

      {error && <Banner tone="danger">{error}</Banner>}

      {!data.latestLocation && (
        <Banner tone="info" title={t('track.waitingGps')}>
          {lastSeenLabel
            ? t('track.lastSeen', { age: lastSeenLabel })
            : 'Map updates automatically once the driver begins sharing location.'}
        </Banner>
      )}

      <Card>
        <MapView
          stops={stopMarkers}
          buses={buses}
          height="clamp(360px, 56vh, 540px)"
          stale={isStale}
          staleMessage={lastSeenLabel ? t('track.staleSignal', { age: lastSeenLabel }) : undefined}
          recenterSignal={recenterSignal}
        />

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 'var(--space-3)',
            flexWrap: 'wrap',
            marginTop: 'var(--space-3)',
            paddingTop: 'var(--space-3)',
            borderTop: '1px solid var(--color-border)',
          }}
        >
          <div style={{ minWidth: 0, flex: '1 1 200px' }}>
            {data.eta ? (
              <>
                <div
                  className="ui-muted"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <MapPin size={15} aria-hidden="true" />
                  <span>{t('track.nextStop')}</span>
                </div>
                <div style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>
                  {data.eta.nextStopName}{' '}
                  {etaMinutes !== null && (
                    <span
                      className="ui-display"
                      style={{ color: 'var(--color-primary)', marginLeft: 6 }}
                    >
                      ·{' '}
                      <AnimatedNumber
                        value={etaMinutes}
                        formatter={(m) => t('track.etaMin', { minutes: Math.round(m) })}
                      />
                    </span>
                  )}
                </div>
              </>
            ) : (
              <div style={{ fontWeight: 700 }}>
                {data.trip.busName} ({data.trip.busRegNo})
              </div>
            )}

            <div className="ui-row-actions" style={{ marginTop: 4 }}>
              {lastSeenLabel && (
                <Badge tone={isStale ? 'warning' : 'neutral'}>
                  <Clock size={12} aria-hidden="true" />
                  <span>{t('track.lastSeen', { age: lastSeenLabel })}</span>
                </Badge>
              )}
              {data.eta?.stale && <span className="ui-muted">Estimated (cached route)</span>}
            </div>
          </div>

          <div className="ui-row-actions">
            <Button
              variant="secondary"
              onClick={() => setRecenterSignal((s) => s + 1)}
              disabled={!data.latestLocation && stopMarkers.length === 0}
            >
              <LocateFixed size={16} aria-hidden="true" />
              <span>{t('track.recenter')}</span>
            </Button>
            {data.stops.length > 0 && (
              <Button variant="secondary" onClick={() => setStopsSheetOpen(true)}>
                <Route size={16} aria-hidden="true" />
                <span>Stops ({data.stops.length})</span>
              </Button>
            )}
          </div>
        </div>
      </Card>

      <BottomSheet
        open={stopsSheetOpen}
        title="Route Stops & Progress"
        onClose={() => setStopsSheetOpen(false)}
      >
        <Timeline
          items={data.stops.map((s) => ({
            id: s.stopId,
            title: s.name,
            highlighted: data.eta?.nextStopId === s.stopId,
            subtitle: data.eta?.nextStopId === s.stopId ? 'Next upcoming stop' : undefined,
          }))}
        />
      </BottomSheet>
    </section>
  );
}
