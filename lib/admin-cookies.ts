/**
 * lib/admin-cookies.ts
 * Server-side helpers for managing `httpOnly` admin & OPS auth cookies
 * (`admin_token` and `admin_refresh_token`) across login, refresh, and logout BFF routes.
 */

import type { NextResponse } from 'next/server';
import type { AdminSessionUser } from '@/lib/types';

export const ADMIN_ACCESS_COOKIE = 'admin_token';
export const ADMIN_REFRESH_COOKIE = 'admin_refresh_token';

const DEFAULT_ACCESS_MAX_AGE_SECONDS = 60 * 60 * 24; // 24 hours fallback
const DEFAULT_REFRESH_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days fallback

export interface BackendAdminUserDto {
  id?: number | string;
  email?: string;
  fullName?: string;
  username?: string;
  role?: string;
  kitchenId?: number | null;
}

export interface BackendAdminAuthResponse {
  accessToken?: string;
  token?: string;
  refreshToken?: string;
  tokenType?: string;
  expiresInSeconds?: number;
  refreshTokenExpiresAt?: string;
  adminId?: number | string;
  role?: string;
  admin?: BackendAdminUserDto;
}

function baseCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  };
}

/**
 * Computes a positive cookie `maxAge` in seconds from an ISO-8601 expiration
 * timestamp, falling back to a sensible default if missing or unparseable.
 */
function resolveRefreshCookieMaxAge(refreshTokenExpiresAt?: string): number {
  if (!refreshTokenExpiresAt) {
    return DEFAULT_REFRESH_MAX_AGE_SECONDS;
  }
  const expiresAtMs = Date.parse(refreshTokenExpiresAt);
  if (!Number.isFinite(expiresAtMs)) {
    return DEFAULT_REFRESH_MAX_AGE_SECONDS;
  }
  const deltaSeconds = Math.floor((expiresAtMs - Date.now()) / 1000);
  return deltaSeconds > 0 ? deltaSeconds : DEFAULT_REFRESH_MAX_AGE_SECONDS;
}

/**
 * Attaches rotated `admin_token` and `admin_refresh_token` `httpOnly` cookies
 * onto the outgoing Next.js response.
 */
export function setAdminAuthCookies(
  response: NextResponse,
  auth: BackendAdminAuthResponse
): void {
  const options = baseCookieOptions();
  const accessToken = (auth.accessToken || auth.token || '').trim();
  const refreshToken = (auth.refreshToken || '').trim();
  const refreshMaxAge = refreshToken
    ? resolveRefreshCookieMaxAge(auth.refreshTokenExpiresAt)
    : 0;

  if (accessToken) {
    const accessMaxAge =
      typeof auth.expiresInSeconds === 'number' &&
      Number.isFinite(auth.expiresInSeconds) &&
      auth.expiresInSeconds > 0
        ? Math.floor(auth.expiresInSeconds)
        : DEFAULT_ACCESS_MAX_AGE_SECONDS;

    // Keep the expired access cookie attached through the refresh window so
    // BFF routes forward it for a deterministic backend 401 -> single-flight refresh
    // (never silently falling back to a server service account). Logout and failed
    // refreshes clear both cookies immediately via `maxAge: 0`.
    const effectiveAccessMaxAge =
      refreshMaxAge > 0 ? Math.max(accessMaxAge, refreshMaxAge) : accessMaxAge;

    response.cookies.set(ADMIN_ACCESS_COOKIE, accessToken, {
      ...options,
      maxAge: effectiveAccessMaxAge,
    });
  }

  if (refreshToken) {
    response.cookies.set(ADMIN_REFRESH_COOKIE, refreshToken, {
      ...options,
      maxAge: refreshMaxAge,
    });
  }
}

/**
 * Expires both `admin_token` and `admin_refresh_token` cookies immediately.
 */
export function clearAdminAuthCookies(response: NextResponse): void {
  const options = baseCookieOptions();
  response.cookies.set(ADMIN_ACCESS_COOKIE, '', {
    ...options,
    maxAge: 0,
  });
  response.cookies.set(ADMIN_REFRESH_COOKIE, '', {
    ...options,
    maxAge: 0,
  });
}

/**
 * Maps the backend `AdminAuthResponse` into non-sensitive client display/routing
 * metadata. Deliberately excludes any JWT or refresh token fields.
 */
export function mapAdminSessionUser(
  auth: BackendAdminAuthResponse,
  fallbackLoginId = ''
): AdminSessionUser {
  const admin = auth.admin || {};
  const email = admin.email || fallbackLoginId;
  const username = admin.fullName || admin.username || email || fallbackLoginId;
  const kitchenId =
    typeof admin.kitchenId === 'number' && Number.isFinite(admin.kitchenId)
      ? admin.kitchenId
      : null;

  return {
    id: admin.id ?? auth.adminId ?? '',
    username,
    email,
    role: admin.role || auth.role || 'ADMIN',
    kitchenId,
  };
}

/**
 * Safely parses an upstream `Response` body as JSON, returning a plain object
 * even when upstream replies with empty bodies or plain-text errors.
 */
export async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  if (res.status === 204 || res.status === 205) {
    return {};
  }
  const text = await res.text().catch(() => '');
  if (!text) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return { detail: text };
  }
}
