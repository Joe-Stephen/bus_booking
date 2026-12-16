import type { Kysely } from 'kysely';
import type { AppEnv } from '../../config/env.js';
import type { Database } from '../../db/database.js';
import { hashPassword } from '../../lib/crypto.js';
import { AppError, isPgUniqueViolation } from '../../lib/errors.js';
import type { AuditService } from '../audit/service.js';
import { AdminRepository } from './repository.js';
import type { CreateOperatorInput } from './schemas.js';

export function serializeOperator(row: {
  id: string;
  name: string;
  slug: string;
  status: string;
  commission_bps: number;
  payout_frequency: string;
  payout_day: number;
  gateway_fee_bearer: string;
  min_fare_paise: string;
  created_at: Date;
}) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    commissionBps: row.commission_bps,
    payoutFrequency: row.payout_frequency,
    payoutDay: row.payout_day,
    gatewayFeeBearer: row.gateway_fee_bearer,
    minFarePaise: Number(row.min_fare_paise),
    createdAt: row.created_at.toISOString(),
  };
}

export class AdminService {
  private readonly db: Kysely<Database>;
  private readonly repo: AdminRepository;
  private readonly audit: AuditService;
  private readonly env: AppEnv;

  constructor(deps: {
    db: Kysely<Database>;
    repo: AdminRepository;
    audit: AuditService;
    env: AppEnv;
  }) {
    this.db = deps.db;
    this.repo = deps.repo;
    this.audit = deps.audit;
    this.env = deps.env;
  }

  async createOperatorWithAdmin(actorUserId: string, input: CreateOperatorInput) {
    const passwordHash = await hashPassword(input.admin.password);

    try {
      return await this.db.transaction().execute(async (trx) => {
        const operator = await this.repo.createOperator(
          {
            name: input.name,
            slug: input.slug,
            commissionBps: input.commissionBps ?? this.env.PLATFORM_DEFAULT_COMMISSION_BPS,
            payoutFrequency: input.payoutFrequency ?? 'weekly',
            payoutDay: input.payoutDay ?? 1,
            gatewayFeeBearer: input.gatewayFeeBearer ?? this.env.DEFAULT_GATEWAY_FEE_BEARER,
            minFarePaise: input.minFarePaise ?? this.env.DEFAULT_MIN_FARE_PAISE,
          },
          trx,
        );

        const adminUser = await this.repo.createOperatorAdmin(
          {
            operatorId: operator.id,
            name: input.admin.name,
            phone: input.admin.phone,
            email: input.admin.email ?? null,
            passwordHash,
          },
          trx,
        );

        await this.audit.record(
          {
            actorUserId,
            action: 'operator.created',
            entity: 'operator',
            entityId: operator.id,
            meta: {
              slug: operator.slug,
              adminUserId: adminUser.id,
              commissionBps: operator.commission_bps,
              gatewayFeeBearer: operator.gateway_fee_bearer,
              minFarePaise: Number(operator.min_fare_paise),
            },
          },
          trx,
        );

        return {
          operator: serializeOperator(operator),
          adminUser: {
            id: adminUser.id,
            name: adminUser.name,
            phone: adminUser.phone,
            email: adminUser.email,
            role: adminUser.role,
            operatorId: adminUser.operator_id,
            status: adminUser.status,
          },
        };
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new AppError(409, 'CONFLICT', 'Operator slug, phone, or email already exists');
      }
      throw error;
    }
  }

  async listOperators(page: number, limit: number) {
    const offset = (page - 1) * limit;
    const { items, total } = await this.repo.listOperatorsPaginated(offset, limit);
    return {
      items: items.map(serializeOperator),
      page,
      limit,
      total,
    };
  }
}
