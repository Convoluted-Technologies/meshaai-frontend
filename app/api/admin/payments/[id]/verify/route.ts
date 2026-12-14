import { NextRequest, NextResponse } from 'next/server';
import {
  createProblemResponse,
  proxyAdminRequest,
  resolveAdminToken,
} from '@/lib/admin-proxy';

const POSITIVE_ID_REGEX = /^[1-9]\d*$/;

/**
 * POST /api/admin/payments/[id]/verify
 * Authenticates via `httpOnly` `admin_token` cookie, validates positive transaction
 * ID, and proxies `POST /api/v1/admin/payments/{id}/verify` (`SUPER_ADMIN`).
 */
export async function POST(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/payments/[id]/verify'>
) {
  const instance = req.nextUrl.pathname;
  const token = await resolveAdminToken(req);
  if (!token) {
    return createProblemResponse(
      { code: 'UNAUTHORIZED' },
      401,
      'Unauthorized',
      'Authentication required to verify payment transactions.',
      instance
    );
  }

  const { id } = await ctx.params;
  const trimmedId = id.trim();

  if (!POSITIVE_ID_REGEX.test(trimmedId)) {
    return createProblemResponse(
      {
        code: 'INVALID_PAYMENT_ID',
        violations: [
          {
            field: 'id',
            message: 'Payment transaction ID must be a positive integer.',
          },
        ],
      },
      400,
      'Invalid Payment ID',
      'Payment transaction ID must be a positive integer.',
      instance
    );
  }

  const result = await proxyAdminRequest(
    req,
    `/admin/payments/${encodeURIComponent(trimmedId)}/verify`,
    {
      method: 'POST',
      cache: 'no-store',
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(
    { transaction: result.data },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
