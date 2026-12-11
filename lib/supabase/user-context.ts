import { createClient } from './server';
import type { UserSettings } from '@/types/database';
import type { User } from '@supabase/supabase-js';

export interface AuthenticatedUserContext {
  user: User;
  settings: UserSettings;
}

export async function getAuthenticatedUserContext(): Promise<AuthenticatedUserContext | null> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return null;
  }

  const { data: existingSettings } = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle<UserSettings>();

  if (existingSettings) {
    return { user, settings: existingSettings };
  }

  const fallbackName =
    (typeof user.user_metadata?.display_name === 'string' &&
      user.user_metadata.display_name.trim()) ||
    user.email?.split('@')[0] ||
    'User';

  const { data: upsertedSettings, error: upsertError } = await supabase
    .from('user_settings')
    .upsert(
      {
        user_id: user.id,
        display_name: fallbackName,
        default_currency: 'INR',
      },
      { onConflict: 'user_id' }
    )
    .select('*')
    .single<UserSettings>();

  if (upsertError || !upsertedSettings) {
    return {
      user,
      settings: {
        user_id: user.id,
        display_name: fallbackName,
        default_currency: 'INR',
        preferences: {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    };
  }

  return { user, settings: upsertedSettings };
}
