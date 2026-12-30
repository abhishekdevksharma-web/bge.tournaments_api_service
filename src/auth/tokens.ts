import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { User } from '@prisma/client';
import { env } from '../config/env.js';

const ACCESS_TOKEN_LIFETIME = '1d';
export const REFRESH_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export type PublicUser = Pick<User, 'id' | 'email' | 'phone' | 'displayName' | 'role'>;

export function createAccessToken(user: Pick<User, 'id' | 'role'>): string {
  return jwt.sign(
    { role: user.role },
    env.JWT_ACCESS_SECRET,
    {
      subject: user.id,
      issuer: 'bge-api',
      audience: 'bge-mobile',
      expiresIn: ACCESS_TOKEN_LIFETIME,
    },
  );
}

export function createRefreshToken(): string {
  return randomBytes(48).toString('base64url');
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function refreshTokenExpiry(): Date {
  return new Date(Date.now() + REFRESH_TOKEN_LIFETIME_MS);
}
