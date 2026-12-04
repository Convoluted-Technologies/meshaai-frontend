import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import {
  ADMIN_REFRESH_COOKIE,
  clearAdminAuthCookies,
} from '@/lib/admin-cookies';

/**
 * POST /api/auth/admin/logout
 * Best-effort revokes the current refresh session on the backend via
 * `POST /api/v1/admin/auth/logout` (idempotent) and always expires both
 * `admin_token` and `admin_refresh_token` `httpOnly` cookies.
 */
export async function POST(req: NextRequest) {
  const refreshToken = req.cookies.get(ADMIN_REFRESH_COOKIE)?.value?.trim();

  if (refreshToken) {
    try {
      await backendFetch('/admin/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      // Best-effort revocation: always expire local cookies even if backend is unreachable
    }
  }

  const response = NextResponse.json({ success: true });
  clearAdminAuthCookies(response);
  return response;
}
