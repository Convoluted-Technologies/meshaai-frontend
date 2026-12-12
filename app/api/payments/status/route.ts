import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import { createProblemResponse, type ProxyProblemPayload } from '@/lib/admin-proxy';

/**
 * Resolves a canonical order code from either `?code=MSH-XXXXX` directly or from
 * transaction references like `MSH-K3F9A-ATTEMPT-1-a1b2c3d4` or legacy `TX_MSH-K3F9A`.
 */
function extractOrderCode(rawCode: string | null, rawTxRef: string | null): string {
  const direct = (rawCode || '').trim().toUpperCase();
  if (direct) {
    return direct;
  }

  const ref = (rawTxRef || '').trim();
  if (!ref) {
    return '';
  }

  const attemptMatch = ref.match(/^(?:TX_)?(MSH-[A-Z0-9]+)(?:-ATTEMPT-.*|_.*)?$/i);
  if (attemptMatch?.[1]) {
    return attemptMatch[1].toUpperCase();
  }

  const stripped = ref.replace(/^TX_/i, '');
  const underscorePart = stripped.includes('_') ? stripped.split('_')[0] : stripped;
  return underscorePart.trim().toUpperCase();
}

async function parseUpstreamJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text().catch(() => '');
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return { detail: text };
  }
}

/**
 * GET /api/payments/status?code=MSH-XXXXX (or legacy `?tx_ref=...`)
 * Proxies public `GET /api/v1/orders/{code}/status` (`OrderStatusResponse`) without admin tokens.
 */
export async function GET(req: NextRequest) {
  const instance = req.nextUrl.pathname;
  const { searchParams } = new URL(req.url);
  const code = extractOrderCode(searchParams.get('code'), searchParams.get('tx_ref'));

  if (!code) {
    return createProblemResponse(
      undefined,
      400,
      'Missing Order Code',
      'Query parameter "code" (or "tx_ref") is required.',
      instance
    );
  }

  if (code === 'UNKNOWN') {
    return createProblemResponse(
      { code: 'ORDER_NOT_FOUND' },
      404,
      'Order Not Found',
      'No matching order was found for this payment return.',
      instance
    );
  }

  try {
    const res = await backendFetch(`/orders/${encodeURIComponent(code)}/status`, {
      method: 'GET',
      cache: 'no-store',
    });
    const data = await parseUpstreamJson(res);

    if (!res.ok) {
      return createProblemResponse(
        data as ProxyProblemPayload,
        res.status,
        res.status === 404 ? 'Order Not Found' : 'Payment Status Lookup Failed',
        res.status === 404
          ? `No order found for ${code}.`
          : 'Unable to check payment status right now.',
        instance
      );
    }

    const resolvedCode =
      typeof data.code === 'string' && data.code.trim() ? data.code.trim() : code;

    return NextResponse.json(
      {
        success: true,
        code: resolvedCode,
        status: data.status,
        total: data.total ?? null,
        deliveryMode: data.deliveryMode ?? null,
        scheduledFor: data.scheduledFor ?? null,
        paymentStatus: data.paymentStatus ?? null,
        orderStatus: data.status,
        orderCode: resolvedCode,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch (err: unknown) {
    console.error('[payments/status] error:', err);
    const detail = err instanceof Error && err.message ? err.message : 'Unable to check payment status.';
    return createProblemResponse(
      undefined,
      502,
      'Payment Status Error',
      detail,
      instance
    );
  }
}
