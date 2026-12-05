import { NextRequest, NextResponse } from 'next/server';
import {
  createProblemResponse,
  proxyAdminRequest,
  resolveAdminToken,
} from '@/lib/admin-proxy';

const NUMERIC_ID_REGEX = /^\d+$/;

/**
 * Extracts a string `generatedPin` if present on the upstream response object
 * without ever coercing it to a number (preserves leading zeros like `"0042"`).
 */
function extractGeneratedPin(data: unknown): string | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return undefined;
  }
  const record = data as Record<string, unknown>;
  if (typeof record.generatedPin === 'string' && record.generatedPin.length > 0) {
    return record.generatedPin;
  }
  if (
    record.rider &&
    typeof record.rider === 'object' &&
    !Array.isArray(record.rider)
  ) {
    const nested = record.rider as Record<string, unknown>;
    if (typeof nested.generatedPin === 'string' && nested.generatedPin.length > 0) {
      return nested.generatedPin;
    }
  }
  return undefined;
}

/**
 * POST /api/admin/riders/[id]/reset-pin — proxies to
 * POST /api/v1/admin/riders/{id}/reset-pin.
 *
 * Generates a replacement one-time 4-digit PIN, revokes all prior rider sessions,
 * and unlocks accounts locked after 10 wrong PIN attempts (`423 RIDER_PIN_LOCKED`).
 * Preserves RFC 7807 errors including `409 RIDER_INACTIVE` and `404 RIDER_NOT_FOUND`.
 */
export async function POST(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/riders/[id]/reset-pin'>
) {
  const token = await resolveAdminToken(req);
  if (!token) {
    return createProblemResponse(
      { code: 'UNAUTHORIZED' },
      401,
      'Unauthorized',
      'Authentication required to access this admin endpoint.',
      req.nextUrl.pathname
    );
  }

  const { id } = await ctx.params;
  if (!NUMERIC_ID_REGEX.test(id)) {
    return createProblemResponse(
      { code: 'INVALID_RIDER_ID' },
      400,
      'Invalid Rider ID',
      'Rider ID must be a positive integer.',
      req.nextUrl.pathname
    );
  }

  const result = await proxyAdminRequest(
    req,
    `/admin/riders/${encodeURIComponent(id)}/reset-pin`,
    {
      method: 'POST',
    }
  );

  if (!result.ok) {
    return result.response;
  }

  const generatedPin = extractGeneratedPin(result.data);

  return NextResponse.json(
    {
      rider: result.data,
      ...(generatedPin ? { generatedPin } : {}),
    },
    {
      status: result.status === 201 ? 201 : 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
