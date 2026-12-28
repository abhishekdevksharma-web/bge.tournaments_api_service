import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { env } from '../config/env.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
export const requireAuth = (request, _response, next) => {
    const authorization = request.header('authorization');
    if (!authorization?.startsWith('Bearer ')) {
        next(new HttpError(401, 'Sign in to continue.'));
        return;
    }
    try {
        const payload = jwt.verify(authorization.slice('Bearer '.length), env.JWT_ACCESS_SECRET, {
            issuer: 'bge-api',
            audience: 'bge-mobile',
        });
        if (typeof payload === 'string' || !payload.sub || !payload.role) {
            next(new HttpError(401, 'Invalid or expired access token.'));
            return;
        }
        if (payload.role !== UserRole.PLAYER && payload.role !== UserRole.ADMIN) {
            next(new HttpError(401, 'Invalid or expired access token.'));
            return;
        }
        request.auth = { userId: payload.sub, role: payload.role };
        next();
    }
    catch {
        next(new HttpError(401, 'Invalid or expired access token.'));
    }
};
export function requireRole(role) {
    return async (request, _response, next) => {
        const userId = request.auth?.userId;
        if (!userId) {
            next(new HttpError(401, 'Sign in to continue.'));
            return;
        }
        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { role: true },
        });
        if (!user) {
            next(new HttpError(401, 'This account is no longer available.'));
            return;
        }
        if (user.role !== role) {
            next(new HttpError(403, 'This account does not have permission for this action.'));
            return;
        }
        request.auth = { userId, role: user.role };
        next();
    };
}
export function readUserId(request) {
    if (!request.auth?.userId) {
        throw new HttpError(401, 'Sign in to continue.');
    }
    return request.auth.userId;
}
//# sourceMappingURL=auth.js.map