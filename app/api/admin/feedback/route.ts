import { NextRequest, NextResponse } from 'next/server';
import {
  createProblemResponse,
  proxyAdminRequest,
  resolveAdminToken,
} from '@/lib/admin-proxy';
import type {
  FeedbackCategory,
  FeedbackItem,
  FeedbackPageResponse,
} from '@/lib/types';

const VALID_CATEGORIES: ReadonlySet<FeedbackCategory> = new Set<FeedbackCategory>([
  'GENERAL_ENQUIRY',
  'COMPLAINT',
  'SUGGESTION',
  'COMPLIMENT',
]);

const ALLOWED_SORTS: ReadonlySet<string> = new Set([
  'createdAt,desc',
  'createdAt,asc',
  'category,asc',
  'category,desc',
]);

const DEFAULT_PAGE = 0;
const DEFAULT_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const DEFAULT_SORT = 'createdAt,desc';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normalizes Spring Boot `PageFeedbackResponse` (or fallback arrays) into a
 * consistent `FeedbackPageResponse` contract without unsafe casts.
 */
function normalizePageResponse(
  raw: unknown,
  fallbackPage: number,
  fallbackSize: number
): FeedbackPageResponse {
  if (Array.isArray(raw)) {
    const items = raw as FeedbackItem[];
    return {
      items,
      page: fallbackPage,
      size: fallbackSize,
      totalElements: items.length,
      totalPages: items.length > 0 ? 1 : 0,
      first: fallbackPage === 0,
      last: true,
      empty: items.length === 0,
    };
  }

  if (isRecord(raw)) {
    const items = Array.isArray(raw.content)
      ? (raw.content as FeedbackItem[])
      : Array.isArray(raw.items)
        ? (raw.items as FeedbackItem[])
        : [];
    const page =
      typeof raw.number === 'number'
        ? raw.number
        : typeof raw.page === 'number'
          ? raw.page
          : fallbackPage;
    const size = typeof raw.size === 'number' ? raw.size : fallbackSize;
    const totalElements =
      typeof raw.totalElements === 'number' ? raw.totalElements : items.length;
    const totalPages =
      typeof raw.totalPages === 'number'
        ? raw.totalPages
        : totalElements > 0
          ? Math.ceil(totalElements / Math.max(1, size))
          : 0;
    const first =
      typeof raw.first === 'boolean' ? raw.first : page === 0;
    const last =
      typeof raw.last === 'boolean'
        ? raw.last
        : totalPages === 0 || page >= totalPages - 1;
    const empty =
      typeof raw.empty === 'boolean' ? raw.empty : items.length === 0;

    return {
      items,
      page,
      size,
      totalElements,
      totalPages,
      first,
      last,
      empty,
    };
  }

  return {
    items: [],
    page: fallbackPage,
    size: fallbackSize,
    totalElements: 0,
    totalPages: 0,
    first: true,
    last: true,
    empty: true,
  };
}

/**
 * GET /api/admin/feedback
 * Authenticates via `httpOnly` `admin_token` cookie, validates filter & pageable
 * query params (`category`, `from`, `to`, `page`, `size`, `sort`), and proxies
 * `GET /api/v1/admin/feedback` (`SUPER_ADMIN`).
 */
