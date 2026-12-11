'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, ArrowRight } from 'lucide-react';
import { AuthShell } from '@/components/auth/auth-shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createClient } from '@/lib/supabase/client';
import { signupSchema } from '@/lib/validation';
import { formatAuthError } from '@/lib/auth-errors';

export default function SignupPage() {
  const router = useRouter();

  const [displayName, setDisplayName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [fieldErrors, setFieldErrors] = React.useState<{
    displayName?: string;
    email?: string;
    password?: string;
  }>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [confirmationMessage, setConfirmationMessage] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setConfirmationMessage(null);
    setFieldErrors({});

    const parsed = signupSchema.safeParse({ displayName, email, password });
    if (!parsed.success) {
      const nextErrors: {
        displayName?: string;
        email?: string;
        password?: string;
      } = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === 'displayName') nextErrors.displayName = issue.message;
        if (issue.path[0] === 'email') nextErrors.email = issue.message;
        if (issue.path[0] === 'password') nextErrors.password = issue.message;
      }
      setFieldErrors(nextErrors);
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = createClient();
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
        setFormError(formatAuthError(error));
        return;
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
        router.push('/');
        router.refresh();
        return;
      }

      setConfirmationMessage(
        'Account created. Check your inbox for a confirmation link before signing in.'
      );
    } catch (err) {
      setFormError(formatAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Create your account"
      subtitle="Set up your FINCOVE workspace in under a minute."
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {formError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-3 text-xs text-[#991B1B]"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-danger)]" />
            <span>{formError}</span>
          </div>
        )}

        {confirmationMessage && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-3 text-xs text-[#065F46]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-success)]" />
            <span>{confirmationMessage}</span>
          </div>
        )}

        <Input
          label="Full name"
          type="text"
          name="displayName"
          autoComplete="name"
          placeholder="Aarav Mehta"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          error={fieldErrors.displayName}
          disabled={isSubmitting}
          required
        />

        <Input
          label="Work email"
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldErrors.email}
          disabled={isSubmitting}
          required
        />

        <Input
          label="Password"
          type="password"
          name="password"
          autoComplete="new-password"
          placeholder="At least 8 characters"
          hint="Use 8 or more characters."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldErrors.password}
          disabled={isSubmitting}
          required
        />

        <Button
          type="submit"
          className="w-full"
          size="lg"
          isLoading={isSubmitting}
          rightIcon={<ArrowRight className="h-4 w-4" />}
        >
          {isSubmitting ? 'Creating account...' : 'Create account'}
        </Button>

        <p className="pt-2 text-center text-xs text-[var(--color-text-muted)]">
          Already have an account?{' '}
          <Link
            href="/login"
            className="font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
