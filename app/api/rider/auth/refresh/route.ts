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
 * `POST /api/v1/rider/auth/session/refresh`, and:
 * - On `200 OK`: rotates both `httpOnly` rider cookies and returns `{ success: true, rider }`.
 * - On `403` (e.g. `403 RIDER_INACTIVE`): clears both cookies and preserves HTTP `403`
 *   plus the upstream `code` so clients only display the deactivated message for genuine
 *   `403 RIDER_INACTIVE` responses.
 * - On `400`/`401` (e.g. `401 INVALID_REFRESH_TOKEN` after an admin PIN reset): clears both
 *   cookies and returns `401` with the preserved code (defaulting to `INVALID_REFRESH_TOKEN`).
 * - On transient `5xx` or network errors: preserves cookies so flaky mobile networks do not
 *   needlessly sign the rider out.
 */
export async function POST(req: NextRequest) {
  const instance = '/api/rider/auth/refresh';
  const refreshToken = req.cookies.get(RIDER_REFRESH_COOKIE)?.value?.trim();

  if (!refreshToken) {
    const response = createRiderProblemResponse(
      { code: 'INVALID_REFRESH_TOKEN' },
      401,
      'Session Ended',
      'Your session has ended. Please log in again.',
      instance
    );
    response.headers.set('Cache-Control', 'no-store');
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
      if (res.status === 403) {
        const rawProblem = raw as RiderProblemPayload;
        const resolvedCode =
          rawProblem.code ||
          rawProblem.errorCode ||
          rawProblem.properties?.code ||
          rawProblem.properties?.errorCode;

        const problemPayload: RiderProblemPayload = {
          ...rawProblem,
          status: 403,
          ...(resolvedCode ? { code: resolvedCode } : {}),
        };

        const response = createRiderProblemResponse(
          problemPayload,
          403,
          'Account Deactivated',
          'Your rider account has been deactivated. Contact your kitchen manager.',
          instance
        );
        response.headers.set('Cache-Control', 'no-store');
        clearRiderAuthCookies(response);
        return response;
      }

      if (res.status === 400 || res.status === 401) {
        const rawProblem = raw as RiderProblemPayload;
        const problemPayload: RiderProblemPayload = {
          ...rawProblem,
          status: 401,
          code:
            rawProblem.code ||
            rawProblem.errorCode ||
            rawProblem.properties?.code ||
            rawProblem.properties?.errorCode ||
            'INVALID_REFRESH_TOKEN',
        };
        const response = createRiderProblemResponse(
          problemPayload,
          401,
          'Session Ended',
          'Your session has ended. Please log in again.',
          instance
        );
        response.headers.set('Cache-Control', 'no-store');
        clearRiderAuthCookies(response);
        return response;
      }

      // Preserve existing cookies on transient 5xx / 504 backend wakeups
      const transient = createRiderProblemResponse(
        raw as RiderProblemPayload,
        res.status,
        'Session Refresh Unavailable',
        'Unable to refresh your session right now. Please try again.',
        instance
      );
      transient.headers.set('Cache-Control', 'no-store');
      return transient;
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

    const response = NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'no-store',
      },
    });
    setRiderAuthCookies(response, auth);
    return response;
  } catch (err: unknown) {
    const detail =
      err instanceof Error && err.message
        ? err.message
        : 'Unable to reach authentication service.';
    // Preserve cookies on transient transport failures
    const transportErr = createRiderProblemResponse(
      undefined,
      502,
      'Session Refresh Error',
      detail,
      instance
    );
    transportErr.headers.set('Cache-Control', 'no-store');
    return transportErr;
  }
}
