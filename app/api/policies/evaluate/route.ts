import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import type { Receipt } from '@/types/database';

const draftReceiptSchema = z.object({
  id: z.string().uuid(),
  status: z.enum([
    'uploaded',
    'processing',
    'needs_review',
    'confirmed',
    'failed',
  ]),
  merchant: z.string().nullable().optional(),
  receipt_date: z.string().nullable().optional(),
  total_amount: z.number().finite().nullable().optional(),
  original_currency: z.string().nullable().optional(),
  converted_amount: z.number().finite().nullable().optional(),
  target_currency: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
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

    const body = await request.json().catch(() => null);
    const parsed = draftReceiptSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid receipt draft for policy check.' },
        { status: 400 }
      );
    }

    const { policies, error } = await loadUserPolicies(supabase, user.id);
    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    const draft: Receipt = {
      id: parsed.data.id,
      user_id: user.id,
      file_path: '',
      file_name: '',
      mime_type: 'image/jpeg',
      file_size: 1,
      file_hash: '',
      status: parsed.data.status,
      merchant: parsed.data.merchant ?? null,
      receipt_date: parsed.data.receipt_date ?? null,
      total_amount: parsed.data.total_amount ?? null,
      original_currency: parsed.data.original_currency ?? null,
      tax_amount: null,
      category: parsed.data.category ?? null,
      field_confidence: null,
      validation_flags: null,
      duplicate_of: null,
      converted_amount: parsed.data.converted_amount ?? null,
      target_currency: parsed.data.target_currency ?? null,
      exchange_rate: null,
      rate_date: null,
      extraction_error: null,
      detected_language: null,
      image_quality: null,
      extracted_at: null,
      raw_extraction: null,
      confirmed_at: null,
      user_edited_fields: null,
      conversion_error: null,
      is_demo: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const evaluation = await evaluateUserPolicies(supabase, [draft], policies);
    const summary = evaluation.byReceiptId[draft.id] ?? {
      receipt_id: draft.id,
      violations: [],
      unevaluated: [],
    };

    return NextResponse.json({ summary });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to evaluate policies.',
      },
      { status: 500 }
    );
  }
}
