import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import {
  policyIdSchema,
  policyToggleSchema,
  policyUpsertSchema,
} from '@/lib/validation';
import type { Policy } from '@/types/database';

function revalidatePolicyDependentRoutes() {
  revalidatePath('/');
  revalidatePath('/policies');
  revalidatePath('/review');
  revalidatePath('/receipts');
  revalidatePath('/reports');
}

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
    const parsedId = policyIdSchema.safeParse({ id });
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid policy ID.' }, { status: 400 });
    }

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'Invalid request payload.' },
        { status: 400 }
      );
    }

    // Allow partial active toggle when only `is_active` is supplied
    const isToggleOnly =
      Object.keys(body).length === 1 && 'is_active' in body;

    let updateValues: Record<string, unknown>;
    if (isToggleOnly) {
      const parsedToggle = policyToggleSchema.safeParse(body);
      if (!parsedToggle.success) {
        return NextResponse.json(
          { error: 'Invalid active flag.' },
          { status: 400 }
        );
      }
      updateValues = { is_active: parsedToggle.data.is_active };
    } else {
      const parsedFull = policyUpsertSchema.safeParse(body);
      if (!parsedFull.success) {
        return NextResponse.json(
          {
            error:
              parsedFull.error.issues[0]?.message || 'Invalid policy details.',
          },
          { status: 400 }
        );
      }
      updateValues = parsedFull.data;
    }

    const { data: updated, error: updateError } = await supabase
      .from('policies')
      .update(updateValues)
      .eq('id', parsedId.data.id)
      .eq('user_id', user.id)
      .select('*')
      .maybeSingle<Policy>();

    if (updateError) {
      return NextResponse.json(
        { error: updateError.message },
        { status: 500 }
      );
    }
    if (!updated) {
      return NextResponse.json({ error: 'Policy not found.' }, { status: 404 });
    }

    revalidatePolicyDependentRoutes();
    return NextResponse.json({ policy: updated });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to update policy.',
      },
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
    const parsedId = policyIdSchema.safeParse({ id });
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid policy ID.' }, { status: 400 });
    }

    const { data: deleted, error: deleteError } = await supabase
      .from('policies')
      .delete()
      .eq('id', parsedId.data.id)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle<{ id: string }>();

    if (deleteError) {
      return NextResponse.json(
        { error: deleteError.message },
        { status: 500 }
      );
    }
    if (!deleted) {
      return NextResponse.json({ error: 'Policy not found.' }, { status: 404 });
    }

    revalidatePolicyDependentRoutes();
    return NextResponse.json({ deletedId: deleted.id });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to delete policy.',
      },
      { status: 500 }
    );
  }
}
