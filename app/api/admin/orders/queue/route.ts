import { NextRequest, NextResponse } from 'next/server';
import { proxyAdminRequest } from '@/lib/admin-proxy';
import type { QueueOrder, QueueResponse } from '@/lib/types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normalizes the upstream `GET /api/v1/admin/orders/queue` payload into
 * `{ orders, nextOpeningAt }`, preserving backend ordering verbatim.
 */
function normalizeQueueResponse(data: unknown): QueueResponse {
  if (Array.isArray(data)) {
    return { orders: data as QueueOrder[], nextOpeningAt: null };
  }

  if (isRecord(data)) {
    const orders = Array.isArray(data.orders) ? (data.orders as QueueOrder[]) : [];
    const rawNextOpening = data.nextOpeningAt;
    const nextOpeningAt =
      typeof rawNextOpening === 'string' && rawNextOpening.trim().length > 0
        ? rawNextOpening
        : null;
    return { orders, nextOpeningAt };
  }

  return { orders: [], nextOpeningAt: null };
}

/**
 * GET /api/admin/orders/queue?kitchenId={kitchenId}
 * Proxies to GET /api/v1/admin/orders/queue via the shared server-side admin proxy.
 */
export async function GET(req: NextRequest) {
  const kitchenId = req.nextUrl.searchParams.get('kitchenId')?.trim();
  const backendPath = kitchenId
    ? `/admin/orders/queue?kitchenId=${encodeURIComponent(kitchenId)}`
    : '/admin/orders/queue';

  const result = await proxyAdminRequest(req, backendPath, {
    method: 'GET',
  });

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(normalizeQueueResponse(result.data));
}
