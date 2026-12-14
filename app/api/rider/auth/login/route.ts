import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import {
  clearRiderAuthCookies,
  mapRiderProfile,
  parseRiderJsonSafe,
  setRiderAuthCookies,
  type BackendRiderAuthResponse,
} from '@/lib/rider-cookies';
import {
  createRiderProblemResponse,
  type RiderProblemPayload,
} from '@/lib/rider-proxy';
import type { RiderAuthVerifyResponse } from '@/lib/types';

interface RiderPinLoginBody {
  phone?: unknown;
  pin?: unknown;
}

/** Strict 4-digit string check (preserves leading zeros like `"0042"`). */
const FOUR_DIGIT_PIN_REGEX = /^\d{4}$/;

/**
 * POST /api/rider/auth/login
 * Proxies `POST /api/v1/rider/auth/login` (`{ phone, pin }`), keeping `pin`
 * strictly as a 4-digit string end to end (never coerced to a number).
 *
 * - On `200 OK`: attaches `rider_token` & `rider_refresh_token` in `httpOnly`
 *   cookies and returns `{ success: true, rider }` with `Cache-Control: no-store`.
 * - On `403 RIDER_INACTIVE`: clears any residual rider cookies and forwards the
 *   RFC 7807 `403` payload intact.
 * - Preserves `401 INVALID_CREDENTIALS`, `423 RIDER_PIN_LOCKED`, and
 *   `429 RATE_LIMIT_EXCEEDED` RFC 7807 payloads verbatim.
 */
export async function POST(req: NextRequest) {
  const instance = '/api/rider/auth/login';

  let body: RiderPinLoginBody;
  try {
    body = (await req.json()) as RiderPinLoginBody;
  } catch {
    return createRiderProblemResponse(
      { code: 'INVALID_REQUEST_BODY' },
      400,
      'Invalid Request Body',
      'Request body must be valid JSON.',
      instance
    );
  }

  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  const pin = typeof body.pin === 'string' ? body.pin : '';

  if (!phone) {
    return createRiderProblemResponse(
      { code: 'INVALID_PHONE_NUMBER' },
      400,
      'Phone Number Required',
      'Please enter your phone number.',
      instance
    );
  }

  if (!FOUR_DIGIT_PIN_REGEX.test(pin)) {
    return createRiderProblemResponse(
      { code: 'INVALID_PIN' },
      400,
      'Invalid PIN',
      'Please enter your 4-digit numeric PIN.',
      instance
    );
  }

  try {
    const res = await backendFetch('/rider/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone, pin }),
    });

    const raw = await parseRiderJsonSafe(res);

    if (!res.ok) {
      const rawProblem = raw as RiderProblemPayload;
      const resolvedCode =
        rawProblem.code ||
        rawProblem.errorCode ||
        rawProblem.properties?.code ||
        rawProblem.properties?.errorCode;

      const isDeactivated =
        res.status === 403 && resolvedCode === 'RIDER_INACTIVE';

      const fallbackTitle =
        res.status === 401
          ? 'Invalid Credentials'
          : isDeactivated
            ? 'Account Deactivated'
            : res.status === 403
              ? 'Forbidden'
              : res.status === 423
                ? 'PIN Locked'
                : res.status === 429
                  ? 'Too Many Attempts'
                  : 'Sign-In Failed';

      const fallbackDetail =
        res.status === 401
          ? 'Incorrect phone number or PIN.'
          : isDeactivated
            ? 'Your rider account has been deactivated. Contact your kitchen manager.'
            : res.status === 403
              ? 'Access denied. Contact your kitchen manager.'
              : res.status === 423
                ? 'Too many incorrect PINs. Ask your kitchen manager to reset your PIN.'
                : res.status === 429
                  ? 'Too many login attempts. Please wait a few minutes and try again.'
                  : 'Unable to sign in right now. Please try again.';

      const errorResponse = createRiderProblemResponse(
        rawProblem,
        res.status,
        fallbackTitle,
        fallbackDetail,
        instance
      );
      errorResponse.headers.set('Cache-Control', 'no-store');

      if (isDeactivated) {
        clearRiderAuthCookies(errorResponse);
      }

      return errorResponse;
    }

    const auth = raw as BackendRiderAuthResponse;
    const accessToken = (auth.accessToken || '').trim();
    if (!accessToken) {
      return createRiderProblemResponse(
        undefined,
        502,
        'Authentication Error',
        'Authentication service returned an incomplete session response.',
        instance
      );
    }

    const rider = mapRiderProfile(auth, phone);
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
    return createRiderProblemResponse(
      undefined,
      502,
      'Authentication Error',
      detail,
      instance
    );
  }
}
