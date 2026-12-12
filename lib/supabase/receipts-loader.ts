import type { SupabaseClient } from '@supabase/supabase-js';
import type { Receipt, ReceiptLineItem } from '@/types/database';
import type { ReceiptWithUrl } from '@/types';
import { getDateRangeCutoff } from '@/lib/dashboard';
import type { DateRangeKey } from '@/types';

export async function loadUserReceiptsWithDetails(
  supabase: SupabaseClient,
  userId: string,
  range?: DateRangeKey
): Promise<{ receipts: ReceiptWithUrl[]; error: string | null }> {
  let query = supabase
    .from('receipts')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (range) {
    const cutoff = getDateRangeCutoff(range);
    if (cutoff) {
      query = query.gte('created_at', cutoff.toISOString());
    }
  }

  const { data, error } = await query;
  if (error) {
    return { receipts: [], error: error.message };
  }

  const rows = (data ?? []) as Receipt[];
  if (rows.length === 0) {
    return { receipts: [], error: null };
  }

  const paths = rows.map((r) => r.file_path);
  const receiptIds = rows.map((r) => r.id);

  const [signedResult, lineItemsResult] = await Promise.all([
    supabase.storage.from('receipts').createSignedUrls(paths, 3600),
    supabase
      .from('receipt_line_items')
      .select('*')
      .eq('user_id', userId)
      .in('receipt_id', receiptIds)
      .order('created_at', { ascending: true }),
  ]);

  const signedByPath = new Map<string, string | null>();
  if (signedResult.data) {
    for (const entry of signedResult.data) {
      if (entry.path) {
        signedByPath.set(entry.path, entry.signedUrl ?? null);
      }
    }
  }

  const itemsByReceiptId = new Map<string, ReceiptLineItem[]>();
  if (lineItemsResult.data) {
    for (const item of lineItemsResult.data as ReceiptLineItem[]) {
      const existing = itemsByReceiptId.get(item.receipt_id) ?? [];
      existing.push(item);
      itemsByReceiptId.set(item.receipt_id, existing);
    }
  }

  const byId = new Map<string, Receipt>();
  for (const row of rows) {
    byId.set(row.id, row);
  }

  // Resolve any duplicate_of IDs that might fall outside a date-filtered slice
  const missingDupIds = Array.from(
    new Set(
      rows
        .map((r) => r.duplicate_of)
        .filter((dupId): dupId is string => dupId !== null && !byId.has(dupId))
    )
  );

  if (missingDupIds.length > 0) {
    const { data: dupRows } = await supabase
      .from('receipts')
      .select('id, file_name, merchant, receipt_date')
      .eq('user_id', userId)
      .in('id', missingDupIds);

    for (const d of (dupRows ?? []) as Array<{
      id: string;
      file_name: string;
      merchant: string | null;
      receipt_date: string | null;
    }>) {
      byId.set(d.id, d as Receipt);
    }
  }

  const receipts: ReceiptWithUrl[] = rows.map((row) => {
    const dupTarget = row.duplicate_of ? byId.get(row.duplicate_of) : null;
    return {
      ...row,
      signedUrl: signedByPath.get(row.file_path) ?? null,
      line_items: itemsByReceiptId.get(row.id) ?? [],
      duplicate_receipt: dupTarget
        ? {
            id: dupTarget.id,
            file_name: dupTarget.file_name,
            merchant: dupTarget.merchant,
            receipt_date: dupTarget.receipt_date,
          }
        : null,
    };
  });

  return { receipts, error: null };
}
