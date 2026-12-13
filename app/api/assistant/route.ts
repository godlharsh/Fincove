import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { loadUserSplitsWorkspace } from '@/lib/splits';
import {
  RECEIPT_LIST_COLUMNS,
  normalizeReceiptListRows,
} from '@/lib/supabase/receipts-loader';
import {
  AssistantError,
  checkAssistantRateLimit,
  runAssistantTurn,
} from '@/lib/assistant';
import type { Receipt } from '@/types/database';

export const maxDuration = 120;

const assistantRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Enter a question about your expenses.')
    .max(1000, 'Question must be 1000 characters or fewer.'),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().max(4000),
      })
    )
    .max(10)
    .optional()
    .default([]),
});

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rateCheck = checkAssistantRateLimit(user.id);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `Rate limit reached (max 15 questions per minute). Try again in ${rateCheck.retryAfterSeconds}s.`,
        },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = assistantRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message || 'Invalid assistant request.',
        },
        { status: 400 }
      );
    }

    const [settingsRes, receiptsRes, policiesRes] = await Promise.all([
      supabase
        .from('user_settings')
        .select('default_currency')
        .eq('user_id', user.id)
        .maybeSingle(),
      supabase
        .from('receipts')
        .select(RECEIPT_LIST_COLUMNS)
        .eq('user_id', user.id)
        .order('receipt_date', { ascending: false, nullsFirst: false }),
      loadUserPolicies(supabase, user.id),
    ]);

    if (receiptsRes.error || policiesRes.error) {
      return NextResponse.json(
        {
          error:
            receiptsRes.error?.message ||
            policiesRes.error ||
            'Failed to load your receipt data.',
        },
        { status: 500 }
      );
    }

    const targetCurrency = (
      settingsRes.data?.default_currency || 'INR'
    )
      .trim()
      .toUpperCase();
    const receipts = normalizeReceiptListRows(
      receiptsRes.data as Array<Omit<Receipt, 'raw_extraction'>> | null
    );
    const [evaluation, splitsRes] = await Promise.all([
      evaluateUserPolicies(supabase, receipts, policiesRes.policies),
      loadUserSplitsWorkspace(supabase, user.id, targetCurrency, {
        preloadedReceipts: receipts,
      }),
    ]);

    const result = await runAssistantTurn({
      message: parsed.data.message,
      history: parsed.data.history,
      context: {
        receipts,
        policies: policiesRes.policies,
        evaluation,
        splitComputation: splitsRes.data?.computation ?? null,
        targetCurrency,
      },
    });

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof AssistantError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.httpStatus }
      );
    }
    return NextResponse.json(
      { error: 'Unable to answer right now. Please try again.' },
      { status: 500 }
    );
  }
}
