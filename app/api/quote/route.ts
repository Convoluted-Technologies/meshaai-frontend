import { NextRequest, NextResponse } from 'next/server';
import { backendFetch, adaptQuote } from '@/lib/backend';
import { createProblemResponse, type ProxyProblemPayload } from '@/lib/admin-proxy';
import { toQuoteOptionPayload } from '@/lib/prepOptions';
import type { QuoteRequest } from '@/lib/types';

interface IncomingExtraShape {
  extraId?: string;
  id?: string;
  quantity?: number;
}

function resolveModifierQty(rawQty?: number): number {
  if (typeof rawQty === 'number' && Number.isFinite(rawQty) && rawQty >= 1) {
    return Math.floor(rawQty);
  }
  return 1;
}

export async function POST(req: NextRequest) {
  const instance = req.nextUrl.pathname;

  try {
    let body: QuoteRequest;
    try {
      body = (await req.json()) as QuoteRequest;
    } catch {
      return createProblemResponse(
        { code: 'INVALID_REQUEST' },
        400,
        'Invalid Request Body',
        'Quote request must be valid JSON.',
        instance
      );
    }

    if (!body.items || !Array.isArray(body.items) || body.items.length === 0) {
      return createProblemResponse(
        undefined,
        400,
        'Invalid Request Body',
        'Quote request must include at least one item.',
        instance
      );
    }

    const lat = body.location?.lat;
    const lng = body.location?.lng;

    if (lat === undefined || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return createProblemResponse(
        undefined,
        400,
        'Missing Location',
        'Latitude and longitude are required.',
        instance
      );
    }

    // Map frontend extras & preparation options → backend OrderQuoteRequest lines
    const lines = body.items.map((item) => ({
      presetId: item.presetId,
      qty: Math.max(1, Math.floor(Number(item.qty) || 1)),
      modifiers: (item.extras || [])
        .map((e: IncomingExtraShape) => ({
          modifierId: e.extraId || e.id || '',
          qty: resolveModifierQty(e.quantity),
        }))
        .filter((m) => Boolean(m.modifierId)),
      options: toQuoteOptionPayload(item.options),
    }));

    const currency =
      typeof body.currency === 'string' && body.currency.trim()
        ? body.currency.trim().toUpperCase()
        : undefined;

    const backendBody = {
      lines,
      latitude: lat,
      longitude: lng,
      ...(currency ? { currency } : {}),
    };

    // Forward geo-IP headers if present
    const extraHeaders: Record<string, string> = {};
    const cfCountry = req.headers.get('CF-IPCountry');
    const xCountry = req.headers.get('X-Country-Code');
    if (cfCountry) extraHeaders['CF-IPCountry'] = cfCountry;
    if (xCountry) extraHeaders['X-Country-Code'] = xCountry;

    const res = await backendFetch(
      '/orders/quote',
      {
        method: 'POST',
        body: JSON.stringify(backendBody),
      },
      extraHeaders
    );

    const rawText = await res.text().catch(() => '');
    let raw: Record<string, unknown> = {};
    if (rawText) {
      try {
        const parsed: unknown = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          raw = parsed as Record<string, unknown>;
        }
      } catch {
        raw = { detail: rawText };
      }
    }

    if (!res.ok) {
      return createProblemResponse(
        raw as ProxyProblemPayload,
        res.status,
        'Quote Failed',
        'Failed to calculate delivery quote.',
        instance
      );
    }

    const quote = adaptQuote(raw as unknown as Parameters<typeof adaptQuote>[0]);
    return NextResponse.json({
      success: true,
      quote,
      quoteId: quote.quoteId,
    });
  } catch (err: unknown) {
    console.error('[quote] error:', err);
    const detail = err instanceof Error && err.message ? err.message : 'Failed to calculate quote';
    return createProblemResponse(
      undefined,
      502,
      'Quote Calculation Failed',
      detail,
      instance
    );
  }
}
