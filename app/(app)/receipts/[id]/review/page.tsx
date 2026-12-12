import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getAuthenticatedUserContext } from '@/lib/supabase/user-context';
import { receiptIdSchema } from '@/lib/validation';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { loadUserSplitsWorkspace } from '@/lib/splits';
import { ReceiptReviewClient } from '@/components/review/receipt-review-client';
import type { Receipt, ReceiptLineItem } from '@/types/database';
import type { ReceiptWithUrl } from '@/types';

export const dynamic = 'force-dynamic';

export default async function ReceiptReviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await getAuthenticatedUserContext();
  if (!ctx) {
    redirect('/login');
  }

  const { id } = await params;
  const parsedId = receiptIdSchema.safeParse({ id });
  if (!parsedId.success) {
    notFound();
  }

  const supabase = await createClient();
  const { data: receipt } = await supabase
    .from('receipts')
    .select('*')
    .eq('id', parsedId.data.id)
    .eq('user_id', ctx.user.id)
    .maybeSingle<Receipt>();

  if (!receipt) {
    notFound();
  }

  const targetCurrency = (
    ctx.settings.default_currency || 'INR'
  )
    .trim()
    .toUpperCase();

  const [signedResult, lineItemsResult, queueResult, dupResult, policiesRes, splitsRes] =
    await Promise.all([
      supabase.storage.from('receipts').createSignedUrl(receipt.file_path, 3600),
      supabase
        .from('receipt_line_items')
        .select('*')
        .eq('receipt_id', receipt.id)
        .eq('user_id', ctx.user.id)
        .order('created_at', { ascending: true }),
      supabase
        .from('receipts')
        .select('id')
        .eq('user_id', ctx.user.id)
        .eq('status', 'needs_review')
        .order('created_at', { ascending: false }),
      receipt.duplicate_of
        ? supabase
            .from('receipts')
            .select('id, file_name, merchant, receipt_date')
            .eq('id', receipt.duplicate_of)
            .eq('user_id', ctx.user.id)
            .maybeSingle<{
              id: string;
              file_name: string;
              merchant: string | null;
              receipt_date: string | null;
            }>()
        : Promise.resolve({ data: null }),
      loadUserPolicies(supabase, ctx.user.id),
      loadUserSplitsWorkspace(supabase, ctx.user.id, targetCurrency),
    ]);

  const initialSplit =
    splitsRes.data?.splits.find((s) => s.receipt_id === receipt.id) ?? null;

  const policyEvaluation = await evaluateUserPolicies(
    supabase,
    [receipt],
    policiesRes.policies
  );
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
      initialMembers={splitsRes.data?.members ?? []}
      initialSplit={initialSplit}
      defaultCurrency={targetCurrency}
      prevReceiptId={prevReceiptId}
      nextReceiptId={nextReceiptId}
    />
  );
}
