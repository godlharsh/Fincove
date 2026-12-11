import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { receiptIdSchema } from '@/lib/validation';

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
    const parsedId = receiptIdSchema.safeParse({ id });
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid receipt ID.' }, { status: 400 });
    }

    const { data: receipt, error: fetchError } = await supabase
      .from('receipts')
      .select('id, file_path')
      .eq('id', parsedId.data.id)
      .eq('user_id', user.id)
      .maybeSingle<{ id: string; file_path: string }>();

    if (fetchError) {
      return NextResponse.json({ error: fetchError.message }, { status: 500 });
    }

    if (!receipt) {
      return NextResponse.json({ error: 'Receipt not found.' }, { status: 404 });
    }

    const { error: storageError } = await supabase.storage
      .from('receipts')
      .remove([receipt.file_path]);

    if (storageError) {
      return NextResponse.json(
        { error: `Failed to delete stored file: ${storageError.message}` },
        { status: 500 }
      );
    }

    const { error: deleteError } = await supabase
      .from('receipts')
      .delete()
      .eq('id', receipt.id)
      .eq('user_id', user.id);

    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 500 });
    }

    return NextResponse.json({ deletedId: receipt.id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to delete receipt.' },
      { status: 500 }
    );
  }
}
