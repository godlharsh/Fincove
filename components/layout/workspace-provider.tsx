'use client';

import * as React from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import type { DateRangeKey } from '@/types';
import { dateRangeSchema } from '@/lib/validation';
import { useToast } from '@/components/ui/toast';

interface WorkspaceContextValue {
  displayName: string;
  email: string;
  currency: string;
  isUpdatingCurrency: boolean;
  updateCurrency: (nextCurrency: string) => Promise<void>;
  dateRange: DateRangeKey;
  setDateRange: (nextRange: DateRangeKey) => void;
}

const WorkspaceContext = React.createContext<WorkspaceContextValue | null>(null);

export interface WorkspaceProviderProps {
  initialDisplayName: string;
  initialEmail: string;
  initialCurrency: string;
  children: React.ReactNode;
}

export function WorkspaceProvider({
  initialDisplayName,
  initialEmail,
  initialCurrency,
  children,
}: WorkspaceProviderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { toast } = useToast();

  const [optimisticCurrency, setOptimisticCurrency] = React.useState<string | null>(null);
  const [isUpdatingCurrency, setIsUpdatingCurrency] = React.useState(false);

  const currency = optimisticCurrency ?? (initialCurrency || 'INR');

  const paramRange = searchParams.get('range');
  const parsedParamRange = dateRangeSchema.safeParse(paramRange);
  const [localDateRange, setLocalDateRange] = React.useState<DateRangeKey>('30d');

  const dateRange: DateRangeKey = parsedParamRange.success
    ? parsedParamRange.data
    : localDateRange;

  const setDateRange = React.useCallback(
    (nextRange: DateRangeKey) => {
      setLocalDateRange(nextRange);
      if (pathname === '/') {
        const params = new URLSearchParams(searchParams.toString());
        params.set('range', nextRange);
        router.replace(`/?${params.toString()}`, { scroll: false });
      }
    },
    [pathname, router, searchParams]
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

        toast({
          variant: 'success',
          title: 'Default currency updated',
          description: `Workspace currency saved as ${nextCurrency}.`,
        });
        router.refresh();
      } catch (err) {
        setOptimisticCurrency(previous);
        toast({
          variant: 'error',
          title: 'Could not save currency',
          description:
            err instanceof Error ? err.message : 'Please try again.',
        });
      } finally {
        setIsUpdatingCurrency(false);
      }
    },
    [currency, optimisticCurrency, router, toast]
  );

  return (
    <WorkspaceContext.Provider
      value={{
        displayName: initialDisplayName,
        email: initialEmail,
        currency,
        isUpdatingCurrency,
        updateCurrency,
        dateRange,
        setDateRange,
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