export async function GET(req: NextRequest) {
  const instance = req.nextUrl.pathname;
  const token = await resolveAdminToken(req);
  if (!token) {
    return createProblemResponse(
      { code: 'UNAUTHORIZED' },
      401,
      'Unauthorized',
      'Authentication required to access admin feedback.',
      instance
    );
  }

  const sp = req.nextUrl.searchParams;
  const rawCategory = sp.get('category')?.trim() || '';
  const rawFrom = sp.get('from')?.trim() || '';
  const rawTo = sp.get('to')?.trim() || '';
  const rawPage = sp.get('page')?.trim() || '';
  const rawSize = sp.get('size')?.trim() || '';
  const rawSort = sp.get('sort')?.trim() || '';

  const upstreamParams = new URLSearchParams();

  if (rawCategory) {
    const normalizedCategory = rawCategory.toUpperCase() as FeedbackCategory;
    if (!VALID_CATEGORIES.has(normalizedCategory)) {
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
        'Invalid Category Filter',
        'Feedback category filter is invalid.',
        instance
      );
    }
    upstreamParams.set('category', normalizedCategory);
  }

  let fromMs: number | null = null;
  if (rawFrom) {
    const parsed = Date.parse(rawFrom);
    if (!Number.isFinite(parsed)) {
      return createProblemResponse(
        {
          code: 'INVALID_DATE_RANGE',
          violations: [
            { field: 'from', message: 'Start date must be a valid ISO-8601 date.' },
          ],
        },
        400,
        'Invalid Date Filter',
        'Query parameter "from" must be a valid ISO-8601 timestamp.',
        instance
      );
    }
    fromMs = parsed;
    upstreamParams.set('from', new Date(parsed).toISOString());
  }

  let toMs: number | null = null;
  if (rawTo) {
    const parsed = Date.parse(rawTo);
    if (!Number.isFinite(parsed)) {
      return createProblemResponse(
        {
          code: 'INVALID_DATE_RANGE',
          violations: [
            { field: 'to', message: 'End date must be a valid ISO-8601 date.' },
          ],
        },
        400,
        'Invalid Date Filter',
        'Query parameter "to" must be a valid ISO-8601 timestamp.',
        instance
      );
    }
    toMs = parsed;
    upstreamParams.set('to', new Date(parsed).toISOString());
  }

  if (fromMs !== null && toMs !== null && fromMs > toMs) {
    return createProblemResponse(
      {
        code: 'INVALID_DATE_RANGE',
        violations: [
          {
            field: 'from',
            message: 'Start date cannot be later than end date.',
          },
        ],
      },
      400,
      'Invalid Date Range',
      'Start date ("from") cannot be later than end date ("to").',
      instance
    );
  }

  let page = DEFAULT_PAGE;
  if (rawPage) {
    const parsed = Number(rawPage);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return createProblemResponse(
        {
          code: 'INVALID_PAGE_PARAM',
          violations: [
            { field: 'page', message: 'Page index must be a non-negative integer.' },
          ],
        },
        400,
        'Invalid Pagination',
        'Query parameter "page" must be a non-negative integer.',
        instance
      );
    }
    page = parsed;
  }

  let size = DEFAULT_SIZE;
  if (rawSize) {
    const parsed = Number(rawSize);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_PAGE_SIZE) {
      return createProblemResponse(
        {
          code: 'INVALID_PAGE_SIZE',
          violations: [
            {
              field: 'size',
              message: `Page size must be an integer between 1 and ${MAX_PAGE_SIZE}.`,
            },
          ],
        },
        400,
        'Invalid Page Size',
        `Query parameter "size" must be between 1 and ${MAX_PAGE_SIZE}.`,
        instance
      );
    }
    size = parsed;
  }

  const sort = rawSort || DEFAULT_SORT;
  if (!ALLOWED_SORTS.has(sort)) {
    return createProblemResponse(
      {
        code: 'INVALID_SORT_PARAM',
        violations: [
          {
            field: 'sort',
            message:
              'Sort must be createdAt,desc, createdAt,asc, category,asc, or category,desc.',
          },
        ],
      },
      400,
      'Invalid Sort Parameter',
      'Query parameter "sort" is not supported.',
      instance
    );
  }

  upstreamParams.set('page', String(page));
  upstreamParams.set('size', String(size));
  upstreamParams.set('sort', sort);

  const result = await proxyAdminRequest(
    req,
    `/admin/feedback?${upstreamParams.toString()}`,
    {
      method: 'GET',
      cache: 'no-store',
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(normalizePageResponse(result.data, page, size), {
    status: 200,
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}
