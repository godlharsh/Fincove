import type { SupabaseClient } from '@supabase/supabase-js';
import { ExtractionError, extractReceiptWithGemini } from '@/lib/ai/extract-receipt';
import { getStaleProcessingCutoffIso } from '@/lib/ai/constants';
import { computeReceiptConversion } from '@/lib/fx';
import {
  detectDuplicateReceipt,
  validateExtractedReceipt,
  type DuplicateCandidate,
} from '@/lib/validation';
import { ACCEPTED_MIME_TYPES, MAX_FILE_SIZE_BYTES } from '@/lib/constants';
import { logPerfMs, withPerfLog } from '@/lib/perf';
import type {
  Json,
  Receipt,
  ReceiptLineItem,
  ValidationFlag,
} from '@/types/database';

export type ProcessReceiptResult =
  | {
      ok: true;
      receipt: Receipt;
      line_items: ReceiptLineItem[];
      alreadyCompleted?: boolean;
    }
  | {
      ok: false;
      status: number;
      code?: string;
      retryAfterSeconds?: number | null;
      error: string;
      receipt: Receipt | null;
    };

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

/**
 * Atomically transitions a receipt to `processing` only from `uploaded`, `failed`,
 * or stale `processing` (`updated_at < staleCutoffIso`) so concurrent triggers
 * never invoke duplicate Gemini calls.
 */
export async function claimReceiptForProcessing(
  supabase: SupabaseClient,
  receiptId: string,
  userId: string
): Promise<
  | { kind: 'claimed'; receipt: Receipt }
  | { kind: 'already_completed'; receipt: Receipt; line_items: ReceiptLineItem[] }
  | {
      kind: 'rejected';
      status: number;
      code: string;
      error: string;
      receipt: Receipt | null;
    }
> {
  const staleCutoffIso = getStaleProcessingCutoffIso();

  const { data: claimed, error: claimError } = await withPerfLog(
    `process[${receiptId}].atomicClaim`,
    async () =>
      supabase
        .from('receipts')
        .update({ status: 'processing', extraction_error: null })
        .eq('id', receiptId)
        .eq('user_id', userId)
        .or(
          `status.in.(uploaded,failed),and(status.eq.processing,updated_at.lt.${staleCutoffIso})`
        )
        .select('*')
        .maybeSingle<Receipt>()
  );

  if (claimError) {
    return {
      kind: 'rejected',
      status: 500,
      code: 'CLAIM_FAILED',
      error: claimError.message,
      receipt: null,
    };
  }

  if (claimed) {
    return { kind: 'claimed', receipt: claimed };
  }

  const { data: existing, error: fetchError } = await supabase
    .from('receipts')
    .select('*')
    .eq('id', receiptId)
    .eq('user_id', userId)
    .maybeSingle<Receipt>();

  if (fetchError) {
    return {
      kind: 'rejected',
      status: 500,
      code: 'FETCH_FAILED',
      error: fetchError.message,
      receipt: null,
    };
  }

  if (!existing) {
    return {
      kind: 'rejected',
      status: 404,
      code: 'NOT_FOUND',
      error: 'Receipt not found.',
      receipt: null,
    };
  }

  if (existing.status === 'processing') {
    return {
      kind: 'rejected',
      status: 409,
      code: 'ALREADY_PROCESSING',
      error: 'Receipt scan is already in progress.',
      receipt: existing,
    };
  }

  // Already needs_review or confirmed: return current DB record without calling Gemini again.
  const { data: existingItems } = await supabase
    .from('receipt_line_items')
    .select('*')
    .eq('receipt_id', existing.id)
    .eq('user_id', userId)
    .order('created_at', { ascending: true });

  return {
    kind: 'already_completed',
    receipt: existing,
    line_items: (existingItems ?? []) as ReceiptLineItem[],
  };
}

