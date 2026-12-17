import type * as MapLibreType from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';

export interface MapStopMarker {
  id: string;
  name: string;
  lat: number;
  lng: number;
  highlighted?: boolean;
}

export interface MapBusMarker {
  id: string;
  label: string;
  lat: number;
  lng: number;
  heading?: number | null;
}

const DEFAULT_OPENFREEMAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

/**
 * Isolated MapLibre GL JS + OpenFreeMap wrapper.
 * All map code lives here so the tile/map library can be swapped cleanly.
 * Bus markers move via marker.setLngLat(...) without recreating the map.
 */
export function MapView({
  stops = [],
  buses = [],
  styleUrl = (import.meta.env?.VITE_MAP_TILE_STYLE_URL as string | undefined) ||
    DEFAULT_OPENFREEMAP_STYLE,
  height = '340px',
  stale = false,
  staleMessage = 'GPS signal delayed (> 60s). Showing last known position.',
  recenterSignal = 0,
}: {
  stops?: MapStopMarker[];
  buses?: MapBusMarker[];
  styleUrl?: string;
  height?: string;
  stale?: boolean;
  staleMessage?: string;
  recenterSignal?: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const maplibreRef = useRef<typeof MapLibreType | null>(null);
  const mapRef = useRef<MapLibreType.Map | null>(null);
  const busMarkersRef = useRef<Map<string, MapLibreType.Marker>>(new Map());
  const stopMarkersRef = useRef<MapLibreType.Marker[]>([]);
  const latestCoordsRef = useRef<[number, number] | null>(null);

  const [loading, setLoading] = useState(true);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  const initialCenter: [number, number] = buses[0]
    ? [buses[0].lng, buses[0].lat]
    : stops[0]
      ? [stops[0].lng, stops[0].lat]
      : [76.2673, 9.9312];

  useEffect(() => {
    if (typeof window === 'undefined' || !containerRef.current) return;

    let cancelled = false;
    let map: MapLibreType.Map | null = null;
    const markersMap = busMarkersRef.current;

    void (async () => {
      try {
        const [maplibregl] = await Promise.all([
          import('maplibre-gl'),
          import('maplibre-gl/dist/maplibre-gl.css'),
        ]);
        if (cancelled || !containerRef.current) return;

        maplibreRef.current = maplibregl;
        map = new maplibregl.Map({
          container: containerRef.current,
          style: styleUrl,
          center: initialCenter,
          zoom: 11,
          attributionControl: false,
        });

        map.addControl(
          new maplibregl.AttributionControl({
            compact: false,
            customAttribution: 'OpenFreeMap © OpenMapTiles · © OpenStreetMap contributors',
          }),
        );

        map.on('load', () => {
          setLoading(false);
          if (map && stops.length >= 2) {
            map.addSource('route-line', {
              type: 'geojson',
              data: {
                type: 'Feature',
                properties: {},
                geometry: {
                  type: 'LineString',
                  coordinates: stops.map((s) => [s.lng, s.lat]),
                },
              },
            });
            map.addLayer({
              id: 'route-line-layer',
              type: 'line',
              source: 'route-line',
              paint: {
                'line-color': '#0f766e',
                'line-width': 4,
                'line-opacity': 0.8,
              },
            });
          }
        });

        map.on('error', () => {
          setLoading(false);
        });

        mapRef.current = map;
        setMapReady(true);
      } catch (err) {
        if (!cancelled) {
          setLoading(false);
          setMapError(err instanceof Error ? err.message : 'Unable to initialize MapLibre view');
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const m of markersMap.values()) m.remove();
      markersMap.clear();
      for (const s of stopMarkersRef.current) s.remove();
      stopMarkersRef.current = [];
      map?.remove();
      mapRef.current = null;
      setMapReady(false);
    };
    // Initialize map instance once per container/styleUrl
  }, [styleUrl]);

  // Sync static stop pins
  useEffect(() => {
    const map = mapRef.current;
    const maplibregl = maplibreRef.current;
    if (!map || !maplibregl || !mapReady) return;

    for (const old of stopMarkersRef.current) old.remove();
    stopMarkersRef.current = stops.map((stop) =>
      new maplibregl.Marker({ color: stop.highlighted ? '#0B5CAD' : '#475569' })
        .setLngLat([stop.lng, stop.lat])
        .setPopup(new maplibregl.Popup({ offset: 16 }).setText(stop.name))
        .addTo(map),
    );
  }, [stops, mapReady]);

  latestCoordsRef.current = buses[0]
    ? [buses[0].lng, buses[0].lat]
    : stops[0]
      ? [stops[0].lng, stops[0].lat]
      : null;

  // Recenter smoothly when triggered by user
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || recenterSignal === 0) return;
    if (latestCoordsRef.current) {
      map.flyTo({ center: latestCoordsRef.current, zoom: 13 });
    }
  }, [recenterSignal, mapReady]);

  // Move or create live bus markers in-place without reloading map
  useEffect(() => {
    const map = mapRef.current;
    const maplibregl = maplibreRef.current;
    if (!map || !maplibregl || !mapReady) return;

    const seenIds = new Set<string>();
    for (const bus of buses) {
      seenIds.add(bus.id);
      const existing = busMarkersRef.current.get(bus.id);
      if (existing) {
        existing.setLngLat([bus.lng, bus.lat]);
      } else {
        const marker = new maplibregl.Marker({ color: '#dc2626' })
          .setLngLat([bus.lng, bus.lat])
          .setPopup(new maplibregl.Popup({ offset: 18 }).setText(bus.label))
          .addTo(map);
        busMarkersRef.current.set(bus.id, marker);
      }
    }

    for (const [id, marker] of busMarkersRef.current.entries()) {
      if (!seenIds.has(id)) {
        marker.remove();
        busMarkersRef.current.delete(id);
      }
    }
  }, [buses, mapReady]);

  return (
    <div>
      {stale && (
        <div
          className="ui-banner ui-banner--warning"
          role="status"
          style={{ marginBottom: '0.5rem' }}
        >
          {staleMessage}
        </div>
      )}
      {mapError && (
        <div
          className="ui-banner ui-banner--warning"
          role="status"
          style={{ marginBottom: '0.5rem' }}
        >
          Map fallback notice: {mapError}
        </div>
      )}
      {loading && !mapError && (
        <div className="ui-muted" style={{ marginBottom: '0.35rem' }}>
          Loading map tiles...
        </div>
      )}
      <div
        ref={containerRef}
        style={{
          width: '100%',
          height,
          borderRadius: 'var(--radius-md)',
          overflow: 'hidden',
          border: '1px solid var(--color-border)',
          background: 'var(--color-surface-muted)',
        }}
        aria-label="Live bus map"
      />
    </div>
  );
}
