import { NextRequest, NextResponse } from 'next/server';
import {
  createRiderProblemResponse,
  proxyRiderRequest,
} from '@/lib/rider-proxy';
import type { RFCViolation, RiderDeliveredPayload } from '@/lib/types';

const NUMERIC_ID_PATTERN = /^\d+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * POST /api/rider/orders/[id]/delivered
 * Validates numeric `latitude` (`-90..90`) and `longitude` (`-180..180`),
 * proxies `POST /api/v1/rider/orders/{id}/delivered` via `lib/rider-proxy.ts`,
 * returning `{ order }` on 200 and forwarding `400 NOT_AT_CUSTOMER_LOCATION` and `404`.
 */
export async function POST(
  req: NextRequest,
  ctx: RouteContext<'/api/rider/orders/[id]/delivered'>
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
      { code: 'INVALID_COORDINATES' },
      400,
      'Invalid Request Body',
      'Request body must be valid JSON containing numeric latitude and longitude.',
      req.nextUrl.pathname
    );
  }

  if (!isRecord(body)) {
    return createRiderProblemResponse(
      { code: 'INVALID_COORDINATES' },
      400,
      'Invalid Coordinates',
      'Latitude and longitude are required to verify delivery location.',
      req.nextUrl.pathname
    );
  }

  const rawLat = body.latitude;
  const rawLng = body.longitude;
  const violations: RFCViolation[] = [];

  if (
    typeof rawLat !== 'number' ||
    !Number.isFinite(rawLat) ||
    rawLat < -90 ||
    rawLat > 90
  ) {
    violations.push({
      field: 'latitude',
      message: 'Latitude must be a finite number between -90 and 90.',
    });
  }

  if (
    typeof rawLng !== 'number' ||
    !Number.isFinite(rawLng) ||
    rawLng < -180 ||
    rawLng > 180
  ) {
    violations.push({
      field: 'longitude',
      message: 'Longitude must be a finite number between -180 and 180.',
    });
  }

  if (violations.length > 0) {
    return createRiderProblemResponse(
      {
        code: 'INVALID_COORDINATES',
        violations,
      },
      400,
      'Invalid Coordinates',
      'Valid GPS latitude (-90..90) and longitude (-180..180) are required.',
      req.nextUrl.pathname
    );
  }

  const payload: RiderDeliveredPayload = {
    latitude: rawLat as number,
    longitude: rawLng as number,
  };

  const result = await proxyRiderRequest(
    req,
    `/rider/orders/${encodeURIComponent(trimmedId)}/delivered`,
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
