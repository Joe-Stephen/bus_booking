import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { AppError } from '../../lib/errors.js';
import { parseCookies, serializeHttpOnlyCookie } from '../../lib/crypto.js';
import { requireAuthUser } from '../../lib/auth-middleware.js';
import {
  otpRequestSchema,
  otpVerifySchema,
  refreshTokenBodySchema,
  staffLoginSchema,
} from './schemas.js';
import type { AuthService } from './service.js';

export const REFRESH_COOKIE_NAME = 'bb_refresh_token';

function assertSameOriginIfCookiePresent(
  request: FastifyRequest,
  hasCookieToken: boolean,
  allowedOrigin?: string,
): void {
  const reqOrigin = request.headers.origin;
  if (!hasCookieToken || !reqOrigin || !allowedOrigin) {
    return;
  }
  try {
    if (new URL(reqOrigin).origin !== allowedOrigin) {
      throw new AppError(403, 'FORBIDDEN', 'Cross-origin credentialed request rejected');
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(403, 'FORBIDDEN', 'Invalid request origin');
  }
}

export function registerAuthRoutes(
  app: FastifyInstance,
  authService: AuthService,
  options: { authenticate: preHandlerHookHandler; secureCookies: boolean; allowedOrigin?: string },
): void {
  app.post('/auth/otp/request', async (request, reply) => {
    const body = otpRequestSchema.parse(request.body);
    const result = await authService.requestOtp(body, request.ip);
    return reply.status(200).send(result);
  });

  app.post('/auth/otp/verify', async (request, reply) => {
    const body = otpVerifySchema.parse(request.body);
    const session = await authService.verifyOtp(body, request.ip);
    reply.header(
      'set-cookie',
      serializeHttpOnlyCookie(REFRESH_COOKIE_NAME, session.refreshToken, {
        maxAgeSeconds: session.refreshTokenMaxAgeSeconds,
        secure: options.secureCookies,
      }),
    );
    return reply.status(200).send({
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      user: session.user,
    });
  });

  app.post('/auth/login', async (request, reply) => {
    const body = staffLoginSchema.parse(request.body);
    const session = await authService.loginStaff(body, request.ip);
    reply.header(
      'set-cookie',
      serializeHttpOnlyCookie(REFRESH_COOKIE_NAME, session.refreshToken, {
        maxAgeSeconds: session.refreshTokenMaxAgeSeconds,
        secure: options.secureCookies,
      }),
    );
    return reply.status(200).send({
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      user: session.user,
    });
  });

  app.post('/auth/refresh', async (request, reply) => {
    const cookies = parseCookies(request.headers.cookie);
    assertSameOriginIfCookiePresent(
      request,
      Boolean(cookies[REFRESH_COOKIE_NAME]),
      options.allowedOrigin,
    );
    const parsedBody = refreshTokenBodySchema.parse(request.body);
    const token = cookies[REFRESH_COOKIE_NAME] ?? parsedBody?.refreshToken;
    const session = await authService.refresh(token);
    reply.header(
      'set-cookie',
      serializeHttpOnlyCookie(REFRESH_COOKIE_NAME, session.refreshToken, {
        maxAgeSeconds: session.refreshTokenMaxAgeSeconds,
        secure: options.secureCookies,
      }),
    );
    return reply.status(200).send({
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      user: session.user,
    });
  });

  app.post('/auth/logout', async (request, reply) => {
    const cookies = parseCookies(request.headers.cookie);
    assertSameOriginIfCookiePresent(
      request,
      Boolean(cookies[REFRESH_COOKIE_NAME]),
      options.allowedOrigin,
    );
    const parsedBody = refreshTokenBodySchema.parse(request.body);
    const token = cookies[REFRESH_COOKIE_NAME] ?? parsedBody?.refreshToken;
    await authService.logout(token);
    reply.header(
      'set-cookie',
      serializeHttpOnlyCookie(REFRESH_COOKIE_NAME, '', {
        maxAgeSeconds: 0,
        secure: options.secureCookies,
      }),
    );
    return reply.status(200).send({ ok: true });
  });

  app.get('/auth/me', { preHandler: [options.authenticate] }, async (request) => {
    const user = requireAuthUser(request);
    return { user };
  });
}
