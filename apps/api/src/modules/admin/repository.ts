import type { GatewayFeeBearer, PayoutFrequency } from '@bus-booking/shared';
import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../../db/database.js';

export class AdminRepository {
  private readonly db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.db = db;
  }

  async createOperator(
    input: {
      name: string;
      slug: string;
      commissionBps: number;
      payoutFrequency: PayoutFrequency;
      payoutDay: number;
      gatewayFeeBearer: GatewayFeeBearer;
      minFarePaise: number;
    },
    trx: Transaction<Database>,
  ) {
    return trx
      .insertInto('operators')
      .values({
        name: input.name,
        slug: input.slug,
        commission_bps: input.commissionBps,
        payout_frequency: input.payoutFrequency,
        payout_day: input.payoutDay,
        gateway_fee_bearer: input.gatewayFeeBearer,
        min_fare_paise: String(input.minFarePaise),
      })
      .returning([
        'id',
        'name',
        'slug',
        'status',
        'commission_bps',
        'payout_frequency',
        'payout_day',
        'gateway_fee_bearer',
        'min_fare_paise',
        'created_at',
      ])
      .executeTakeFirstOrThrow();
  }

  async createOperatorAdmin(
    input: {
      operatorId: string;
      name: string;
      phone: string;
      email: string | null;
      passwordHash: string;
    },
    trx: Transaction<Database>,
  ) {
    return trx
      .insertInto('users')
      .values({
        operator_id: input.operatorId,
        name: input.name,
        phone: input.phone,
        email: input.email,
        password_hash: input.passwordHash,
        role: 'operator_admin',
      })
      .returning(['id', 'name', 'phone', 'email', 'role', 'operator_id', 'status'])
      .executeTakeFirstOrThrow();
  }

  async listOperatorsPaginated(offset: number, limit: number) {
    const [items, countRow] = await Promise.all([
      this.db
        .selectFrom('operators')
        .select([
          'id',
          'name',
          'slug',
          'status',
          'commission_bps',
          'payout_frequency',
          'payout_day',
          'gateway_fee_bearer',
          'min_fare_paise',
          'created_at',
        ])
        .orderBy('created_at', 'desc')
        .limit(limit)
        .offset(offset)
        .execute(),
      this.db
        .selectFrom('operators')
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow(),
    ]);
    return { items, total: Number(countRow.total) };
  }

  async findOperatorById(id: string) {
    return this.db
      .selectFrom('operators')
      .select([
        'id',
        'name',
        'slug',
        'status',
        'commission_bps',
        'payout_frequency',
        'payout_day',
        'gateway_fee_bearer',
        'min_fare_paise',
        'created_at',
      ])
      .where('id', '=', id)
      .executeTakeFirst();
  }
}
