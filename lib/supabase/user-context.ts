import { cache } from 'react';
import { createClient } from './server';
import { withPerfLog } from '@/lib/perf';
import type { UserSettings } from '@/types/database';
import type { User } from '@supabase/supabase-js';

export interface AuthenticatedUserContext {
  user: User;
  settings: UserSettings;
}

export interface SessionUserClaims {
  id: string;
  email: string;
  user_metadata: Record<string, unknown>;
}

export interface AppLayoutContext {
  user: SessionUserClaims;
  settings: UserSettings;
  needsReviewCount: number;
}

/**
 * Fast, per-request memoized JWT claims verification (~1ms via cached JWKS).
 * Use on read-only Server Component pages & layouts where proxy.ts + PostgreSQL RLS
 * enforce authentication and per-user data isolation.
 */
export const getSessionUser = cache(
  async (): Promise<SessionUserClaims | null> => {
    const supabase = await createClient();
    const { data, error } = await withPerfLog('auth.getClaims(cached)', () =>
      supabase.auth.getClaims()
    );
    const claims = data?.claims;
    if (error || !claims?.sub) {
      return null;
    }

    return {
      id: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : '',
      user_metadata:
        claims.user_metadata && typeof claims.user_metadata === 'object'
          ? (claims.user_metadata as Record<string, unknown>)
          : {},
    };
  }
);

async function resolveOrCreateUserSettings(
  userId: string,
  email: string,
  userMetadata: Record<string, unknown>
): Promise<UserSettings> {
  const supabase = await createClient();
  const { data: existingSettings } = await withPerfLog(
    'layout.user_settings',
    async () =>
      supabase
        .from('user_settings')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle<UserSettings>()
  );

  if (existingSettings) {
    return existingSettings;
  }

  const fallbackName =
    (typeof userMetadata.display_name === 'string' &&
      userMetadata.display_name.trim()) ||
    email.split('@')[0] ||
    'User';

  const { data: upsertedSettings, error: upsertError } = await supabase
    .from('user_settings')
    .upsert(
      {
        user_id: userId,
        display_name: fallbackName,
        default_currency: 'INR',
      },
      { onConflict: 'user_id' }
    )
    .select('*')
    .single<UserSettings>();

  if (upsertError || !upsertedSettings) {
    return {
      user_id: userId,
      display_name: fallbackName,
      default_currency: 'INR',
      preferences: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  return upsertedSettings;
}

/**
 * Loads session claims once and runs user_settings + needs_review count in parallel.
 * Memoized per RSC request so child pages calling it add zero extra DB queries.
 */
export const getAppLayoutContext = cache(
  async (): Promise<AppLayoutContext | null> => {
    const user = await getSessionUser();
    if (!user) {
      return null;
    }

    const supabase = await createClient();
    const [settings, reviewCountRes] = await Promise.all([
      resolveOrCreateUserSettings(user.id, user.email, user.user_metadata),
      withPerfLog('layout.needsReviewCount', async () =>
        supabase
          .from('receipts')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user.id)
          .eq('status', 'needs_review')
      ),
    ]);

    return {
      user,
      settings,
      needsReviewCount: reviewCountRes.count ?? 0,
    };
  }
);

export const getCurrentUser = cache(async (): Promise<User | null> => {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await withPerfLog('auth.getUser(cached)', () => supabase.auth.getUser());

  if (authError || !user) {
    return null;
  }
  return user;
});

export const getAuthenticatedUserContext = cache(
  async (): Promise<AuthenticatedUserContext | null> => {
    const user = await getCurrentUser();
    if (!user) {
      return null;
    }

    const settings = await resolveOrCreateUserSettings(
      user.id,
      user.email || '',
      (user.user_metadata as Record<string, unknown>) ?? {}
    );

    return { user, settings };
  }
);
