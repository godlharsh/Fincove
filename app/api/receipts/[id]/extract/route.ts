import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { receiptIdSchema } from '@/lib/validation';
import { claimAndProcessReceiptById } from '@/lib/ai/process-receipt';
import { logPerfMs, withPerfLog } from '@/lib/perf';

export const maxDuration = 120;

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const routeStart = performance.now();
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await withPerfLog('api.extract.authGetUser', () => supabase.auth.getUser());

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const parsedId = receiptIdSchema.safeParse({ id });
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid receipt ID.' }, { status: 400 });
    }

    const result = await claimAndProcessReceiptById(
      supabase,
      parsedId.data.id,
      user.id
    );
    logPerfMs(`api.extract[${parsedId.data.id}].total`, routeStart);

    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.error,
          code: result.code ?? null,
          retryAfterSeconds: result.retryAfterSeconds ?? null,
          receipt: result.receipt,
        },
        { status: result.status }
      );
    }

    return NextResponse.json({
      receipt: result.receipt,
      line_items: result.line_items,
      alreadyCompleted: result.alreadyCompleted ?? false,
    });
  } catch {
    return NextResponse.json(
      { error: 'Unexpected error while extracting receipt. Please retry.' },
      { status: 500 }
    );
  }
}
