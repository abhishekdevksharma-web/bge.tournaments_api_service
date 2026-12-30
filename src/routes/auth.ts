import { Router } from 'express';
import {
  Prisma,
  TournamentPublicationStatus,
  TournamentStatus,
  UserRole,
} from '@prisma/client';
import { z } from 'zod';
import { requireAuth, readUserId } from '../middleware/auth.js';
import { HttpError } from '../lib/http-error.js';
import { normalizeEmail, hashPassword, verifyPassword } from '../lib/password.js';
import { prisma } from '../lib/prisma.js';
import {
  canSeedWebsiteRegistration,
  websiteRegistrationPaymentStatus,
} from '../lib/website-registration-seed.js';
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

authRouter.post('/register', async (request, response) => {
  const input = registerSchema.parse(request.body);
  const email = normalizeEmail(input.email);
  const passwordHash = await hashPassword(input.password);
  const refreshToken = createRefreshToken();

  const user = await prisma.$transaction(async (transaction) => {
    const pendingWebsiteRegistrations = await transaction.websiteRegistration.findMany({
      where: { email, registrationId: null },
      include: { tournament: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const seededProfile = pendingWebsiteRegistrations[0];
    const websitePhone = pendingWebsiteRegistrations.find(({ phone }) => phone)?.phone ?? null;
    const existingPhone = websitePhone
      ? await transaction.user.findUnique({ where: { phone: websitePhone }, select: { id: true } })
      : null;
    const created = await transaction.user.create({
      data: {
        email,
        displayName: seededProfile?.fullName ?? input.displayName,
        ...(websitePhone && !existingPhone ? { phone: websitePhone } : {}),
        passwordHash,
        role: UserRole.PLAYER,
        wallet: { create: { balance: 0 } },
      },
      select: publicUserSelect,
    });

    for (const websiteRegistration of pendingWebsiteRegistrations) {
      const { tournament } = websiteRegistration;
      if (!canSeedWebsiteRegistration(tournament)) continue;

      const reservedSlot = await transaction.tournament.updateMany({
        where: {
          id: tournament.id,
          publicationStatus: TournamentPublicationStatus.PUBLISHED,
          status: TournamentStatus.REGISTRATION_OPEN,
          registered: { lt: tournament.capacity },
        },
        data: { registered: { increment: 1 } },
      });
      if (reservedSlot.count !== 1) continue;

      const registration = await transaction.registration.create({
        data: {
          userId: created.id,
          tournamentId: tournament.id,
          paymentStatus: websiteRegistrationPaymentStatus(tournament.entryFee),
        },
        select: { id: true },
      });
      await transaction.websiteRegistration.update({
        where: { id: websiteRegistration.id },
        data: { registrationId: registration.id },
      });
    }

    await transaction.refreshToken.create({
      data: {
        tokenHash: hashRefreshToken(refreshToken),
        userId: created.id,
        expiresAt: refreshTokenExpiry(),
      },
    });
    return created;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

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
