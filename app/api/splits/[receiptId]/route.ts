import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { receiptIdSchema } from '@/lib/validation';

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ receiptId: string }> }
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

    const { receiptId } = await context.params;
    const parsed = receiptIdSchema.safeParse({ id: receiptId });
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid receipt ID.' }, { status: 400 });
    }

    const { data: deleted, error: deleteError } = await supabase
      .from('split_groups')
      .delete()
      .eq('receipt_id', parsed.data.id)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle<{ id: string }>();

    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 500 });
    }
    if (!deleted) {
      return NextResponse.json({ error: 'Split not found.' }, { status: 404 });
    }

    revalidatePath('/splits');
    revalidatePath('/receipts');
    revalidatePath(`/receipts/${parsed.data.id}/review`);
    revalidatePath('/reports');

    return NextResponse.json({ deletedReceiptId: parsed.data.id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to remove split.' },
      { status: 500 }
    );
  }
}
