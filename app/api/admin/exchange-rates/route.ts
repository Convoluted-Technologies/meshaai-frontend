import { NextRequest, NextResponse } from 'next/server';
import { proxyAdminRequest } from '@/lib/admin-proxy';

/**
 * Normalizes backend exchange-rate list responses (`ExchangeRate[]`,
 * `{ rates: [...] }`, or `{ content: [...] }`) into a consistent array.
 */
function extractExchangeRatesArray(data: unknown): unknown[] {
  if (Array.isArray(data)) {
    return data;
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.rates)) return obj.rates;
    if (Array.isArray(obj.exchangeRates)) return obj.exchangeRates;
    if (Array.isArray(obj.content)) return obj.content;
  }
  return [];
}

/**
 * GET /api/admin/exchange-rates — proxies to GET /api/v1/admin/exchange-rates.
 * Returns `{ rates }` containing all registered exchange rates against the base currency.
 */
export async function GET(req: NextRequest) {
  const result = await proxyAdminRequest(req, '/admin/exchange-rates', {
    method: 'GET',
  });

  if (!result.ok) {
    return result.response;
  }

  return NextResponse.json(
    { rates: extractExchangeRatesArray(result.data) },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
