import type { AuthUser, UserRole } from '@bus-booking/shared';
import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '../db/database.js';
import { verifyAccessToken } from './crypto.js';
import { AppError } from './errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

export type AsyncPreHandler = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

export function createAuthGuards(db: Kysely<Database>, jwtSecret: string) {
  const authenticate: AsyncPreHandler = async (request) => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const claims = verifyAccessToken(token, jwtSecret);
    if (!claims) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired access token');
    }

    const user = await db
      .selectFrom('users')
      .select(['id', 'phone', 'name', 'email', 'role', 'operator_id', 'status'])
      .where('id', '=', claims.sub)
      .executeTakeFirst();

    if (!user || user.status !== 'active') {
      throw new AppError(401, 'UNAUTHORIZED', 'User account is inactive or not found');
    }

    request.authUser = {
      id: user.id,
      phone: user.phone,
      name: user.name,
      email: user.email,
      role: user.role,
      operatorId: user.operator_id,
      status: user.status,
    };
  };

  function requireRoles(...allowedRoles: UserRole[]): preHandlerHookHandler[] {
    return [
      authenticate,
      async (request) => {
        const user = request.authUser;
        if (!user) {
          throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
        }
        if (!allowedRoles.includes(user.role)) {
          throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
        }
      },
    ];
  }

  return { authenticate, requireRoles };
}

export function requireAuthUser(request: FastifyRequest): AuthUser {
  if (!request.authUser) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return request.authUser;
}

export function requireOperatorScope(user: AuthUser): string {
  if (!user.operatorId) {
    throw new AppError(403, 'FORBIDDEN', 'Operator scope required');
  }
  return user.operatorId;
}
