import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { policyUpsertSchema } from '@/lib/validation';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import type { Policy, Receipt } from '@/types/database';

function revalidatePolicyDependentRoutes() {
  revalidatePath('/');
  revalidatePath('/policies');
  revalidatePath('/review');
  revalidatePath('/receipts');
  revalidatePath('/reports');
}

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const [policiesRes, receiptsRes] = await Promise.all([
      loadUserPolicies(supabase, user.id),
      supabase
        .from('receipts')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false }),
    ]);

    if (policiesRes.error) {
      return NextResponse.json({ error: policiesRes.error }, { status: 500 });
    }
    if (receiptsRes.error) {
      return NextResponse.json(
        { error: receiptsRes.error.message },
        { status: 500 }
      );
    }

    const receipts = (receiptsRes.data ?? []) as Receipt[];
    const evaluation = await evaluateUserPolicies(
      supabase,
      receipts,
      policiesRes.policies
    );

    return NextResponse.json({
      policies: policiesRes.policies,
      receipts,
      evaluation,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to load policies.',
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = policyUpsertSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid policy details.' },
        { status: 400 }
      );
    }

    const { data: created, error: insertError } = await supabase
      .from('policies')
      .insert({
        user_id: user.id,
        name: parsed.data.name,
        type: parsed.data.type,
        category: parsed.data.category,
        limit_amount: parsed.data.limit_amount,
        currency: parsed.data.currency,
        is_active: parsed.data.is_active,
      })
      .select('*')
      .single<Policy>();

    if (insertError || !created) {
      return NextResponse.json(
        { error: insertError?.message || 'Could not create policy.' },
        { status: 500 }
      );
    }

    revalidatePolicyDependentRoutes();
    return NextResponse.json({ policy: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to create policy.',
      },
      { status: 500 }
    );
  }
}
