import { NextRequest, NextResponse } from 'next/server';
import {
  createProblemResponse,
  proxyAdminRequest,
  resolveAdminToken,
} from '@/lib/admin-proxy';

/**
 * GET /api/admin/delivery-fee-rules/[id] — proxies to
 * GET /api/v1/admin/delivery-fee-rules/{id}
 */
export async function GET(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/delivery-fee-rules/[id]'>
) {
  const { id } = await ctx.params;
  const result = await proxyAdminRequest(
    req,
    `/admin/delivery-fee-rules/${encodeURIComponent(id)}`,
    { method: 'GET' }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(result.data);
}

/**
 * PUT /api/admin/delivery-fee-rules/[id] — proxies to
 * PUT /api/v1/admin/delivery-fee-rules/{id}
 */
export async function PUT(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/delivery-fee-rules/[id]'>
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

  const result = await proxyAdminRequest(
    req,
    `/admin/delivery-fee-rules/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(body),
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({ rule: result.data });
}

/**
 * DELETE /api/admin/delivery-fee-rules/[id] — proxies to
 * DELETE /api/v1/admin/delivery-fee-rules/{id}
 * Deactivates the fee rule (`active = false`) on the backend.
 */
export async function DELETE(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/delivery-fee-rules/[id]'>
) {
  const { id } = await ctx.params;
  const result = await proxyAdminRequest(
    req,
    `/admin/delivery-fee-rules/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({ success: true, rule: result.data });
}

/**
 * PATCH /api/admin/delivery-fee-rules/[id]?active=true|false — proxies to
 * PUT /api/v1/admin/delivery-fee-rules/{id}/active?active=true|false
 */
export async function PATCH(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/delivery-fee-rules/[id]'>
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
  const { searchParams } = new URL(req.url);
  const activeParam = searchParams.get('active') ?? 'true';

  if (activeParam !== 'true' && activeParam !== 'false') {
    return createProblemResponse(
      undefined,
      400,
      'Invalid Query Parameter',
      'Query parameter "active" must be "true" or "false".',
      req.nextUrl.pathname
    );
  }

  const result = await proxyAdminRequest(
    req,
    `/admin/delivery-fee-rules/${encodeURIComponent(id)}/active?active=${activeParam}`,
    { method: 'PUT' }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({ rule: result.data });
}
