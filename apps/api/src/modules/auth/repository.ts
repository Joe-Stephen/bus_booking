import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../../db/database.js';

export class AuthRepository {
  private readonly db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.db = db;
  }

  async countRecentOtpsByPhone(phone: string, since: Date): Promise<number> {
    const row = await this.db
      .selectFrom('otp_requests')
      .select((eb) => eb.fn.countAll<string>().as('cnt'))
      .where('phone', '=', phone)
      .where('created_at', '>=', since)
      .executeTakeFirstOrThrow();
    return Number(row.cnt);
  }

  async findLatestOtpByPhone(phone: string) {
    return this.db
      .selectFrom('otp_requests')
      .select([
        'id',
        'phone',
        'code_hash',
        'expires_at',
        'attempts',
        'max_attempts',
        'status',
        'created_at',
      ])
      .where('phone', '=', phone)
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  async findLatestPendingOtpByPhone(phone: string) {
    return this.db
      .selectFrom('otp_requests')
      .select([
        'id',
        'phone',
        'code_hash',
        'expires_at',
        'attempts',
        'max_attempts',
        'status',
        'created_at',
      ])
      .where('phone', '=', phone)
      .where('status', '=', 'pending')
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  async supersedePendingOtps(phone: string, trx: Transaction<Database>): Promise<void> {
    await trx
      .updateTable('otp_requests')
      .set({ status: 'superseded' })
      .where('phone', '=', phone)
      .where('status', '=', 'pending')
      .execute();
  }

  async createOtpRequest(
    input: {
      phone: string;
      codeHash: string;
      purpose: 'auth' | 'guest_checkout';
      requestIp: string;
      expiresAt: Date;
      createdAt?: Date;
    },
    trx?: Transaction<Database>,
  ) {
    const exec = trx ?? this.db;
    return exec
      .insertInto('otp_requests')
      .values({
        phone: input.phone,
        code_hash: input.codeHash,
        purpose: input.purpose,
        request_ip: input.requestIp,
        expires_at: input.expiresAt,
        ...(input.createdAt ? { created_at: input.createdAt } : {}),
      })
      .returning(['id', 'expires_at'])
      .executeTakeFirstOrThrow();
  }

  async markOtpStatus(
    id: string,
    status: 'verified' | 'expired' | 'locked',
    attempts?: number,
  ): Promise<void> {
    await this.db
      .updateTable('otp_requests')
      .set({
        status,
        ...(attempts !== undefined ? { attempts } : {}),
      })
      .where('id', '=', id)
      .execute();
  }

  async incrementOtpAttempts(id: string, nextAttempts: number, lock: boolean): Promise<void> {
    await this.db
      .updateTable('otp_requests')
      .set({
        attempts: nextAttempts,
        ...(lock ? { status: 'locked' as const } : {}),
      })
      .where('id', '=', id)
      .execute();
  }

  async upsertCustomerByPhone(phone: string, name?: string) {
    const existing = await this.db
      .selectFrom('users')
      .select(['id', 'phone', 'name', 'email', 'role', 'operator_id', 'status'])
      .where('phone', '=', phone)
      .executeTakeFirst();

    if (existing) {
      if (name && !existing.name) {
        return this.db
          .updateTable('users')
          .set({ name, updated_at: new Date() })
          .where('id', '=', existing.id)
          .returning(['id', 'phone', 'name', 'email', 'role', 'operator_id', 'status'])
          .executeTakeFirstOrThrow();
      }
      return existing;
    }

    return this.db
      .insertInto('users')
      .values({
        phone,
        name: name ?? null,
        role: 'customer',
        operator_id: null,
      })
      .returning(['id', 'phone', 'name', 'email', 'role', 'operator_id', 'status'])
      .executeTakeFirstOrThrow();
  }

  async findUserByPhone(phone: string) {
    return this.db
      .selectFrom('users')
      .select(['id', 'phone', 'name', 'email', 'password_hash', 'role', 'operator_id', 'status'])
      .where('phone', '=', phone)
      .executeTakeFirst();
  }

  async findUserById(id: string) {
    return this.db
      .selectFrom('users')
      .select(['id', 'phone', 'name', 'email', 'role', 'operator_id', 'status'])
      .where('id', '=', id)
      .executeTakeFirst();
  }

  async createRefreshToken(
    input: {
      userId: string;
      familyId: string;
      tokenHash: string;
      expiresAt: Date;
    },
    trx?: Transaction<Database>,
  ) {
    const exec = trx ?? this.db;
    return exec
      .insertInto('refresh_tokens')
      .values({
        user_id: input.userId,
        family_id: input.familyId,
        token_hash: input.tokenHash,
        expires_at: input.expiresAt,
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();
  }

  async findRefreshTokenByHash(tokenHash: string) {
    return this.db
      .selectFrom('refresh_tokens')
      .select(['id', 'user_id', 'family_id', 'expires_at', 'revoked_at'])
      .where('token_hash', '=', tokenHash)
      .executeTakeFirst();
  }

  async revokeRefreshTokenFamily(familyId: string, now: Date): Promise<void> {
    await this.db
      .updateTable('refresh_tokens')
      .set({ revoked_at: now })
      .where('family_id', '=', familyId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  async rotateRefreshTokenRow(
    oldTokenId: string,
    newTokenId: string,
    now: Date,
    trx: Transaction<Database>,
  ): Promise<void> {
    await trx
      .updateTable('refresh_tokens')
      .set({ revoked_at: now, replaced_by_id: newTokenId })
      .where('id', '=', oldTokenId)
      .execute();
  }

  async revokeSingleRefreshToken(tokenHash: string, now: Date): Promise<void> {
    await this.db
      .updateTable('refresh_tokens')
      .set({ revoked_at: now })
      .where('token_hash', '=', tokenHash)
      .where('revoked_at', 'is', null)
      .execute();
  }
}
