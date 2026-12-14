import { NextRequest, NextResponse } from 'next/server';
import {
  createRiderProblemResponse,
  proxyRiderRequest,
} from '@/lib/rider-proxy';

const NUMERIC_ID_PATTERN = /^\d+$/;

/**
 * POST /api/rider/orders/[id]/go
 * Proxies `POST /api/v1/rider/orders/{id}/go` via `lib/rider-proxy.ts`.
 * Atomically claims an order from `PREPARING` or unassigned `OUT_FOR_DELIVERY`,
 * returning `{ order }` on 200 and forwarding `409 ORDER_TAKEN` and RFC 7807 errors.
 */
export async function POST(
  req: NextRequest,
  ctx: RouteContext<'/api/rider/orders/[id]/go'>
) {
  const { id } = await ctx.params;
  const trimmedId = id.trim();

  if (!NUMERIC_ID_PATTERN.test(trimmedId)) {
    return createRiderProblemResponse(
      {
        code: 'INVALID_ORDER_ID',
        violations: [
          {
            field: 'id',
            message: 'Order ID must be a positive numeric identifier.',
          },
        ],
      },
      400,
      'Invalid Order ID',
      'Order ID must be a positive numeric identifier.',
      req.nextUrl.pathname
    );
  }

  const result = await proxyRiderRequest(
    req,
    `/rider/orders/${encodeURIComponent(trimmedId)}/go`,
    {
      method: 'POST',
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({ order: result.data }, { status: 200 });
}
