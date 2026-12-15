import { NextRequest, NextResponse } from 'next/server';
import {
  createProblemResponse,
  proxyAdminRequest,
  resolveAdminToken,
} from '@/lib/admin-proxy';

const POSITIVE_ID_REGEX = /^[1-9]\d*$/;

/**
 * GET /api/admin/feedback/[id]
 * Authenticates via `httpOnly` `admin_token` cookie, validates a positive numeric
 * feedback ID, and proxies `GET /api/v1/admin/feedback/{id}` (`SUPER_ADMIN`).
 */
export async function GET(
  req: NextRequest,
  ctx: RouteContext<'/api/admin/feedback/[id]'>
) {
  const instance = req.nextUrl.pathname;
  const token = await resolveAdminToken(req);
  if (!token) {
    return createProblemResponse(
      { code: 'UNAUTHORIZED' },
      401,
      'Unauthorized',
      'Authentication required to access admin feedback details.',
      instance
    );
  }

  const { id } = await ctx.params;
  const trimmedId = id.trim();

  if (!POSITIVE_ID_REGEX.test(trimmedId)) {
    return createProblemResponse(
      {
        code: 'INVALID_FEEDBACK_ID',
        violations: [
          {
            field: 'id',
            message: 'Feedback ID must be a positive integer.',
          },
        ],
      },
      400,
      'Invalid Feedback ID',
      'Feedback ID must be a positive integer.',
      instance
    );
  }

  const result = await proxyAdminRequest(
    req,
    `/admin/feedback/${encodeURIComponent(trimmedId)}`,
    {
      method: 'GET',
      cache: 'no-store',
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(
    { feedback: result.data },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
