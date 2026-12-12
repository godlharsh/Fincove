import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { getAuthenticatedUserContext } from '@/lib/supabase/user-context';
import { memberUpsertSchema } from '@/lib/validation';
import { ensureSelfMember } from '@/lib/splits';
import type { Member } from '@/types/database';

export async function GET() {
  try {
    const ctx = await getAuthenticatedUserContext();
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = await createClient();
    const { members, error } = await ensureSelfMember(
      supabase,
      ctx.user.id,
      ctx.settings.display_name || 'Me'
    );

    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    return NextResponse.json({ members });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load members.' },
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
    const parsed = memberUpsertSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid member details.' },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const { data: existing } = await supabase
      .from('members')
      .select('id, name')
      .eq('user_id', ctx.user.id);

    const lowerTarget = parsed.data.name.trim().toLowerCase();
    if (
      (existing ?? []).some(
        (m: { name: string }) => m.name.trim().toLowerCase() === lowerTarget
      )
    ) {
      return NextResponse.json(
        { error: `A member named "${parsed.data.name}" already exists.` },
        { status: 409 }
      );
    }

    const { data: created, error: insertError } = await supabase
      .from('members')
      .insert({
        user_id: ctx.user.id,
        name: parsed.data.name,
        email: parsed.data.email,
        is_self: false,
      })
      .select('*')
      .single<Member>();

    if (insertError) {
      if (insertError.code === '23505') {
        return NextResponse.json(
          { error: `A member named "${parsed.data.name}" already exists.` },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }

    revalidatePath('/splits');
    revalidatePath('/receipts');
    revalidatePath('/reports');

    return NextResponse.json({ member: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to add member.' },
      { status: 500 }
    );
  }
}
