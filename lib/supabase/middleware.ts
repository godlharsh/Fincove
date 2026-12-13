import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { isSupabaseConfigured, getSupabaseEnv } from './env';
import { logPerfMs, withPerfLog } from '@/lib/perf';

const AUTH_ROUTES = new Set(['/login', '/signup']);

export function isPublicHealthPath(pathname: string): boolean {
  return pathname === '/api/health' || pathname === '/api/health/';
}

export async function updateSession(request: NextRequest) {
  const totalStart = performance.now();
  let supabaseResponse = NextResponse.next({
    request,
  });

  const pathname = request.nextUrl.pathname;
  const isAuthRoute = AUTH_ROUTES.has(pathname);

  if (!isSupabaseConfigured()) {
    // Allow /login and /signup to render a helpful configuration message if env vars are not set yet.
    if (!isAuthRoute && !isPublicHealthPath(pathname)) {
      const url = request.nextUrl.clone();
      url.pathname = '/login';
      url.searchParams.set('error', 'config');
      return NextResponse.redirect(url);
    }
    return supabaseResponse;
  }

  const { url, anonKey } = getSupabaseEnv();

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  // Do not run logic between createServerClient and auth.getClaims() to keep token refresh reliable
  // while verifying session JWT claims without a remote auth.getUser() round-trip on every request.
  const { data } = await withPerfLog(`proxy.getClaims(${pathname})`, () =>
    supabase.auth.getClaims()
  );
  const hasAuthenticatedClaims = Boolean(data?.claims?.sub);

  if (
    !hasAuthenticatedClaims &&
    !isAuthRoute &&
    !pathname.startsWith('/auth/') &&
    !isPublicHealthPath(pathname)
  ) {
    logPerfMs(`proxy.total(${pathname})`, totalStart);
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = '/login';
    if (pathname !== '/') {
      redirectUrl.searchParams.set('next', pathname);
    }
    return NextResponse.redirect(redirectUrl);
  }

  if (hasAuthenticatedClaims && isAuthRoute) {
    logPerfMs(`proxy.total(${pathname})`, totalStart);
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = '/';
    redirectUrl.search = '';
    return NextResponse.redirect(redirectUrl);
  }

  logPerfMs(`proxy.total(${pathname})`, totalStart);
  return supabaseResponse;
}
