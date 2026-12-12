export function isNextRedirectError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const digest =
    'digest' in error && typeof error.digest === 'string'
      ? error.digest
      : '';
  const message =
    error instanceof Error
      ? error.message
      : 'message' in error && typeof error.message === 'string'
        ? error.message
        : '';
  return digest.startsWith('NEXT_REDIRECT') || message === 'NEXT_REDIRECT';
}

export function formatAuthError(error: unknown): string {
  if (!error) return 'An unexpected error occurred. Please try again.';

  const message =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : typeof error === 'object' && 'message' in error && typeof error.message === 'string'
          ? error.message
          : '';

  const status =
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof error.status === 'number'
      ? error.status
      : null;

  const code =
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
      ? error.code.toLowerCase()
      : '';

  const lower = message.toLowerCase();

  if (
    code === 'invalid_credentials' ||
    lower.includes('invalid login credentials') ||
    lower.includes('invalid_credentials')
  ) {
    return 'Incorrect email or password. Please check your credentials and try again.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please confirm your email address using the link sent to your inbox before signing in.';
  }
  if (lower.includes('password should be at least')) {
    return 'Password does not meet the minimum length requirement.';
  }
  if (
    status === 429 ||
    code.includes('rate_limit') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('security purposes')
  ) {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (
    status === 0 ||
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('fetch failed') ||
    lower.includes('econnrefused') ||
    lower.includes('timeout') ||
    lower.includes('aborted')
  ) {
    return 'Network error: unable to reach authentication service. Check your connection and try again.';
  }

  return message || 'Authentication failed. Please try again.';
}
