import { NextRequest, NextResponse } from 'next/server';
import {
  createRiderProblemResponse,
  proxyRiderRequest,
} from '@/lib/rider-proxy';
import type { RiderCancelPayload } from '@/lib/types';

const NUMERIC_ID_PATTERN = /^\d+$/;
const MAX_CANCEL_REASON_LENGTH = 512;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * POST /api/rider/orders/[id]/cancel
 * Validates a required, non-empty trimmed `reason` (1–512 chars),
 * proxies `POST /api/v1/rider/orders/{id}/cancel` via `lib/rider-proxy.ts`,
 * returning `{ order }` on 200 and forwarding `400`/`404` and RFC 7807 errors.
 */
export async function POST(
  req: NextRequest,
  ctx: RouteContext<'/api/rider/orders/[id]/cancel'>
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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return createRiderProblemResponse(
      { code: 'INVALID_CANCEL_REASON' },
      400,
      'Invalid Request Body',
      'Request body must be valid JSON containing a cancellation reason.',
      req.nextUrl.pathname
    );
  }

  const rawReason = isRecord(body) ? body.reason : undefined;
  const trimmedReason = typeof rawReason === 'string' ? rawReason.trim() : '';

  if (
    trimmedReason.length === 0 ||
    trimmedReason.length > MAX_CANCEL_REASON_LENGTH
  ) {
    return createRiderProblemResponse(
      {
        code: 'INVALID_CANCEL_REASON',
        violations: [
          {
            field: 'reason',
            message:
              trimmedReason.length === 0
                ? 'Please enter a brief reason for releasing this delivery.'
                : `Reason must be ${MAX_CANCEL_REASON_LENGTH} characters or fewer.`,
          },
        ],
      },
      400,
      'Invalid Cancellation Reason',
      trimmedReason.length === 0
        ? 'A cancellation reason is required (1–512 characters).'
        : `Cancellation reason must not exceed ${MAX_CANCEL_REASON_LENGTH} characters.`,
      req.nextUrl.pathname
    );
  }

  const payload: RiderCancelPayload = {
    reason: trimmedReason,
  };

  const result = await proxyRiderRequest(
    req,
    `/rider/orders/${encodeURIComponent(trimmedId)}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({ order: result.data }, { status: 200 });
}
