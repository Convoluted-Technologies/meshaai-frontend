import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import { parseRiderJsonSafe } from '@/lib/rider-cookies';
import {
  createRiderProblemResponse,
  type RiderProblemPayload,
} from '@/lib/rider-proxy';
import type { RiderOtpResponse } from '@/lib/types';

interface OtpRequestBody {
  phone?: unknown;
}

/**
 * POST /api/rider/auth/otp/request
 * Proxies `POST /api/v1/rider/auth/otp/request` (`{ phone }`), returning
 * `OtpResponse` (`{ phone, message, expiresInSeconds }`) on success and
 * forwarding RFC 7807 `code`/`detail` on validation, rate-limit, SMS, or
 * unknown/inactive rider failures.
 */
export async function POST(req: NextRequest) {
  const instance = '/api/rider/auth/otp/request';

  let body: OtpRequestBody;
  try {
    body = (await req.json()) as OtpRequestBody;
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
  if (!phone) {
    return createRiderProblemResponse(
      { code: 'INVALID_PHONE_NUMBER' },
      400,
      'Phone Number Required',
      'Please enter a valid phone number including country code.',
      instance
    );
  }

  try {
    const res = await backendFetch('/rider/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    });

    const raw = await parseRiderJsonSafe(res);

    if (!res.ok) {
      const fallbackTitle =
        res.status === 429
          ? 'Too Many Requests'
          : res.status === 403 || res.status === 404
            ? 'Rider Account Unavailable'
            : 'Unable to Send Code';

      return createRiderProblemResponse(
        raw as RiderProblemPayload,
        res.status,
        fallbackTitle,
        'Unable to send login code right now. Please try again.',
        instance
      );
    }

    const expiresInSeconds =
      typeof raw.expiresInSeconds === 'number' &&
      Number.isFinite(raw.expiresInSeconds) &&
      raw.expiresInSeconds > 0
        ? Math.floor(raw.expiresInSeconds)
        : 300;

    const payload: RiderOtpResponse = {
      phone:
        typeof raw.phone === 'string' && raw.phone.trim().length > 0
          ? raw.phone.trim()
          : phone,
      message:
        typeof raw.message === 'string' && raw.message.trim().length > 0
          ? raw.message.trim()
          : 'Verification code sent.',
      expiresInSeconds,
    };

    return NextResponse.json(payload);
  } catch (err: unknown) {
    const detail =
      err instanceof Error && err.message
        ? err.message
        : 'Unable to reach authentication service.';
    return createRiderProblemResponse(
      undefined,
      502,
      'Authentication Service Unavailable',
      detail,
      instance
    );
  }
}
