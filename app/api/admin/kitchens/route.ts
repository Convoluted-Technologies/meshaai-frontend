import { NextRequest, NextResponse } from 'next/server';
import { createProblemResponse, proxyAdminRequest } from '@/lib/admin-proxy';
import type { Kitchen } from '@/lib/types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normalizes backend list responses (array, Spring Page `{ content }`, or `{ kitchens }`)
 * into a typed `Kitchen[]`.
 */
function extractKitchenList(data: unknown): Kitchen[] {
  if (Array.isArray(data)) {
    return data as Kitchen[];
  }
  if (isRecord(data)) {
    if (Array.isArray(data.kitchens)) {
      return data.kitchens as Kitchen[];
    }
    if (Array.isArray(data.content)) {
      return data.content as Kitchen[];
    }
  }
  return [];
}

/**
 * GET /api/admin/kitchens — proxies to GET /api/v1/admin/kitchens
 */
export async function GET(req: NextRequest) {
  const result = await proxyAdminRequest(req, '/admin/kitchens', {
    method: 'GET',
  });

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json({ kitchens: extractKitchenList(result.data) });
}

/**
 * POST /api/admin/kitchens — proxies to POST /api/v1/admin/kitchens
 */
export async function POST(req: NextRequest) {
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

  const result = await proxyAdminRequest(req, '/admin/kitchens', {
    method: 'POST',
    body: JSON.stringify(body),
  });

  if (!result.ok) {
    return result.response;
  }

  const kitchen =
    isRecord(result.data) && 'kitchen' in result.data ? result.data.kitchen : result.data;

  return NextResponse.json(
    { kitchen },
    { status: result.status === 201 ? 201 : 200 }
  );
}
