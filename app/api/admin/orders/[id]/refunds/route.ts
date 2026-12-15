import { NextRequest, NextResponse } from 'next/server';
import {
  createProblemResponse,
  proxyAdminRequest,
  resolveAdminToken,
} from '@/lib/admin-proxy';
import type { AdminOrderRefundPayload } from '@/lib/types';

const POSITIVE_ID_REGEX = /^[1-9]\d*$/;
const MAX_REASON_LENGTH = 512;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * POST /api/admin/orders/[id]/refunds
 * Authenticates via `httpOnly` `admin_token` cookie, requires positive numeric order `id`
 * and an `Idempotency-Key` header, validates optional `amountMinor` (>= 0 integer minor
 * units; omitted for full refund) and trimmed `reason`, and proxies
 * `POST /api/v1/admin/orders/{id}/refunds` (`SUPER_ADMIN`).
 */
export async function POST(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/orders/[id]/refunds'>
) {
  const instance = req.nextUrl.pathname;
  const token = await resolveAdminToken(req);
  if (!token) {
    return createProblemResponse(
      { code: 'UNAUTHORIZED' },
      401,
      'Unauthorized',
      'Authentication required to issue order refunds.',
      instance
    );
  }

  const { id } = await ctx.params;
  const trimmedId = id.trim();
  if (!POSITIVE_ID_REGEX.test(trimmedId)) {
    return createProblemResponse(
      {
        code: 'INVALID_ORDER_ID',
        violations: [
          { field: 'id', message: 'Order ID must be a positive integer.' },
        ],
      },
      400,
      'Invalid Order ID',
      'Order ID must be a positive integer.',
      instance
    );
  }

  const idempotencyKey =
    req.headers.get('idempotency-key')?.trim() ||
    req.headers.get('Idempotency-Key')?.trim() ||
    '';

  if (!idempotencyKey) {
    return createProblemResponse(
      {
        code: 'MISSING_IDEMPOTENCY_KEY',
        violations: [
          {
            field: 'Idempotency-Key',
            message: 'Idempotency-Key header is required.',
          },
        ],
      },
      400,
      'Missing Idempotency Key',
      'An Idempotency-Key header is required to issue a refund.',
      instance
    );
  }

  const rawBodyText = await req.text().catch(() => '');
  let parsedBody: unknown = {};
  if (rawBodyText.trim()) {
    try {
      parsedBody = JSON.parse(rawBodyText);
    } catch {
      return createProblemResponse(
        undefined,
        400,
        'Invalid JSON',
        'Refund request body must be valid JSON.',
        instance
      );
    }
  }

  if (!isRecord(parsedBody)) {
    return createProblemResponse(
      undefined,
      400,
      'Invalid Request',
      'Refund request body must be a JSON object.',
      instance
    );
  }

  const payload: AdminOrderRefundPayload = {};

  if (parsedBody.amountMinor !== undefined && parsedBody.amountMinor !== null) {
    const rawAmount = parsedBody.amountMinor;
    if (
      typeof rawAmount !== 'number' ||
      !Number.isInteger(rawAmount) ||
      rawAmount <= 0 ||
      !Number.isSafeInteger(rawAmount)
    ) {
      return createProblemResponse(
        {
          code: 'INVALID_REFUND_AMOUNT',
          violations: [
            {
              field: 'amountMinor',
              message:
                'amountMinor must be a positive integer representing minor currency units, or omitted for a full refund.',
            },
          ],
        },
        400,
        'Invalid Refund Amount',
        'Refund amount must be a positive integer in minor units, or omitted for a full refund.',
        instance
      );
    }
    payload.amountMinor = rawAmount;
  }

  if (parsedBody.reason !== undefined && parsedBody.reason !== null) {
    if (typeof parsedBody.reason !== 'string') {
      return createProblemResponse(
        undefined,
        400,
        'Invalid Refund Reason',
        'Refund reason must be a text string.',
        instance
      );
    }
    const trimmedReason = parsedBody.reason.trim().slice(0, MAX_REASON_LENGTH);
    if (trimmedReason) {
      payload.reason = trimmedReason;
    }
  }

  const result = await proxyAdminRequest(
    req,
    `/admin/orders/${encodeURIComponent(trimmedId)}/refunds`,
    {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(
    { refund: result.data },
    {
      status: result.status === 201 ? 201 : 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
