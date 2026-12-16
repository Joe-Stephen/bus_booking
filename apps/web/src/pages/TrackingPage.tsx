import { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { apiRequest, getAccessToken } from '../api';
import { MapView, type MapStopMarker } from '../components/MapView';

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

  const loadSnapshot = useCallback(async () => {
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
      <section className="card">
        <h2>Live Bus Tracking</h2>
        <div className="alert alert-error">{error}</div>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="card">
        <p>Loading live tracking...</p>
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

  return (
    <section className="card">
      <h2 style={{ marginTop: 0 }}>
        Live Bus Tracking — {data.trip.status.replace('_', ' ').toUpperCase()}
      </h2>
      {error && <div className="alert alert-error">{error}</div>}
      <p>
        <strong>{data.trip.operatorName}</strong> — {data.trip.routeName} ({data.trip.busRegNo})
      </p>

      {data.eta && (
        <div className="alert alert-success" style={{ marginBottom: '0.75rem' }}>
          Next Stop: <strong>{data.eta.nextStopName}</strong> — ETA{' '}
          <strong>{Math.max(1, Math.round(data.eta.etaSeconds / 60))} min</strong>
          {data.eta.stale ? ' (cached — routing fallback)' : ''}
        </div>
      )}

      {!data.latestLocation && (
        <div className="muted" style={{ marginBottom: '0.75rem' }}>
          Waiting for driver GPS signal...
        </div>
      )}

      <MapView stops={stopMarkers} buses={buses} stale={isStale} />
    </section>
  );
}
