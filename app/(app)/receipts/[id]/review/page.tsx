import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getAppLayoutContext } from '@/lib/supabase/user-context';
import { receiptIdSchema } from '@/lib/validation';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { loadReceiptSplitForReview } from '@/lib/splits';
import { ReceiptReviewClient } from '@/components/review/receipt-review-client';
import { withPerfLog } from '@/lib/perf';
import type { Receipt, ReceiptLineItem } from '@/types/database';
import type { ReceiptWithUrl } from '@/types';

export const dynamic = 'force-dynamic';

export default async function ReceiptReviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await withPerfLog('receiptReview.getAppLayoutContext', () =>
    getAppLayoutContext()
  );
  if (!ctx) {
    redirect('/login');
  }

  const { id } = await params;
  const parsedId = receiptIdSchema.safeParse({ id });
  if (!parsedId.success) {
    notFound();
  }

  const targetCurrency = (
    ctx.settings.default_currency || 'INR'
  )
    .trim()
    .toUpperCase();

  const loaded = await withPerfLog('receiptReview.total', async () => {
    const supabase = await createClient();
    const { data: receiptRow } = await withPerfLog(
      'receiptReview.receipt',
      async () =>
        supabase
          .from('receipts')
          .select('*')
          .eq('id', parsedId.data.id)
          .eq('user_id', ctx.user.id)
          .maybeSingle<Receipt>()
    );

    if (!receiptRow) {
      return null;
    }

    const [
      signedResult,
      lineItemsResult,
      queueResult,
      dupResult,
      policiesRes,
      splitRes,
    ] = await withPerfLog('receiptReview.detailsBatch', () =>
      Promise.all([
        supabase.storage
          .from('receipts')
          .createSignedUrl(receiptRow.file_path, 3600),
        supabase
          .from('receipt_line_items')
          .select('*')
          .eq('receipt_id', receiptRow.id)
          .eq('user_id', ctx.user.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('receipts')
          .select('id')
          .eq('user_id', ctx.user.id)
          .eq('status', 'needs_review')
          .order('created_at', { ascending: false }),
        receiptRow.duplicate_of
          ? supabase
              .from('receipts')
              .select('id, file_name, merchant, receipt_date')
              .eq('id', receiptRow.duplicate_of)
              .eq('user_id', ctx.user.id)
              .maybeSingle<{
                id: string;
                file_name: string;
                merchant: string | null;
                receipt_date: string | null;
              }>()
          : Promise.resolve({ data: null }),
        loadUserPolicies(supabase, ctx.user.id),
        loadReceiptSplitForReview(supabase, ctx.user.id, receiptRow.id),
      ])
    );

    const policyEvaluation = await withPerfLog(
      'receiptReview.evaluatePolicies',
      () => evaluateUserPolicies(supabase, [receiptRow], policiesRes.policies)
    );

    return {
      receipt: receiptRow,
      signedResult,
      lineItemsResult,
      queueResult,
      dupResult,
      policiesRes,
      splitRes,
      policyEvaluation,
    };
  });

  if (!loaded) {
    notFound();
  }

  const {
    receipt,
    signedResult,
    lineItemsResult,
    queueResult,
    dupResult,
    policiesRes,
    splitRes,
    policyEvaluation,
  } = loaded;

  const initialSplit = splitRes.split;
  const initialPolicySummary = policyEvaluation.byReceiptId[receipt.id] ?? {
    receipt_id: receipt.id,
    violations: [],
    unevaluated: [],
  };

  const queueIds = ((queueResult.data ?? []) as Array<{ id: string }>).map(
    (r) => r.id
  );
  const currentIdx = queueIds.indexOf(receipt.id);
  const prevReceiptId =
    currentIdx > 0 ? queueIds[currentIdx - 1] : null;
  const nextReceiptId =
    currentIdx >= 0 && currentIdx < queueIds.length - 1
      ? queueIds[currentIdx + 1]
      : currentIdx === -1 && queueIds.length > 0
        ? queueIds[0]
        : null;

  const fullReceipt: ReceiptWithUrl = {
    ...receipt,
    signedUrl: signedResult.data?.signedUrl ?? null,
    line_items: (lineItemsResult.data ?? []) as ReceiptLineItem[],
    duplicate_receipt: dupResult.data ?? null,
  };

  return (
    <ReceiptReviewClient
      key={fullReceipt.id}
      initialReceipt={fullReceipt}
      initialPolicies={policiesRes.policies}
      initialPolicySummary={initialPolicySummary}
      initialMembers={splitRes.members}
      initialSplit={initialSplit}
      defaultCurrency={targetCurrency}
      prevReceiptId={prevReceiptId}
      nextReceiptId={nextReceiptId}
    />
  );
}
