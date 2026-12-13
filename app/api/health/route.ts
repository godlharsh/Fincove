import { NextResponse } from 'next/server';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const HEALTH_TIMEOUT_MS = 5_000;
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' } as const;

export async function GET() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { status: 'degraded' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

  try {
    const supabase = await createClient();
    const { error } = await supabase
      .from('receipts')
      .select('id', { count: 'exact', head: true })
      .abortSignal(controller.signal);

    if (error) {
      return NextResponse.json(
        { status: 'degraded' },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { status: 'ok' },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { status: 'degraded' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
