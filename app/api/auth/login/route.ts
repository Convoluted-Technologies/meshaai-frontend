import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';
import { createProblemResponse, type ProxyProblemPayload } from '@/lib/admin-proxy';
import {
  mapAdminSessionUser,
  parseJsonSafe,
  setAdminAuthCookies,
  type BackendAdminAuthResponse,
} from '@/lib/admin-cookies';

interface LoginRequestBody {
  email?: string;
  username?: string;
  password?: string;
}

/**
 * POST /api/auth/login
 * Authenticates an Admin or Kitchen OPS user against `POST /api/v1/admin/auth/login`,
 * stores `accessToken` and `refreshToken` exclusively in `httpOnly` cookies,
 * and returns only non-sensitive user metadata to the browser.
 */
export async function POST(req: NextRequest) {
  try {
    let body: LoginRequestBody;
    try {
      body = (await req.json()) as LoginRequestBody;
    } catch {
      return createProblemResponse(
        { code: 'INVALID_REQUEST_BODY' },
        400,
        'Invalid Request Body',
        'Request body must be valid JSON.',
        '/api/auth/login'
      );
    }

    // Accept either { email, password } or legacy { username, password }
    const loginId = (body.email || body.username || '').trim();
    const password = body.password || '';

    if (!loginId || !password) {
      return createProblemResponse(
        { code: 'MISSING_CREDENTIALS' },
        400,
        'Missing Credentials',
        'Email and password are required for admin login.',
        '/api/auth/login'
      );
    }

    const res = await backendFetch('/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: loginId, password }),
    });

    const raw = await parseJsonSafe(res);
    if (!res.ok) {
      return createProblemResponse(
        raw as ProxyProblemPayload,
        res.status,
        'Authentication Failed',
        'Invalid admin credentials.',
        '/api/auth/login'
      );
    }

    const auth = raw as BackendAdminAuthResponse;
    const accessToken = (auth.accessToken || auth.token || '').trim();
    if (!accessToken) {
      return createProblemResponse(
        undefined,
        502,
        'Login Error',
        'Authentication service did not return a valid session token.',
        '/api/auth/login'
      );
    }

    const user = mapAdminSessionUser(auth, loginId);

    // Deliberately omit raw JWTs from the response body; tokens live in httpOnly cookies
    const response = NextResponse.json({
      success: true,
      user,
    });

    setAdminAuthCookies(response, auth);
    return response;
  } catch (err: unknown) {
    const detail =
      err instanceof Error && err.message
        ? err.message
        : 'Error authenticating admin.';
    return createProblemResponse(
      undefined,
      502,
      'Login Error',
      detail,
      '/api/auth/login'
    );
  }
}
