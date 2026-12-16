export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface RoutingProvider {
  estimateDurationSeconds(from: GeoPoint, to: GeoPoint): Promise<number>;
}

export function haversineDistanceMeters(a: GeoPoint, b: GeoPoint): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

export class HaversineRoutingProvider implements RoutingProvider {
  private readonly avgSpeedMps: number;

  constructor(avgSpeedKmh = 38) {
    this.avgSpeedMps = (avgSpeedKmh * 1000) / 3600;
  }

  async estimateDurationSeconds(from: GeoPoint, to: GeoPoint): Promise<number> {
    const meters = haversineDistanceMeters(from, to);
    return Math.max(30, Math.round(meters / this.avgSpeedMps));
  }
}

export class OpenRouteServiceRoutingProvider implements RoutingProvider {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly fallback = new HaversineRoutingProvider();

  constructor(deps: { baseUrl: string; apiKey: string; fetchImpl?: typeof fetch }) {
    this.baseUrl = deps.baseUrl.replace(/\/+$/, '');
    this.apiKey = deps.apiKey;
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  async estimateDurationSeconds(from: GeoPoint, to: GeoPoint): Promise<number> {
    if (!this.apiKey) {
      return this.fallback.estimateDurationSeconds(from, to);
    }

    const res = await this.fetchImpl(`${this.baseUrl}/v2/directions/driving-car`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        accept: 'application/json, application/geo+json',
        authorization: this.apiKey,
      },
      body: JSON.stringify({
        coordinates: [
          [from.lng, from.lat],
          [to.lng, to.lat],
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenRouteService directions error: HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      routes?: Array<{ summary?: { duration?: number } }>;
    };
    const duration = data.routes?.[0]?.summary?.duration;
    if (typeof duration !== 'number' || !Number.isFinite(duration)) {
      throw new Error('OpenRouteService response missing routes[0].summary.duration');
    }
    return Math.max(0, Math.round(duration));
  }
}
