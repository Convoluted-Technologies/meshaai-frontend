import { NextRequest, NextResponse } from 'next/server';
import { proxyAdminRequest } from '@/lib/admin-proxy';

/**
 * PUT /api/admin/riders/[id]/deactivate — proxies to
 * PUT /api/v1/admin/riders/{id}/deactivate.
 * Frees the rider's kitchen slot, revokes active sessions, and preserves
 * RFC 7807 errors including `409 RIDER_ON_TRANSIT` and `404`.
 */
export async function PUT(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/riders/[id]/deactivate'>
) {
  const { id } = await ctx.params;

  const result = await proxyAdminRequest(
    req,
    `/admin/riders/${encodeURIComponent(id)}/deactivate`,
    {
      method: 'PUT',
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({ rider: result.data });
}
