import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../../db/database.js';

export interface CreateAuditInput {
  actorUserId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  meta?: Record<string, unknown>;
}

export class AuditRepository {
  private readonly db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.db = db;
  }

  async insert(
    input: CreateAuditInput,
    executor: Kysely<Database> | Transaction<Database> = this.db,
  ): Promise<void> {
    await executor
      .insertInto('audit_log')
      .values({
        actor_user_id: input.actorUserId,
        action: input.action,
        entity: input.entity,
        entity_id: input.entityId,
        meta: input.meta ?? {},
      })
      .execute();
  }

  async listPaginated(offset: number, limit: number) {
    const [items, countRow] = await Promise.all([
      this.db
        .selectFrom('audit_log')
        .select(['id', 'actor_user_id', 'action', 'entity', 'entity_id', 'meta', 'created_at'])
        .orderBy('created_at', 'desc')
        .limit(limit)
        .offset(offset)
        .execute(),
      this.db
        .selectFrom('audit_log')
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow(),
    ]);
    return { items, total: Number(countRow.total) };
  }
}
