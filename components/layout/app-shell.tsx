'use client';

import * as React from 'react';
import { Loader2, AlertTriangle, CheckCircle2, RotateCcw, X } from 'lucide-react';
import { Sidebar } from './sidebar';
import { Topbar } from './topbar';
import { WorkspaceProvider, useWorkspace } from './workspace-provider';
import { Button } from '@/components/ui/button';

function ReconvertBanner() {
  const { reconvertState, retryFailedReconversions, dismissReconvertSummary } =
    useWorkspace();

  if (
    !reconvertState.isRunning &&
    !reconvertState.summary &&
    !reconvertState.error
  ) {
    return null;
  }

  const pct =
    reconvertState.total > 0
      ? Math.round((reconvertState.completed / reconvertState.total) * 100)
      : 100;

  return (
    <div className="mb-5 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-card)]">
      {reconvertState.isRunning ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--color-text-primary)]">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--color-accent)]" />
              Re-converting receipts to {reconvertState.targetCurrency}…
            </span>
            <span className="tabular-nums text-[var(--color-text-muted)]">
              {reconvertState.completed}/{reconvertState.total} ({pct}%)
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-surface-muted)]">
            <div
              className="h-full rounded-full bg-[var(--color-accent-bright)] transition-all duration-150"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      ) : reconvertState.error ? (
        <div className="flex items-center justify-between gap-3 text-xs text-[var(--color-danger)]">
          <span>{reconvertState.error}</span>
          <button
            type="button"
            onClick={dismissReconvertSummary}
            aria-label="Dismiss reconversion error"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] hover:bg-[var(--color-surface-muted)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : reconvertState.summary ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-2.5 text-xs">
            {reconvertState.summary.failedCount > 0 ? (
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-warning)]" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-success)]" />
            )}
            <div className="space-y-1">
              <p className="font-medium text-[var(--color-text-primary)]">
                {reconvertState.summary.convertedCount} converted
                {reconvertState.summary.failedCount > 0
                  ? `, ${reconvertState.summary.failedCount} failed`
                  : ''}
                {reconvertState.summary.skippedCount > 0
                  ? ` (${reconvertState.summary.skippedCount} missing amount/currency/date skipped)`
                  : ''}
              </p>
              {reconvertState.summary.failures.length > 0 && (
                <ul className="space-y-0.5 text-[var(--color-danger)]">
                  {reconvertState.summary.failures.map((f) => (
                    <li key={f.id}>
                      {f.merchant || f.file_name}: {f.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {reconvertState.summary.failedCount > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void retryFailedReconversions()}
                leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              >
                Retry failed
              </Button>
            )}
            <button
              type="button"
              onClick={dismissReconvertSummary}
              aria-label="Dismiss summary"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export interface AppShellProps {
  displayName: string;
  email: string;
  defaultCurrency: string;
  needsReviewCount?: number;
  children: React.ReactNode;
}

export function AppShell({
  displayName,
  email,
  defaultCurrency,
  needsReviewCount = 0,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = React.useState(false);

  return (
    <WorkspaceProvider
      initialDisplayName={displayName}
      initialEmail={email}
      initialCurrency={defaultCurrency}
      initialNeedsReviewCount={needsReviewCount}
    >
      <div className="min-h-screen bg-[var(--color-bg)]">
        <Sidebar
          mobileOpen={mobileOpen}
          onMobileClose={() => setMobileOpen(false)}
        />

        <div className="flex min-h-screen flex-col lg:pl-64">
          <Topbar onOpenMobileMenu={() => setMobileOpen(true)} />
          <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 max-w-[1400px] w-full mx-auto">
            <ReconvertBanner />
            {children}
          </main>
        </div>
      </div>
    </WorkspaceProvider>
  );
}
