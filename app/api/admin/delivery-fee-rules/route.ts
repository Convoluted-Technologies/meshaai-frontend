import { NextRequest, NextResponse } from 'next/server';
import {
  createProblemResponse,
  proxyAdminRequest,
  resolveAdminToken,
} from '@/lib/admin-proxy';

/**
 * Normalizes backend list payloads (`DeliveryFeeRuleDto[]`, `{ content: [...] }`,
 * or `{ rules: [...] }`) into a consistent array without fabricating mock rules.
 */
function extractRulesArray(data: unknown): unknown[] {
  if (Array.isArray(data)) {
    return data;
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.rules)) return obj.rules;
    if (Array.isArray(obj.content)) return obj.content;
  }
  return [];
}

/**
 * GET /api/admin/delivery-fee-rules — proxies to GET /api/v1/admin/delivery-fee-rules
 */
export async function GET(req: NextRequest) {
  const result = await proxyAdminRequest(req, '/admin/delivery-fee-rules', {
    method: 'GET',
  });

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({ rules: extractRulesArray(result.data) });
}

/**
 * POST /api/admin/delivery-fee-rules — proxies to POST /api/v1/admin/delivery-fee-rules
 */
export async function POST(req: NextRequest) {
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

  const result = await proxyAdminRequest(req, '/admin/delivery-fee-rules', {
    method: 'POST',
    body: JSON.stringify(body),
  });

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(
    { rule: result.data },
    { status: result.status === 201 ? 201 : 200 }
  );
}
