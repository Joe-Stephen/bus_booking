# Phase 8 Plan — Live Tracking & ETA

## Architecture & Scope Check

- **Map tiles & routing:** MapLibre GL JS in isolated `apps/web/src/components/MapView.tsx` using OpenFreeMap (`https://tiles.openfreemap.org/styles/liberty`, attribution `OpenFreeMap © OpenMapTiles · © OpenStreetMap contributors`) and OpenRouteService Directions v2 behind `RoutingProvider` (with Haversine speed fallback when `ROUTING_API_KEY` is unset). Zero Google Maps anywhere.
- **Socket authorization:** Public `trip:{id}` room continues broadcasting `seats:update`; live telemetry (`trip:location`, `trip:eta`, `trip:status`) broadcasts only to authenticated `tracking:{id}` room (verified ticket holder / `?ticketToken=` or same-operator admin). Drivers can publish `driver:location` only for their actively assigned `in_progress` trip.
- **Sampling & ETA:** In-memory latest position updated on every validated sample; Postgres `location_samples` persisted at most once per 30 s per trip regardless of driver frequency (`5 s` with viewers / `30 s` without, pushed via `driver:config`). Server-side `computeActiveTripEtas` caches 1 ETA per active trip every 30 s and flags `stale` (> 60 s) when routing fails.
- **Approaching alert:** Fires `bus_approaching` notification once per booking when ETA `<= 600 s` or distance to passenger boarding stop `<= 2000 m`.
- **Background GPS limitation (mobile PWA):** Mobile browsers throttle or suspend Web Geolocation when backgrounded or when the screen locks (`WakeLock` best-effort while foregrounded). A native Android/iOS driver wrapper is tracked on the post-v1 backlog (`PROGRESS.md`).
