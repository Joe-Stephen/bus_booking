import { indianPhoneSchema } from '@bus-booking/shared';
import { loadEnv } from '../config/env.js';
import { createDb } from '../db/database.js';
import { hashPassword } from '../lib/crypto.js';
import { maskPhone } from '../lib/pii.js';

async function seedSuperAdmin(): Promise<void> {
  const env = loadEnv();
  if (env.NODE_ENV === 'production') {
    throw new Error('seed:admin cannot be executed when NODE_ENV=production');
  }
  if (!env.SEED_SUPER_ADMIN_PHONE || !env.SEED_SUPER_ADMIN_PASSWORD) {
    throw new Error(
      'SEED_SUPER_ADMIN_PHONE and SEED_SUPER_ADMIN_PASSWORD must be set in environment',
    );
  }
  if (env.SEED_SUPER_ADMIN_PASSWORD.length < 8) {
    throw new Error('SEED_SUPER_ADMIN_PASSWORD must be at least 8 characters');
  }

  const phone = indianPhoneSchema.parse(env.SEED_SUPER_ADMIN_PHONE);
  const passwordHash = await hashPassword(env.SEED_SUPER_ADMIN_PASSWORD);
  const { db, pool } = createDb(env.DATABASE_URL);

  try {
    const existing = await db
      .selectFrom('users')
      .select(['id', 'role'])
      .where('phone', '=', phone)
      .executeTakeFirst();

    if (existing) {
      if (existing.role !== 'super_admin') {
        throw new Error(`Existing user for ${maskPhone(phone)} is not a super_admin`);
      }
      await db
        .updateTable('users')
        .set({
          name: env.SEED_SUPER_ADMIN_NAME,
          password_hash: passwordHash,
          status: 'active',
          updated_at: new Date(),
        })
        .where('id', '=', existing.id)
        .execute();
      process.stdout.write(`Updated super_admin (${maskPhone(phone)}, id=${existing.id})\n`);
    } else {
      const inserted = await db
        .insertInto('users')
        .values({
          phone,
          name: env.SEED_SUPER_ADMIN_NAME,
          password_hash: passwordHash,
          role: 'super_admin',
          operator_id: null,
        })
        .returning(['id'])
        .executeTakeFirstOrThrow();
      process.stdout.write(`Created super_admin (${maskPhone(phone)}, id=${inserted.id})\n`);
    }
  } finally {
    await pool.end();
  }
}

await seedSuperAdmin();
