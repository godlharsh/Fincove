import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { deleteAllUserReceipts } from '@/lib/demo';

const deleteAllBodySchema = z.object({
  confirmation: z.literal('DELETE', {
    message: 'Type DELETE exactly to confirm removing all receipts.',
  }),
});

function revalidateAllWorkspacePaths() {
  revalidatePath('/');
  revalidatePath('/receipts');
  revalidatePath('/upload');
  revalidatePath('/review');
  revalidatePath('/analytics');
  revalidatePath('/policies');
  revalidatePath('/splits');
  revalidatePath('/reports');
  revalidatePath('/settings');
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
    const parsed = deleteAllBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            'Type DELETE exactly to confirm.',
        },
        { status: 400 }
      );
    }

    const result = await deleteAllUserReceipts(supabase, user.id);
    revalidateAllWorkspacePaths();

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to delete all receipts.',
      },
      { status: 500 }
    );
  }
}
