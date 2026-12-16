import { randomUUID } from 'node:crypto';
import type { AuthUser } from '@bus-booking/shared';
import type { Kysely } from 'kysely';
import type { AppEnv } from '../../config/env.js';
import type { Database } from '../../db/database.js';
import {
  generateOpaqueToken,
  generateOtpCode,
  hashOpaqueToken,
  hashOtp,
  signAccessToken,
  verifyOtpHash,
  verifyPassword,
} from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import type { InMemoryRateLimiter } from '../../lib/rate-limit.js';
import type { SmsProvider } from '../../lib/sms.js';
import { AuthRepository } from './repository.js';
import type { OtpRequestInput, OtpVerifyInput, StaffLoginInput } from './schemas.js';

export interface IssuedSession {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshTokenMaxAgeSeconds: number;
  user: AuthUser;
}

export class AuthService {
  private readonly db: Kysely<Database>;
  private readonly repo: AuthRepository;
  private readonly sms: SmsProvider;
  private readonly rateLimiter: InMemoryRateLimiter;
  private readonly env: AppEnv;
  private readonly nowFn: () => Date;

  constructor(deps: {
    db: Kysely<Database>;
    repo: AuthRepository;
    sms: SmsProvider;
    rateLimiter: InMemoryRateLimiter;
    env: AppEnv;
    nowFn?: () => Date;
  }) {
    this.db = deps.db;
    this.repo = deps.repo;
    this.sms = deps.sms;
    this.rateLimiter = deps.rateLimiter;
    this.env = deps.env;
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  async requestOtp(input: OtpRequestInput, clientIp: string) {
    const ipLimit = this.rateLimiter.consume(`otp_req_ip:${clientIp}`, 20, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many OTP requests from this IP', {
        retryAfterSeconds: ipLimit.retryAfterSeconds,
      });
    }

    const now = this.nowFn();
    const latest = await this.repo.findLatestOtpByPhone(input.phone);
    if (latest) {
      const elapsedSeconds = (now.getTime() - latest.created_at.getTime()) / 1000;
      if (elapsedSeconds < this.env.OTP_RESEND_COOLDOWN_SECONDS) {
        const waitSeconds = Math.ceil(this.env.OTP_RESEND_COOLDOWN_SECONDS - elapsedSeconds);
        throw new AppError(429, 'OTP_COOLDOWN', 'Please wait before requesting another OTP', {
          retryAfterSeconds: waitSeconds,
        });
      }
    }

    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const hourlyCount = await this.repo.countRecentOtpsByPhone(input.phone, oneHourAgo);
    if (hourlyCount >= this.env.OTP_MAX_PER_HOUR) {
      throw new AppError(429, 'RATE_LIMITED', 'Hourly OTP limit reached for this phone number');
    }

    const code = generateOtpCode();
    const codeHash = hashOtp(code, this.env.JWT_SECRET);
    const expiresAt = new Date(now.getTime() + this.env.OTP_TTL_MINUTES * 60 * 1000);

    const created = await this.db.transaction().execute(async (trx) => {
      await this.repo.supersedePendingOtps(input.phone, trx);
      return this.repo.createOtpRequest(
        {
          phone: input.phone,
          codeHash,
          purpose: input.purpose,
          requestIp: clientIp,
          expiresAt,
          createdAt: now,
        },
        trx,
      );
    });

    await this.sms.sendOtp(input.phone, code, this.env.OTP_TTL_MINUTES);

