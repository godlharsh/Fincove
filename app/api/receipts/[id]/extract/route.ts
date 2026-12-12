import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  detectDuplicateReceipt,
  receiptIdSchema,
  validateExtractedReceipt,
  type DuplicateCandidate,
} from '@/lib/validation';
import { ExtractionError, extractReceiptWithGemini } from '@/lib/ai/extract-receipt';
import { computeReceiptConversion } from '@/lib/fx';
import { ACCEPTED_MIME_TYPES, MAX_FILE_SIZE_BYTES } from '@/lib/constants';
import type { Json, Receipt, ReceiptLineItem, ValidationFlag } from '@/types/database';

async function markReceiptFailed(
  supabase: Awaited<ReturnType<typeof createClient>>,
  receiptId: string,
  userId: string,
  reason: string
): Promise<Receipt | null> {
  const { data } = await supabase
    .from('receipts')
    .update({
      status: 'failed',
      extraction_error: reason,
    })
    .eq('id', receiptId)
    .eq('user_id', userId)
    .select('*')
    .maybeSingle<Receipt>();

  return data ?? null;
}

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  let receiptId: string | null = null;
  let userId: string | null = null;

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    userId = user.id;

    const { id } = await context.params;
    const parsedId = receiptIdSchema.safeParse({ id });
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid receipt ID.' }, { status: 400 });
    }
    receiptId = parsedId.data.id;

    const { data: receipt, error: fetchError } = await supabase
      .from('receipts')
      .select('*')
      .eq('id', receiptId)
      .eq('user_id', user.id)
      .maybeSingle<Receipt>();

    if (fetchError) {
      return NextResponse.json({ error: fetchError.message }, { status: 500 });
    }

    if (!receipt) {
      return NextResponse.json({ error: 'Receipt not found.' }, { status: 404 });
    }

    if (!ACCEPTED_MIME_TYPES.includes(receipt.mime_type as (typeof ACCEPTED_MIME_TYPES)[number])) {
      const reason = `Unsupported file type (${receipt.mime_type}) for extraction.`;
      const failed = await markReceiptFailed(supabase, receipt.id, user.id, reason);
      return NextResponse.json({ error: reason, receipt: failed }, { status: 400 });
    }

    if (receipt.file_size <= 0 || receipt.file_size > MAX_FILE_SIZE_BYTES) {
      const reason = 'Receipt file exceeds the 10 MB extraction limit.';
      const failed = await markReceiptFailed(supabase, receipt.id, user.id, reason);
      return NextResponse.json({ error: reason, receipt: failed }, { status: 400 });
    }

    // Transition: uploaded | failed | needs_review -> processing
    await supabase
      .from('receipts')
      .update({ status: 'processing', extraction_error: null })
      .eq('id', receipt.id)
      .eq('user_id', user.id);

    // Download stored receipt bytes server-side
    const { data: fileBlob, error: downloadError } = await supabase.storage
      .from('receipts')
      .download(receipt.file_path);

    if (downloadError || !fileBlob) {
      const reason = downloadError?.message
        ? `Could not download receipt from storage: ${downloadError.message}`
        : 'Receipt file could not be downloaded from storage.';
      const failed = await markReceiptFailed(supabase, receipt.id, user.id, reason);
      return NextResponse.json({ error: reason, receipt: failed }, { status: 502 });
    }

    const buffer = Buffer.from(await fileBlob.arrayBuffer());
    if (buffer.byteLength > MAX_FILE_SIZE_BYTES) {
      const reason = 'Downloaded receipt exceeds 10 MB limit.';
      const failed = await markReceiptFailed(supabase, receipt.id, user.id, reason);
      return NextResponse.json({ error: reason, receipt: failed }, { status: 400 });
    }

    // Extract with Gemini
    const { extraction, model } = await extractReceiptWithGemini({
      buffer,
      mimeType: receipt.mime_type,
      fileName: receipt.file_name,
    });

    // Run deterministic validation
    const validationFlags: ValidationFlag[] = validateExtractedReceipt({
      merchant: extraction.merchant,
      receipt_date: extraction.receipt_date,
      total_amount: extraction.total_amount,
      original_currency: extraction.original_currency,
      tax_amount: extraction.tax_amount,
      category: extraction.category,
      image_quality: extraction.image_quality,
      field_confidence: extraction.field_confidence,
      line_items: extraction.line_items,
    });

    // Run duplicate detection against other receipts of the same user
    const { data: otherReceipts } = await supabase
      .from('receipts')
      .select('id, file_name, file_hash, merchant, receipt_date, total_amount, original_currency, created_at')
      .eq('user_id', user.id)
      .neq('id', receipt.id)
      .order('created_at', { ascending: true });

    const duplicateResult = detectDuplicateReceipt(
      {
        id: receipt.id,
        file_name: receipt.file_name,
        file_hash: receipt.file_hash,
        merchant: extraction.merchant,
        receipt_date: extraction.receipt_date,
        total_amount: extraction.total_amount,
        original_currency: extraction.original_currency,
        created_at: receipt.created_at,
      },
      ((otherReceipts ?? []) as DuplicateCandidate[])
    );

    const resolvedDuplicateOf = duplicateResult.duplicateOfId ?? receipt.duplicate_of ?? null;
    if (duplicateResult.flag) {
      validationFlags.push(duplicateResult.flag);
    } else if (resolvedDuplicateOf) {
      validationFlags.push({
        code: 'POSSIBLE_DUPLICATE',
        severity: 'warning',
        field: 'duplicate_of',
        message: 'Possible duplicate of an earlier uploaded receipt.',
      });
    }

    const rawExtractionPayload: Record<string, Json> = {
      model,
      extracted_at: new Date().toISOString(),
      data: extraction as unknown as Json,
    };

    // Fetch user's target currency and run historical FX conversion (never blocks saving)
    const { data: settingsRow } = await supabase
      .from('user_settings')
      .select('default_currency')
      .eq('user_id', user.id)
      .maybeSingle<{ default_currency: string }>();

    const targetCurrency = settingsRow?.default_currency || 'INR';
    const conversion = await computeReceiptConversion(supabase, {
      total_amount: extraction.total_amount,
      original_currency: extraction.original_currency,
      receipt_date: extraction.receipt_date,
      target_currency: targetCurrency,
    });

    const { data: updatedReceipt, error: updateError } = await supabase
      .from('receipts')
      .update({
        status: 'needs_review',
        merchant: extraction.merchant,
        receipt_date: extraction.receipt_date,
        total_amount: extraction.total_amount,
        original_currency: extraction.original_currency,
        tax_amount: extraction.tax_amount,
        category: extraction.category,
        field_confidence: extraction.field_confidence,
        validation_flags: validationFlags,
        duplicate_of: resolvedDuplicateOf,
        detected_language: extraction.detected_language,
        image_quality: extraction.image_quality,
        extracted_at: new Date().toISOString(),
        raw_extraction: rawExtractionPayload,
        extraction_error: null,
        user_edited_fields: [],
        ...conversion,
      })
      .eq('id', receipt.id)
      .eq('user_id', user.id)
      .select('*')
      .single<Receipt>();

    if (updateError || !updatedReceipt) {
      const reason = updateError?.message || 'Failed to save extracted receipt fields.';
      const failed = await markReceiptFailed(supabase, receipt.id, user.id, reason);
      return NextResponse.json({ error: reason, receipt: failed }, { status: 500 });
    }

    // Idempotently replace line items
    await supabase
      .from('receipt_line_items')
      .delete()
      .eq('receipt_id', receipt.id)
      .eq('user_id', user.id);

    let insertedItems: ReceiptLineItem[] = [];
    if (extraction.line_items.length > 0) {
      const rowsToInsert = extraction.line_items.map((item) => ({
        receipt_id: receipt.id,
        user_id: user.id,
        description: item.description,
        quantity: item.quantity,
        unit_price: item.unit_price,
        amount: item.amount,
      }));

      const { data: savedItems, error: lineItemError } = await supabase
        .from('receipt_line_items')
        .insert(rowsToInsert)
        .select('*');

      if (!lineItemError && savedItems) {
        insertedItems = savedItems as ReceiptLineItem[];
      }
    }

    return NextResponse.json({
      receipt: updatedReceipt,
      line_items: insertedItems,
    });
  } catch (err) {
    const status = err instanceof ExtractionError ? err.httpStatus : 500;
    const message =
      err instanceof ExtractionError
        ? err.message
        : 'Unexpected error while extracting receipt. Please retry.';

    if (receiptId && userId) {
      try {
        const supabase = await createClient();
        const failed = await markReceiptFailed(supabase, receiptId, userId, message);
        return NextResponse.json({ error: message, receipt: failed }, { status });
      } catch {
        // Ignore secondary failure while marking failed
      }
    }

    return NextResponse.json({ error: message }, { status });
  }
}
