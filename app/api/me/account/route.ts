import { NextRequest, NextResponse } from 'next/server';
import { backendFetch } from '@/lib/backend';

/**
 * POST /api/me/account
 * Attaches email + password credentials to the customer verified by phone OTP.
 * Proxies to POST /api/v1/me/account. Body: { email, password, name }
 */
export async function POST(req: NextRequest) {
  const auth = req.headers.get('authorization') || '';
  if (!auth) {
    return NextResponse.json({ title: 'Unauthorized', detail: 'Authentication required.' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { email, password, name } = body;

    if (!email || !password) {
      return NextResponse.json(
        { title: 'Missing Fields', detail: 'Email and password are required to create your account.' },
        { status: 400 }
      );
    }

    const res = await backendFetch(
      '/me/account',
      {
        method: 'POST',
        body: JSON.stringify({ email, password, name }),
      },
      { Authorization: auth }
    );

    const data = await res.json();
    if (!res.ok) {
      return NextResponse.json(
        {
          title: 'Registration Failed',
          detail: data?.message || data?.detail || 'Could not create your account. Please try again.',
          code: data?.code || data?.errorCode,
        },
        { status: res.status }
      );
    }

    return NextResponse.json(data, { status: res.status });
  } catch (err: any) {
    return NextResponse.json(
      { title: 'Registration Error', detail: err.message || 'An unexpected error occurred during registration.' },
      { status: 502 }
    );
  }
}
