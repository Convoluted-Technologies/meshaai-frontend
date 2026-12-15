/**
 * lib/rider-proxy.ts
 * Shared server-only BFF proxy helper for Next.js `/api/rider/*` route handlers.
 *
 * Realm Isolation Guarantees:
 * - Reads ONLY the `httpOnly` `rider_token` cookie (never falls back to
 *   `admin_token`, incoming `Authorization` headers, or server service accounts).
 * - Forwards `Authorization: Bearer <rider_token>` exclusively to `/api/v1/rider/...`.
 * - Normalizes upstream and transport errors into RFC 7807 `application/problem+json`.
 */

import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import { RIDER_ACCESS_COOKIE } from '@/lib/rider-cookies';
import type { RFCProblemDetails, RFCViolation } from '@/lib/types';

export interface RiderProblemPayload
  extends Omit<Partial<RFCProblemDetails>, 'errors'> {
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

export interface RiderProxySuccessResult {
  ok: true;
  status: number;
  data: unknown;
}

export interface RiderProxyErrorResult {
  ok: false;
  response: NextResponse<RFCProblemDetails>;
}

export type RiderProxyResult = RiderProxySuccessResult | RiderProxyErrorResult;

export interface ProxyRiderOptions extends RequestInit {
  /**
   * When true (default), requests without a `rider_token` cookie immediately
   * receive a 401 RFC 7807 response without contacting the upstream backend.
   */
  requireAuth?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Extracts the rider JWT strictly from the `httpOnly` `rider_token` cookie.
 * Never falls back to `admin_token` or any server service account.
 */
export function getRiderToken(req: NextRequest): string {
  return req.cookies.get(RIDER_ACCESS_COOKIE)?.value?.trim() || '';
}

/**
 * Builds an RFC 7807 `application/problem+json` response preserving backend
 * machine-readable fields (`code`, `correlationId`, `errors`, `violations`).
 */
export function createRiderProblemResponse(
  raw: RiderProblemPayload | null | undefined,
  fallbackStatus: number,
  fallbackTitle: string,
  fallbackDetail: string,
  instance: string
): NextResponse<RFCProblemDetails> {
  const props = raw?.properties;
  const status =
    typeof raw?.status === 'number' && raw.status >= 400
      ? raw.status
      : fallbackStatus;
  const code =
    raw?.code || raw?.errorCode || props?.code || props?.errorCode;
  const correlationId = raw?.correlationId || props?.correlationId;
  const detail = raw?.detail || raw?.message || fallbackDetail;
  const title = raw?.title || fallbackTitle;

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
    ...(rawViolations && rawViolations.length > 0
      ? { violations: rawViolations }
      : {}),
  };

  return NextResponse.json(body, {
    status,
    headers: {
      'Content-Type': 'application/problem+json',
    },
  });
}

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
 * Proxies an authenticated rider request to `/api/v1${backendPath}` (must be
 * scoped under `/rider/`) and normalizes upstream/transport errors into RFC 7807.
 */
export async function proxyRiderRequest(
  req: NextRequest,
  backendPath: string,
  options: ProxyRiderOptions = {}
): Promise<RiderProxyResult> {
  const { requireAuth = true, ...fetchOptions } = options;
  const instance = req.nextUrl.pathname;

  if (!backendPath.startsWith('/rider/')) {
    return {
      ok: false,
      response: createRiderProblemResponse(
        undefined,
        500,
        'Invalid Rider Proxy Target',
        'Rider proxy routes may only target /rider/ backend endpoints.',
        instance
      ),
    };
  }

  try {
    const token = getRiderToken(req);
    if (requireAuth && !token) {
      return {
        ok: false,
        response: createRiderProblemResponse(
          { code: 'UNAUTHORIZED' },
          401,
          'Unauthorized',
          'Please sign in as an active rider to continue.',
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
      const problemPayload: RiderProblemPayload = isRecord(data)
        ? (data as RiderProblemPayload)
        : {
            detail:
              res.statusText ||
              `Upstream request failed with status ${res.status}`,
          };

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
        response: createRiderProblemResponse(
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
        : 'Unable to reach the delivery service right now.';
    return {
      ok: false,
      response: createRiderProblemResponse(
        undefined,
        502,
        'Bad Gateway',
        detail,
        instance
      ),
    };
  }
}
