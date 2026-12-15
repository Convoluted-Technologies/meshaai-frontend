import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import { createProblemResponse, type ProxyProblemPayload } from '@/lib/admin-proxy';
import {
  ADMIN_REFRESH_COOKIE,
  clearAdminAuthCookies,
  mapAdminSessionUser,
  parseJsonSafe,
  setAdminAuthCookies,
  type BackendAdminAuthResponse,
} from '@/lib/admin-cookies';

/**
 * POST /api/auth/admin/refresh
 * Reads the `httpOnly` `admin_refresh_token` cookie, exchanges it via
 * `POST /api/v1/admin/auth/refresh`, rotates both `admin_token` and
 * `admin_refresh_token` cookies on success, or clears both cookies and
 * responds with 401 when the refresh token is missing, invalid, or expired.
 */
export async function POST(req: NextRequest) {
  const refreshToken = req.cookies.get(ADMIN_REFRESH_COOKIE)?.value?.trim();

  if (!refreshToken) {
    const response = createProblemResponse(
      { code: 'SESSION_EXPIRED' },
      401,
      'Session Expired',
      'Your session has expired. Please sign in again.',
      '/api/auth/admin/refresh'
    );
    clearAdminAuthCookies(response);
    return response;
  }

  try {
    const res = await backendFetch('/admin/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    });

    const raw = await parseJsonSafe(res);

    if (!res.ok) {
      // Only wipe cookies when the backend explicitly rejects the refresh token
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        const rawProblem = raw as ProxyProblemPayload;
        const problemPayload: ProxyProblemPayload = {
          ...rawProblem,
          status: 401,
          code:
            rawProblem.code ||
            rawProblem.errorCode ||
            rawProblem.properties?.code ||
            rawProblem.properties?.errorCode ||
            'SESSION_EXPIRED',
        };
        const response = createProblemResponse(
          problemPayload,
          401,
          'Session Expired',
          'Your session has expired. Please sign in again.',
          '/api/auth/admin/refresh'
        );
        clearAdminAuthCookies(response);
        return response;
      }

      // Preserve cookies on transient 5xx/504 backend wakeups
      return createProblemResponse(
        raw as ProxyProblemPayload,
        res.status,
        'Session Refresh Unavailable',
        'Unable to refresh session right now. Please try again.',
        '/api/auth/admin/refresh'
      );
    }

    const auth = raw as BackendAdminAuthResponse;
    const accessToken = (auth.accessToken || auth.token || '').trim();
    if (!accessToken) {
      return createProblemResponse(
        undefined,
        502,
        'Session Refresh Error',
        'Authentication service returned an incomplete refresh response.',
        '/api/auth/admin/refresh'
      );
    }

    const admin = mapAdminSessionUser(auth);
    const response = NextResponse.json({
      success: true,
      admin,
    });

    setAdminAuthCookies(response, auth);
    return response;
  } catch (err: unknown) {
    const detail =
      err instanceof Error && err.message
        ? err.message
        : 'Unable to reach authentication service.';
    return createProblemResponse(
      undefined,
      502,
      'Session Refresh Error',
      detail,
      '/api/auth/admin/refresh'
    );
  }
}
