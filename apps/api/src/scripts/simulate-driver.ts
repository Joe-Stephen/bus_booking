import { io } from 'socket.io-client';
import { loadDotEnvIfPresent, parseEnv } from '../config/env.js';

loadDotEnvIfPresent();

async function runSimulator(): Promise<void> {
  const env = parseEnv(process.env);
  const apiUrl = process.env.API_URL ?? `http://127.0.0.1:${env.PORT}`;
  const phone = process.env.DRIVER_PHONE ?? '+919222222222';
  const password = process.env.DRIVER_PASSWORD ?? 'DemoDriver123!';
  const stepMs = Number(process.env.SIM_STEP_MS ?? '2000');

  const loginRes = await fetch(`${apiUrl}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone, password }),
  });
  if (!loginRes.ok) {
    throw new Error(`Driver login failed with HTTP ${loginRes.status}`);
  }
  const { accessToken } = (await loginRes.json()) as { accessToken: string };

  const tripsRes = await fetch(`${apiUrl}/driver/trips/today`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!tripsRes.ok) {
    throw new Error(`Failed to fetch driver trips: HTTP ${tripsRes.status}`);
  }
  const { items } = (await tripsRes.json()) as {
    items: Array<{
      id: string;
      status: string;
      stops: Array<{ lat: number; lng: number; name: string }>;
    }>;
  };

  const trip = items[0];
  if (!trip) {
    process.stdout.write('No assigned driver trips found for today.\n');
    return;
  }

  if (trip.status === 'scheduled') {
    await fetch(`${apiUrl}/driver/trips/${trip.id}/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}` },
      body: '{}',
    });
  }

  const socket = io(apiUrl, { auth: { token: accessToken } });
  await new Promise<void>((resolve) => socket.on('connect', resolve));
  socket.emit('driver:join', { tripId: trip.id });

  const waypoints =
    trip.stops.length >= 2
      ? trip.stops
      : [
          { lat: 9.9312, lng: 76.2673, name: 'Start' },
          { lat: 10.5276, lng: 76.2144, name: 'End' },
        ];

  for (let s = 0; s < waypoints.length - 1; s++) {
    const a = waypoints[s]!;
    const b = waypoints[s + 1]!;
    for (let step = 0; step <= 5; step++) {
      const f = step / 5;
      const lat = a.lat + (b.lat - a.lat) * f;
      const lng = a.lng + (b.lng - a.lng) * f;
      socket.emit('driver:location', {
        tripId: trip.id,
        lat,
        lng,
        speed: 12.5,
        heading: 15,
        accuracy: 10,
        ts: Date.now(),
      });
      process.stdout.write(`Simulated GPS -> ${lat.toFixed(5)}, ${lng.toFixed(5)}\n`);
      await new Promise((r) => setTimeout(r, stepMs));
    }
  }

  socket.disconnect();
  process.stdout.write('GPS simulator finished.\n');
}

runSimulator().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
