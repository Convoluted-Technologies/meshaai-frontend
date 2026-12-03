/**
 * lib/admin-proxy.ts
 * Shared server-only BFF proxy helper for Next.js `/api/admin/*` route handlers.
 *
 * Centralizes:
 * - Admin bearer token resolution (`admin_token` cookie -> `Authorization` header -> `getServerAdminToken()` fallback)
 * - Forwarding requests through `lib/backend.ts` (`backendFetch`)
 * - Consistent RFC 7807 (`application/problem+json`) error responses
 */

import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import { getServerAdminToken } from '@/lib/backend-auth';
import type { RFCProblemDetails, RFCViolation } from '@/lib/types';

export interface ProxyProblemPayload extends Omit<Partial<RFCProblemDetails>, 'errors'> {
  errorCode?: string;
  message?: string;
  errors?: Record<string, string[]> | RFCViolation[];
  properties?: {
    code?: string;
    errorCode?: string;
    correlationId?: string;
    errors?: RFCViolation[] | Record<string, string[]>;
    violations?: RFCViolation[];
  };
}

export interface ProxySuccessResult {
  ok: true;
  status: number;
  data: unknown;
}

export interface ProxyErrorResult {
  ok: false;
  response: NextResponse<RFCProblemDetails>;
}

export type ProxyResult = ProxySuccessResult | ProxyErrorResult;

export interface ProxyAdminOptions extends RequestInit {
  /**
   * When true (default), requests without any resolved admin token immediately
   * receive a 401 RFC 7807 response without hitting the upstream backend.
   */
  requireAuth?: boolean;
}

/**
 * Extracts the admin JWT from the incoming Next.js request.
 * Checks the HttpOnly `admin_token` cookie first, then falls back to the
 * `Authorization: Bearer <token>` header.
 */
export function getAdminToken(req: NextRequest): string {
  const cookieToken = req.cookies.get('admin_token')?.value?.trim();
  if (cookieToken) {
    return cookieToken;
  }

  const authHeader = req.headers.get('authorization')?.trim();
  if (!authHeader) {
    return '';
  }

  // Reject bare `Authorization: Bearer` (empty token) so it never bypasses the 401 guard
  if (/^Bearer$/i.test(authHeader)) {
    return '';
  }

  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  return bearerMatch ? bearerMatch[1].trim() : authHeader;
}

/**
 * Resolves an admin JWT for an incoming request, falling back to the
 * server-side service account token when configured via environment variables.
 */
export async function resolveAdminToken(req: NextRequest): Promise<string> {
  const requestToken = getAdminToken(req);
  if (requestToken) {
    return requestToken;
  }
  return (await getServerAdminToken()) || '';
}

/**
 * Builds an RFC 7807 `application/problem+json` NextResponse, preserving
 * backend machine-readable fields (`code`, `correlationId`, `errors`, `violations`).
 */
export function createProblemResponse(
  raw: ProxyProblemPayload | null | undefined,
  fallbackStatus: number,
  fallbackTitle: string,
  fallbackDetail: string,
  instance: string
): NextResponse<RFCProblemDetails> {
  const props = raw?.properties;
  const status = typeof raw?.status === 'number' && raw.status >= 400 ? raw.status : fallbackStatus;
  const code = raw?.code || raw?.errorCode || props?.code || props?.errorCode;
  const correlationId = raw?.correlationId || props?.correlationId;
  const detail = raw?.detail || raw?.message || fallbackDetail;
  const title = raw?.title || fallbackTitle;

  // Preserve Spring Boot ProblemDetail field violations whether serialized at top level or under `properties`
  const rawViolations = Array.isArray(raw?.violations)
    ? raw.violations
    : Array.isArray(props?.violations)
      ? props.violations
      : Array.isArray(raw?.errors)
        ? raw.errors
        : Array.isArray(props?.errors)
          ? props.errors
          : undefined;

  const rawErrorsRecord = isRecord(raw?.errors)
    ? (raw.errors as Record<string, string[]>)
    : isRecord(props?.errors)
      ? (props.errors as Record<string, string[]>)
      : undefined;

  const body: RFCProblemDetails = {
    type: raw?.type || 'about:blank',
    title,
    status,
    detail,
    instance: raw?.instance || instance,
    ...(code ? { code } : {}),
    ...(correlationId ? { correlationId } : {}),
    ...(rawErrorsRecord ? { errors: rawErrorsRecord } : {}),
    ...(rawViolations && rawViolations.length > 0 ? { violations: rawViolations } : {}),
  };

  return NextResponse.json(body, {
    status,
    headers: {
      'Content-Type': 'application/problem+json',
    },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Safely reads a Fetch `Response` body as JSON, falling back to `{ detail: text }`
 * for plain-text error payloads or `{}` for empty/204 responses.
 */
async function parseUpstreamBody(res: Response): Promise<unknown> {
  if (res.status === 204 || res.status === 205) {
    return {};
  }

  const text = await res.text().catch(() => '');
  if (!text) {
    return {};
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { detail: text };
  }
}

/**
 * Proxies an authenticated admin request to the backend `/api/v1${backendPath}`
 * endpoint and normalizes upstream or transport failures into RFC 7807 responses.
 */
export async function proxyAdminRequest(
  req: NextRequest,
  backendPath: string,
  options: ProxyAdminOptions = {}
): Promise<ProxyResult> {
  const { requireAuth = true, ...fetchOptions } = options;
  const instance = req.nextUrl.pathname;

  try {
    const token = await resolveAdminToken(req);
    if (requireAuth && !token) {
      return {
        ok: false,
        response: createProblemResponse(
          { code: 'UNAUTHORIZED' },
          401,
          'Unauthorized',
          'Authentication required to access this admin endpoint.',
          instance
        ),
      };
    }

    const extraHeaders: Record<string, string> = token
      ? { Authorization: `Bearer ${token}` }
      : {};

    const res = await backendFetch(backendPath, fetchOptions, extraHeaders);
    const data = await parseUpstreamBody(res);

    if (!res.ok) {
      const problemPayload: ProxyProblemPayload = isRecord(data)
        ? (data as ProxyProblemPayload)
        : { detail: res.statusText || `Upstream request failed with status ${res.status}` };

      const fallbackTitle =
        res.status === 401
          ? 'Unauthorized'
          : res.status === 403
            ? 'Forbidden'
            : res.status === 404
              ? 'Not Found'
              : res.statusText || 'Request Failed';

      return {
        ok: false,
        response: createProblemResponse(
          problemPayload,
          res.status,
          fallbackTitle,
          `Upstream request failed (${res.status}).`,
          instance
        ),
      };
    }

    return {
      ok: true,
      status: res.status,
      data,
    };
  } catch (err: unknown) {
    const detail =
      err instanceof Error && err.message
        ? err.message
        : 'Unable to reach the backend service.';
    return {
      ok: false,
      response: createProblemResponse(
        undefined,
        502,
        'Bad Gateway',
        detail,
        instance
      ),
    };
  }
}