async function runClaimedReceiptExtraction(
  supabase: SupabaseClient,
  receipt: Receipt,
  userId: string,
  options?: { prefetchedBuffer?: Buffer }
): Promise<ProcessReceiptResult> {
  const totalStart = performance.now();

  if (
    !ACCEPTED_MIME_TYPES.includes(
      receipt.mime_type as (typeof ACCEPTED_MIME_TYPES)[number]
    )
  ) {
    const reason = `Unsupported file type (${receipt.mime_type}) for extraction.`;
    const failed = await markReceiptFailed(supabase, receipt.id, userId, reason);
    return {
      ok: false,
      status: 400,
      code: 'UNSUPPORTED_MIME_TYPE',
      error: reason,
      receipt: failed,
    };
  }

  if (receipt.file_size <= 0 || receipt.file_size > MAX_FILE_SIZE_BYTES) {
    const reason = 'Receipt file exceeds the 10 MB extraction limit.';
    const failed = await markReceiptFailed(supabase, receipt.id, userId, reason);
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FILE_SIZE',
      error: reason,
      receipt: failed,
    };
  }

  try {
    // Run Storage download + duplicate candidates lookup + user currency lookup in parallel.
    const [downloadResult, otherReceiptsRes, settingsRes] = await Promise.all([
      options?.prefetchedBuffer
        ? Promise.resolve({
            buffer: options.prefetchedBuffer,
            downloadError: null,
          })
        : withPerfLog(`process[${receipt.id}].storageDownload`, async () => {
            const { data: fileBlob, error: dlErr } = await supabase.storage
              .from('receipts')
              .download(receipt.file_path);

            if (dlErr || !fileBlob) {
              return { buffer: null, downloadError: dlErr };
            }
            const buf = Buffer.from(await fileBlob.arrayBuffer());
            return { buffer: buf, downloadError: null };
          }),
      withPerfLog(`process[${receipt.id}].duplicateQuery`, async () =>
        supabase
          .from('receipts')
          .select(
            'id, file_name, file_hash, merchant, receipt_date, total_amount, original_currency, created_at'
          )
          .eq('user_id', userId)
          .neq('id', receipt.id)
          .order('created_at', { ascending: true })
      ),
      withPerfLog(`process[${receipt.id}].settingsQuery`, async () =>
        supabase
          .from('user_settings')
          .select('default_currency')
          .eq('user_id', userId)
          .maybeSingle<{ default_currency: string }>()
      ),
    ]);

    const { buffer, downloadError } = downloadResult;
    if (!buffer) {
      const reason = downloadError?.message
        ? `Could not download receipt from storage: ${downloadError.message}`
        : 'Receipt file could not be downloaded from storage.';
      const failed = await markReceiptFailed(supabase, receipt.id, userId, reason);
      return {
        ok: false,
        status: 502,
        code: 'STORAGE_DOWNLOAD_FAILED',
        error: reason,
        receipt: failed,
      };
    }

    if (buffer.byteLength > MAX_FILE_SIZE_BYTES) {
      const reason = 'Downloaded receipt exceeds 10 MB limit.';
      const failed = await markReceiptFailed(supabase, receipt.id, userId, reason);
      return {
        ok: false,
        status: 400,
        code: 'INVALID_FILE_SIZE',
        error: reason,
        receipt: failed,
      };
    }

    const { extraction, model } = await withPerfLog(
      `process[${receipt.id}].geminiTotal`,
      () =>
        extractReceiptWithGemini({
          buffer,
          mimeType: receipt.mime_type,
          fileName: receipt.file_name,
        })
    );

    const validationStart = performance.now();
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
    logPerfMs(`process[${receipt.id}].validation`, validationStart);

    const dupDetectStart = performance.now();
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
      (otherReceiptsRes.data ?? []) as DuplicateCandidate[]
    );
    logPerfMs(`process[${receipt.id}].duplicateDetect`, dupDetectStart);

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

    const targetCurrency = settingsRes.data?.default_currency || 'INR';
    const conversion = await withPerfLog(`process[${receipt.id}].fxConversion`, () =>
      computeReceiptConversion(supabase, {
        total_amount: extraction.total_amount,
        original_currency: extraction.original_currency,
        receipt_date: extraction.receipt_date,
        target_currency: targetCurrency,
      })
    );

    const isReExtraction = Boolean(receipt.extracted_at);
    const updatePayload = {
      status: 'needs_review' as const,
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
    };

    const rowsToInsert = extraction.line_items.map((item) => ({
      receipt_id: receipt.id,
      user_id: userId,
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unit_price,
      amount: item.amount,
    }));

    let updatedReceipt: Receipt | null = null;
    let updateError: { message: string } | null = null;
    let insertedItems: ReceiptLineItem[] = [];

    if (!isReExtraction) {
      // Fresh receipt: skip redundant DELETE and parallelize UPDATE + INSERT.
      const [updateRes, insertRes] = await Promise.all([
        withPerfLog(`process[${receipt.id}].dbWriteReceipt`, async () =>
          supabase
            .from('receipts')
            .update(updatePayload)
            .eq('id', receipt.id)
            .eq('user_id', userId)
            .select('*')
            .single<Receipt>()
        ),
        rowsToInsert.length > 0
          ? withPerfLog(`process[${receipt.id}].dbInsertLineItems`, async () =>
              supabase.from('receipt_line_items').insert(rowsToInsert).select('*')
            )
          : Promise.resolve({ data: null, error: null }),
      ]);

      updatedReceipt = updateRes.data ?? null;
      updateError = updateRes.error;
      if (!insertRes.error && insertRes.data) {
        insertedItems = insertRes.data as ReceiptLineItem[];
      }

      if ((updateError || !updatedReceipt) && rowsToInsert.length > 0) {
        await supabase
          .from('receipt_line_items')
          .delete()
          .eq('receipt_id', receipt.id)
          .eq('user_id', userId);
      }
    } else {
      // Retry / re-extraction: parallelize receipt UPDATE + old line items DELETE, then insert.
      const [updateRes] = await Promise.all([
        withPerfLog(`process[${receipt.id}].dbWriteReceipt`, async () =>
          supabase
            .from('receipts')
            .update(updatePayload)
            .eq('id', receipt.id)
            .eq('user_id', userId)
            .select('*')
            .single<Receipt>()
        ),
        withPerfLog(`process[${receipt.id}].dbDeleteLineItems`, async () =>
          supabase
            .from('receipt_line_items')
            .delete()
            .eq('receipt_id', receipt.id)
            .eq('user_id', userId)
        ),
      ]);

      updatedReceipt = updateRes.data ?? null;
      updateError = updateRes.error;

      if (!updateError && updatedReceipt && rowsToInsert.length > 0) {
        const { data: savedItems, error: lineItemError } = await withPerfLog(
          `process[${receipt.id}].dbInsertLineItems`,
          async () =>
            supabase
              .from('receipt_line_items')
              .insert(rowsToInsert)
              .select('*')
        );

        if (!lineItemError && savedItems) {
          insertedItems = savedItems as ReceiptLineItem[];
        }
      }
    }

    if (updateError || !updatedReceipt) {
      const reason =
        updateError?.message || 'Failed to save extracted receipt fields.';
      const failed = await markReceiptFailed(supabase, receipt.id, userId, reason);
      return {
        ok: false,
        status: 500,
        code: 'DB_WRITE_FAILED',
        error: reason,
        receipt: failed,
      };
    }

    logPerfMs(`process[${receipt.id}].total`, totalStart);
    return { ok: true, receipt: updatedReceipt, line_items: insertedItems };
  } catch (err) {
    const status = err instanceof ExtractionError ? err.httpStatus : 500;
    const code = err instanceof ExtractionError ? err.code : 'EXTRACTION_FAILED';
    const retryAfterSeconds =
      err instanceof ExtractionError ? err.retryAfterSeconds : null;
    const message =
      err instanceof ExtractionError
        ? err.message
        : 'Unexpected error while extracting receipt. Please retry.';

    const failed = await markReceiptFailed(supabase, receipt.id, userId, message);
    return {
      ok: false,
      status,
      code,
      retryAfterSeconds,
      error: message,
      receipt: failed,
    };
  }
}

export async function claimAndProcessReceiptById(
  supabase: SupabaseClient,
  receiptId: string,
  userId: string,
  options?: { prefetchedBuffer?: Buffer }
): Promise<ProcessReceiptResult> {
  const claim = await claimReceiptForProcessing(supabase, receiptId, userId);

  if (claim.kind === 'rejected') {
    return {
      ok: false,
      status: claim.status,
      code: claim.code,
      error: claim.error,
      receipt: claim.receipt,
    };
  }

  if (claim.kind === 'already_completed') {
    return {
      ok: true,
      alreadyCompleted: true,
      receipt: claim.receipt,
      line_items: claim.line_items,
    };
  }

  return runClaimedReceiptExtraction(supabase, claim.receipt, userId, options);
}

export async function processReceiptExtraction(
  supabase: SupabaseClient,
  receipt: Receipt,
  userId: string,
  options?: { prefetchedBuffer?: Buffer }
): Promise<ProcessReceiptResult> {
  return claimAndProcessReceiptById(supabase, receipt.id, userId, options);
}
