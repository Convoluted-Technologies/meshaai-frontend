import { NextRequest, NextResponse } from 'next/server';
import { backendFetch, adaptOrder, type BackendOrderResponse } from '@/lib/backend';
import { createProblemResponse, type ProxyProblemPayload } from '@/lib/admin-proxy';
import { toQuoteOptionPayload } from '@/lib/prepOptions';

interface IncomingOrderExtra {
  extraId?: string;
  id?: string;
  quantity?: number;
}

interface IncomingOrderOption {
  groupId?: string;
  optionId?: string;
}

interface IncomingOrderLine {
  presetId: string;
  qty: number;
  extras?: IncomingOrderExtra[];
  options?: IncomingOrderOption[];
}

function resolveModifierQty(rawQty?: number): number {
  if (typeof rawQty === 'number' && Number.isFinite(rawQty) && rawQty >= 1) {
    return Math.floor(rawQty);
  }
  return 1;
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

export async function POST(req: NextRequest) {
  const instance = req.nextUrl.pathname;
  const idempotencyKey =
    req.headers.get('idempotency-key') ||
    req.headers.get('Idempotency-Key') ||
    req.headers.get('x-idempotency-key') ||
    `idem_${Date.now()}`;

  const authHeader = req.headers.get('authorization') || '';
  const cfCountry = req.headers.get('CF-IPCountry');
  const xCountry = req.headers.get('X-Country-Code');

  try {
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return createProblemResponse(
          undefined,
          400,
          'Invalid Order Request',
          'Order payload must be a JSON object.',
          instance
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return createProblemResponse(
        undefined,
        400,
        'Invalid JSON',
        'Order request body must be valid JSON.',
        instance
      );
    }

    const {
      phone,
      name,
      items,
      location,
      note,
      quoteId: providedQuoteId,
      currency,
    } = body as {
      phone?: string;
      name?: string;
      items?: IncomingOrderLine[];
      location?: { lat?: number; lng?: number; address?: string; landmark?: string };
      note?: string;
      quoteId?: string;
      currency?: string;
    };

    if (!phone || !items || !Array.isArray(items) || items.length === 0 || !location) {
      return createProblemResponse(
        undefined,
        400,
        'Invalid Order Request',
        'Phone, items array, and delivery location are required.',
        instance
      );
    }

    const geoHeaders: Record<string, string> = {};
    if (cfCountry) geoHeaders['CF-IPCountry'] = cfCountry;
    if (xCountry) geoHeaders['X-Country-Code'] = xCountry;

    const normalizedCurrency =
      typeof currency === 'string' && currency.trim()
        ? currency.trim().toUpperCase()
        : undefined;

    // ── Step 1: obtain a quoteId if checkout didn't lock one beforehand ────
    let quoteId = typeof providedQuoteId === 'string' && providedQuoteId.trim() ? providedQuoteId.trim() : '';
    if (!quoteId) {
      const lines = (items as IncomingOrderLine[]).map((item) => ({
        presetId: item.presetId,
        qty: Math.max(1, Math.floor(Number(item.qty) || 1)),
        modifiers: (item.extras || [])
          .map((e) => ({
            modifierId: e.extraId || e.id || '',
            qty: resolveModifierQty(e.quantity),
          }))
          .filter((m) => Boolean(m.modifierId)),
        options: toQuoteOptionPayload(item.options),
      }));

      const quoteRes = await backendFetch(
        '/orders/quote',
        {
          method: 'POST',
          body: JSON.stringify({
            lines,
            latitude: location.lat,
            longitude: location.lng,
            ...(normalizedCurrency ? { currency: normalizedCurrency } : {}),
          }),
        },
        geoHeaders
      );

      const quoteData = await parseUpstreamJson(quoteRes);
      if (!quoteRes.ok) {
        return createProblemResponse(
          quoteData as ProxyProblemPayload,
          quoteRes.status,
          'Quote Failed',
          'Could not calculate delivery quote for this order.',
          instance
        );
      }
      quoteId = typeof quoteData.quoteId === 'string' ? quoteData.quoteId : '';
    }

    // ── Step 2: create the authoritative PENDING_PAYMENT order ─────────────
    const orderBody = {
      quoteId,
      name: name || `Customer ${String(phone).slice(-4)}`,
      phone,
      location: location.address || `${location.lat},${location.lng}`,
      landmark: location.landmark || '',
      note: note || '',
    };

    const extraHeaders: Record<string, string> = {
      ...geoHeaders,
      'Idempotency-Key': idempotencyKey,
    };
    if (authHeader) extraHeaders['Authorization'] = authHeader;

    const orderRes = await backendFetch(
      '/orders',
      {
        method: 'POST',
        body: JSON.stringify(orderBody),
      },
      extraHeaders
    );

    const orderData = await parseUpstreamJson(orderRes);

    if (!orderRes.ok) {
      return createProblemResponse(
        orderData as ProxyProblemPayload,
        orderRes.status,
        'Order Creation Failed',
        'Unable to create order. Please try again.',
        instance
      );
    }

    const order = adaptOrder(orderData as unknown as BackendOrderResponse);
    return NextResponse.json(
      { success: true, message: 'Order created successfully. Please proceed to payment.', order },
      { status: 201 }
    );
  } catch (err: unknown) {
    console.error('[orders POST] error:', err);
    const detail = err instanceof Error && err.message ? err.message : 'Unable to process order creation';
    return createProblemResponse(
      undefined,
      502,
      'Order Creation Failed',
      detail,
      instance
    );
  }
}
