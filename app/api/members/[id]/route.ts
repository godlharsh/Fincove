import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { memberIdSchema, memberUpsertSchema } from '@/lib/validation';
import type { Member } from '@/types/database';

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
    const parsedId = memberIdSchema.safeParse({ id });
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid member ID.' }, { status: 400 });
    }

    const body = await request.json().catch(() => null);
    const parsed = memberUpsertSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid member details.' },
        { status: 400 }
      );
    }

    const { data: updated, error: updateError } = await supabase
      .from('members')
      .update({
        name: parsed.data.name,
        email: parsed.data.email,
      })
      .eq('id', parsedId.data.id)
      .eq('user_id', user.id)
      .select('*')
      .maybeSingle<Member>();

    if (updateError) {
      if (updateError.code === '23505') {
        return NextResponse.json(
          { error: `A member named "${parsed.data.name}" already exists.` },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }

    if (!updated) {
      return NextResponse.json({ error: 'Member not found.' }, { status: 404 });
    }

    revalidatePath('/splits');
    revalidatePath('/receipts');
    revalidatePath('/reports');

    return NextResponse.json({ member: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update member.' },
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
    const parsedId = memberIdSchema.safeParse({ id });
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid member ID.' }, { status: 400 });
    }

    const { data: member } = await supabase
      .from('members')
      .select('*')
      .eq('id', parsedId.data.id)
      .eq('user_id', user.id)
      .maybeSingle<Member>();

    if (!member) {
      return NextResponse.json({ error: 'Member not found.' }, { status: 404 });
    }

    // Block deletion cleanly if member is payer or participant on any split
    const [payerRes, participantRes] = await Promise.all([
      supabase
        .from('split_groups')
        .select('id')
        .eq('user_id', user.id)
        .eq('paid_by_member_id', member.id),
      supabase
        .from('split_shares')
        .select('split_group_id')
        .eq('user_id', user.id)
        .eq('member_id', member.id),
    ]);

    const usedGroupIds = new Set<string>([
      ...((payerRes.data ?? []) as Array<{ id: string }>).map((g) => g.id),
      ...((participantRes.data ?? []) as Array<{ split_group_id: string }>).map(
        (s) => s.split_group_id
      ),
    ]);

    if (usedGroupIds.size > 0) {
      return NextResponse.json(
        {
          error: `Cannot delete "${member.name}" because they are used in ${usedGroupIds.size} split receipt${usedGroupIds.size === 1 ? '' : 's'}. Edit or remove those splits first.`,
        },
        { status: 409 }
      );
    }

    const { error: deleteError } = await supabase
      .from('members')
      .delete()
      .eq('id', member.id)
      .eq('user_id', user.id);

    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 500 });
    }

    revalidatePath('/splits');
    revalidatePath('/receipts');
    revalidatePath('/reports');

    return NextResponse.json({ deletedId: member.id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to delete member.' },
      { status: 500 }
    );
  }
}
