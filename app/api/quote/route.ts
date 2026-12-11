import { NextRequest, NextResponse } from 'next/server';
import { backendFetch, adaptQuote } from '@/lib/backend';
import { toQuoteOptionPayload } from '@/lib/prepOptions';
import type { QuoteRequest } from '@/lib/types';

interface IncomingExtraShape {
  extraId?: string;
  id?: string;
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
  try {
    const body = (await req.json()) as QuoteRequest;

    if (!body.items || !Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json(
        { title: 'Invalid Request Body', detail: 'Quote request must include at least one item.' },
        { status: 400 }
      );
    }

    const lat = body.location?.lat;
    const lng = body.location?.lng;

    if (lat === undefined || lng === undefined) {
      return NextResponse.json(
        { title: 'Missing Location', detail: 'Latitude and longitude are required.' },
        { status: 400 }
      );
    }

    // Map frontend extras & preparation options → backend quote lines
    const lines = body.items.map((item) => ({
      presetId: item.presetId,
      qty: item.qty,
      modifiers: (item.extras || [])
        .map((e: IncomingExtraShape) => ({
          modifierId: e.extraId || e.id || '',
          qty: 1,
        }))
        .filter((m) => Boolean(m.modifierId)),
      options: toQuoteOptionPayload(item.options),
    }));

    const backendBody = { lines, latitude: lat, longitude: lng };
    const currency = body.currency;
    const path = currency ? `/orders/quote?currency=${encodeURIComponent(currency)}` : '/orders/quote';

    // Forward geo-IP headers if present
    const extraHeaders: Record<string, string> = {};
    const cfCountry = req.headers.get('CF-IPCountry');
    const xCountry = req.headers.get('X-Country-Code');
    if (cfCountry) extraHeaders['CF-IPCountry'] = cfCountry;
    if (xCountry) extraHeaders['X-Country-Code'] = xCountry;

    const res = await backendFetch(path, {
      method: 'POST',
      body: JSON.stringify(backendBody),
    }, extraHeaders);

    const raw = await res.json().catch(() => ({}));

    if (!res.ok) {
      const code = extractProblemCode(raw);
      return NextResponse.json(
        {
          title: raw?.title || 'Quote Failed',
          detail: raw?.detail || raw?.message || raw?.title || 'Failed to calculate quote',
          ...(code ? { code } : {}),
        },
        { status: res.status }
      );
    }

    const quote = adaptQuote(raw);
    return NextResponse.json({ success: true, quote, quoteId: raw.quoteId });
  } catch (err: unknown) {
    console.error('[quote] error:', err);
    const detail = err instanceof Error && err.message ? err.message : 'Failed to calculate quote';
    return NextResponse.json(
      { title: 'Quote Calculation Failed', detail },
      { status: 502 }
    );
  }
}
