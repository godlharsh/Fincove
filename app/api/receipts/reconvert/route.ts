import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { currencySchema } from '@/lib/validation';
import { computeReceiptConversion, type GetRateResult } from '@/lib/fx';
import type { Receipt } from '@/types/database';

const reconvertRequestSchema = z.object({
  target_currency: currencySchema.optional(),
  receipt_ids: z.array(z.string().uuid()).max(500).optional(),
});

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = reconvertRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid reconversion payload.' },
      { status: 400 }
    );
  }

  let targetCurrency = parsed.data.target_currency;
  if (!targetCurrency) {
    const { data: settings } = await supabase
      .from('user_settings')
      .select('default_currency')
      .eq('user_id', user.id)
      .maybeSingle<{ default_currency: string }>();
    targetCurrency = settings?.default_currency || 'INR';
  }
  const normalizedTarget = targetCurrency.trim().toUpperCase();

  let query = supabase
    .from('receipts')
    .select('id, file_name, merchant, total_amount, original_currency, receipt_date')
    .eq('user_id', user.id);

  if (parsed.data.receipt_ids && parsed.data.receipt_ids.length > 0) {
    query = query.in('id', parsed.data.receipt_ids);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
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

  if (skipped.length > 0) {
    await supabase
      .from('receipts')
      .update({
        converted_amount: null,
        target_currency: normalizedTarget,
        exchange_rate: null,
        rate_date: null,
        conversion_error: null,
      })
      .eq('user_id', user.id)
      .in(
        'id',
        skipped.map((r) => r.id)
      );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const writeLine = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
      };

      const total = eligible.length;
      let completed = 0;
      let convertedCount = 0;
      const failures: Array<{
        id: string;
        file_name: string;
        merchant: string | null;
        reason: string;
      }> = [];

      writeLine({
        type: 'start',
        total,
        skippedCount: skipped.length,
        targetCurrency: normalizedTarget,
      });

      const dedupeMap = new Map<string, Promise<GetRateResult>>();
      const CONCURRENCY = 4;
      let cursor = 0;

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
              target_currency: normalizedTarget,
            },
            dedupeMap
          );

          const { error: updateErr } = await supabase
            .from('receipts')
            .update(conversion)
            .eq('id', row.id)
            .eq('user_id', user.id);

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

          completed += 1;
          writeLine({
            type: 'progress',
            completed,
            total,
            convertedCount,
            failedCount: failures.length,
          });
        }
      };

      await Promise.all(
        Array.from(
          { length: Math.min(CONCURRENCY, eligible.length) },
          () => worker()
        )
      );

      revalidatePath('/');
      revalidatePath('/receipts');
      revalidatePath('/review');
      revalidatePath('/splits');
      revalidatePath('/reports');

      writeLine({
        type: 'done',
        summary: {
          totalEligible: total,
          convertedCount,
          failedCount: failures.length,
          skippedCount: skipped.length,
          targetCurrency: normalizedTarget,
          failures,
        },
      });

      controller.close();
    },
  });

  return new NextResponse(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
