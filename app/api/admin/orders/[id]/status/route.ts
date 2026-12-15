import { NextRequest, NextResponse } from 'next/server';
import { createProblemResponse, proxyAdminRequest } from '@/lib/admin-proxy';
import { adaptOrder, type BackendOrderResponse } from '@/lib/backend';
import { isOrderStatus } from '@/lib/orderStatus';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * PUT /api/admin/orders/[id]/status
 * Proxies to PUT /api/v1/admin/orders/{id}/status via `lib/admin-proxy.ts`,
 * validating the target status enum and forwarding RFC 7807 `detail` / `code`.
 */
export async function PUT(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/orders/[id]/status'>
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

  if (!isRecord(body)) {
    return createProblemResponse(
      undefined,
      400,
      'Invalid Request',
      'Request body must be a JSON object with status and reason.',
      req.nextUrl.pathname
    );
  }

  const targetStatus = typeof body.status === 'string' ? body.status.trim() : '';
  if (!targetStatus || !isOrderStatus(targetStatus)) {
    return createProblemResponse(
      { code: 'INVALID_ORDER_STATUS' },
      400,
      'Invalid Order Status',
      `Unsupported order status "${targetStatus || '(empty)'}".`,
      req.nextUrl.pathname
    );
  }

  const rawReason =
    typeof body.reason === 'string' && body.reason.trim().length > 0
      ? body.reason.trim().slice(0, 512)
      : 'Admin status update';

  const result = await proxyAdminRequest(
    req,
    `/admin/orders/${encodeURIComponent(id)}/status`,
    {
      method: 'PUT',
      body: JSON.stringify({ status: targetStatus, reason: rawReason }),
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({
    success: true,
    order: adaptOrder(result.data as BackendOrderResponse),
  });
}
