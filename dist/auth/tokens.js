import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
const ACCESS_TOKEN_LIFETIME = '1d';
const REFRESH_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export function createAccessToken(user) {
    return jwt.sign({ role: user.role }, env.JWT_ACCESS_SECRET, {
        subject: user.id,
        issuer: 'bge-api',
        audience: 'bge-mobile',
        expiresIn: ACCESS_TOKEN_LIFETIME,
    });
}
export function createRefreshToken() {
    return randomBytes(48).toString('base64url');
}
export function hashRefreshToken(token) {
    return createHash('sha256').update(token).digest('hex');
}
export function refreshTokenExpiry() {
    return new Date(Date.now() + REFRESH_TOKEN_LIFETIME_MS);
}
//# sourceMappingURL=tokens.js.map