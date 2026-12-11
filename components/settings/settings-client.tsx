'use client';

import * as React from 'react';
import { Check } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/error-state';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { SUPPORTED_CURRENCIES } from '@/lib/constants';
import { userSettingsUpdateSchema } from '@/lib/validation';
import type { UserSettings } from '@/types/database';

export interface SettingsClientProps {
  initialCurrency: string;
}

export function SettingsClient({ initialCurrency }: SettingsClientProps) {
  const { currency: workspaceCurrency, updateCurrency } = useWorkspace();

  const [draftCurrency, setDraftCurrency] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [fieldError, setFieldError] = React.useState<string | undefined>(
    undefined
  );

  const savedCurrency = workspaceCurrency || initialCurrency || 'INR';
  const selectedCurrency = draftCurrency ?? savedCurrency;

  const reloadSettings = React.useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await fetch('/api/settings', { cache: 'no-store' });
      const payload = (await response.json().catch(() => null)) as {
        settings?: UserSettings | null;
        error?: string;
      } | null;

      if (!response.ok) {
        throw new Error(payload?.error || 'Failed to load settings.');
      }

      const nextCurrency = payload?.settings?.default_currency || 'INR';
      setDraftCurrency(nextCurrency);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load user settings.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldError(undefined);

    const parsed = userSettingsUpdateSchema.safeParse({
      default_currency: selectedCurrency,
    });
    if (!parsed.success) {
      setFieldError(
        parsed.error.issues[0]?.message || 'Select a valid currency.'
      );
      return;
    }

    setIsSaving(true);
    try {
      await updateCurrency(parsed.data.default_currency);
      setDraftCurrency(null);
    } finally {
      setIsSaving(false);
    }
  };

  const isDirty = selectedCurrency !== savedCurrency;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Configure your default reporting currency."
      />

      {loadError ? (
        <ErrorState
          title="Could not load settings"
          message={loadError}
          onRetry={() => void reloadSettings()}
        />
      ) : isLoading ? (
        <Card className="max-w-xl p-6 space-y-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-64" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-32" />
        </Card>
      ) : (
        <Card className="max-w-xl">
          <CardHeader>
            <CardTitle>Default currency</CardTitle>
            <CardDescription>
              Used as your workspace reporting currency across the dashboard and top bar.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-5">
              <Select
                label="Currency"
                value={selectedCurrency}
                onChange={(e) => setDraftCurrency(e.target.value)}
                error={fieldError}
                disabled={isSaving}
                options={SUPPORTED_CURRENCIES.map((c) => ({
                  value: c.code,
                  label: c.label,
                }))}
              />

              <div className="flex items-center justify-between gap-3 pt-1">
                <p className="text-xs text-[var(--color-text-muted)]">
                  Current saved currency:{' '}
                  <span className="font-medium text-[var(--color-text-primary)]">
                    {savedCurrency}
                  </span>
                </p>

                <Button
                  type="submit"
                  variant="primary"
                  isLoading={isSaving}
                  disabled={!isDirty || isSaving}
                  leftIcon={<Check className="h-4 w-4" />}
                >
                  {isSaving ? 'Saving...' : 'Save changes'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
