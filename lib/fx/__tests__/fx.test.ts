import { describe, expect, it, vi } from 'vitest';
import {
  convertAmount,
  getRate,
  type CachedExchangeRate,
  type FxCacheStore,
} from '@/lib/fx';

function createMemoryCache(initial: CachedExchangeRate[] = []): FxCacheStore {
  const map = new Map<string, CachedExchangeRate>();
  for (const row of initial) {
    map.set(`${row.base}:${row.quote}:${row.requested_date}`, row);
  }
  return {
    async get(base, quote, requestedDate) {
      return map.get(`${base}:${quote}:${requestedDate}`) ?? null;
    },
    async set(entry) {
      map.set(`${entry.base}:${entry.quote}:${entry.requested_date}`, entry);
    },
  };
}

describe('convertAmount', () => {
  it('performs exact decimal-safe math and rounds to 2 decimals or 0 for JPY', () => {
    expect(convertAmount(19.99, 1.08, 'USD')).toBe(21.59);
    expect(convertAmount(0.1, 3, 'INR')).toBe(0.3);
    expect(convertAmount(100, 154.78, 'JPY')).toBe(15478);
    expect(convertAmount(10.5, 1.235, 'JPY')).toBe(13);
  });
});

describe('getRate', () => {
  const REF_NOW = new Date('2026-12-12T10:00:00Z');

  it('returns rate 1 with identity source and no API call for identical currencies', async () => {
    const fetchMock = vi.fn();
    const res = await getRate({
      from: 'INR',
      to: 'INR',
      date: '2026-12-10',
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: REF_NOW,
    });

    expect(res).toEqual({
      ok: true,
      rate: 1,
      rateDate: '2026-12-10',
      source: 'identity',
      cached: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses cache hit without calling fetch and populates cache on miss', async () => {
    const cache = createMemoryCache();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          date: '2026-12-10',
          base: 'USD',
          quote: 'INR',
          rate: 92.5,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const miss = await getRate({
      from: 'USD',
      to: 'INR',
      date: '2026-12-10',
      cache,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: REF_NOW,
    });

    expect(miss).toEqual({
      ok: true,
      rate: 92.5,
      rateDate: '2026-12-10',
      source: 'frankfurter',
      cached: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const hit = await getRate({
      from: 'USD',
      to: 'INR',
      date: '2026-12-10',
      cache,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: REF_NOW,
    });

    expect(hit).toEqual({
      ok: true,
      rate: 92.5,
      rateDate: '2026-12-10',
      source: 'frankfurter',
      cached: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stores the actual published rate_date on weekend fallback', async () => {
    const cache = createMemoryCache();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          date: '2026-12-04',
          base: 'EUR',
          quote: 'USD',
          rate: 1.0842,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const res = await getRate({
      from: 'EUR',
      to: 'USD',
      date: '2026-12-06',
      cache,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: REF_NOW,
    });

    expect(res).toEqual({
      ok: true,
      rate: 1.0842,
      rateDate: '2026-12-04',
      source: 'frankfurter',
      cached: false,
    });

    const stored = await cache.get('EUR', 'USD', '2026-12-06');
    expect(stored?.rate_date).toBe('2026-12-04');
  });

  it('rejects unsupported currency codes and Frankfurter 422 errors', async () => {
    const fetchMock = vi.fn();
    const localInvalid = await getRate({
      from: 'XYZ',
      to: 'INR',
      date: '2026-12-10',
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: REF_NOW,
    });
    expect(localInvalid.ok).toBe(false);
    if (!localInvalid.ok) {
      expect(localInvalid.code).toBe('UNSUPPORTED_CURRENCY');
    }
    expect(fetchMock).not.toHaveBeenCalled();

    const fetch422 = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ status: 422, message: 'invalid currency: SSP' }),
        { status: 422, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const apiInvalid = await getRate({
      from: 'SSP',
      to: 'INR',
      date: '2026-12-10',
      fetchImpl: fetch422 as unknown as typeof fetch,
      now: REF_NOW,
    });
    expect(apiInvalid.ok).toBe(false);
    if (!apiInvalid.ok) {
      expect(apiInvalid.code).toBe('UNSUPPORTED_CURRENCY');
    }
  });

  it('returns readable API_ERROR when upstream fails', async () => {
    const fetchFail = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const res = await getRate({
      from: 'USD',
      to: 'INR',
      date: '2026-12-10',
      fetchImpl: fetchFail as unknown as typeof fetch,
      now: REF_NOW,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('API_ERROR');
      expect(res.message.length).toBeGreaterThan(0);
    }
  });

  it('rejects future dates without calling fetch', async () => {
    const fetchMock = vi.fn();
    const res = await getRate({
      from: 'USD',
      to: 'INR',
      date: '2026-12-15',
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: REF_NOW,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('FUTURE_DATE');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
