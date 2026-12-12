import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { removeDemoDataForUser } from '@/lib/demo';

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

export async function POST() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const result = await removeDemoDataForUser(supabase, user.id);
    revalidateAllWorkspacePaths();

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to remove demo data.',
      },
      { status: 500 }
    );
  }
}
