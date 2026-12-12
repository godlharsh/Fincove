import { describe, expect, it } from 'vitest';
import { formatAuthError } from '../auth-errors';

describe('formatAuthError', () => {
  it('returns clear messages for wrong credentials, rate limits, and network failures', () => {
    expect(
      formatAuthError({
        code: 'invalid_credentials',
        message: 'Invalid login credentials',
      })
    ).toContain('Incorrect email or password');

    expect(
      formatAuthError({
        status: 429,
        code: 'over_request_rate_limit',
        message: 'Request rate limit reached',
      })
    ).toContain('Too many attempts');

    expect(formatAuthError(new Error('Failed to fetch'))).toContain(
      'Network error'
    );
  });
});
