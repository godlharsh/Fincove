import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { receiptIdSchema } from '@/lib/validation';
import { processReceiptExtraction } from '@/lib/ai/process-receipt';
import type { Receipt } from '@/types/database';

export async function POST(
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
      .select('*')
      .eq('id', parsedId.data.id)
      .eq('user_id', user.id)
      .maybeSingle<Receipt>();

    if (fetchError) {
      return NextResponse.json({ error: fetchError.message }, { status: 500 });
    }

    if (!receipt) {
      return NextResponse.json({ error: 'Receipt not found.' }, { status: 404 });
    }

    const result = await processReceiptExtraction(supabase, receipt, user.id);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, receipt: result.receipt },
        { status: result.status }
      );
    }

    return NextResponse.json({
      receipt: result.receipt,
      line_items: result.line_items,
    });
  } catch {
    return NextResponse.json(
      { error: 'Unexpected error while extracting receipt. Please retry.' },
      { status: 500 }
    );
  }
}
