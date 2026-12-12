'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Check, Trash2, Sparkles, AlertTriangle } from 'lucide-react';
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
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/error-state';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { useToast } from '@/components/ui/toast';
import { SUPPORTED_CURRENCIES } from '@/lib/constants';
import { userSettingsUpdateSchema } from '@/lib/validation';
import type { UserSettings } from '@/types/database';
import type { DataRemovalResult } from '@/lib/demo/service';

export interface SettingsClientProps {
  initialCurrency: string;
  initialTotalReceiptCount?: number;
  initialDemoCount?: number;
}

export function SettingsClient({
  initialCurrency,
  initialTotalReceiptCount = 0,
  initialDemoCount = 0,
}: SettingsClientProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { currency: workspaceCurrency, updateCurrency } = useWorkspace();

  const [draftCurrency, setDraftCurrency] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [fieldError, setFieldError] = React.useState<string | undefined>(
    undefined
  );

  const [totalCount, setTotalCount] = React.useState(initialTotalReceiptCount);
  const [demoCount, setDemoCount] = React.useState(initialDemoCount);

  const [removeDemoOpen, setRemoveDemoOpen] = React.useState(false);
  const [removingDemo, setRemovingDemo] = React.useState(false);

  const [deleteAllOpen, setDeleteAllOpen] = React.useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = React.useState('');
  const [deletingAll, setDeletingAll] = React.useState(false);

  const [lastRemovalSummary, setLastRemovalSummary] = React.useState<string | null>(
    null
  );
  const [partialFailures, setPartialFailures] = React.useState<
    DataRemovalResult['failures']
  >([]);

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

  const handleRemoveDemo = async () => {
    setRemovingDemo(true);
    setPartialFailures([]);
    try {
      const res = await fetch('/api/data/remove-demo', { method: 'POST' });
      const payload = (await res.json().catch(() => null)) as
        | (DataRemovalResult & { error?: string })
        | null;

      if (!res.ok || !payload) {
        throw new Error(payload?.error || 'Could not remove demo data.');
      }

      const removed = payload.deletedReceiptsCount;
      setDemoCount((prev) => Math.max(0, prev - removed));
      setTotalCount((prev) => Math.max(0, prev - removed));
      setPartialFailures(payload.failures ?? []);
      setRemoveDemoOpen(false);

      const summary = `Removed ${removed} demo receipt${removed === 1 ? '' : 's'} and ${payload.deletedFilesCount} stored file${payload.deletedFilesCount === 1 ? '' : 's'}.`;
      setLastRemovalSummary(summary);
      toast({
        variant: payload.failures?.length ? 'error' : 'success',
        title: payload.failures?.length
          ? 'Demo removal partially completed'
          : 'Demo data removed',
        description: summary,
      });

      router.refresh();
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Remove failed',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setRemovingDemo(false);
    }
  };

  const handleDeleteAll = async () => {
    if (deleteConfirmText.trim() !== 'DELETE') return;
    setDeletingAll(true);
    setPartialFailures([]);
    try {
      const res = await fetch('/api/data/delete-all-receipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation: 'DELETE' }),
      });
      const payload = (await res.json().catch(() => null)) as
        | (DataRemovalResult & { error?: string })
        | null;

      if (!res.ok || !payload) {
        throw new Error(payload?.error || 'Could not delete receipts.');
      }

      const removed = payload.deletedReceiptsCount;
      setTotalCount((prev) => Math.max(0, prev - removed));
      if (payload.failures.length === 0) {
        setDemoCount(0);
      }
      setPartialFailures(payload.failures ?? []);
      setDeleteAllOpen(false);
      setDeleteConfirmText('');

      const summary = `Deleted ${removed} receipt${removed === 1 ? '' : 's'} and ${payload.deletedFilesCount} stored file${payload.deletedFilesCount === 1 ? '' : 's'}. Members, policies, and settings remain intact.`;
      setLastRemovalSummary(summary);
      toast({
        variant: payload.failures?.length ? 'error' : 'success',
        title: payload.failures?.length
          ? 'Deletion partially completed'
          : 'All receipts deleted',
        description: summary,
      });

      router.refresh();
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Delete failed',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setDeletingAll(false);
    }
  };

  const isDirty = selectedCurrency !== savedCurrency;

  return (
    <div className="space-y-6 max-w-2xl">
      <PageHeader
        title="Settings"
        description="Configure your default reporting currency and manage vault data."
      />

      {loadError ? (
        <ErrorState
          title="Could not load settings"
          message={loadError}
          onRetry={() => void reloadSettings()}
        />
      ) : isLoading ? (
        <Card className="p-6 space-y-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-64" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-32" />
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Default currency</CardTitle>
              <CardDescription>
                Used as your workspace reporting currency across Dashboard, Analytics, Policies, Splits, and Reports.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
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

                <p className="text-xs text-[var(--color-text-muted)]">
                  Exchange rate source:{' '}
                  <span className="font-medium text-[var(--color-text-secondary)]">
                    Frankfurter (frankfurter.dev)
                  </span>
                </p>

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

          <Card>
            <CardHeader>
              <CardTitle>Data management</CardTitle>
              <CardDescription>
                Clean up sample receipts or reset your receipt vault without deleting your account, members, policies, or settings.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {lastRemovalSummary && (
                <div
                  role="status"
                  className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/60 px-3 py-2.5 text-xs text-[var(--color-text-primary)]"
                >
                  {lastRemovalSummary}
                </div>
              )}

              {partialFailures.length > 0 && (
                <div
                  role="alert"
                  className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] space-y-1"
                >
                  <p className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Some items could not be removed:
                  </p>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {partialFailures.map((f) => (
                      <li key={`${f.id}-${f.stage}`}>
                        {f.file_name} ({f.stage}): {f.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--color-border)] p-4">
                <div>
                  <p className="text-sm font-medium text-[var(--color-text-primary)]">
                    Remove demo data
                  </p>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Deletes all {demoCount} demo receipt
                    {demoCount === 1 ? '' : 's'}, their line items, split links, and stored files.
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={demoCount === 0}
                  onClick={() => setRemoveDemoOpen(true)}
                  leftIcon={<Sparkles className="h-3.5 w-3.5" />}
                >
                  Remove demo data
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2]/40 p-4">
                <div>
                  <p className="text-sm font-medium text-[#991B1B]">
                    Delete all my receipts
                  </p>
                  <p className="text-xs text-[#991B1B]/80">
                    Permanently removes all {totalCount} receipt
                    {totalCount === 1 ? '' : 's'} and stored files. Keeps members, policies, and settings intact.
                  </p>
                </div>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={totalCount === 0}
                  onClick={() => {
                    setDeleteConfirmText('');
                    setDeleteAllOpen(true);
                  }}
                  leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                >
                  Delete all my receipts
                </Button>
              </div>
            </CardContent>
          </Card>
        </>
      )}

      {/* Confirm Remove Demo Data */}
      <Dialog
        open={removeDemoOpen}
        onClose={() => !removingDemo && setRemoveDemoOpen(false)}
        title="Remove demo data?"
        description={`This removes ${demoCount} demo receipt${demoCount === 1 ? '' : 's'}, line items, split shares, and stored files.`}
        maxWidthClassName="max-w-md"
        footer={
          <>
            <Button
              variant="outline"
              disabled={removingDemo}
              onClick={() => setRemoveDemoOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              isLoading={removingDemo}
              onClick={() => void handleRemoveDemo()}
            >
              Remove {demoCount} demo receipt{demoCount === 1 ? '' : 's'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-[var(--color-text-secondary)]">
          Your own uploaded receipts, members, policies, and currency settings are not affected. After removal, you can load sample receipts again from an empty dashboard.
        </p>
      </Dialog>

      {/* Confirm Delete All Receipts */}
      <Dialog
        open={deleteAllOpen}
        onClose={() => !deletingAll && setDeleteAllOpen(false)}
        title="Delete all receipts?"
        description={`This permanently deletes all ${totalCount} receipt${totalCount === 1 ? '' : 's'}, line items, split groups, and stored files.`}
        maxWidthClassName="max-w-md"
        footer={
          <>
            <Button
              variant="outline"
              disabled={deletingAll}
              onClick={() => setDeleteAllOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              isLoading={deletingAll}
              disabled={deleteConfirmText.trim() !== 'DELETE' || deletingAll}
              onClick={() => void handleDeleteAll()}
            >
              Delete all receipts
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-[var(--color-text-secondary)]">
            Your account, members, expense policies, and currency settings will remain intact. Type{' '}
            <strong className="font-mono text-[#991B1B]">DELETE</strong> below to confirm.
          </p>
          <Input
            label="Type DELETE to confirm"
            placeholder="DELETE"
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            autoComplete="off"
          />
        </div>
      </Dialog>
    </div>
  );
}
