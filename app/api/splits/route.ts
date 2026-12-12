import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { getAuthenticatedUserContext } from '@/lib/supabase/user-context';
import { splitUpsertSchema } from '@/lib/validation';
import {
  loadUserSplitsWorkspace,
  validateCustomSharesAgainstReceiptTotal,
} from '@/lib/splits';
import type { Receipt, SplitGroup } from '@/types/database';

export async function GET() {
  try {
    const ctx = await getAuthenticatedUserContext();
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = await createClient();
    const targetCurrency = (
      ctx.settings.default_currency || 'INR'
    )
      .trim()
      .toUpperCase();

    const { data, error } = await loadUserSplitsWorkspace(
      supabase,
      ctx.user.id,
      targetCurrency,
      { autoEnsureSelfName: ctx.settings.display_name || 'Me' }
    );

    if (error || !data) {
      return NextResponse.json(
        { error: error || 'Failed to load splits.' },
        { status: 500 }
      );
    }

    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load splits.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext();
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = splitUpsertSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid split details.' },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const input = parsed.data;
    const { data: receipt } = await supabase
      .from('receipts')
      .select('*')
      .eq('id', input.receipt_id)
      .eq('user_id', ctx.user.id)
      .maybeSingle<Receipt>();

    if (!receipt) {
      return NextResponse.json({ error: 'Receipt not found.' }, { status: 404 });
    }

    if (
      receipt.status !== 'confirmed' ||
      receipt.converted_amount === null ||
      receipt.converted_amount === undefined ||
      !Number.isFinite(Number(receipt.converted_amount)) ||
      Number(receipt.converted_amount) <= 0
    ) {
      return NextResponse.json(
        {
          error:
            'Only confirmed receipts with a successful conversion and positive amount can be split.',
        },
        { status: 400 }
      );
    }

    if (
      receipt.total_amount === null ||
      receipt.total_amount === undefined ||
      !Number.isFinite(Number(receipt.total_amount)) ||
      Number(receipt.total_amount) <= 0
    ) {
      return NextResponse.json(
        { error: 'Receipt original total must be greater than zero.' },
        { status: 400 }
      );
    }

    // Verify payer & all participants belong to the authenticated user
    const referencedMemberIds = Array.from(
      new Set([
        input.paid_by_member_id,
        ...input.participants.map((p) => p.member_id),
      ])
    );

    const { data: validMembers } = await supabase
      .from('members')
      .select('id')
      .eq('user_id', ctx.user.id)
      .in('id', referencedMemberIds);

    if ((validMembers ?? []).length !== referencedMemberIds.length) {
      return NextResponse.json(
        { error: 'One or more selected members could not be found.' },
        { status: 400 }
      );
    }

    const origCurrency = (receipt.original_currency || ctx.settings.default_currency || 'INR')
      .trim()
      .toUpperCase();
    const origTotal = Number(receipt.total_amount);

    if (input.split_mode === 'custom') {
      const check = validateCustomSharesAgainstReceiptTotal(
        origTotal,
        origCurrency,
        input.participants.map((p) => Number(p.share_amount ?? 0))
      );
      if (!check.ok) {
        return NextResponse.json({ error: check.message }, { status: 400 });
      }
    }

    // Upsert split_group for this receipt
    const { data: existingGroup } = await supabase
      .from('split_groups')
      .select('*')
      .eq('receipt_id', receipt.id)
      .eq('user_id', ctx.user.id)
      .maybeSingle<SplitGroup>();

    let groupId: string;
    if (existingGroup) {
      const { data: updatedGroup, error: updateErr } = await supabase
        .from('split_groups')
        .update({
          paid_by_member_id: input.paid_by_member_id,
          split_mode: input.split_mode,
          needs_attention: false,
          original_total_snapshot: origTotal,
          notes: input.notes ?? null,
        })
        .eq('id', existingGroup.id)
        .eq('user_id', ctx.user.id)
        .select('id')
        .single<{ id: string }>();

      if (updateErr || !updatedGroup) {
        return NextResponse.json(
          { error: updateErr?.message || 'Failed to update split.' },
          { status: 500 }
        );
      }
      groupId = updatedGroup.id;

      await supabase
        .from('split_shares')
        .delete()
        .eq('split_group_id', groupId)
        .eq('user_id', ctx.user.id);
    } else {
      const { data: createdGroup, error: createErr } = await supabase
        .from('split_groups')
        .insert({
          user_id: ctx.user.id,
          receipt_id: receipt.id,
          paid_by_member_id: input.paid_by_member_id,
          split_mode: input.split_mode,
          needs_attention: false,
          original_total_snapshot: origTotal,
          notes: input.notes ?? null,
        })
        .select('id')
        .single<{ id: string }>();

      if (createErr || !createdGroup) {
        return NextResponse.json(
          { error: createErr?.message || 'Failed to create split.' },
          { status: 500 }
        );
      }
      groupId = createdGroup.id;
    }

    const shareRowsToInsert = input.participants.map((p) => {
      const pct =
        input.split_mode === 'custom' && origTotal > 0
          ? Number(((Number(p.share_amount ?? 0) / origTotal) * 100).toFixed(3))
          : Number((100 / input.participants.length).toFixed(3));
      return {
        user_id: ctx.user.id,
        split_group_id: groupId,
        member_id: p.member_id,
        share_amount:
          input.split_mode === 'custom' ? Number(p.share_amount ?? 0) : null,
        share_percentage: pct,
        is_settled: false,
      };
    });

    const { error: sharesErr } = await supabase
      .from('split_shares')
      .insert(shareRowsToInsert);

    if (sharesErr) {
      return NextResponse.json({ error: sharesErr.message }, { status: 500 });
    }

    revalidatePath('/splits');
    revalidatePath('/receipts');
    revalidatePath(`/receipts/${receipt.id}/review`);
    revalidatePath('/reports');

    const targetCurrency = (
      ctx.settings.default_currency || 'INR'
    )
      .trim()
      .toUpperCase();
    const reloaded = await loadUserSplitsWorkspace(
      supabase,
      ctx.user.id,
      targetCurrency
    );

    return NextResponse.json({
      split_group_id: groupId,
      workspace: reloaded.data,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to save split.' },
      { status: 500 }
    );
  }
}
