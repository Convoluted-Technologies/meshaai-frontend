import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import { createProblemResponse, type ProxyProblemPayload } from '@/lib/admin-proxy';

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
 * POST /api/payments/initialize
 * Proxies to POST /api/v1/orders/{code}/pay (`OrderPayResponse`).
 * Returns `{ checkoutUrl, reference, gateway }`, never falling back to local mock routes.
 */
export async function POST(req: NextRequest) {
  const instance = req.nextUrl.pathname;

  try {
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return createProblemResponse(
          undefined,
          400,
          'Invalid Request',
          'Request body must be a JSON object containing orderCode.',
          instance
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return createProblemResponse(
        undefined,
        400,
        'Invalid JSON',
        'Payment initiation request must be valid JSON.',
        instance
      );
    }

    const rawCode = body.orderCode ?? body.orderId ?? '';
    const code = String(rawCode).trim().toUpperCase();

    if (!code) {
      return createProblemResponse(
        undefined,
        400,
        'Missing Order Identifier',
        'orderCode is required to initialize payment.',
        instance
      );
    }

    const res = await backendFetch(`/orders/${encodeURIComponent(code)}/pay`, {
      method: 'POST',
    });

    const data = await parseUpstreamJson(res);

    if (!res.ok) {
      return createProblemResponse(
        data as ProxyProblemPayload,
        res.status,
        'Payment Initialization Failed',
        'Unable to initialize payment.',
        instance
      );
    }

    const checkoutUrl =
      typeof data.checkoutUrl === 'string' && data.checkoutUrl.trim()
        ? data.checkoutUrl.trim()
        : typeof data.link === 'string' && data.link.trim()
          ? data.link.trim()
          : '';

    if (!checkoutUrl) {
      return createProblemResponse(
        { code: 'PAYMENT_LINK_MISSING' },
        502,
        'Payment Link Missing',
        'Payment gateway did not return a checkout link. Please retry shortly.',
        instance
      );
    }

    return NextResponse.json(
      {
        success: true,
        checkoutUrl,
        reference: typeof data.reference === 'string' ? data.reference : '',
        gateway: typeof data.gateway === 'string' ? data.gateway : 'flutterwave',
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch (err: unknown) {
    console.error('[payments/initialize] error:', err);
    const detail = err instanceof Error && err.message ? err.message : 'Unable to initialize checkout';
    return createProblemResponse(
      undefined,
      502,
      'Payment Initialization Failed',
      detail,
      instance
    );
  }
}
