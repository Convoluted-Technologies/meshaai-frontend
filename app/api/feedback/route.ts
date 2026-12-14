import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import { createProblemResponse, type ProxyProblemPayload } from '@/lib/admin-proxy';
import type { FeedbackCategory, FeedbackCreatePayload } from '@/lib/types';

// Category map from UI radio values or canonical enum strings → backend enum
const CATEGORY_MAP: Record<string, FeedbackCategory> = {
  general: 'GENERAL_ENQUIRY',
  general_enquiry: 'GENERAL_ENQUIRY',
  complaint: 'COMPLAINT',
  suggestion: 'SUGGESTION',
  compliment: 'COMPLIMENT',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Safely parses an upstream response body without throwing on empty or non-JSON text.
 */
async function parseUpstreamJson(res: Response): Promise<Record<string, unknown>> {
  if (res.status === 204 || res.status === 205) {
    return {};
  }
  const text = await res.text().catch(() => '');
  if (!text) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return { detail: text };
  }
}

/**
 * Resolves outgoing proxy headers so backend per-IP rate limiting identifies the
 * client IP and optional authenticated customer tokens associate `customerId`.
 */
function buildForwardHeaders(req: NextRequest): Record<string, string> {
  const headers: Record<string, string> = {};

  const forwardedFor = req.headers.get('x-forwarded-for')?.trim();
  const realIp = req.headers.get('x-real-ip')?.trim();
  const cfConnectingIp = req.headers.get('cf-connecting-ip')?.trim();

  if (forwardedFor) {
    headers['X-Forwarded-For'] = forwardedFor;
  } else if (cfConnectingIp || realIp) {
    headers['X-Forwarded-For'] = cfConnectingIp || realIp || '';
  }

  if (realIp) {
    headers['X-Real-IP'] = realIp;
  }
  if (cfConnectingIp) {
    headers['CF-Connecting-IP'] = cfConnectingIp;
  }

  const authHeader = req.headers.get('authorization')?.trim();
  if (authHeader && /^Bearer\s+\S+$/i.test(authHeader)) {
    headers['Authorization'] = authHeader;
  }

  return headers;
}

/**
 * POST /api/feedback
 * Hardened BFF route proxying `POST /api/v1/feedback` via `backendFetch` (25s timeout),
 * forwarding client IP & optional customer auth headers, and preserving RFC 7807 errors.
 */
export async function POST(req: NextRequest) {
  const instance = req.nextUrl.pathname;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return createProblemResponse(
      { code: 'INVALID_JSON' },
      400,
      'Invalid Request Body',
      'Request body must be valid JSON.',
      instance
    );
  }

  if (!isRecord(body)) {
    return createProblemResponse(
      { code: 'INVALID_REQUEST' },
      400,
      'Invalid Feedback Request',
      'Feedback submission must be a JSON object.',
      instance
    );
  }

  const rawCategory =
    typeof body.type === 'string'
      ? body.type
      : typeof body.category === 'string'
        ? body.category
        : '';
  const trimmedCategory = rawCategory.trim();
  let category: FeedbackCategory = 'GENERAL_ENQUIRY';
  if (trimmedCategory) {
    const mapped = CATEGORY_MAP[trimmedCategory.toLowerCase()];
    if (!mapped) {
      return createProblemResponse(
        {
          code: 'INVALID_FEEDBACK_CATEGORY',
          violations: [
            {
              field: 'category',
              message:
                'Category must be one of GENERAL_ENQUIRY, COMPLAINT, SUGGESTION, or COMPLIMENT.',
            },
          ],
        },
        400,
        'Invalid Feedback Category',
        'Feedback category must be GENERAL_ENQUIRY, COMPLAINT, SUGGESTION, or COMPLIMENT.',
        instance
      );
    }
    category = mapped;
  }

  const cleanCode =
    typeof body.orderCode === 'string'
      ? body.orderCode.trim().toUpperCase()
      : '';

  const payload: FeedbackCreatePayload = {
    category,
    name: typeof body.name === 'string' ? body.name.trim() : '',
    email: typeof body.email === 'string' ? body.email.trim() : '',
    subject: typeof body.subject === 'string' ? body.subject.trim() : '',
    message: typeof body.message === 'string' ? body.message.trim() : '',
    ...(cleanCode ? { orderCode: cleanCode } : {}),
  };

  try {
    const res = await backendFetch(
      '/feedback',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      buildForwardHeaders(req)
    );

    const data = await parseUpstreamJson(res);

    if (res.status === 201 || res.ok) {
      return NextResponse.json(
        {
          success: true,
          id: data.id,
          createdAt: data.createdAt,
        },
        { status: 201 }
      );
    }

    const problem = data as ProxyProblemPayload;
    if (res.status === 429) {
      const rateLimitDetail =
        (typeof problem.detail === 'string' && problem.detail.trim()) ||
        (typeof problem.message === 'string' && problem.message.trim()) ||
        'Too many submissions. Please wait a few minutes before trying again.';
      return createProblemResponse(
        {
          ...problem,
          code:
            problem.code ||
            problem.errorCode ||
            problem.properties?.code ||
            'RATE_LIMIT_EXCEEDED',
          detail: rateLimitDetail,
        },
        429,
        'Too Many Submissions',
        rateLimitDetail,
        instance
      );
    }

    return createProblemResponse(
      problem,
      res.status,
      res.status === 400 ? 'Validation Failed' : 'Feedback Submission Failed',
      'Failed to submit feedback. Please check your details and try again.',
      instance
    );
  } catch (err: unknown) {
    const detail =
      err instanceof Error && err.message
        ? err.message
        : 'Unable to reach the server right now. Please try again.';
    return createProblemResponse(
      undefined,
      502,
      'Bad Gateway',
      detail,
      instance
    );
  }
}
