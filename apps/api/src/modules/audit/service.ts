import type { Transaction } from 'kysely';
import type { Database } from '../../db/database.js';
import { AuditRepository, type CreateAuditInput } from './repository.js';

export class AuditService {
  private readonly repo: AuditRepository;

  constructor(repo: AuditRepository) {
    this.repo = repo;
  }

  async record(input: CreateAuditInput, trx?: Transaction<Database>): Promise<void> {
    await this.repo.insert(input, trx);
  }

  async list(page: number, limit: number) {
    const offset = (page - 1) * limit;
    const { items, total } = await this.repo.listPaginated(offset, limit);
    return {
      items: items.map((row) => ({
        id: row.id,
        actorUserId: row.actor_user_id,
        action: row.action,
        entity: row.entity,
        entityId: row.entity_id,
        meta: row.meta,
        createdAt: row.created_at.toISOString(),
      })),
      page,
      limit,
      total,
    };
  }
}
