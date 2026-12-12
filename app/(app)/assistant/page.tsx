import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/supabase/user-context';
import { AssistantClient } from '@/components/assistant/assistant-client';

export const dynamic = 'force-dynamic';

export default async function AssistantPage() {
  const user = await getSessionUser();

  if (!user) {
    redirect('/login');
  }

  return <AssistantClient />;
}
