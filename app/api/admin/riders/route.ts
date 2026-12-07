import { NextRequest, NextResponse } from 'next/server';
import {
  createProblemResponse,
  proxyAdminRequest,
  resolveAdminToken,
} from '@/lib/admin-proxy';

/**
 * Normalizes backend rider list payloads (`RiderDto[]`, `{ content: [...] }`,
 * or `{ riders: [...] }`) into a consistent array without fabricating mock data.
 */
function extractRidersArray(data: unknown): unknown[] {
  if (Array.isArray(data)) {
    return data;
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.riders)) return obj.riders;
    if (Array.isArray(obj.content)) return obj.content;
  }
  return [];
}

/**
 * GET /api/admin/riders — proxies to GET /api/v1/admin/riders.
 * Returns `{ riders }` with backend-masked NINs (scoped to caller's kitchen for OPS).
 */
export async function GET(req: NextRequest) {
  const result = await proxyAdminRequest(req, '/admin/riders', {
    method: 'GET',
  });

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({ riders: extractRidersArray(result.data) });
}

/**
 * POST /api/admin/riders — proxies to POST /api/v1/admin/riders.
 * Authenticates before parsing JSON so unauthenticated callers always receive 401.
 * Preserves RFC 7807 status, `code` (including `RIDER_LIMIT_REACHED`), `detail`, and `violations`.
 */
export async function POST(req: NextRequest) {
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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return createProblemResponse(
      undefined,
      400,
      'Invalid JSON',
      'Request body must be valid JSON.',
      req.nextUrl.pathname
    );
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return createProblemResponse(
      undefined,
      400,
      'Invalid Request',
      'Request body must be a JSON object.',
      req.nextUrl.pathname
    );
  }

  const result = await proxyAdminRequest(req, '/admin/riders', {
    method: 'POST',
    body: JSON.stringify(body),
  });

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(
    { rider: result.data },
    {
      status: result.status === 201 ? 201 : 200,
      headers: {
        // One-time generatedPin must never be cached by proxies or browsers
        'Cache-Control': 'no-store',
      },
    }
  );
}
