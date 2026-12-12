import type { SupabaseClient } from '@supabase/supabase-js';
import { ExtractionError, extractReceiptWithGemini } from '@/lib/ai/extract-receipt';
import { computeReceiptConversion } from '@/lib/fx';
import {
  detectDuplicateReceipt,
  validateExtractedReceipt,
  type DuplicateCandidate,
} from '@/lib/validation';
import { ACCEPTED_MIME_TYPES, MAX_FILE_SIZE_BYTES } from '@/lib/constants';
import type {
  Json,
  Receipt,
  ReceiptLineItem,
  ValidationFlag,
} from '@/types/database';

export async function markReceiptFailed(
  supabase: SupabaseClient,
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

export async function processReceiptExtraction(
  supabase: SupabaseClient,
  receipt: Receipt,
  userId: string
): Promise<
  | { ok: true; receipt: Receipt; line_items: ReceiptLineItem[] }
  | { ok: false; status: number; error: string; receipt: Receipt | null }
> {
  if (
    !ACCEPTED_MIME_TYPES.includes(
      receipt.mime_type as (typeof ACCEPTED_MIME_TYPES)[number]
    )
  ) {
    const reason = `Unsupported file type (${receipt.mime_type}) for extraction.`;
    const failed = await markReceiptFailed(supabase, receipt.id, userId, reason);
    return { ok: false, status: 400, error: reason, receipt: failed };
  }

  if (receipt.file_size <= 0 || receipt.file_size > MAX_FILE_SIZE_BYTES) {
    const reason = 'Receipt file exceeds the 10 MB extraction limit.';
    const failed = await markReceiptFailed(supabase, receipt.id, userId, reason);
    return { ok: false, status: 400, error: reason, receipt: failed };
  }

  // Transition: uploaded | failed | needs_review -> processing
  await supabase
    .from('receipts')
    .update({ status: 'processing', extraction_error: null })
    .eq('id', receipt.id)
    .eq('user_id', userId);

  try {
    const { data: fileBlob, error: downloadError } = await supabase.storage
      .from('receipts')
      .download(receipt.file_path);

    if (downloadError || !fileBlob) {
      const reason = downloadError?.message
        ? `Could not download receipt from storage: ${downloadError.message}`
        : 'Receipt file could not be downloaded from storage.';
      const failed = await markReceiptFailed(supabase, receipt.id, userId, reason);
      return { ok: false, status: 502, error: reason, receipt: failed };
    }

    const buffer = Buffer.from(await fileBlob.arrayBuffer());
    if (buffer.byteLength > MAX_FILE_SIZE_BYTES) {
      const reason = 'Downloaded receipt exceeds 10 MB limit.';
      const failed = await markReceiptFailed(supabase, receipt.id, userId, reason);
      return { ok: false, status: 400, error: reason, receipt: failed };
    }

    const { extraction, model } = await extractReceiptWithGemini({
      buffer,
      mimeType: receipt.mime_type,
      fileName: receipt.file_name,
    });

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

    const { data: otherReceipts } = await supabase
      .from('receipts')
      .select(
        'id, file_name, file_hash, merchant, receipt_date, total_amount, original_currency, created_at'
      )
      .eq('user_id', userId)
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
      (otherReceipts ?? []) as DuplicateCandidate[]
    );

    const resolvedDuplicateOf =
      duplicateResult.duplicateOfId ?? receipt.duplicate_of ?? null;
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

    const { data: settingsRow } = await supabase
      .from('user_settings')
      .select('default_currency')
      .eq('user_id', userId)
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
      .eq('user_id', userId)
      .select('*')
      .single<Receipt>();

    if (updateError || !updatedReceipt) {
      const reason =
        updateError?.message || 'Failed to save extracted receipt fields.';
      const failed = await markReceiptFailed(supabase, receipt.id, userId, reason);
      return { ok: false, status: 500, error: reason, receipt: failed };
    }

    await supabase
      .from('receipt_line_items')
      .delete()
      .eq('receipt_id', receipt.id)
      .eq('user_id', userId);

    let insertedItems: ReceiptLineItem[] = [];
    if (extraction.line_items.length > 0) {
      const rowsToInsert = extraction.line_items.map((item) => ({
        receipt_id: receipt.id,
        user_id: userId,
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

    return { ok: true, receipt: updatedReceipt, line_items: insertedItems };
  } catch (err) {
    const status = err instanceof ExtractionError ? err.httpStatus : 500;
    const message =
      err instanceof ExtractionError
        ? err.message
        : 'Unexpected error while extracting receipt. Please retry.';

    const failed = await markReceiptFailed(supabase, receipt.id, userId, message);
    return { ok: false, status, error: message, receipt: failed };
  }
}
