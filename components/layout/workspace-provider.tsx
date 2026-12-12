'use client';

import * as React from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import type { DateRangeFilter, DateRangeKey } from '@/types';
import { dateRangeSchema, isoDateSchema } from '@/lib/validation';
import { useToast } from '@/components/ui/toast';

export interface ReconvertFailure {
  id: string;
  file_name: string;
  merchant: string | null;
  reason: string;
}

export interface ReconvertSummary {
  totalEligible: number;
  convertedCount: number;
  failedCount: number;
  skippedCount: number;
  targetCurrency: string;
  failures: ReconvertFailure[];
}

export interface ReconvertState {
  isRunning: boolean;
  completed: number;
  total: number;
  targetCurrency: string | null;
  summary: ReconvertSummary | null;
  error: string | null;
}

interface WorkspaceContextValue {
  displayName: string;
  email: string;
  currency: string;
  needsReviewCount: number;
  isUpdatingCurrency: boolean;
  updateCurrency: (nextCurrency: string) => Promise<void>;
  reconvertState: ReconvertState;
  retryFailedReconversions: () => Promise<void>;
  dismissReconvertSummary: () => void;
  dateRange: DateRangeKey;
  customFrom: string;
  customTo: string;
  dateRangeFilter: DateRangeFilter;
  setDateRange: (nextRange: DateRangeKey) => void;
  setCustomDateRange: (from: string, to: string) => void;
}

const WorkspaceContext = React.createContext<WorkspaceContextValue | null>(null);

export interface WorkspaceProviderProps {
  initialDisplayName: string;
  initialEmail: string;
  initialCurrency: string;
  initialNeedsReviewCount?: number;
  children: React.ReactNode;
}

