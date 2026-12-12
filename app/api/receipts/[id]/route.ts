import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import {
  detectDuplicateReceipt,
  receiptIdSchema,
  receiptReviewPatchSchema,
  validateExtractedReceipt,
  type DuplicateCandidate,
} from '@/lib/validation';
import { computeReceiptConversion } from '@/lib/fx';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { syncReceiptSplitAttention } from '@/lib/splits';
import type {
  Json,
  Receipt,
  ReceiptLineItem,
  ReceiptStatus,
  ValidationFlag,
} from '@/types/database';
import type { ReceiptWithUrl } from '@/types';

const TRACKED_FIELDS = [
  'merchant',
  'receipt_date',
  'total_amount',
  'original_currency',
  'tax_amount',
  'category',
] as const;

function valuesDiffer(a: unknown, b: unknown): boolean {
  if ((a === null || a === undefined || a === '') && (b === null || b === undefined || b === '')) {
    return false;
  }
  if (typeof a === 'number' || typeof b === 'number') {
    const na = a === null || a === undefined || a === '' ? null : Number(a);
    const nb = b === null || b === undefined || b === '' ? null : Number(b);
    if (na === null || nb === null) return na !== nb;
    return Math.abs(na - nb) > 0.0001;
  }
  return String(a) !== String(b);
}

