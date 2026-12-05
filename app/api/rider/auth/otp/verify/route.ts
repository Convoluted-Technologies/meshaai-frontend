import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import {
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

interface OtpVerifyBody {
  phone?: unknown;
  code?: unknown;
}

const SIX_DIGIT_CODE_REGEX = /^\d{6}$/;

/**
 * POST /api/rider/auth/otp/verify
 * Proxies `POST /api/v1/rider/auth/otp/verify` (`{ phone, code }`), stores
 * `rider_token` and `rider_refresh_token` exclusively in `httpOnly` cookies,
 * and returns `{ success: true, rider }` with zero raw JWTs in browser JSON.
 */
export async function POST(req: NextRequest) {
  const instance = '/api/rider/auth/otp/verify';

  let body: OtpVerifyBody;
  try {
    body = (await req.json()) as OtpVerifyBody;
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
  const code = typeof body.code === 'string' ? body.code.trim() : '';

  if (!phone) {
    return createRiderProblemResponse(
      { code: 'INVALID_PHONE_NUMBER' },
      400,
      'Phone Number Required',
      'Please enter your phone number.',
      instance
    );
  }

  if (!SIX_DIGIT_CODE_REGEX.test(code)) {
    return createRiderProblemResponse(
      { code: 'INVALID_OTP' },
      400,
      'Invalid Verification Code',
      'Please enter the 6-digit verification code.',
      instance
    );
  }

  try {
    const res = await backendFetch('/rider/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ phone, code }),
    });

    const raw = await parseRiderJsonSafe(res);

    if (!res.ok) {
      return createRiderProblemResponse(
        raw as RiderProblemPayload,
        res.status,
        'Verification Failed',
        'Incorrect or expired verification code. Please try again.',
        instance
      );
    }

    const auth = raw as BackendRiderAuthResponse;
    const accessToken = (auth.accessToken || '').trim();
    if (!accessToken) {
      return createRiderProblemResponse(
        undefined,
        502,
        'Verification Error',
        'Authentication service returned an incomplete session response.',
        instance
      );
    }

    const rider = mapRiderProfile(auth, phone);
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
    return createRiderProblemResponse(
      undefined,
      502,
      'Verification Error',
      detail,
      instance
    );
  }
}
