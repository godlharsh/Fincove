'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, CheckCircle2, ArrowRight } from 'lucide-react';
import { AuthShell } from '@/components/auth/auth-shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { loginSchema } from '@/lib/validation';
import { formatAuthError, isNextRedirectError } from '@/lib/auth-errors';
import { loginAction } from '@/app/(auth)/actions';

function LoginForm() {
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/';
  const configError = searchParams.get('error') === 'config';
  const signupSuccess = searchParams.get('signup') === 'success';
  const prefilledEmail = searchParams.get('email') || '';

  const [email, setEmail] = React.useState(prefilledEmail);
  const [password, setPassword] = React.useState('');
  const [fieldErrors, setFieldErrors] = React.useState<{
    email?: string;
    password?: string;
  }>({});
  const [formError, setFormError] = React.useState<string | null>(
    configError
      ? 'Supabase environment variables are not configured yet. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local.'
      : null
  );
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);

  React.useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting) return;

    setFormError(null);
    setFieldErrors({});

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const nextErrors: { email?: string; password?: string } = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === 'email') nextErrors.email = issue.message;
        if (issue.path[0] === 'password') nextErrors.password = issue.message;
      }
      setFieldErrors(nextErrors);
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const result = await loginAction({
        email: parsed.data.email,
        password: parsed.data.password,
        next: nextPath,
      });

      if (result?.error) {
        setFormError(result.error);
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }
      // On success, loginAction sets cookies and redirects in the same response.
    } catch (err) {
      if (isNextRedirectError(err)) {
        throw err;
      }
      setFormError(formatAuthError(err));
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {signupSuccess && !formError && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-3 text-xs text-[#065F46]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-success)]" />
          <span>Account created successfully. Please sign in.</span>
        </div>
      )}

      {formError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-3 text-xs text-[#991B1B]"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-danger)]" />
          <span>{formError}</span>
        </div>
      )}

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
        autoComplete="current-password"
        placeholder="Enter your password"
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
        {isSubmitting ? 'Signing in...' : 'Sign in'}
      </Button>

      <p className="pt-2 text-center text-xs text-[var(--color-text-muted)]">
        New to FINCOVE?{' '}
        <Link
          href="/signup"
          className="font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] underline-offset-4 hover:underline"
        >
          Create an account
        </Link>
      </p>
    </form>
  );
}

export default function LoginPage() {
  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to access your FINCOVE receipt workspace."
    >
      <React.Suspense
        fallback={
          <div className="space-y-4 py-2">
            <div className="h-10 rounded-[8px] bg-[var(--color-surface-muted)] animate-pulse" />
            <div className="h-10 rounded-[8px] bg-[var(--color-surface-muted)] animate-pulse" />
            <div className="h-11 rounded-[8px] bg-[var(--color-surface-muted)] animate-pulse" />
          </div>
        }
      >
        <LoginForm />
      </React.Suspense>
    </AuthShell>
  );
}
