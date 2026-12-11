import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

const checkDuplicatesSchema = z.object({
  hashes: z
    .array(z.string().regex(/^[a-f0-9]{64}$/i))
    .min(1)
    .max(20),
});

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
    const parsed = checkDuplicatesSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid file hash payload.' },
        { status: 400 }
      );
    }

    const normalizedHashes = Array.from(
      new Set(parsed.data.hashes.map((h) => h.toLowerCase()))
    );

    const { data, error } = await supabase
      .from('receipts')
      .select('id, file_name, file_hash, created_at')
      .eq('user_id', user.id)
      .in('file_hash', normalizedHashes)
      .order('created_at', { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const duplicates: Record<
      string,
      { id: string; file_name: string; created_at: string }
    > = {};

    for (const row of data ?? []) {
      const key = row.file_hash.toLowerCase();
      if (!duplicates[key]) {
        duplicates[key] = {
          id: row.id,
          file_name: row.file_name,
          created_at: row.created_at,
        };
      }
    }

    return NextResponse.json({ duplicates });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Failed to check duplicate receipts.',
      },
      { status: 500 }
    );
  }
}
