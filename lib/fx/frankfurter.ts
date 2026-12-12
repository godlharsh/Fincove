import { z } from 'zod';
import { isValidIso4217Currency } from '@/lib/validation';

const FRANKFURTER_BASE_URL = 'https://api.frankfurter.dev/v2';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RETRIES = 2;

const frankfurterRateSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  base: z.string().min(3),
  quote: z.string().min(3),
  rate: z.number().finite().positive(),
});

export interface CachedExchangeRate {
  base: string;
  quote: string;
  requested_date: string;
  rate_date: string;
  rate: number;
  source: string;
}

export interface FxCacheStore {
  get(
    base: string,
    quote: string,
    requestedDate: string
  ): Promise<CachedExchangeRate | null>;
  set(entry: CachedExchangeRate): Promise<void>;
}

export type FxErrorCode =
  | 'UNSUPPORTED_CURRENCY'
  | 'INVALID_DATE'
  | 'FUTURE_DATE'
  | 'API_ERROR'
  | 'TIMEOUT'
  | 'MALFORMED_RESPONSE';

export type GetRateResult =
  | {
      ok: true;
      rate: number;
      rateDate: string;
      source: string;
      cached: boolean;
    }
  | {
      ok: false;
      code: FxErrorCode;
      message: string;
    };

export interface GetRateOptions {
  from: string;
  to: string;
  date: string;
  cache?: FxCacheStore;
  fetchImpl?: typeof fetch;
  now?: Date;
}

function parseStrictIsoDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function getRate({
  from,
  to,
  date,
  cache,
  fetchImpl = fetch,
  now = new Date(),
}: GetRateOptions): Promise<GetRateResult> {
  const base = from.trim().toUpperCase();
  const quote = to.trim().toUpperCase();
  const requestedDate = date.trim();

  if (!isValidIso4217Currency(base)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_CURRENCY',
      message: `Currency "${from}" is not a supported ISO 4217 currency.`,
    };
  }

  if (!isValidIso4217Currency(quote)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_CURRENCY',
      message: `Currency "${to}" is not a supported ISO 4217 currency.`,
    };
  }

  const parsedDate = parseStrictIsoDate(requestedDate);
  if (!parsedDate) {
    return {
      ok: false,
      code: 'INVALID_DATE',
      message: `Receipt date "${date}" is not a valid YYYY-MM-DD date.`,
    };
  }

  const todayUtcMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate()
  );
  if (parsedDate.getTime() > todayUtcMs) {
    return {
      ok: false,
      code: 'FUTURE_DATE',
      message: `Cannot fetch exchange rate for future date ${requestedDate}.`,
    };
  }

  // Same currency requires no external API call or cache entry
  if (base === quote) {
    return {
      ok: true,
      rate: 1,
      rateDate: requestedDate,
      source: 'identity',
      cached: false,
    };
  }

  if (cache) {
    try {
      const hit = await cache.get(base, quote, requestedDate);
      if (hit && Number.isFinite(Number(hit.rate)) && Number(hit.rate) > 0) {
        return {
          ok: true,
          rate: Number(hit.rate),
          rateDate: hit.rate_date,
          source: hit.source || 'frankfurter',
          cached: true,
        };
      }
    } catch {
      // Cache read failures are non-fatal; fall back to live API
    }
  }

  const endpoint = `${FRANKFURTER_BASE_URL}/rate/${encodeURIComponent(base)}/${encodeURIComponent(quote)}?date=${encodeURIComponent(requestedDate)}`;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetchImpl(endpoint, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
        cache: 'no-store',
      });
      clearTimeout(timeoutId);

      if (response.status === 422 || response.status === 404 || response.status === 400) {
        const errPayload = (await response.json().catch(() => null)) as {
          message?: string;
        } | null;
        return {
          ok: false,
          code: 'UNSUPPORTED_CURRENCY',
          message:
            errPayload?.message ||
            `Exchange rate for ${base} -> ${quote} on ${requestedDate} is not supported by Frankfurter.`,
        };
      }

      if (response.status === 429 || response.status >= 500) {
        if (attempt < MAX_RETRIES) {
          await sleep(800 * (attempt + 1));
          continue;
        }
        return {
          ok: false,
          code: 'API_ERROR',
          message: `Frankfurter FX service returned HTTP ${response.status}. Please retry.`,
        };
      }

      if (!response.ok) {
        return {
          ok: false,
          code: 'API_ERROR',
          message: `Frankfurter FX request failed (HTTP ${response.status}).`,
        };
      }

      const rawJson = await response.json().catch(() => null);
      const validated = frankfurterRateSchema.safeParse(rawJson);
      if (!validated.success) {
        return {
          ok: false,
          code: 'MALFORMED_RESPONSE',
          message: 'Frankfurter FX service returned an unexpected response format.',
        };
      }

      const entry: CachedExchangeRate = {
        base,
        quote,
        requested_date: requestedDate,
        rate_date: validated.data.date,
        rate: validated.data.rate,
        source: 'frankfurter',
      };

      if (cache) {
        try {
          await cache.set(entry);
        } catch {
          // Non-fatal if cache insert races or fails
        }
      }

      return {
        ok: true,
        rate: entry.rate,
        rateDate: entry.rate_date,
        source: entry.source,
        cached: false,
      };
    } catch (err) {
      clearTimeout(timeoutId);
      const isAbort =
        err instanceof Error &&
        (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));

      if (attempt < MAX_RETRIES) {
        await sleep(800 * (attempt + 1));
        continue;
      }

      if (isAbort) {
        return {
          ok: false,
          code: 'TIMEOUT',
          message: 'Frankfurter FX request timed out. Please retry.',
        };
      }

      return {
        ok: false,
        code: 'API_ERROR',
        message: 'Unable to reach Frankfurter FX service. Check network connection and retry.',
      };
    }
  }

  return {
    ok: false,
    code: 'API_ERROR',
    message: 'Unable to fetch exchange rate from Frankfurter.',
  };
}
