import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExchangeRateRow, Receipt } from '@/types/database';
import { convertAmount } from './convert';
import {
  getRate,
  type CachedExchangeRate,
  type FxCacheStore,
  type GetRateResult,
} from './frankfurter';

export function createSupabaseFxCache(supabase: SupabaseClient): FxCacheStore {
  return {
    async get(base, quote, requestedDate) {
      const { data, error } = await supabase
        .from('exchange_rates')
        .select('base, quote, requested_date, rate_date, rate, source')
        .eq('base', base)
        .eq('quote', quote)
        .eq('requested_date', requestedDate)
        .maybeSingle<ExchangeRateRow>();

      if (error || !data) return null;
      return {
        base: data.base,
        quote: data.quote,
        requested_date: data.requested_date,
        rate_date: data.rate_date,
        rate: Number(data.rate),
        source: data.source,
      };
    },

    async set(entry: CachedExchangeRate) {
      const { error } = await supabase.from('exchange_rates').insert({
        base: entry.base,
        quote: entry.quote,
        requested_date: entry.requested_date,
        rate_date: entry.rate_date,
        rate: entry.rate,
        source: entry.source,
      });

      // Ignore unique violations from concurrent requests (23505)
      if (error && error.code !== '23505') {
        throw new Error(error.message);
      }
    },
  };
}

export interface ConversionFields {
  converted_amount: number | null;
  target_currency: string | null;
  exchange_rate: number | null;
  rate_date: string | null;
  conversion_error: string | null;
}

export async function computeReceiptConversion(
  supabase: SupabaseClient,
  params: {
    total_amount: number | null;
    original_currency: string | null;
    receipt_date: string | null;
    target_currency: string;
  },
  inFlightRateDedupe?: Map<string, Promise<GetRateResult>>
): Promise<ConversionFields> {
  const targetCurrency = params.target_currency.trim().toUpperCase();

  if (
    params.total_amount === null ||
    params.total_amount === undefined ||
    !Number.isFinite(Number(params.total_amount)) ||
    !params.original_currency ||
    !params.receipt_date
  ) {
    return {
      converted_amount: null,
      target_currency: targetCurrency,
      exchange_rate: null,
      rate_date: null,
      conversion_error: null,
    };
  }

  const fromCurrency = params.original_currency.trim().toUpperCase();
  const dateStr = params.receipt_date.trim();
  const dedupeKey = `${fromCurrency}:${targetCurrency}:${dateStr}`;

  const cache = createSupabaseFxCache(supabase);

  let ratePromise = inFlightRateDedupe?.get(dedupeKey);
  if (!ratePromise) {
    ratePromise = getRate({
      from: fromCurrency,
      to: targetCurrency,
      date: dateStr,
      cache,
    });
    inFlightRateDedupe?.set(dedupeKey, ratePromise);
  }

  const rateResult = await ratePromise;

  if (!rateResult.ok) {
    return {
      converted_amount: null,
      target_currency: targetCurrency,
      exchange_rate: null,
      rate_date: null,
      conversion_error: rateResult.message,
    };
  }

  const converted = convertAmount(
    Number(params.total_amount),
    rateResult.rate,
    targetCurrency
  );

  return {
    converted_amount: converted,
    target_currency: targetCurrency,
    exchange_rate: rateResult.rate,
    rate_date: rateResult.rateDate,
    conversion_error: null,
  };
}

export interface BatchReconvertSummary {
  totalEligible: number;
  convertedCount: number;
  failedCount: number;
  skippedCount: number;
  failures: Array<{
    id: string;
    file_name: string;
    merchant: string | null;
    reason: string;
  }>;
}

export async function reconvertReceiptsForUser(
  supabase: SupabaseClient,
  userId: string,
  targetCurrency: string,
  onlyReceiptIds?: string[]
): Promise<BatchReconvertSummary> {
  let query = supabase
    .from('receipts')
    .select('id, file_name, merchant, total_amount, original_currency, receipt_date')
    .eq('user_id', userId);

  if (onlyReceiptIds && onlyReceiptIds.length > 0) {
    query = query.in('id', onlyReceiptIds);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(error.message);
  }

  const rows = (data ?? []) as Array<
    Pick<
      Receipt,
      'id' | 'file_name' | 'merchant' | 'total_amount' | 'original_currency' | 'receipt_date'
    >
  >;

  const eligible = rows.filter(
    (r) =>
      r.total_amount !== null &&
      r.original_currency !== null &&
      r.receipt_date !== null
  );
  const skipped = rows.filter(
    (r) =>
      r.total_amount === null ||
      r.original_currency === null ||
      r.receipt_date === null
  );

  // Clear stale converted amounts on rows missing required conversion inputs
  if (skipped.length > 0) {
    await supabase
      .from('receipts')
      .update({
        converted_amount: null,
        target_currency: targetCurrency.trim().toUpperCase(),
        exchange_rate: null,
        rate_date: null,
        conversion_error: null,
      })
      .eq('user_id', userId)
      .in(
        'id',
        skipped.map((r) => r.id)
      );
  }

  const dedupeMap = new Map<string, Promise<GetRateResult>>();
  const CONCURRENCY = 4;
  let cursor = 0;
  let convertedCount = 0;
  const failures: BatchReconvertSummary['failures'] = [];

  const worker = async () => {
    while (cursor < eligible.length) {
      const idx = cursor;
      cursor += 1;
      const row = eligible[idx];

      const conversion = await computeReceiptConversion(
        supabase,
        {
          total_amount: row.total_amount,
          original_currency: row.original_currency,
          receipt_date: row.receipt_date,
          target_currency: targetCurrency,
        },
        dedupeMap
      );

      const { error: updateErr } = await supabase
        .from('receipts')
        .update(conversion)
        .eq('id', row.id)
        .eq('user_id', userId);

      if (updateErr) {
        failures.push({
          id: row.id,
          file_name: row.file_name,
          merchant: row.merchant,
          reason: updateErr.message,
        });
      } else if (conversion.conversion_error) {
        failures.push({
          id: row.id,
          file_name: row.file_name,
          merchant: row.merchant,
          reason: conversion.conversion_error,
        });
      } else {
        convertedCount += 1;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, eligible.length) }, () => worker())
  );

  return {
    totalEligible: eligible.length,
    convertedCount,
    failedCount: failures.length,
    skippedCount: skipped.length,
    failures,
  };
}
