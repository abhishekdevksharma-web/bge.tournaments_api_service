import type { CookieOptions, Request, Response } from 'express';
import { env } from '../config/env.js';
import { REFRESH_TOKEN_LIFETIME_MS } from './tokens.js';

export const REFRESH_COOKIE_NAME = 'bge_refresh';
export const COOKIE_SESSION_HEADER = 'x-bge-session-transport';
export const REFRESH_COOKIE_MAX_AGE_MS = REFRESH_TOKEN_LIFETIME_MS;

const refreshCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
  path: '/api/auth',
  maxAge: REFRESH_COOKIE_MAX_AGE_MS,
};

const clearCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
  path: '/api/auth',
};

export function usesCookieSession(request: Pick<Request, 'get'>) {
  return request.get(COOKIE_SESSION_HEADER) === 'cookie';
}

export function readRefreshTokenCookie(cookieHeader: string | undefined) {
  if (!cookieHeader) return null;

  for (const entry of cookieHeader.split(';')) {
    const separator = entry.indexOf('=');
    if (separator < 0 || entry.slice(0, separator).trim() !== REFRESH_COOKIE_NAME) continue;
    try {
      return decodeURIComponent(entry.slice(separator + 1).trim()) || null;
    } catch {
      return null;
    }
  }
  return null;
}

export function setRefreshCookie(response: Response, refreshToken: string) {
  response.cookie(REFRESH_COOKIE_NAME, refreshToken, refreshCookieOptions);
}

export function clearRefreshCookie(response: Response) {
  response.clearCookie(REFRESH_COOKIE_NAME, clearCookieOptions);
}
