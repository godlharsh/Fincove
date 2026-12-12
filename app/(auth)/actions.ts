'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { loginSchema, signupSchema } from '@/lib/validation';
import { formatAuthError } from '@/lib/auth-errors';
import { logPerfMs, withPerfLog } from '@/lib/perf';

export interface AuthActionResult {
  error?: string;
  emailExists?: boolean;
  confirmationMessage?: string;
}

function isExistingEmailError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code =
    'code' in error && typeof error.code === 'string'
      ? error.code.toLowerCase()
      : '';
  const msg =
    'message' in error && typeof error.message === 'string'
      ? error.message.toLowerCase()
      : '';
  return (
    code === 'user_already_exists' ||
    msg.includes('already registered') ||
    msg.includes('already been registered')
  );
}

function getSafeRedirectPath(rawNext: string | undefined): string {
  if (
    rawNext &&
    rawNext.startsWith('/') &&
    !rawNext.startsWith('//') &&
    rawNext !== '/login' &&
    rawNext !== '/signup'
  ) {
    return rawNext;
  }
  return '/';
}

export async function loginAction(input: {
  email: string;
  password: string;
  next?: string;
}): Promise<AuthActionResult> {
  const parsed = loginSchema.safeParse({
    email: input.email,
    password: input.password,
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message || 'Invalid credentials.',
    };
  }

  const start = performance.now();
  let destination: string | null = null;
  try {
    const supabase = await createClient();
    const { data, error } = await withPerfLog('action.login.signInWithPassword', () =>
      supabase.auth.signInWithPassword({
        email: parsed.data.email,
        password: parsed.data.password,
      })
    );

    if (error || !data.session) {
      logPerfMs('action.login.total', start);
      return {
        error: formatAuthError(
          error ?? new Error('Unable to establish session. Please try again.')
        ),
      };
    }

    destination = getSafeRedirectPath(input.next);
  } catch (err) {
    logPerfMs('action.login.total', start);
    return { error: formatAuthError(err) };
  }

  logPerfMs('action.login.total', start);
  redirect(destination);
}

export async function signupAction(input: {
  displayName: string;
  email: string;
  password: string;
}): Promise<AuthActionResult> {
  const parsed = signupSchema.safeParse(input);

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message || 'Invalid signup details.',
    };
  }

  let redirectToLoginUrl: string | null = null;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: {
        data: {
          display_name: parsed.data.displayName,
        },
      },
    });

    if (error) {
      return {
        error: formatAuthError(error),
        emailExists: isExistingEmailError(error),
      };
    }

    if (
      data.user &&
      Array.isArray(data.user.identities) &&
      data.user.identities.length === 0
    ) {
      return {
        error: 'An account with this email already exists. Try signing in instead.',
        emailExists: true,
      };
    }

    if (data.session && data.user) {
      await supabase.from('user_settings').upsert(
        {
          user_id: data.user.id,
          display_name: parsed.data.displayName,
          default_currency: 'INR',
        },
        { onConflict: 'user_id' }
      );
      await supabase.auth.signOut({ scope: 'local' });
      const cookieStore = await cookies();
      for (const cookie of cookieStore.getAll()) {
        if (cookie.name.startsWith('sb-')) {
          cookieStore.delete(cookie.name);
        }
      }
    }

    redirectToLoginUrl = `/login?signup=success&email=${encodeURIComponent(parsed.data.email)}`;
  } catch (err) {
    return { error: formatAuthError(err) };
  }

  if (redirectToLoginUrl) {
    redirect(redirectToLoginUrl);
  }

  return {};
}

export async function signOutAction(): Promise<AuthActionResult> {
  const start = performance.now();
  try {
    const supabase = await createClient();
    const { error } = await withPerfLog('action.signOut', () =>
      supabase.auth.signOut()
    );
    if (error) {
      logPerfMs('action.signOut.total', start);
      return { error: formatAuthError(error) };
    }
  } catch (err) {
    logPerfMs('action.signOut.total', start);
    return { error: formatAuthError(err) };
  }

  logPerfMs('action.signOut.total', start);
  redirect('/login');
}
