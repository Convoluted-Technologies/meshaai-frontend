import { NextResponse } from 'next/server';
import { clearRiderAuthCookies } from '@/lib/rider-cookies';

/**
 * POST /api/rider/auth/logout
 * Locally expires both `rider_token` and `rider_refresh_token` (`maxAge: 0`)
 * and returns `{ success: true }`.
 * (The backend does not expose a rider logout endpoint in `/api-docs/public`.)
 */
export async function POST() {
  const response = NextResponse.json({ success: true });
  clearRiderAuthCookies(response);
  return response;
}
