import type * as MapLibreType from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { isReducedOrLiteMotion } from '../ui';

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

function createBusMarkerElement(
  heading: number | null | undefined,
  stale: boolean,
): HTMLDivElement {
  const el = document.createElement('div');
  el.className = `ui-bus-marker ${stale ? '' : 'ui-bus-marker--live'}`.trim();
  const rot = typeof heading === 'number' && Number.isFinite(heading) ? heading : 0;
  el.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" style="transform: rotate(${rot}deg)" aria-hidden="true"><path d="M12 2L19 20L12 16L5 20L12 2Z"/></svg>`;
  return el;
}

function createStopMarkerElement(highlighted?: boolean): HTMLDivElement {
  const el = document.createElement('div');
  el.className = `ui-stop-pin ${highlighted ? 'ui-stop-pin--active' : ''}`.trim();
  return el;
}

/**
 * Isolated MapLibre GL JS + OpenFreeMap wrapper.
 * All map code lives here so the tile/map library can be swapped cleanly.
 * Bus markers move smoothly via requestAnimationFrame + marker.setLngLat(...) without recreating the map.
 */
export function MapView({
  stops = [],
  buses = [],
  styleUrl = (import.meta.env?.VITE_MAP_TILE_STYLE_URL as string | undefined) ||
    DEFAULT_OPENFREEMAP_STYLE,
  height = '360px',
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
  const busCoordsRef = useRef<Map<string, [number, number]>>(new Map());
  const busAnimFramesRef = useRef<Map<string, number>>(new Map());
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
    if (typeof window === 'undefined' || !containerRef.current) return undefined;

    let cancelled = false;
    let map: MapLibreType.Map | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let routeDrawFrame = 0;
    const markersMap = busMarkersRef.current;
    const animFramesMap = busAnimFramesRef.current;

    void (async () => {
      try {
        const [maplibregl] = await Promise.all([
          import('maplibre-gl'),
          import('maplibre-gl/dist/maplibre-gl.css'),
        ]);
        if (cancelled || !containerRef.current) return;

        // Wait one animation frame so MapLibre CSS dimensions settle before sizing canvas
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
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
            customAttribution: '© OpenStreetMap contributors',
          }),
        );

        resizeObserver = new ResizeObserver(() => {
          map?.resize();
        });
        resizeObserver.observe(containerRef.current);

        map.on('load', () => {
          setLoading(false);
          map?.resize();
          if (map && stops.length >= 2) {
            const primaryColor =
              getComputedStyle(document.documentElement)
                .getPropertyValue('--color-primary')
                .trim() || '#0F5238';
            const allCoords = stops.map((s) => [s.lng, s.lat] as [number, number]);
            const reduced = isReducedOrLiteMotion();
            map.addSource('route-line', {
              type: 'geojson',
              data: {
                type: 'Feature',
                properties: {},
                geometry: {
                  type: 'LineString',
                  coordinates: allCoords,
                },
              },
            });
            map.addLayer({
              id: 'route-line-layer',
              type: 'line',
              source: 'route-line',
              layout: {
                'line-cap': 'round',
                'line-join': 'round',
              },
              paint: {
                'line-color': primaryColor,
                'line-width': 4.5,
                'line-opacity': reduced ? 0.85 : 0.15,
              },
            });

            if (!reduced) {
              const start = performance.now();
              const fadeRoute = (now: number) => {
                const progress = Math.min(1, (now - start) / 480);
                if (map?.getLayer('route-line-layer')) {
                  map.setPaintProperty('route-line-layer', 'line-opacity', 0.15 + 0.7 * progress);
                }
                if (progress < 1) {
                  routeDrawFrame = window.requestAnimationFrame(fadeRoute);
                }
              };
              routeDrawFrame = window.requestAnimationFrame(fadeRoute);
            }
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
      if (routeDrawFrame) window.cancelAnimationFrame(routeDrawFrame);
      resizeObserver?.disconnect();
      for (const frameId of animFramesMap.values()) window.cancelAnimationFrame(frameId);
      animFramesMap.clear();
      for (const m of markersMap.values()) m.remove();
      markersMap.clear();
      busCoordsRef.current.clear();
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
      new maplibregl.Marker({ element: createStopMarkerElement(stop.highlighted) })
        .setLngLat([stop.lng, stop.lat])
        .setPopup(new maplibregl.Popup({ offset: 14 }).setText(stop.name))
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

  // Move or create live bus markers smoothly without reloading map
  useEffect(() => {
    const map = mapRef.current;
    const maplibregl = maplibreRef.current;
    if (!map || !maplibregl || !mapReady) return;

    const reduced = isReducedOrLiteMotion();
    const seenIds = new Set<string>();

    for (const bus of buses) {
      seenIds.add(bus.id);
      const existing = busMarkersRef.current.get(bus.id);
      const targetCoords: [number, number] = [bus.lng, bus.lat];

      if (existing) {
        const el = existing.getElement();
        el.className = `ui-bus-marker ${stale ? '' : 'ui-bus-marker--live'}`.trim();
        const svg = el.querySelector('svg');
        if (svg && typeof bus.heading === 'number' && Number.isFinite(bus.heading)) {
          svg.style.transform = `rotate(${bus.heading}deg)`;
        }

        const prevCoords = busCoordsRef.current.get(bus.id);
        const prevFrame = busAnimFramesRef.current.get(bus.id);
        if (prevFrame) window.cancelAnimationFrame(prevFrame);

        if (
          reduced ||
          !prevCoords ||
          (prevCoords[0] === targetCoords[0] && prevCoords[1] === targetCoords[1])
        ) {
          existing.setLngLat(targetCoords);
          busCoordsRef.current.set(bus.id, targetCoords);
        } else {
          const startTime = performance.now();
          const duration = 850;
          const step = (now: number) => {
            const p = Math.min(1, (now - startTime) / duration);
            const eased = 1 - (1 - p) ** 3;
            const lng = prevCoords[0] + (targetCoords[0] - prevCoords[0]) * eased;
            const lat = prevCoords[1] + (targetCoords[1] - prevCoords[1]) * eased;
            existing.setLngLat([lng, lat]);
            busCoordsRef.current.set(bus.id, [lng, lat]);
            if (p < 1) {
              busAnimFramesRef.current.set(bus.id, window.requestAnimationFrame(step));
            }
          };
          busAnimFramesRef.current.set(bus.id, window.requestAnimationFrame(step));
        }
      } else {
        const marker = new maplibregl.Marker({
          element: createBusMarkerElement(bus.heading, stale),
        })
          .setLngLat(targetCoords)
          .setPopup(new maplibregl.Popup({ offset: 18 }).setText(bus.label))
          .addTo(map);
        busMarkersRef.current.set(bus.id, marker);
        busCoordsRef.current.set(bus.id, targetCoords);
      }
    }

    for (const [id, marker] of busMarkersRef.current.entries()) {
      if (!seenIds.has(id)) {
        const frame = busAnimFramesRef.current.get(id);
        if (frame) window.cancelAnimationFrame(frame);
        busAnimFramesRef.current.delete(id);
        busCoordsRef.current.delete(id);
        marker.remove();
        busMarkersRef.current.delete(id);
      }
    }
  }, [buses, stale, mapReady]);

  return (
    <div>
      {stale && (
        <div
          className="ui-banner ui-banner--warning"
          role="status"
          style={{ marginBottom: 'var(--space-2)' }}
        >
          {staleMessage}
        </div>
      )}
      {mapError && (
        <div
          className="ui-banner ui-banner--warning"
          role="status"
          style={{ marginBottom: 'var(--space-2)' }}
        >
          Map fallback notice: {mapError}
        </div>
      )}
      {loading && !mapError && (
        <div className="ui-muted" style={{ marginBottom: 'var(--space-1)' }}>
          Loading map tiles...
        </div>
      )}
      <div
        ref={containerRef}
        className="ui-map-stage"
        style={{ height }}
        aria-label="Live bus map"
      />
    </div>
  );
}
