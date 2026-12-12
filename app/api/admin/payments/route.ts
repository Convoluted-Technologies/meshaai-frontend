import { NextRequest, NextResponse } from 'next/server';
import {
  createProblemResponse,
  proxyAdminRequest,
  resolveAdminToken,
} from '@/lib/admin-proxy';
import type {
  AdminPaymentTransaction,
  AdminPaymentTransactionPage,
  OrderPaymentAttemptStatus,
} from '@/lib/types';

const VALID_PAYMENT_STATUSES: ReadonlySet<OrderPaymentAttemptStatus> = new Set([
  'INITIATED',
  'PENDING',
  'SUCCESSFUL',
  'FAILED',
  'ABANDONED',
  'MISMATCH',
]);

const ALLOWED_SORTS: ReadonlySet<string> = new Set([
  'createdAt,desc',
  'createdAt,asc',
  'updatedAt,desc',
  'updatedAt,asc',
  'expectedAmount,desc',
  'expectedAmount,asc',
]);

const DEFAULT_PAGE = 0;
const DEFAULT_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const DEFAULT_SORT = 'createdAt,desc';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeTransactionsPage(
  raw: unknown,
  fallbackPage: number,
  fallbackSize: number
): AdminPaymentTransactionPage {
  if (Array.isArray(raw)) {
    const items = raw as AdminPaymentTransaction[];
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
      ? (raw.content as AdminPaymentTransaction[])
      : Array.isArray(raw.items)
        ? (raw.items as AdminPaymentTransaction[])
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
    const first = typeof raw.first === 'boolean' ? raw.first : page === 0;
    const last =
      typeof raw.last === 'boolean'
        ? raw.last
        : totalPages === 0 || page >= totalPages - 1;
    const empty = typeof raw.empty === 'boolean' ? raw.empty : items.length === 0;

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
 * GET /api/admin/payments
 * Authenticates via `httpOnly` `admin_token` cookie, validates filter & pageable
 * params (`orderCode`, `reference`, `gateway`, `status`, `page`, `size`, `sort`),
 * and proxies `GET /api/v1/admin/payments/transactions` (`SUPER_ADMIN`).
 */
export async function GET(req: NextRequest) {
  const instance = req.nextUrl.pathname;
  const token = await resolveAdminToken(req);
  if (!token) {
    return createProblemResponse(
      { code: 'UNAUTHORIZED' },
      401,
      'Unauthorized',
      'Authentication required to access admin payment transactions.',
      instance
    );
  }

  const sp = req.nextUrl.searchParams;
  const rawOrderCode = sp.get('orderCode')?.trim().toUpperCase() || '';
  const rawReference = sp.get('reference')?.trim() || '';
  const rawGateway = sp.get('gateway')?.trim().toLowerCase() || '';
  const rawStatus = sp.get('status')?.trim().toUpperCase() || '';
  const rawPage = sp.get('page')?.trim() || '';
  const rawSize = sp.get('size')?.trim() || '';
  const rawSort = sp.get('sort')?.trim() || '';

  const upstreamParams = new URLSearchParams();

  if (rawOrderCode) {
    upstreamParams.set('orderCode', rawOrderCode);
  }
  if (rawReference) {
    upstreamParams.set('reference', rawReference);
  }
  if (rawGateway) {
    upstreamParams.set('gateway', rawGateway);
  }

  if (rawStatus) {
    const normalizedStatus = rawStatus as OrderPaymentAttemptStatus;
    if (!VALID_PAYMENT_STATUSES.has(normalizedStatus)) {
      return createProblemResponse(
        {
          code: 'INVALID_PAYMENT_STATUS',
          violations: [
            {
              field: 'status',
              message:
                'Status must be INITIATED, PENDING, SUCCESSFUL, FAILED, ABANDONED, or MISMATCH.',
            },
          ],
        },
        400,
        'Invalid Payment Status',
        'Payment status filter is invalid.',
        instance
      );
    }
    upstreamParams.set('status', normalizedStatus);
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
            message: 'Unsupported sort parameter.',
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
    `/admin/payments/transactions?${upstreamParams.toString()}`,
    {
      method: 'GET',
      cache: 'no-store',
    }
  );

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(normalizeTransactionsPage(result.data, page, size), {
    status: 200,
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}
