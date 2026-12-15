import { NextRequest, NextResponse } from 'next/server';
import {
  createRiderProblemResponse,
  proxyRiderRequest,
} from '@/lib/rider-proxy';
import type {
  RiderPoolOrder,
  RiderPoolResponse,
  RiderPoolTab,
} from '@/lib/types';

const VALID_POOL_TABS: ReadonlySet<string> = new Set<RiderPoolTab>([
  'active',
  'transit',
  'completed',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normalizes upstream `GET /api/v1/rider/pool` payload into `{ orders, nextOpeningAt }`,
 * preserving backend ordering and converting absent/blank `nextOpeningAt` to `null`.
 */
function normalizePoolResponse(data: unknown): RiderPoolResponse {
  if (Array.isArray(data)) {
    return { orders: data as RiderPoolOrder[], nextOpeningAt: null };
  }

  if (isRecord(data)) {
    const orders = Array.isArray(data.orders)
      ? (data.orders as RiderPoolOrder[])
      : [];
    const rawOpening = data.nextOpeningAt;
    const nextOpeningAt =
      typeof rawOpening === 'string' && rawOpening.trim().length > 0
        ? rawOpening.trim()
        : null;
    return { orders, nextOpeningAt };
  }

  return { orders: [], nextOpeningAt: null };
}

/**
 * GET /api/rider/pool?tab=active|transit|completed
 * Validates `tab` (defaults to `active`), proxies `GET /api/v1/rider/pool?tab={tab}`
 * exclusively with the `httpOnly` `rider_token` cookie, and returns `{ orders, nextOpeningAt }`.
 */
export async function GET(req: NextRequest) {
  const rawTab = req.nextUrl.searchParams.get('tab');
  const normalizedTab = rawTab ? rawTab.trim().toLowerCase() : '';
  const tab: RiderPoolTab =
    normalizedTab.length === 0
      ? 'active'
      : (normalizedTab as RiderPoolTab);

  if (normalizedTab.length > 0 && !VALID_POOL_TABS.has(normalizedTab)) {
    return createRiderProblemResponse(
      {
        code: 'INVALID_POOL_TAB',
        violations: [
          {
            field: 'tab',
            message: 'Tab must be one of: active, transit, or completed.',
          },
        ],
      },
      400,
      'Invalid Pool Tab',
      'Query parameter "tab" must be one of active, transit, or completed.',
      req.nextUrl.pathname
    );
  }

  const result = await proxyRiderRequest(
    req,
    `/rider/pool?tab=${encodeURIComponent(tab)}`,
    {
      method: 'GET',
      cache: 'no-store',
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(normalizePoolResponse(result.data), {
    status: 200,
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}
