import type {
  GatewayFeeBearer,
  OperatorStatus,
  PayoutFrequency,
  UserRole,
  UserStatus,
} from '@bus-booking/shared';
import { type ColumnType, type Generated, Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';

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
}

export interface DbConnection {
  db: Kysely<Database>;
  pool: Pool;
}

export function createDb(databaseUrl: string): DbConnection {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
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
