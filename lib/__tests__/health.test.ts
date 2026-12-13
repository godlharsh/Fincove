import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockIsSupabaseConfigured = vi.fn<() => boolean>();
const mockGetSupabaseEnv = vi.fn(() => ({
  url: 'https://example.supabase.co',
  anonKey: 'anon-key',
}));
const mockCreateServerClient = vi.fn();
const mockCreateClient = vi.fn();

vi.mock('@/lib/supabase/env', () => ({
  isSupabaseConfigured: () => mockIsSupabaseConfigured(),
  getSupabaseEnv: () => mockGetSupabaseEnv(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => mockCreateClient(),
}));

vi.mock('@supabase/ssr', () => ({
  createServerClient: (...args: unknown[]) => mockCreateServerClient(...args),
}));

import { GET } from '@/app/api/health/route';
import { isPublicHealthPath, updateSession } from '@/lib/supabase/middleware';
import { config as proxyConfig } from '@/proxy';

describe('GET /api/health', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSupabaseConfigured.mockReturnValue(true);
  });

  it('returns 200 { status: "ok" } with Cache-Control: no-store when Supabase responds cleanly', async () => {
    const abortSignal = vi.fn().mockResolvedValue({ error: null, count: 0 });
    const select = vi.fn().mockReturnValue({ abortSignal });
    const from = vi.fn().mockReturnValue({ select });
    mockCreateClient.mockResolvedValue({ from });

    const response = await GET();
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(body).toEqual({ status: 'ok' });
    expect(from).toHaveBeenCalledWith('receipts');
    expect(select).toHaveBeenCalledWith('id', { count: 'exact', head: true });
    expect(abortSignal).toHaveBeenCalledTimes(1);
  });

  it('returns 503 { status: "degraded" } without leaking error details when DB fails or throws', async () => {
    const abortSignal = vi.fn().mockResolvedValue({
      error: { message: 'secret connection details' },
    });
    mockCreateClient.mockResolvedValue({
      from: () => ({ select: () => ({ abortSignal }) }),
    });

    const errRes = await GET();
    const errBody = (await errRes.json()) as Record<string, unknown>;
    expect(errRes.status).toBe(503);
    expect(errRes.headers.get('cache-control')).toBe('no-store');
    expect(errBody).toEqual({ status: 'degraded' });

    mockCreateClient.mockRejectedValue(new Error('network timeout'));
    const throwRes = await GET();
    const throwBody = (await throwRes.json()) as Record<string, unknown>;
    expect(throwRes.status).toBe(503);
    expect(throwRes.headers.get('cache-control')).toBe('no-store');
    expect(throwBody).toEqual({ status: 'degraded' });
  });
});

describe('Public health path rule', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSupabaseConfigured.mockReturnValue(true);
    mockCreateServerClient.mockReturnValue({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: null } }),
      },
    });
  });

  it('excludes /api/health in proxy matcher and helper, while keeping /api/receipts protected', async () => {
    const matcherRegex = new RegExp(`^${proxyConfig.matcher[0]}$`);
    expect(matcherRegex.test('/api/health')).toBe(false);
    expect(matcherRegex.test('/api/receipts')).toBe(true);
    expect(matcherRegex.test('/api/health-other')).toBe(true);

    expect(isPublicHealthPath('/api/health')).toBe(true);
    expect(isPublicHealthPath('/api/receipts')).toBe(false);
    expect(isPublicHealthPath('/api/health-other')).toBe(false);

    const healthRes = await updateSession(
      new NextRequest('http://localhost:3000/api/health')
    );
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('location')).toBeNull();

    const receiptsRes = await updateSession(
      new NextRequest('http://localhost:3000/api/receipts')
    );
    expect(receiptsRes.status).toBe(401);
    expect(await receiptsRes.json()).toEqual({ error: 'Unauthorized' });
  });
});
