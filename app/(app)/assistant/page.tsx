import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { AssistantClient } from '@/components/assistant/assistant-client';

export const dynamic = 'force-dynamic';

export default async function AssistantPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  return <AssistantClient />;
}
