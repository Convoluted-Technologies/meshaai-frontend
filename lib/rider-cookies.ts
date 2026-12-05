/**
 * lib/rider-cookies.ts
 * Server-side helpers for managing isolated `httpOnly` rider auth cookies
 * (`rider_token` and `rider_refresh_token`) across OTP verify, session refresh,
 * and local logout BFF routes.
 *
 * Strictly separated from customer `localStorage` tokens and `admin_token` cookies.
 */

import type { NextResponse } from 'next/server';
import type { RiderProfile } from '@/lib/types';

export const RIDER_ACCESS_COOKIE = 'rider_token';
export const RIDER_REFRESH_COOKIE = 'rider_refresh_token';

const DEFAULT_ACCESS_MAX_AGE_SECONDS = 60 * 60; // 1 hour fallback
const DEFAULT_REFRESH_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days default refresh window

export interface BackendRiderProfileDto {
  id?: number | string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  email?: string;
  kitchenId?: number | string;
}

export interface BackendRiderAuthResponse {
  accessToken?: string;
  refreshToken?: string;
  tokenType?: string;
  /** Backend `RiderAuthTokenResponse` uses `expiresIn` (seconds). */
  expiresIn?: number;
  rider?: BackendRiderProfileDto;
}

function baseRiderCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  };
}

/**
 * Attaches rotated `rider_token` and `rider_refresh_token` `httpOnly` cookies
 * onto the outgoing Next.js response.
 *
 * Aligns `rider_token`'s browser `maxAge` with the 30-day refresh window so
 * expired access JWTs remain attached for a deterministic backend `401 -> refresh`
 * cycle instead of disappearing silently in the browser.
 */
export function setRiderAuthCookies(
  response: NextResponse,
  auth: BackendRiderAuthResponse
): void {
  const options = baseRiderCookieOptions();
  const accessToken = (auth.accessToken || '').trim();
  const refreshToken = (auth.refreshToken || '').trim();
  const refreshMaxAge = refreshToken ? DEFAULT_REFRESH_MAX_AGE_SECONDS : 0;

  if (accessToken) {
    const accessMaxAge =
      typeof auth.expiresIn === 'number' &&
      Number.isFinite(auth.expiresIn) &&
      auth.expiresIn > 0
        ? Math.floor(auth.expiresIn)
        : DEFAULT_ACCESS_MAX_AGE_SECONDS;

    const effectiveAccessMaxAge =
      refreshMaxAge > 0 ? Math.max(accessMaxAge, refreshMaxAge) : accessMaxAge;

    response.cookies.set(RIDER_ACCESS_COOKIE, accessToken, {
      ...options,
      maxAge: effectiveAccessMaxAge,
    });
  }

  if (refreshToken) {
    response.cookies.set(RIDER_REFRESH_COOKIE, refreshToken, {
      ...options,
      maxAge: refreshMaxAge,
    });
  }
}

/**
 * Immediately expires both `rider_token` and `rider_refresh_token` `httpOnly` cookies.
 */
export function clearRiderAuthCookies(response: NextResponse): void {
  const options = baseRiderCookieOptions();
  response.cookies.set(RIDER_ACCESS_COOKIE, '', {
    ...options,
    maxAge: 0,
  });
  response.cookies.set(RIDER_REFRESH_COOKIE, '', {
    ...options,
    maxAge: 0,
  });
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

/**
 * Maps `RiderAuthTokenResponse` into non-sensitive `RiderProfile` metadata.
 * Deliberately excludes raw JWTs, refresh tokens, and admin-only fields (`role`/`username`).
 */
export function mapRiderProfile(
  auth: BackendRiderAuthResponse,
  fallbackPhone = ''
): RiderProfile {
  const dto = auth.rider || {};
  return {
    id: toFiniteNumber(dto.id, 0),
    firstName: typeof dto.firstName === 'string' ? dto.firstName.trim() : '',
    lastName: typeof dto.lastName === 'string' ? dto.lastName.trim() : '',
    phone:
      typeof dto.phone === 'string' && dto.phone.trim().length > 0
        ? dto.phone.trim()
        : fallbackPhone,
    email: typeof dto.email === 'string' ? dto.email.trim() : '',
    kitchenId: toFiniteNumber(dto.kitchenId, 0),
  };
}

/**
 * Safely parses an upstream `Response` body as a plain JSON object without throwing
 * on empty, 204/205, or plain-text responses.
 */
export async function parseRiderJsonSafe(
  res: Response
): Promise<Record<string, unknown>> {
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
