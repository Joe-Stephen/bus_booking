import type {
  BookingGroupKind,
  BookingGroupStatus,
  BookingStatus,
  BusStatus,
  GatewayFeeBearer,
  LedgerEntryType,
  OperatorStatus,
  PaymentStatus,
  PayoutFrequency,
  PayoutStatus,
  RefundRule,
  RefundStatus,
  RouteStatus,
  ScheduleStatus,
  TripStatus,
  UserRole,
  UserStatus,
} from '@bus-booking/shared';
import { type ColumnType, type Generated, Kysely, PostgresDialect } from 'kysely';
import pg, { Pool } from 'pg';

// Return PostgreSQL DATE (OID 1082) as exact YYYY-MM-DD strings without local-timezone conversion
pg.types.setTypeParser(1082, (val: string) => val);

export interface OperatorsTable {
  id: Generated<string>;
  name: string;
  slug: string;
  status: Generated<OperatorStatus>;
  commission_bps: Generated<number>;
  payout_frequency: Generated<PayoutFrequency>;
  payout_day: Generated<number>;
  payout_account_ref: string | null;
  gateway_fee_bearer: Generated<GatewayFeeBearer>;
  min_fare_paise: Generated<string>; // BIGINT returns string in node-pg
  refund_policy_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface UsersTable {
  id: Generated<string>;
  phone: string;
  name: string | null;
  email: string | null;
  password_hash: string | null;
  role: UserRole;
  operator_id: string | null;
  status: Generated<UserStatus>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface OtpRequestsTable {
  id: Generated<string>;
  phone: string;
  code_hash: string;
  purpose: Generated<'auth' | 'guest_checkout'>;
  request_ip: string;
  expires_at: Date;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  status: Generated<'pending' | 'verified' | 'expired' | 'locked' | 'superseded'>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface RefreshTokensTable {
  id: Generated<string>;
  user_id: string;
  family_id: string;
  token_hash: string;
  expires_at: Date;
  revoked_at: Date | null;
  replaced_by_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface DeviceTokensTable {
  id: Generated<string>;
  user_id: string;
  token: string;
  platform: 'web' | 'android' | 'ios';
  subscription_json: Record<string, unknown> | null;
  last_seen_at: Generated<Date>;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface AuditLogTable {
  id: Generated<string>;
  actor_user_id: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  meta: Generated<Record<string, unknown>>;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface RefundPoliciesTable {
  id: Generated<string>;
  operator_id: string;
  name: string;
  rules: RefundRule[];
  is_default: Generated<boolean>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface StopsTable {
  id: Generated<string>;
  operator_id: string | null;
  name: string;
  lat: number;
  lng: number;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface RoutesTable {
  id: Generated<string>;
  operator_id: string;
  name: string;
  min_fare_paise: string | null;
  status: Generated<RouteStatus>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface RouteStopsTable {
  route_id: string;
  stop_id: string;
  seq: number;
  offset_minutes_from_start: number;
}

export interface RouteStopFaresTable {
  id: Generated<string>;
  operator_id: string;
  route_id: string;
  from_stop_id: string;
  to_stop_id: string;
  fare_paise: string;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface BusesTable {
  id: Generated<string>;
  operator_id: string;
  reg_no: string;
  name: string;
  seats_total: number;
  qr_token: string;
  status: Generated<BusStatus>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface DriverAssignmentsTable {
  id: Generated<string>;
  operator_id: string;
  driver_user_id: string;
  bus_id: string;
  active_from: Date;
  active_to: Date | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface SchedulesTable {
  id: Generated<string>;
  operator_id: string;
  route_id: string;
  bus_id: string;
  departure_time: string;
  days_of_week: number[];
  fare_paise: string;
  active_from: ColumnType<string, string, string>;
  active_to: ColumnType<string | null, string | null, string | null>;
  status: Generated<ScheduleStatus>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface TripsTable {
  id: Generated<string>;
  operator_id: string;
  schedule_id: string;
  route_id: string;
  bus_id: string;
  driver_user_id: string | null;
  service_date: ColumnType<string, string, string>;
  departs_at: Date;
  seats_total: number;
  seats_available: number;
  fare_paise: string;
  status: Generated<TripStatus>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface BookingGroupsTable {
  id: Generated<string>;
  user_id: string;
  kind: BookingGroupKind;
  total_paise: string;
  status: BookingGroupStatus;
  idempotency_key: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface BookingsTable {
  id: Generated<string>;
  group_id: string;
  operator_id: string;
  trip_id: string;
  boarding_stop_id: string;
  alighting_stop_id: string;
  passenger_name: string;
  passenger_phone: string;
  seats_count: number;
  amount_paise: string;
  status: BookingStatus;
  hold_expires_at: Date;
  refund_policy_snapshot: RefundRule[];
  ticket_code: string;
  ticket_token: string;
  ticket_token_hash: string;
  created_ip: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface PaymentsTable {
  id: Generated<string>;
  group_id: string;
  provider: Generated<string>;
  razorpay_order_id: string;
  razorpay_payment_id: string | null;
  amount_paise: string;
  gateway_fee_paise: string | null;
  gateway_tax_paise: string | null;
  status: PaymentStatus;
  method: string | null;
  raw: Generated<Record<string, unknown>>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface WebhookEventsTable {
  id: Generated<string>;
  provider: string;
  event_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  received_at: ColumnType<Date, string | undefined, never>;
  processed_at: Date | null;
  status: 'received' | 'processed' | 'ignored' | 'failed';
  error_message: string | null;
}

export interface LedgerEntriesTable {
  id: Generated<string>;
  operator_id: string;
  booking_id: string | null;
  payment_id: string | null;
  refund_id: string | null;
  payout_id: string | null;
  entry_type: LedgerEntryType;
  amount_paise: string;
  meta: Generated<Record<string, unknown>>;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface RefundsTable {
  id: Generated<string>;
  booking_id: string;
  payment_id: string;
  razorpay_refund_id: string | null;
  amount_paise: string;
  percent_applied: number;
  reason: string;
  status: RefundStatus;
  attempts: Generated<number>;
  last_error: string | null;
  idempotency_key: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface QrTokensTable {
  id: Generated<string>;
  operator_id: string;
  target_type: 'bus' | 'route';
  bus_id: string | null;
  route_id: string | null;
  token_hash: string;
  token_value: string | null;
  revoked_at: Date | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface NotificationPreferencesTable {
  user_id: string;
  push_enabled: Generated<boolean>;
  email_enabled: Generated<boolean>;
  sms_enabled: Generated<boolean>;
  email_address: string | null;
  locale: Generated<string>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | Date | undefined, string | Date>;
}

export interface NotificationsTable {
  id: Generated<string>;
  user_id: string | null;
  operator_id: string | null;
  device_token_id: string | null;
  channel: 'push' | 'email' | 'sms';
  template_key: string;
  locale: Generated<string>;
  recipient_hint: string | null;
  payload: Generated<Record<string, unknown>>;
  dedupe_key: string;
  status: Generated<'pending' | 'sent' | 'dead_letter'>;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  next_attempt_at: Generated<Date>;
  last_error: string | null;
  sent_at: Date | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, string | Date>;
}

export interface LocationSamplesTable {
  id: Generated<string>;
  trip_id: string;
  operator_id: string;
  lat: number;
  lng: number;
  speed_mps: number | null;
  heading_deg: number | null;
  accuracy_m: number | null;
  recorded_at: Date;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface PayoutsTable {
  id: Generated<string>;
  operator_id: string;
  period_start: ColumnType<string, string, string>;
  period_end: ColumnType<string, string, string>;
  gross_paise: string;
  refunds_paise: string;
  commission_paise: string;
  gateway_fee_paise: string;
  carry_forward_in_paise: string;
  net_paise: string;
  status: Generated<PayoutStatus>;
  bank_reference: string | null;
  failure_reason: string | null;
  carried_forward_to_payout_id: string | null;
  approved_by_user_id: string | null;
  approved_at: Date | null;
  paid_by_user_id: string | null;
  paid_at: Date | null;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | Date | undefined, string | Date>;
}

export interface PayoutLedgerLinksTable {
  id: Generated<string>;
  payout_id: string;
  ledger_entry_id: string;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface Database {
  schema_migrations: {
    version: string;
    applied_at: Date;
  };
  operators: OperatorsTable;
  users: UsersTable;
  otp_requests: OtpRequestsTable;
  refresh_tokens: RefreshTokensTable;
  device_tokens: DeviceTokensTable;
  audit_log: AuditLogTable;
  refund_policies: RefundPoliciesTable;
  stops: StopsTable;
  routes: RoutesTable;
  route_stops: RouteStopsTable;
  route_stop_fares: RouteStopFaresTable;
  buses: BusesTable;
  driver_assignments: DriverAssignmentsTable;
  schedules: SchedulesTable;
  trips: TripsTable;
  booking_groups: BookingGroupsTable;
  bookings: BookingsTable;
  payments: PaymentsTable;
  webhook_events: WebhookEventsTable;
  ledger_entries: LedgerEntriesTable;
  refunds: RefundsTable;
  qr_tokens: QrTokensTable;
  notification_preferences: NotificationPreferencesTable;
  notifications: NotificationsTable;
  location_samples: LocationSamplesTable;
  payouts: PayoutsTable;
  payout_ledger_links: PayoutLedgerLinksTable;
}

export interface DbConnection {
  db: Kysely<Database>;
  pool: Pool;
}

export function createDb(databaseUrl: string, poolMax = 10): DbConnection {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  const db = new Kysely<Database>({
    dialect: new PostgresDialect({ pool }),
  });
  return { db, pool };
}

export async function checkDbHealth(pool: Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
