-- Phase 2: Operator setup, stops, routes, stop-to-stop fares, buses, schedules, trips, refund policies

CREATE TABLE refund_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id),
  name TEXT NOT NULL,
  rules JSONB NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_refund_policies_operator ON refund_policies (operator_id);
CREATE UNIQUE INDEX uq_refund_policies_default_per_operator
  ON refund_policies (operator_id)
  WHERE is_default = true;

ALTER TABLE operators
  ADD COLUMN refund_policy_id UUID REFERENCES refund_policies(id);

CREATE TABLE stops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID REFERENCES operators(id),
  name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_stops_operator ON stops (operator_id);
CREATE INDEX idx_stops_name ON stops (lower(name));

CREATE TABLE routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id),
  name TEXT NOT NULL,
  min_fare_paise BIGINT CHECK (min_fare_paise IS NULL OR min_fare_paise >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_routes_operator ON routes (operator_id);

CREATE TABLE route_stops (
  route_id UUID NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
  stop_id UUID NOT NULL REFERENCES stops(id),
  seq INTEGER NOT NULL CHECK (seq >= 1),
  offset_minutes_from_start INTEGER NOT NULL CHECK (offset_minutes_from_start >= 0),
  PRIMARY KEY (route_id, seq),
  UNIQUE (route_id, stop_id)
);

CREATE INDEX idx_route_stops_stop ON route_stops (stop_id, route_id);

CREATE TABLE route_stop_fares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id),
  route_id UUID NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
  from_stop_id UUID NOT NULL REFERENCES stops(id),
  to_stop_id UUID NOT NULL REFERENCES stops(id),
  fare_paise BIGINT NOT NULL CHECK (fare_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (route_id, from_stop_id, to_stop_id),
  CHECK (from_stop_id <> to_stop_id)
);

CREATE INDEX idx_route_stop_fares_route ON route_stop_fares (route_id, from_stop_id, to_stop_id);

CREATE TABLE buses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id),
  reg_no TEXT NOT NULL,
  name TEXT NOT NULL,
  seats_total INTEGER NOT NULL CHECK (seats_total > 0 AND seats_total <= 200),
  qr_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (operator_id, reg_no)
);

CREATE INDEX idx_buses_operator ON buses (operator_id);

CREATE TABLE driver_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id),
  driver_user_id UUID NOT NULL REFERENCES users(id),
  bus_id UUID NOT NULL REFERENCES buses(id),
  active_from TIMESTAMPTZ NOT NULL,
  active_to TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (active_to IS NULL OR active_to > active_from)
);

CREATE INDEX idx_driver_assignments_operator ON driver_assignments (operator_id, bus_id);
CREATE INDEX idx_driver_assignments_driver ON driver_assignments (driver_user_id, active_from);

CREATE TABLE schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id),
  route_id UUID NOT NULL REFERENCES routes(id),
  bus_id UUID NOT NULL REFERENCES buses(id),
  departure_time TEXT NOT NULL CHECK (departure_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  days_of_week SMALLINT[] NOT NULL CHECK (
    cardinality(days_of_week) > 0
    AND days_of_week <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::SMALLINT[]
  ),
  fare_paise BIGINT NOT NULL CHECK (fare_paise >= 0),
  active_from DATE NOT NULL,
  active_to DATE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (active_to IS NULL OR active_to >= active_from)
);

CREATE INDEX idx_schedules_operator ON schedules (operator_id, status);

CREATE TABLE trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id),
  schedule_id UUID NOT NULL REFERENCES schedules(id),
  route_id UUID NOT NULL REFERENCES routes(id),
  bus_id UUID NOT NULL REFERENCES buses(id),
  driver_user_id UUID REFERENCES users(id),
  service_date DATE NOT NULL,
  departs_at TIMESTAMPTZ NOT NULL,
  seats_total INTEGER NOT NULL CHECK (seats_total > 0),
  seats_available INTEGER NOT NULL,
  fare_paise BIGINT NOT NULL CHECK (fare_paise >= 0),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (schedule_id, service_date),
  CHECK (seats_available >= 0 AND seats_available <= seats_total)
);

CREATE INDEX idx_trips_operator_date_route ON trips (operator_id, service_date, route_id);
CREATE INDEX idx_trips_departs_at ON trips (departs_at);
CREATE INDEX idx_trips_route_date_status ON trips (route_id, service_date, status);

