import { NextRequest, NextResponse } from 'next/server';
import { createProblemResponse, proxyAdminRequest } from '@/lib/admin-proxy';

/**
 * GET /api/admin/kitchens/[id] — proxies to GET /api/v1/admin/kitchens/{id}
 */
export async function GET(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/kitchens/[id]'>
) {
  const { id } = await ctx.params;
  const result = await proxyAdminRequest(
    req,
    `/admin/kitchens/${encodeURIComponent(id)}`,
    { method: 'GET' }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(result.data);
}

/**
 * PUT /api/admin/kitchens/[id] — proxies to PUT /api/v1/admin/kitchens/{id}
 */
export async function PUT(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/kitchens/[id]'>
) {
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
    `/admin/kitchens/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(body),
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({ kitchen: result.data });
}

/**
 * DELETE /api/admin/kitchens/[id] — proxies to DELETE /api/v1/admin/kitchens/{id}
 * Soft-deactivates the kitchen (`active = false`) on the backend.
 */
export async function DELETE(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/kitchens/[id]'>
) {
  const { id } = await ctx.params;
  const result = await proxyAdminRequest(
    req,
    `/admin/kitchens/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({ success: true });
}

/**
 * PATCH /api/admin/kitchens/[id]?paused=true|false — proxies to
 * PUT /api/v1/admin/kitchens/{id}/pause?paused=true|false
 */
export async function PATCH(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/kitchens/[id]'>
) {
  const { id } = await ctx.params;
  const { searchParams } = new URL(req.url);
  const pausedParam = searchParams.get('paused') ?? 'true';

  if (pausedParam !== 'true' && pausedParam !== 'false') {
    return createProblemResponse(
      undefined,
      400,
      'Invalid Query Parameter',
      'Query parameter "paused" must be "true" or "false".',
      req.nextUrl.pathname
    );
  }

  const result = await proxyAdminRequest(
    req,
    `/admin/kitchens/${encodeURIComponent(id)}/pause?paused=${pausedParam}`,
    { method: 'PUT' }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(result.data);
}
