import { Router } from 'express';
import { Prisma, UserRole } from '@prisma/client';
import { z } from 'zod';
import { requireAuth, readUserId } from '../middleware/auth.js';
import { HttpError } from '../lib/http-error.js';
import { normalizeEmail, hashPassword, verifyPassword } from '../lib/password.js';
import { prisma } from '../lib/prisma.js';
import {
  verifyPhoneEmailJwt,
  verifyPhoneEmailUserJson,
  verifyPhoneEmailWebAccessToken,
} from '../lib/phone-email.js';
import { env } from '../config/env.js';
import {
  createAccessToken,
  createRefreshToken,
  hashRefreshToken,
  refreshTokenExpiry,
  type PublicUser,
} from '../auth/tokens.js';
import {
  clearRefreshCookie,
  readRefreshTokenCookie,
  setRefreshCookie,
  usesCookieSession,
} from '../auth/session-cookie.js';

export const authRouter = Router();

const registerSchema = z.object({
  displayName: z.string().trim().min(2).max(60),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(72).refine((value) => Buffer.byteLength(value, 'utf8') <= 72),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(72).refine((value) => Buffer.byteLength(value, 'utf8') <= 72),
  role: z.nativeEnum(UserRole),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(32).max(256).optional(),
  role: z.nativeEnum(UserRole),
});

const phoneSessionSchema = z.object({
  accessToken: z.string().min(1).max(4096),
  displayName: z.string().trim().min(2).max(60).optional(),
});

const webPhoneSessionSchema = z.union([
  z.object({
    accessToken: z.string().min(1).max(4096),
    clientId: z.string().trim().min(1).max(256),
  }),
  z.object({ userJsonUrl: z.string().min(1).max(2048) }),
]);

const publicUserSelect = { id: true, email: true, phone: true, displayName: true, role: true } as const;

function createSessionResponse(user: PublicUser, refreshToken: string) {
  return {
    user,
    accessToken: createAccessToken(user),
    refreshToken,
  };
}

function sendSessionResponse(
  request: Parameters<typeof usesCookieSession>[0],
  response: Parameters<typeof setRefreshCookie>[0],
  session: ReturnType<typeof createSessionResponse>,
  status = 200,
) {
  if (!usesCookieSession(request)) {
    response.status(status).json(session);
    return;
  }
  setRefreshCookie(response, session.refreshToken);
  response.status(status).json({ user: session.user, accessToken: session.accessToken });
}

async function createPhoneSession(phone: string, displayName = 'Player') {
  let user = await prisma.user.findUnique({ where: { phone } });
  if (!user) {
    try {
      user = await prisma.user.create({
        data: {
          phone,
          phoneVerifiedAt: new Date(),
          displayName,
          role: UserRole.PLAYER,
          wallet: { create: { balance: 0 } },
        },
      });
    } catch (cause) {
      if (!(cause instanceof Prisma.PrismaClientKnownRequestError) || cause.code !== 'P2002') {
        throw cause;
      }
      user = await prisma.user.findUnique({ where: { phone } });
      if (!user) throw cause;
    }
  }
  if (user.role !== UserRole.PLAYER) {
    throw new HttpError(403, 'This phone number is linked to an admin account.');
  }

  const refreshToken = createRefreshToken();
  await prisma.refreshToken.create({
    data: {
      tokenHash: hashRefreshToken(refreshToken),
      userId: user.id,
      expiresAt: refreshTokenExpiry(),
    },
  });
  return createSessionResponse(
    { id: user.id, email: user.email, phone: user.phone, displayName: user.displayName, role: user.role },
    refreshToken,
  );
}

authRouter.post('/register', async (request, response) => {
  const input = registerSchema.parse(request.body);
  const email = normalizeEmail(input.email);
  const passwordHash = await hashPassword(input.password);
  const refreshToken = createRefreshToken();

  const user = await prisma.$transaction(async (transaction) => {
    const created = await transaction.user.create({
      data: {
        email,
        displayName: input.displayName,
        passwordHash,
        role: UserRole.PLAYER,
        wallet: { create: { balance: 0 } },
      },
      select: publicUserSelect,
    });
    await transaction.refreshToken.create({
      data: {
        tokenHash: hashRefreshToken(refreshToken),
        userId: created.id,
        expiresAt: refreshTokenExpiry(),
      },
    });
    return created;
  });

  sendSessionResponse(request, response, createSessionResponse(user, refreshToken), 201);
});