function lineItemsDiffer(
  nextItems: Array<{
    description: string | null;
    quantity: number | null;
    unit_price: number | null;
    amount: number | null;
  }>,
  baselineItems: Array<{
    description?: string | null;
    quantity?: number | null;
    unit_price?: number | null;
    amount?: number | null;
  }>
): boolean {
  if (nextItems.length !== baselineItems.length) return true;
  for (let i = 0; i < nextItems.length; i++) {
    const a = nextItems[i];
    const b = baselineItems[i];
    if (
      valuesDiffer(a.description, b?.description ?? null) ||
      valuesDiffer(a.quantity, b?.quantity ?? null) ||
      valuesDiffer(a.unit_price, b?.unit_price ?? null) ||
      valuesDiffer(a.amount, b?.amount ?? null)
    ) {
      return true;
    }
  }
  return false;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const parsedId = receiptIdSchema.safeParse({ id });
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid receipt ID.' }, { status: 400 });
    }

    const { data: receipt, error: fetchError } = await supabase
      .from('receipts')
      .select('*')
      .eq('id', parsedId.data.id)
      .eq('user_id', user.id)
      .maybeSingle<Receipt>();

    if (fetchError) {
      return NextResponse.json({ error: fetchError.message }, { status: 500 });
    }
    if (!receipt) {
      return NextResponse.json({ error: 'Receipt not found.' }, { status: 404 });
    }

    const [signedResult, lineItemsResult, dupResult] = await Promise.all([
      supabase.storage.from('receipts').createSignedUrl(receipt.file_path, 3600),
      supabase
        .from('receipt_line_items')
        .select('*')
        .eq('receipt_id', receipt.id)
        .eq('user_id', user.id)
        .order('created_at', { ascending: true }),
      receipt.duplicate_of
        ? supabase
            .from('receipts')
            .select('id, file_name, merchant, receipt_date')
            .eq('id', receipt.duplicate_of)
            .eq('user_id', user.id)
            .maybeSingle<{
              id: string;
              file_name: string;
              merchant: string | null;
              receipt_date: string | null;
            }>()
        : Promise.resolve({ data: null }),
    ]);

    const full: ReceiptWithUrl = {
      ...receipt,
      signedUrl: signedResult.data?.signedUrl ?? null,
      line_items: (lineItemsResult.data ?? []) as ReceiptLineItem[],
      duplicate_receipt: dupResult.data ?? null,
    };

    return NextResponse.json({ receipt: full });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to fetch receipt.' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const parsedId = receiptIdSchema.safeParse({ id });
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid receipt ID.' }, { status: 400 });
    }

    const body = await request.json().catch(() => null);
    const parsedBody = receiptReviewPatchSchema.safeParse(body);
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: parsedBody.error.issues[0]?.message || 'Invalid review payload.' },
        { status: 400 }
      );
    }

    const input = parsedBody.data;

    const { data: existing, error: fetchError } = await supabase
      .from('receipts')
      .select('*')
      .eq('id', parsedId.data.id)
      .eq('user_id', user.id)
      .maybeSingle<Receipt>();

    if (fetchError) {
      return NextResponse.json({ error: fetchError.message }, { status: 500 });
    }
    if (!existing) {
      return NextResponse.json({ error: 'Receipt not found.' }, { status: 404 });
    }

    const [existingItemsResult, settingsResult, otherReceiptsResult] =
      await Promise.all([
        supabase
          .from('receipt_line_items')
          .select('*')
          .eq('receipt_id', existing.id)
          .eq('user_id', user.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('user_settings')
          .select('default_currency')
          .eq('user_id', user.id)
          .maybeSingle<{ default_currency: string }>(),
        supabase
          .from('receipts')
          .select(
            'id, file_name, file_hash, merchant, receipt_date, total_amount, original_currency, created_at'
          )
          .eq('user_id', user.id)
          .neq('id', existing.id)
          .order('created_at', { ascending: true }),
      ]);

    const existingLineItems = (existingItemsResult.data ?? []) as ReceiptLineItem[];
    const targetCurrency = settingsResult.data?.default_currency || 'INR';

    // Determine edited fields relative to raw_extraction.data (or prior DB values)
    const rawData =
      existing.raw_extraction &&
      typeof existing.raw_extraction === 'object' &&
      'data' in existing.raw_extraction &&
      existing.raw_extraction.data &&
      typeof existing.raw_extraction.data === 'object'
        ? (existing.raw_extraction.data as Record<string, Json>)
        : null;

    const editedSet = new Set<string>(
      Array.isArray(existing.user_edited_fields) ? existing.user_edited_fields : []
    );

    for (const field of TRACKED_FIELDS) {
      const baseline = rawData ? rawData[field] : existing[field];
      if (valuesDiffer(input[field], baseline)) {
        editedSet.add(field);
      } else if (rawData && !valuesDiffer(input[field], rawData[field])) {
        editedSet.delete(field);
      }
    }

    const rawLineItems =
      rawData && Array.isArray(rawData.line_items)
        ? (rawData.line_items as Array<{
            description?: string | null;
            quantity?: number | null;
            unit_price?: number | null;
            amount?: number | null;
          }>)
        : existingLineItems;

    if (lineItemsDiffer(input.line_items, rawLineItems)) {
      editedSet.add('line_items');
    } else if (rawData && !lineItemsDiffer(input.line_items, rawLineItems)) {
      editedSet.delete('line_items');
    }

    // Re-run deterministic validation with corrected values
    const validationFlags: ValidationFlag[] = validateExtractedReceipt({
      merchant: input.merchant,
      receipt_date: input.receipt_date,
      total_amount: input.total_amount,
      original_currency: input.original_currency,
      tax_amount: input.tax_amount,
      category: input.category,
      image_quality: existing.image_quality,
      field_confidence: existing.field_confidence,
      line_items: input.line_items,
    });

    // Re-run duplicate detection with corrected values
    const duplicateResult = detectDuplicateReceipt(
      {
        id: existing.id,
        file_name: existing.file_name,
        file_hash: existing.file_hash,
        merchant: input.merchant,
        receipt_date: input.receipt_date,
        total_amount: input.total_amount,
        original_currency: input.original_currency,
        created_at: existing.created_at,
      },
      (otherReceiptsResult.data ?? []) as DuplicateCandidate[]
    );

    const resolvedDuplicateOf = duplicateResult.duplicateOfId ?? null;
    if (duplicateResult.flag) {
      validationFlags.push(duplicateResult.flag);
    }

    // Recalculate FX conversion (never blocks saving edits on failure)
    const conversion = await computeReceiptConversion(supabase, {
      total_amount: input.total_amount,
      original_currency: input.original_currency,
      receipt_date: input.receipt_date,
      target_currency: targetCurrency,
    });

    // Enforce confirmation rules when action === 'confirm'
    if (input.action === 'confirm') {
      const missing: string[] = [];
      if (!input.merchant) missing.push('merchant');
      if (!input.receipt_date) missing.push('receipt date');
      if (input.total_amount === null) missing.push('total amount');
      if (!input.original_currency) missing.push('original currency');

      if (missing.length > 0) {
        return NextResponse.json(
          {
            error: `Cannot confirm: missing ${missing.join(', ')}.`,
          },
          { status: 400 }
        );
      }

      if (conversion.conversion_error || conversion.converted_amount === null) {
        return NextResponse.json(
          {
            error:
              conversion.conversion_error ||
              'Cannot confirm until historical currency conversion succeeds.',
          },
          { status: 400 }
        );
      }

      const hasErrors = validationFlags.some((f) => f.severity === 'error');
      const hasWarnings = validationFlags.some((f) => f.severity === 'warning');

      if (hasErrors && !input.acknowledge_errors) {
        return NextResponse.json(
          {
            error:
              'Error-severity validation flags require checking "I have reviewed this" before confirming.',
          },
          { status: 400 }
        );
      }

      if (hasWarnings && !input.acknowledge_warnings && !input.acknowledge_errors) {
        return NextResponse.json(
          {
            error: 'Please acknowledge the validation warnings before confirming.',
          },
          { status: 400 }
        );
      }
    }

    const nextStatus: ReceiptStatus =
      input.action === 'confirm'
        ? 'confirmed'
        : existing.status === 'confirmed'
          ? 'confirmed'
          : 'needs_review';

    const nextConfirmedAt =
      nextStatus === 'confirmed'
        ? existing.confirmed_at ?? new Date().toISOString()
        : null;

    const { data: updatedReceipt, error: updateError } = await supabase
      .from('receipts')
      .update({
        merchant: input.merchant,
        receipt_date: input.receipt_date,
        total_amount: input.total_amount,
        original_currency: input.original_currency,
        tax_amount: input.tax_amount,
        category: input.category,
        validation_flags: validationFlags,
        duplicate_of: resolvedDuplicateOf,
        user_edited_fields: Array.from(editedSet),
        status: nextStatus,
        confirmed_at: nextConfirmedAt,
        ...conversion,
      })
      .eq('id', existing.id)
      .eq('user_id', user.id)
      .select('*')
      .single<Receipt>();

    if (updateError || !updatedReceipt) {
      return NextResponse.json(
        { error: updateError?.message || 'Failed to save receipt review.' },
        { status: 500 }
      );
    }

    // Replace line items cleanly
    await supabase
      .from('receipt_line_items')
      .delete()
      .eq('receipt_id', existing.id)
      .eq('user_id', user.id);

    let savedLineItems: ReceiptLineItem[] = [];
    if (input.line_items.length > 0) {
      const { data: insertedItems, error: itemsErr } = await supabase
        .from('receipt_line_items')
        .insert(
          input.line_items.map((item) => ({
            receipt_id: existing.id,
            user_id: user.id,
            description: item.description,
            quantity: item.quantity,
            unit_price: item.unit_price,
            amount: item.amount,
          }))
        )
        .select('*');

      if (itemsErr) {
        return NextResponse.json({ error: itemsErr.message }, { status: 500 });
      }
      savedLineItems = (insertedItems ?? []) as ReceiptLineItem[];
    }

    const { policies } = await loadUserPolicies(supabase, user.id);
    const policyEval = await evaluateUserPolicies(
      supabase,
      [updatedReceipt],
      policies
    );
    const policySummary = policyEval.byReceiptId[updatedReceipt.id] ?? {
      receipt_id: updatedReceipt.id,
      violations: [],
      unevaluated: [],
    };

    await syncReceiptSplitAttention(supabase, user.id, updatedReceipt);

    revalidatePath('/');
    revalidatePath('/receipts');
    revalidatePath('/review');
    revalidatePath('/policies');
    revalidatePath('/reports');
    revalidatePath('/splits');
    revalidatePath(`/receipts/${existing.id}/review`);

    return NextResponse.json({
      receipt: updatedReceipt,
      line_items: savedLineItems,
      policy_summary: policySummary,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update receipt.' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const parsedId = receiptIdSchema.safeParse({ id });
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid receipt ID.' }, { status: 400 });
    }

    const { data: receipt, error: fetchError } = await supabase
      .from('receipts')
      .select('id, file_path')
      .eq('id', parsedId.data.id)
      .eq('user_id', user.id)
      .maybeSingle<{ id: string; file_path: string }>();

    if (fetchError) {
      return NextResponse.json({ error: fetchError.message }, { status: 500 });
    }

    if (!receipt) {
      return NextResponse.json({ error: 'Receipt not found.' }, { status: 404 });
    }

    const { error: storageError } = await supabase.storage
      .from('receipts')
      .remove([receipt.file_path]);

    if (storageError) {
      return NextResponse.json(
        { error: `Failed to delete stored file: ${storageError.message}` },
        { status: 500 }
      );
    }

    const { error: deleteError } = await supabase
      .from('receipts')
      .delete()
      .eq('id', receipt.id)
      .eq('user_id', user.id);

    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 500 });
    }

    revalidatePath('/');
    revalidatePath('/receipts');
    revalidatePath('/review');

    return NextResponse.json({ deletedId: receipt.id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to delete receipt.' },
      { status: 500 }
    );
  }
}
