import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { requireAuth, readUserId } from '../middleware/auth.js';
import { HttpError } from '../lib/http-error.js';
import { normalizeEmail, hashPassword, verifyPassword } from '../lib/password.js';
import { prisma } from '../lib/prisma.js';
import { createAccessToken, createRefreshToken, hashRefreshToken, refreshTokenExpiry, } from '../auth/tokens.js';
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
    refreshToken: z.string().min(32).max(256),
    role: z.nativeEnum(UserRole),
});
function createSessionResponse(user, refreshToken) {
    return {
        user,
        accessToken: createAccessToken(user),
        refreshToken,
    };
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
            select: { id: true, email: true, displayName: true, role: true },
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
    response.status(201).json(createSessionResponse(user, refreshToken));
});
authRouter.post('/login', async (request, response) => {
    const input = loginSchema.parse(request.body);
    const user = await prisma.user.findUnique({
        where: { email: normalizeEmail(input.email) },
    });
    if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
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
    response.json(createSessionResponse({ id: user.id, email: user.email, displayName: user.displayName, role: user.role }, refreshToken));
});
authRouter.post('/refresh', async (request, response) => {
    const { refreshToken: currentToken, role } = refreshSchema.parse(request.body);
    const tokenHash = hashRefreshToken(currentToken);
    const current = await prisma.refreshToken.findUnique({
        where: { tokenHash },
        include: { user: { select: { id: true, email: true, displayName: true, role: true } } },
    });
    if (!current || current.revokedAt || current.expiresAt <= new Date()) {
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
    response.json(createSessionResponse(current.user, nextToken));
});
authRouter.post('/logout', async (request, response) => {
    const { refreshToken } = z.object({ refreshToken: z.string().min(32).max(256) }).parse(request.body);
    await prisma.refreshToken.updateMany({
        where: { tokenHash: hashRefreshToken(refreshToken), revokedAt: null },
        data: { revokedAt: new Date() },
    });
    response.status(204).end();
});
authRouter.get('/me', requireAuth, async (request, response) => {
    const user = await prisma.user.findUnique({
        where: { id: readUserId(request) },
        select: { id: true, email: true, displayName: true, role: true },
    });
    if (!user)
        throw new HttpError(401, 'This account is no longer available.');
    response.json(user);
});
//# sourceMappingURL=auth.js.map