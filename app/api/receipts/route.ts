import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { dateRangeSchema, receiptCreateSchema } from '@/lib/validation';
import { loadUserReceiptsWithDetails } from '@/lib/supabase/receipts-loader';
import type { Receipt } from '@/types/database';

export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const url = new URL(request.url);
    const rangeParam = url.searchParams.get('range');
    const parsedRange = dateRangeSchema.safeParse(rangeParam);

    const { receipts, error } = await loadUserReceiptsWithDetails(
      supabase,
      user.id,
      parsedRange.success ? parsedRange.data : undefined
    );

    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    return NextResponse.json({ receipts });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to fetch receipts.' },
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
    const parsed = receiptCreateSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid receipt metadata.' },
        { status: 400 }
      );
    }

    const payload = parsed.data;
    const expectedPrefix = `${user.id}/${payload.id}/`;
    if (!payload.file_path.startsWith(expectedPrefix)) {
      return NextResponse.json(
        { error: 'Invalid storage path for current user.' },
        { status: 403 }
      );
    }

    const { data: inserted, error: insertError } = await supabase
      .from('receipts')
      .insert({
        id: payload.id,
        user_id: user.id,
        file_path: payload.file_path,
        file_name: payload.file_name,
        mime_type: payload.mime_type,
        file_size: payload.file_size,
        file_hash: payload.file_hash.toLowerCase(),
        status: 'uploaded',
        duplicate_of: payload.duplicate_of ?? null,
      })
      .select('*')
      .single<Receipt>();

    if (insertError) {
      // Prevent orphaned storage objects if the database insert fails.
      await supabase.storage.from('receipts').remove([payload.file_path]);
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }

    return NextResponse.json({ receipt: inserted }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create receipt record.' },
      { status: 500 }
    );
  }
}