authRouter.post('/login', async (request, response) => {
  const input = loginSchema.parse(request.body);
  const user = await prisma.user.findUnique({
    where: { email: normalizeEmail(input.email) },
  });
  if (!user?.passwordHash || !(await verifyPassword(input.password, user.passwordHash))) {
    throw new HttpError(401, 'Email or password is incorrect.');
  }
  if (user.role !== input.role) {
    throw new HttpError(403, input.role === UserRole.PLAYER
      ? 'This account is for the admin app. Sign in with the admin app.'
      : 'This account is for the player app. Sign in with the player app.');
  }

  const refreshToken = createRefreshToken();
  await prisma.refreshToken.create({
    data: {
      tokenHash: hashRefreshToken(refreshToken),
      userId: user.id,
      expiresAt: refreshTokenExpiry(),
    },
  });

  sendSessionResponse(
    request,
    response,
    createSessionResponse(
      { id: user.id, email: user.email, phone: user.phone, displayName: user.displayName, role: user.role },
      refreshToken,
    ),
  );
});

authRouter.post('/phone-session', async (request, response) => {
  const input = phoneSessionSchema.parse(request.body);
  const { phone, displayName: verifiedDisplayName } = verifyPhoneEmailJwt(
    input.accessToken,
    env.PHONE_EMAIL_API_KEY,
  );

  sendSessionResponse(
    request,
    response,
    await createPhoneSession(phone, verifiedDisplayName ?? input.displayName ?? 'Player'),
  );
});

authRouter.post('/phone-session-web', async (request, response) => {
  const input = webPhoneSessionSchema.parse(request.body);
  const { phone, displayName } = 'userJsonUrl' in input
    ? await verifyPhoneEmailUserJson(input.userJsonUrl)
    : await verifyPhoneEmailWebAccessToken(
      input.accessToken,
      input.clientId,
      env.PHONE_EMAIL_API_KEY,
    );
  sendSessionResponse(
    request,
    response,
    await createPhoneSession(phone, displayName ?? 'Player'),
  );
});

authRouter.post('/refresh', async (request, response) => {
  const { refreshToken: bodyToken, role } = refreshSchema.parse(request.body);
  const cookieSession = usesCookieSession(request);
  if (!cookieSession && !bodyToken) {
    throw new HttpError(400, 'A refresh token is required.');
  }
  const currentToken = cookieSession
    ? readRefreshTokenCookie(request.headers.cookie) ?? bodyToken
    : bodyToken;
  if (!currentToken) {
    if (cookieSession) clearRefreshCookie(response);
    throw new HttpError(401, 'Your session has expired. Please sign in again.');
  }
  const tokenHash = hashRefreshToken(currentToken);
  const current = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: { select: publicUserSelect } },
  });
  if (!current || current.revokedAt || current.expiresAt <= new Date()) {
    if (cookieSession) clearRefreshCookie(response);
    throw new HttpError(401, 'Your session has expired. Please sign in again.');
  }
  if (current.user.role !== role) {
    throw new HttpError(403, role === UserRole.PLAYER
      ? 'This account is for the admin app. Sign in with the admin app.'
      : 'This account is for the player app. Sign in with the player app.');
  }

  const nextToken = createRefreshToken();
  await prisma.$transaction(async (transaction) => {
    const revoked = await transaction.refreshToken.updateMany({
      where: { id: current.id, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { revokedAt: new Date() },
    });
    if (revoked.count !== 1) {
      throw new HttpError(401, 'Your session has already been refreshed. Please sign in again.');
    }
    await transaction.refreshToken.create({
      data: {
        tokenHash: hashRefreshToken(nextToken),
        userId: current.userId,
        expiresAt: refreshTokenExpiry(),
      },
    });
  }, { maxWait: 10_000, timeout: 15_000 });

  sendSessionResponse(request, response, createSessionResponse(current.user, nextToken));
});

authRouter.post('/logout', async (request, response) => {
  const { refreshToken: bodyToken } = z.object({
    refreshToken: z.string().min(32).max(256).optional(),
  }).parse(request.body);
  const cookieSession = usesCookieSession(request);
  if (!cookieSession && !bodyToken) {
    throw new HttpError(400, 'A refresh token is required.');
  }
  const refreshToken = cookieSession
    ? readRefreshTokenCookie(request.headers.cookie) ?? bodyToken
    : bodyToken;
  if (refreshToken) {
    await prisma.refreshToken.updateMany({
      where: { tokenHash: hashRefreshToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  if (cookieSession) clearRefreshCookie(response);
  response.status(204).end();
});

authRouter.get('/me', requireAuth, async (request, response) => {
  const user = await prisma.user.findUnique({
    where: { id: readUserId(request) },
    select: publicUserSelect,
  });
  if (!user) throw new HttpError(401, 'This account is no longer available.');
  response.json(user);
});