    return {
      requestId: created.id,
      expiresInSeconds: this.env.OTP_TTL_MINUTES * 60,
      cooldownSeconds: this.env.OTP_RESEND_COOLDOWN_SECONDS,
    };
  }

  async verifyOtp(input: OtpVerifyInput, clientIp: string): Promise<IssuedSession> {
    const ipLimit = this.rateLimiter.consume(`otp_verify_ip:${clientIp}`, 30, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many OTP verification attempts');
    }

    const now = this.nowFn();
    const record = await this.repo.findLatestPendingOtpByPhone(input.phone);
    if (!record) {
      throw new AppError(400, 'OTP_INVALID', 'Invalid or expired OTP');
    }

    if (record.expires_at.getTime() <= now.getTime()) {
      await this.repo.markOtpStatus(record.id, 'expired');
      throw new AppError(400, 'OTP_EXPIRED', 'OTP has expired');
    }

    if (record.attempts >= record.max_attempts) {
      await this.repo.markOtpStatus(record.id, 'locked');
      throw new AppError(429, 'OTP_LOCKED', 'Maximum OTP verification attempts exceeded');
    }

    const matches = verifyOtpHash(input.code, record.code_hash, this.env.JWT_SECRET);
    if (!matches) {
      const nextAttempts = record.attempts + 1;
      const shouldLock = nextAttempts >= record.max_attempts;
      await this.repo.incrementOtpAttempts(record.id, nextAttempts, shouldLock);
      if (shouldLock) {
        throw new AppError(429, 'OTP_LOCKED', 'Maximum OTP verification attempts exceeded');
      }
      throw new AppError(400, 'OTP_INVALID', 'Invalid OTP code');
    }

    await this.repo.markOtpStatus(record.id, 'verified', record.attempts + 1);
    const dbUser = await this.repo.upsertCustomerByPhone(input.phone, input.name);
    if (dbUser.status !== 'active') {
      throw new AppError(403, 'FORBIDDEN', 'Account is disabled');
    }

    return this.issueSession({
      id: dbUser.id,
      phone: dbUser.phone,
      name: dbUser.name,
      email: dbUser.email,
      role: dbUser.role,
      operatorId: dbUser.operator_id,
      status: dbUser.status,
    });
  }

  async loginStaff(input: StaffLoginInput, clientIp: string): Promise<IssuedSession> {
    const ipLimit = this.rateLimiter.consume(`login_ip:${clientIp}`, 20, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many login attempts');
    }

    const user = await this.repo.findUserByPhone(input.phone);
    if (!user || !user.password_hash || user.role === 'customer') {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid phone or password');
    }
    if (user.status !== 'active') {
      throw new AppError(403, 'FORBIDDEN', 'Account is disabled');
    }

    const valid = await verifyPassword(input.password, user.password_hash);
    if (!valid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid phone or password');
    }

    return this.issueSession({
      id: user.id,
      phone: user.phone,
      name: user.name,
      email: user.email,
      role: user.role,
      operatorId: user.operator_id,
      status: user.status,
    });
  }

  async refresh(rawRefreshToken: string | undefined): Promise<IssuedSession> {
    if (!rawRefreshToken) {
      throw new AppError(401, 'UNAUTHORIZED', 'Refresh token required');
    }

    const now = this.nowFn();
    const tokenHash = hashOpaqueToken(rawRefreshToken);
    const existing = await this.repo.findRefreshTokenByHash(tokenHash);
    if (!existing) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid refresh token');
    }

    if (existing.revoked_at !== null) {
      await this.repo.revokeRefreshTokenFamily(existing.family_id, now);
      throw new AppError(401, 'REFRESH_TOKEN_REUSED', 'Refresh token reuse detected');
    }

    if (existing.expires_at.getTime() <= now.getTime()) {
      await this.repo.revokeSingleRefreshToken(tokenHash, now);
      throw new AppError(401, 'UNAUTHORIZED', 'Refresh token expired');
    }

    const user = await this.repo.findUserById(existing.user_id);
    if (!user || user.status !== 'active') {
      await this.repo.revokeRefreshTokenFamily(existing.family_id, now);
      throw new AppError(401, 'UNAUTHORIZED', 'Account is inactive or not found');
    }

    const nextRefreshToken = generateOpaqueToken();
    const nextTokenHash = hashOpaqueToken(nextRefreshToken);
    const refreshTtlSeconds = this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60;
    const expiresAt = new Date(now.getTime() + refreshTtlSeconds * 1000);

    await this.db.transaction().execute(async (trx) => {
      const inserted = await this.repo.createRefreshToken(
        {
          userId: user.id,
          familyId: existing.family_id,
          tokenHash: nextTokenHash,
          expiresAt,
        },
        trx,
      );
      await this.repo.rotateRefreshTokenRow(existing.id, inserted.id, now, trx);
    });

    const authUser: AuthUser = {
      id: user.id,
      phone: user.phone,
      name: user.name,
      email: user.email,
      role: user.role,
      operatorId: user.operator_id,
      status: user.status,
    };

    const accessToken = signAccessToken(
      { sub: authUser.id, role: authUser.role, operatorId: authUser.operatorId },
      this.env.JWT_SECRET,
      this.env.ACCESS_TOKEN_TTL_SECONDS,
      Math.floor(now.getTime() / 1000),
    );

    return {
      accessToken,
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
      refreshToken: nextRefreshToken,
      refreshTokenMaxAgeSeconds: refreshTtlSeconds,
      user: authUser,
    };
  }

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) {
      return;
    }
    const tokenHash = hashOpaqueToken(rawRefreshToken);
    await this.repo.revokeSingleRefreshToken(tokenHash, this.nowFn());
  }

  private async issueSession(user: AuthUser): Promise<IssuedSession> {
    const now = this.nowFn();
    const familyId = randomUUID();
    const refreshToken = generateOpaqueToken();
    const tokenHash = hashOpaqueToken(refreshToken);
    const refreshTtlSeconds = this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60;
    const expiresAt = new Date(now.getTime() + refreshTtlSeconds * 1000);

    await this.repo.createRefreshToken({
      userId: user.id,
      familyId,
      tokenHash,
      expiresAt,
    });

    const accessToken = signAccessToken(
      { sub: user.id, role: user.role, operatorId: user.operatorId },
      this.env.JWT_SECRET,
      this.env.ACCESS_TOKEN_TTL_SECONDS,
      Math.floor(now.getTime() / 1000),
    );

    return {
      accessToken,
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
      refreshTokenMaxAgeSeconds: refreshTtlSeconds,
      user,
    };
  }
}
