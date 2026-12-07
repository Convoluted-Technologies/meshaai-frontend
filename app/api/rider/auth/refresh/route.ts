import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import {
  clearRiderAuthCookies,
  mapRiderProfile,
  parseRiderJsonSafe,
  RIDER_REFRESH_COOKIE,
  setRiderAuthCookies,
  type BackendRiderAuthResponse,
} from '@/lib/rider-cookies';
import {
  createRiderProblemResponse,
  type RiderProblemPayload,
} from '@/lib/rider-proxy';
import type { RiderAuthVerifyResponse } from '@/lib/types';

/**
 * POST /api/rider/auth/refresh
 * Reads the `httpOnly` `rider_refresh_token` cookie, exchanges it via
 * `POST /api/v1/rider/auth/session/refresh`, rotates both rider cookies on `200`,
 * clears cookies + returns `401` on `400`/`401`/`403` (including deactivated riders),
 * and preserves cookies on transient `5xx` or network failures.
 */
export async function POST(req: NextRequest) {
  const instance = '/api/rider/auth/refresh';
  const refreshToken = req.cookies.get(RIDER_REFRESH_COOKIE)?.value?.trim();

  if (!refreshToken) {
    const response = createRiderProblemResponse(
      { code: 'SESSION_EXPIRED' },
      401,
      'Session Expired',
      'Your session ended — please sign in again.',
      instance
    );
    clearRiderAuthCookies(response);
    return response;
  }

  try {
    const res = await backendFetch('/rider/auth/session/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    });

    const raw = await parseRiderJsonSafe(res);

    if (!res.ok) {
      // Explicitly rejected refresh token or deactivated rider: wipe cookies and return 401
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        const rawProblem = raw as RiderProblemPayload;
        const problemPayload: RiderProblemPayload = {
          ...rawProblem,
          status: 401,
          code:
            rawProblem.code ||
            rawProblem.errorCode ||
            rawProblem.properties?.code ||
            rawProblem.properties?.errorCode ||
            'SESSION_EXPIRED',
        };
        const response = createRiderProblemResponse(
          problemPayload,
          401,
          'Session Expired',
          'Your session ended — please sign in again.',
          instance
        );
        clearRiderAuthCookies(response);
        return response;
      }

      // Preserve existing cookies on transient 5xx / 504 backend wakeups
      return createRiderProblemResponse(
        raw as RiderProblemPayload,
        res.status,
        'Session Refresh Unavailable',
        'Unable to refresh your session right now. Please try again.',
        instance
      );
    }

    const auth = raw as BackendRiderAuthResponse;
    const accessToken = (auth.accessToken || '').trim();
    if (!accessToken) {
      return createRiderProblemResponse(
        undefined,
        502,
        'Session Refresh Error',
        'Authentication service returned an incomplete refresh response.',
        instance
      );
    }

    const rider = mapRiderProfile(auth);
    const payload: RiderAuthVerifyResponse = {
      success: true,
      rider,
    };

    const response = NextResponse.json(payload);
    setRiderAuthCookies(response, auth);
    return response;
  } catch (err: unknown) {
    const detail =
      err instanceof Error && err.message
        ? err.message
        : 'Unable to reach authentication service.';
    // Preserve cookies on transient transport failures
    return createRiderProblemResponse(
      undefined,
      502,
      'Session Refresh Error',
      detail,
      instance
    );
  }
}
