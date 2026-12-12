import { NextRequest, NextResponse } from 'next/server';
import { backendFetch, adaptOrder } from '@/lib/backend';
import { toQuoteOptionPayload } from '@/lib/prepOptions';

interface IncomingOrderExtra {
  extraId?: string;
  id?: string;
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

function extractProblemCode(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const props =
    obj.properties && typeof obj.properties === 'object' && !Array.isArray(obj.properties)
      ? (obj.properties as Record<string, unknown>)
      : undefined;
  const code = obj.code || obj.errorCode || props?.code || props?.errorCode;
  return typeof code === 'string' && code.trim() ? code.trim() : undefined;
}

export async function POST(req: NextRequest) {
  const idempotencyKey =
    req.headers.get('idempotency-key') ||
    req.headers.get('Idempotency-Key') ||
    req.headers.get('x-idempotency-key') ||
    `idem_${Date.now()}`;

  const authHeader = req.headers.get('authorization') || '';

  try {
    const body = await req.json();
    const { phone, name, items, location, note, quoteId: providedQuoteId } = body;

    if (!phone || !items || !Array.isArray(items) || items.length === 0 || !location) {
      return NextResponse.json(
        { title: 'Invalid Order Request', detail: 'Phone, items array, and delivery location are required.' },
        { status: 400 }
      );
    }

    // ── Step 1: get a fresh quoteId from backend if not already provided ──
    let quoteId = providedQuoteId;
    if (!quoteId) {
      const lines = (items as IncomingOrderLine[]).map((item) => ({
        presetId: item.presetId,
        qty: item.qty,
        modifiers: (item.extras || [])
          .map((e) => ({ modifierId: e.extraId || e.id || '', qty: 1 }))
          .filter((m) => Boolean(m.modifierId)),
        options: toQuoteOptionPayload(item.options),
      }));

      const quoteRes = await backendFetch('/orders/quote', {
        method: 'POST',
        body: JSON.stringify({
          lines,
          latitude: location.lat,
          longitude: location.lng,
        }),
      });

      const quoteData = await quoteRes.json().catch(() => ({}));
      if (!quoteRes.ok) {
        const code = extractProblemCode(quoteData);
        return NextResponse.json(
          {
            title: quoteData?.title || 'Quote Failed',
            detail: quoteData?.detail || quoteData?.message || 'Could not get delivery quote',
            ...(code ? { code } : {}),
          },
          { status: quoteRes.status }
        );
      }
      quoteId = quoteData.quoteId;
    }

    // ── Step 2: create the order ──────────────────────────────────────────
    const orderBody = {
      quoteId,
      name: name || `Customer ${String(phone).slice(-4)}`,
      phone,
      location: location.address || `${location.lat},${location.lng}`,
      landmark: location.landmark || '',
      note: note || '',
    };

    const extraHeaders: Record<string, string> = { 'Idempotency-Key': idempotencyKey };
    if (authHeader) extraHeaders['Authorization'] = authHeader;

    const orderRes = await backendFetch('/orders', {
      method: 'POST',
      body: JSON.stringify(orderBody),
    }, extraHeaders);

    const orderData = await orderRes.json().catch(() => ({}));

    if (!orderRes.ok) {
      const code = extractProblemCode(orderData);
      return NextResponse.json(
        {
          title: orderData?.title || 'Order Creation Failed',
          detail: orderData?.detail || orderData?.message || 'Unable to process order creation',
          ...(code ? { code } : {}),
        },
        { status: orderRes.status }
      );
    }

    const order = adaptOrder(orderData);
    return NextResponse.json(
      { success: true, message: 'Order created successfully. Please proceed to payment.', order },
      { status: 201 }
    );
  } catch (err: unknown) {
    console.error('[orders POST] error:', err);
    const detail = err instanceof Error && err.message ? err.message : 'Unable to process order creation';
    return NextResponse.json(
      { title: 'Order Creation Failed', detail },
      { status: 502 }
    );
  }
}