export function WorkspaceProvider({
  initialDisplayName,
  initialEmail,
  initialCurrency,
  initialNeedsReviewCount = 0,
  children,
}: WorkspaceProviderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { toast } = useToast();

  const [optimisticCurrency, setOptimisticCurrency] = React.useState<string | null>(null);
  const [isUpdatingCurrency, setIsUpdatingCurrency] = React.useState(false);
  const [reconvertState, setReconvertState] = React.useState<ReconvertState>({
    isRunning: false,
    completed: 0,
    total: 0,
    targetCurrency: null,
    summary: null,
    error: null,
  });

  const currency = optimisticCurrency ?? (initialCurrency || 'INR');

  const paramRange = searchParams.get('range');
  const paramFrom = searchParams.get('from');
  const paramTo = searchParams.get('to');
  const parsedParamRange = dateRangeSchema.safeParse(paramRange);
  const parsedParamFrom = isoDateSchema.safeParse(paramFrom);
  const parsedParamTo = isoDateSchema.safeParse(paramTo);

  const [localDateRange, setLocalDateRange] = React.useState<DateRangeKey>('all');
  const [localCustomFrom, setLocalCustomFrom] = React.useState<string>('');
  const [localCustomTo, setLocalCustomTo] = React.useState<string>('');

  const dateRange: DateRangeKey = parsedParamRange.success
    ? parsedParamRange.data
    : localDateRange;
  const customFrom = parsedParamFrom.success
    ? parsedParamFrom.data
    : localCustomFrom;
  const customTo = parsedParamTo.success ? parsedParamTo.data : localCustomTo;

  const dateRangeFilter = React.useMemo<DateRangeFilter>(
    () => ({
      key: dateRange,
      from: dateRange === 'custom' && customFrom ? customFrom : null,
      to: dateRange === 'custom' && customTo ? customTo : null,
    }),
    [dateRange, customFrom, customTo]
  );

  const syncDateParamsToUrl = React.useCallback(
    (nextRange: DateRangeKey, nextFrom: string, nextTo: string) => {
      if (
        pathname === '/' ||
        pathname === '/analytics' ||
        pathname === '/reports'
      ) {
        const params = new URLSearchParams(searchParams.toString());
        params.set('range', nextRange);
        if (nextRange === 'custom') {
          if (nextFrom) params.set('from', nextFrom);
          else params.delete('from');
          if (nextTo) params.set('to', nextTo);
          else params.delete('to');
        } else {
          params.delete('from');
          params.delete('to');
        }
        router.replace(`${pathname}?${params.toString()}`, { scroll: false });
      }
    },
    [pathname, router, searchParams]
  );

  const setDateRange = React.useCallback(
    (nextRange: DateRangeKey) => {
      setLocalDateRange(nextRange);
      syncDateParamsToUrl(nextRange, customFrom, customTo);
    },
    [customFrom, customTo, syncDateParamsToUrl]
  );

  const setCustomDateRange = React.useCallback(
    (nextFrom: string, nextTo: string) => {
      setLocalDateRange('custom');
      setLocalCustomFrom(nextFrom);
      setLocalCustomTo(nextTo);
      syncDateParamsToUrl('custom', nextFrom, nextTo);
    },
    [syncDateParamsToUrl]
  );

  const runBatchReconversion = React.useCallback(
    async (targetCurrency: string, receiptIds?: string[]) => {
      setReconvertState({
        isRunning: true,
        completed: 0,
        total: receiptIds?.length ?? 0,
        targetCurrency,
        summary: null,
        error: null,
      });

      try {
        const response = await fetch('/api/receipts/reconvert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            target_currency: targetCurrency,
            ...(receiptIds ? { receipt_ids: receiptIds } : {}),
          }),
        });

        if (!response.ok || !response.body) {
          const errJson = (await response.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(errJson?.error || 'Batch currency conversion failed.');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let finalSummary: ReconvertSummary | null = null;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            const evt = JSON.parse(line) as
              | { type: 'start'; total: number; targetCurrency: string }
              | {
                  type: 'progress';
                  completed: number;
                  total: number;
                }
              | { type: 'done'; summary: ReconvertSummary };

            if (evt.type === 'start') {
              setReconvertState((prev) => ({
                ...prev,
                total: evt.total,
                targetCurrency: evt.targetCurrency,
              }));
            } else if (evt.type === 'progress') {
              setReconvertState((prev) => ({
                ...prev,
                completed: evt.completed,
                total: evt.total,
              }));
            } else if (evt.type === 'done') {
              finalSummary = evt.summary;
            }
          }
        }

        setReconvertState({
          isRunning: false,
          completed: finalSummary?.totalEligible ?? 0,
          total: finalSummary?.totalEligible ?? 0,
          targetCurrency,
          summary: finalSummary,
          error: null,
        });

        if (finalSummary) {
          if (finalSummary.totalEligible === 0) {
            toast({
              variant: 'success',
              title: 'Default currency updated',
              description: `Saved ${targetCurrency}. No eligible receipts needed reconversion.`,
            });
          } else if (finalSummary.failedCount === 0) {
            toast({
              variant: 'success',
              title: `${finalSummary.convertedCount} converted to ${targetCurrency}`,
              description: 'All eligible receipts recalculated using Frankfurter rates.',
            });
          } else {
            toast({
              variant: 'warning',
              title: 'Reconversion finished with failures',
              description: `${finalSummary.convertedCount} converted, ${finalSummary.failedCount} failed.`,
            });
          }
        }

        router.refresh();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Batch reconversion failed.';
        setReconvertState((prev) => ({
          ...prev,
          isRunning: false,
          error: message,
        }));
        toast({
          variant: 'error',
          title: 'Reconversion error',
          description: message,
        });
      }
    },
    [router, toast]
  );

  const updateCurrency = React.useCallback(
    async (nextCurrency: string) => {
      if (nextCurrency === currency) return;
      const previous = optimisticCurrency;
      setOptimisticCurrency(nextCurrency);
      setIsUpdatingCurrency(true);

      try {
        const response = await fetch('/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ default_currency: nextCurrency }),
        });

        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(payload?.error || 'Failed to update default currency.');
        }

        setIsUpdatingCurrency(false);
        await runBatchReconversion(nextCurrency);
      } catch (err) {
        setOptimisticCurrency(previous);
        setIsUpdatingCurrency(false);
        toast({
          variant: 'error',
          title: 'Could not save currency',
          description:
            err instanceof Error ? err.message : 'Please try again.',
        });
      }
    },
    [currency, optimisticCurrency, runBatchReconversion, toast]
  );

  const retryFailedReconversions = React.useCallback(async () => {
    const failedIds = reconvertState.summary?.failures.map((f) => f.id) ?? [];
    if (failedIds.length === 0) return;
    await runBatchReconversion(currency, failedIds);
  }, [currency, reconvertState.summary, runBatchReconversion]);

  const dismissReconvertSummary = React.useCallback(() => {
    setReconvertState((prev) => ({ ...prev, summary: null, error: null }));
  }, []);

  return (
    <WorkspaceContext.Provider
      value={{
        displayName: initialDisplayName,
        email: initialEmail,
        currency,
        needsReviewCount: initialNeedsReviewCount,
        isUpdatingCurrency,
        updateCurrency,
        reconvertState,
        retryFailedReconversions,
        dismissReconvertSummary,
        dateRange,
        customFrom,
        customTo,
        dateRangeFilter,
        setDateRange,
        setCustomDateRange,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = React.useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within WorkspaceProvider');
  }
  return ctx;
}
