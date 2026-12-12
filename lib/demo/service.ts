import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sanitizeStorageFilename } from '@/lib/format';
import type { Receipt } from '@/types/database';
import type { SampleFileEntry } from './manifest';

export interface DataRemovalFailure {
  id: string;
  file_name: string;
  stage: 'storage' | 'database';
  reason: string;
}

export interface DataRemovalResult {
  deletedReceiptsCount: number;
  deletedFilesCount: number;
  failures: DataRemovalFailure[];
}

export async function checkDemoEligibility(
  supabase: SupabaseClient,
  userId: string
): Promise<{ allowed: boolean; existingDemoCount: number; error: string | null }> {
  const { count, error } = await supabase
    .from('receipts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('is_demo', true);

  if (error) {
    return { allowed: false, existingDemoCount: 0, error: error.message };
  }

  const existingDemoCount = count ?? 0;
  return {
    allowed: existingDemoCount === 0,
    existingDemoCount,
    error: null,
  };
}

export async function uploadAndInsertSampleReceipt(
  supabase: SupabaseClient,
  params: {
    userId: string;
    sample: SampleFileEntry;
    bytes: Buffer;
  }
): Promise<{ ok: true; receipt: Receipt } | { ok: false; error: string }> {
  const receiptId = crypto.randomUUID();
  const safeName = sanitizeStorageFilename(params.sample.fileName);
  const filePath = `${params.userId}/${receiptId}/${safeName}`;
  const fileHash = crypto
    .createHash('sha256')
    .update(params.bytes)
    .digest('hex');

  const { error: uploadError } = await supabase.storage
    .from('receipts')
    .upload(filePath, params.bytes, {
      contentType: params.sample.mimeType,
      upsert: false,
    });

  if (uploadError) {
    return { ok: false, error: uploadError.message };
  }

  const { data: inserted, error: insertError } = await supabase
    .from('receipts')
    .insert({
      id: receiptId,
      user_id: params.userId,
      file_path: filePath,
      file_name: params.sample.fileName,
      mime_type: params.sample.mimeType,
      file_size: params.bytes.byteLength,
      file_hash: fileHash,
      status: 'uploaded',
      is_demo: true,
    })
    .select('*')
    .single<Receipt>();

  if (insertError || !inserted) {
    // Clean up orphaned storage file if DB insert fails
    await supabase.storage.from('receipts').remove([filePath]);
    return {
      ok: false,
      error: insertError?.message || 'Failed to save sample receipt record.',
    };
  }

  return { ok: true, receipt: inserted };
}

async function deleteReceiptBatchWithStorage(
  supabase: SupabaseClient,
  userId: string,
  targets: Array<{ id: string; file_path: string; file_name: string }>
): Promise<DataRemovalResult> {
  if (targets.length === 0) {
    return { deletedReceiptsCount: 0, deletedFilesCount: 0, failures: [] };
  }

  const failures: DataRemovalFailure[] = [];
  const storageClearedIds: string[] = [];
  let deletedFilesCount = 0;

  const paths = targets.map((t) => t.file_path);
  const bulkRes = await supabase.storage.from('receipts').remove(paths);

  if (!bulkRes.error) {
    deletedFilesCount = targets.length;
    storageClearedIds.push(...targets.map((t) => t.id));
  } else {
    // Retry individually to isolate partial storage failures
    for (const target of targets) {
      const singleRes = await supabase.storage
        .from('receipts')
        .remove([target.file_path]);
      if (
        !singleRes.error ||
        /not found/i.test(singleRes.error.message || '')
      ) {
        if (!singleRes.error) deletedFilesCount += 1;
        storageClearedIds.push(target.id);
      } else {
        failures.push({
          id: target.id,
          file_name: target.file_name,
          stage: 'storage',
          reason: singleRes.error.message,
        });
      }
    }
  }

  if (storageClearedIds.length === 0) {
    return {
      deletedReceiptsCount: 0,
      deletedFilesCount,
      failures,
    };
  }

  // Explicitly clear dependent child records (split_groups cascades split_shares)
  await supabase
    .from('split_groups')
    .delete()
    .eq('user_id', userId)
    .in('receipt_id', storageClearedIds);

  await supabase
    .from('receipt_line_items')
    .delete()
    .eq('user_id', userId)
    .in('receipt_id', storageClearedIds);

  const { error: deleteErr } = await supabase
    .from('receipts')
    .delete()
    .eq('user_id', userId)
    .in('id', storageClearedIds);

  if (deleteErr) {
    for (const id of storageClearedIds) {
      const target = targets.find((t) => t.id === id);
      failures.push({
        id,
        file_name: target?.file_name ?? id,
        stage: 'database',
        reason: deleteErr.message,
      });
    }
    return {
      deletedReceiptsCount: 0,
      deletedFilesCount,
      failures,
    };
  }

  return {
    deletedReceiptsCount: storageClearedIds.length,
    deletedFilesCount,
    failures,
  };
}

export async function removeDemoDataForUser(
  supabase: SupabaseClient,
  userId: string
): Promise<DataRemovalResult> {
  const { data, error } = await supabase
    .from('receipts')
    .select('id, file_path, file_name')
    .eq('user_id', userId)
    .eq('is_demo', true);

  if (error) {
    throw new Error(error.message);
  }

  const targets = (data ?? []) as Array<{
    id: string;
    file_path: string;
    file_name: string;
  }>;

  return deleteReceiptBatchWithStorage(supabase, userId, targets);
}

export async function deleteAllUserReceipts(
  supabase: SupabaseClient,
  userId: string
): Promise<DataRemovalResult> {
  const { data, error } = await supabase
    .from('receipts')
    .select('id, file_path, file_name')
    .eq('user_id', userId);

  if (error) {
    throw new Error(error.message);
  }

  const targets = (data ?? []) as Array<{
    id: string;
    file_path: string;
    file_name: string;
  }>;

  return deleteReceiptBatchWithStorage(supabase, userId, targets);
}
