import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { dateRangeSchema, receiptCreateSchema } from '@/lib/validation';
import { getDateRangeCutoff } from '@/lib/dashboard';
import type { Receipt } from '@/types/database';
import type { ReceiptWithUrl } from '@/types';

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

    let query = supabase
      .from('receipts')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });

    if (parsedRange.success) {
      const cutoff = getDateRangeCutoff(parsedRange.data);
      if (cutoff) {
        query = query.gte('created_at', cutoff.toISOString());
      }
    }

    const { data, error } = await query;

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const rows = (data ?? []) as Receipt[];
    if (rows.length === 0) {
      return NextResponse.json({ receipts: [] as ReceiptWithUrl[] });
    }

    const paths = rows.map((r) => r.file_path);
    const { data: signedData } = await supabase.storage
      .from('receipts')
      .createSignedUrls(paths, 3600);

    const signedByPath = new Map<string, string | null>();
    if (signedData) {
      for (const entry of signedData) {
        if (entry.path) {
          signedByPath.set(entry.path, entry.signedUrl ?? null);
        }
      }
    }

    const receipts: ReceiptWithUrl[] = rows.map((row) => ({
      ...row,
      signedUrl: signedByPath.get(row.file_path) ?? null,
    }));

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
