import { NextRequest, NextResponse } from 'next/server';
import {
  createProblemResponse,
  proxyAdminRequest,
  resolveAdminToken,
} from '@/lib/admin-proxy';

const ISO_CURRENCY_REGEX = /^[A-Z]{3}$/;
// Matches backend @Digits(integer = 11, fraction = 8) on ExchangeRateUpdateRequest
const DECIMAL_RATE_REGEX = /^\d{1,11}(\.\d{1,8})?$/;

/**
 * PUT /api/admin/exchange-rates/[currency] — proxies to
 * PUT /api/v1/admin/exchange-rates/{currency}.
 *
 * Authenticates before parsing JSON so unauthenticated callers receive 401.
 * Validates the 3-letter ISO-4217 currency path parameter and positive DECIMAL(19,8)
 * rate payload, then forwards to the backend (which also evicts the pricing cache).
 */
export async function PUT(
  req: NextRequest,
  ctx: { params: Promise<{ currency: string }> }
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

  const { currency } = await ctx.params;
  const normalizedCurrency = (currency || '').trim().toUpperCase();
  if (!ISO_CURRENCY_REGEX.test(normalizedCurrency)) {
    return createProblemResponse(
      { code: 'INVALID_CURRENCY' },
      400,
      'Invalid Currency Code',
      'Quote currency must be a valid 3-letter ISO-4217 code (e.g. USD, GBP, EUR).',
      req.nextUrl.pathname
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return createProblemResponse(
      undefined,
      400,
      'Invalid JSON',
      'Request body must be valid JSON containing a positive numeric rate.',
      req.nextUrl.pathname
    );
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return createProblemResponse(
      undefined,
      400,
      'Invalid Request',
      'Request body must be a JSON object with a numeric rate property.',
      req.nextUrl.pathname
    );
  }

  const rawRate = (body as Record<string, unknown>).rate;
  const numericRate =
    typeof rawRate === 'number'
      ? rawRate
      : typeof rawRate === 'string' && rawRate.trim() !== ''
        ? Number(rawRate.trim())
        : NaN;

  if (!Number.isFinite(numericRate) || numericRate <= 0) {
    return createProblemResponse(
      { code: 'INVALID_RATE' },
      400,
      'Invalid Exchange Rate',
      'Exchange rate must be strictly greater than zero.',
      req.nextUrl.pathname
    );
  }

  // Validate scale (max 8 fraction digits) against string representation when provided as string
  const rateString =
    typeof rawRate === 'string'
      ? rawRate.trim()
      : numericRate.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
  if (!DECIMAL_RATE_REGEX.test(rateString)) {
    return createProblemResponse(
      { code: 'INVALID_RATE_SCALE' },
      400,
      'Invalid Exchange Rate Scale',
      'Exchange rate must have at most 11 integer digits and 8 decimal places.',
      req.nextUrl.pathname
    );
  }

  const result = await proxyAdminRequest(
    req,
    `/admin/exchange-rates/${encodeURIComponent(normalizedCurrency)}`,
    {
      method: 'PUT',
      body: JSON.stringify({ rate: Number(rateString) }),
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(
    { exchangeRate: result.data },
    {
      status: result.status,
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
