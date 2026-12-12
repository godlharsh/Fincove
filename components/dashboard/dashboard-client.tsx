'use client';

import * as React from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  Wallet,
  FileCheck2,
  AlertTriangle,
  ShieldAlert,
  UploadCloud,
  Receipt as ReceiptIcon,
  CheckCircle2,
  CopyCheck,
  ArrowRight,
} from 'lucide-react';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { StatCard } from '@/components/ui/stat-card';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { ReceiptStatusBadge } from '@/components/ui/status-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';

const SpendingOverTimeChart = dynamic(
  () =>
    import('@/components/dashboard/charts').then(
      (mod) => mod.SpendingOverTimeChart
    ),
  { ssr: false, loading: () => <Skeleton className="h-[340px] w-full" /> }
);

const SpendingByCategoryChart = dynamic(
  () =>
    import('@/components/dashboard/charts').then(
      (mod) => mod.SpendingByCategoryChart
    ),
  { ssr: false, loading: () => <Skeleton className="h-[340px] w-full" /> }
);
import { buildDashboardMetrics } from '@/lib/dashboard';
import { getDateRangeLabel, partitionReceipts } from '@/lib/analytics';
import { formatCurrency, formatShortDate, getGreeting } from '@/lib/format';
import type { Policy, Receipt } from '@/types/database';
import type { WorkspacePolicyEvaluation } from '@/lib/policies';
import type { SampleFileEntry } from '@/lib/demo/manifest';
import { TrySamplesCard } from '@/components/demo/try-samples-card';

export interface DashboardClientProps {
  initialReceipts: Receipt[];
  initialPolicyEvaluation: WorkspacePolicyEvaluation;
  samples?: SampleFileEntry[];
  initialError?: string | null;
}

const emptySubscribe = () => () => {};

export function DashboardClient({
  initialReceipts,
  initialPolicyEvaluation,
  samples = [],
  initialError = null,
}: DashboardClientProps) {
  const { displayName, currency, dateRangeFilter } = useWorkspace();

  const [receipts, setReceipts] = React.useState<Receipt[]>(initialReceipts);
  const [policyEvaluation, setPolicyEvaluation] =
    React.useState<WorkspacePolicyEvaluation>(initialPolicyEvaluation);
  const [isLoading, setIsLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(initialError);
  const greeting = React.useSyncExternalStore(
    emptySubscribe,
    () => getGreeting(new Date()),
    () => 'Welcome back'
  );

  const fetchReceipts = React.useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/policies', {
        cache: 'no-store',
      });
      const payload = (await response.json().catch(() => null)) as {
        policies?: Policy[];
        receipts?: Receipt[];
        evaluation?: WorkspacePolicyEvaluation;
        error?: string;
      } | null;

      if (!response.ok || !payload?.evaluation) {
        throw new Error(payload?.error || 'Failed to load dashboard data.');
      }
      setReceipts(payload.receipts ?? []);
      setPolicyEvaluation(payload.evaluation);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load dashboard receipts.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  const metrics = React.useMemo(
    () => buildDashboardMetrics(receipts, currency, dateRangeFilter),
    [receipts, currency, dateRangeFilter]
  );

  const rangeLabel = getDateRangeLabel(dateRangeFilter);

  const columns: DataTableColumn<Receipt>[] = [
    {
      key: 'merchant',
      header: 'Merchant',
      render: (row) => (
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="font-medium text-[var(--color-text-primary)] truncate max-w-[180px]">
              {row.merchant ?? '—'}
            </p>
            {row.is_demo && <Badge variant="neutral">Demo</Badge>}
          </div>
          <p className="text-xs text-[var(--color-text-muted)] truncate max-w-[200px]">
            {row.file_name}
          </p>
        </div>
      ),
    },
    {
      key: 'date',
      header: 'Date',
      render: (row) => (
        <span className="text-[var(--color-text-secondary)] tabular-nums">
          {formatShortDate(row.receipt_date)}
        </span>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      render: (row) => (
        <span className="text-[var(--color-text-secondary)]">
          {row.category ?? '—'}
        </span>
      ),
    },
    {
      key: 'original_amount',
      header: 'Original Amount',
      align: 'right',
      render: (row) => (
        <span className="font-medium text-[var(--color-text-primary)]">
          {row.total_amount !== null
            ? formatCurrency(Number(row.total_amount), row.original_currency)
            : '—'}
        </span>
      ),
    },
    {
      key: 'converted_amount',
      header: 'Converted Amount',
      align: 'right',
      render: (row) => (
        <span className="font-medium text-[var(--color-text-primary)]">
          {row.converted_amount !== null
            ? formatCurrency(
                Number(row.converted_amount),
                row.target_currency || metrics.currency
              )
            : '—'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <ReceiptStatusBadge status={row.status} />,
    },
  ];

  const policyAlertsCount = React.useMemo(() => {
    const eligibleIds = new Set(
      receipts
        .filter((r) => r.status === 'confirmed' || r.status === 'needs_review')
        .map((r) => r.id)
    );
    return policyEvaluation.violatingReceiptIds.filter((id) =>
      eligibleIds.has(id)
    ).length;
  }, [receipts, policyEvaluation.violatingReceiptIds]);

  const attentionCount =
    metrics.needsReviewCount +
    metrics.possibleDuplicatesCount +
    policyAlertsCount;

  const demoIncludedCount = React.useMemo(
    () =>
      partitionReceipts(receipts, {
        dateRange: dateRangeFilter,
        targetCurrency: currency,
      }).included.filter((r) => r.is_demo).length,
    [receipts, dateRangeFilter, currency]
  );

  const spendSublabel = React.useMemo(() => {
    const parts: string[] = [`${metrics.confirmedCount} confirmed`];
    if (demoIncludedCount > 0) {
      parts.push(
        `Includes ${demoIncludedCount} demo receipt${demoIncludedCount === 1 ? '' : 's'}`
      );
    }
    if (metrics.excludedTotalCount > 0) {
      parts.push(
        `${metrics.excludedTotalCount} excluded (${metrics.awaitingReviewCount} awaiting review, ${metrics.unconvertedConfirmedCount} conversion failed)`
      );
    }
    return parts.join(' · ');
  }, [
    demoIncludedCount,
    metrics.awaitingReviewCount,
    metrics.confirmedCount,
    metrics.excludedTotalCount,
    metrics.unconvertedConfirmedCount,
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${greeting}, ${displayName}`}
        description={`Confirmed spending for ${rangeLabel.toLowerCase()} (dated by receipt date).`}
        actions={
          <Link href="/upload">
            <Button
              variant="primary"
              leftIcon={<UploadCloud className="h-4 w-4" />}
            >
              Upload receipts
            </Button>
          </Link>
        }
      />

      {error ? (
        <ErrorState
          title="Could not load dashboard metrics"
          message={error}
          onRetry={() => void fetchReceipts()}
        />
      ) : isLoading ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Skeleton className="h-72 lg:col-span-7" />
            <Skeleton className="h-72 lg:col-span-5" />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Skeleton className="h-64 lg:col-span-8" />
            <Skeleton className="h-64 lg:col-span-4" />
          </div>
        </div>
      ) : (
        <>
          {receipts.length === 0 && samples.length > 0 && (
            <TrySamplesCard
              samples={samples}
              onLoaded={() => void fetchReceipts()}
            />
          )}

          {/* Four Stat Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Total Spend"
              value={
                metrics.confirmedSpend === null
                  ? 'No data yet'
                  : formatCurrency(metrics.confirmedSpend, metrics.currency)
              }
              muted={metrics.confirmedSpend === null}
              icon={<Wallet className="h-4 w-4" />}
              sublabel={spendSublabel}
            />

            <StatCard
              label="Receipts Processed"
              value={metrics.receiptsProcessedCount}
              icon={<FileCheck2 className="h-4 w-4" />}
              sublabel={
                metrics.receiptsCount === 0
                  ? 'No receipts uploaded yet'
                  : `${metrics.confirmedCount} confirmed · ${metrics.receiptsCount} total uploaded`
              }
            />

            <StatCard
              label="Needs Review"
              value={metrics.needsReviewCount}
              icon={<AlertTriangle className="h-4 w-4" />}
              sublabel={
                metrics.needsReviewCount === 0
                  ? 'No receipts flagged for review'
                  : 'Requires manual confirmation'
              }
            />

            <StatCard
              label="Policy Alerts"
              value={policyAlertsCount}
              icon={<ShieldAlert className="h-4 w-4" />}
              sublabel={
                policyEvaluation.totalPolicies === 0 ? (
                  <Link
                    href="/policies"
                    className="font-medium text-[var(--color-accent)] hover:underline"
                  >
                    Not set up · Configure policies →
                  </Link>
                ) : policyAlertsCount > 0 ? (
                  <Link
                    href="/policies"
                    className="font-medium text-[var(--color-warning)] hover:underline"
                  >
                    {policyEvaluation.activePolicies} active rule
                    {policyEvaluation.activePolicies === 1 ? '' : 's'} · View violations →
                  </Link>
                ) : (
                  <Link
                    href="/policies"
                    className="hover:underline text-[var(--color-text-muted)]"
                  >
                    {policyEvaluation.activePolicies} active rule
                    {policyEvaluation.activePolicies === 1 ? '' : 's'} · All clear
                  </Link>
                )
              }
            />
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <SpendingOverTimeChart
                data={metrics.spendingOverTime}
                currency={metrics.currency}
                granularity={metrics.granularity}
              />
            </div>
            <div className="lg:col-span-5">
              <SpendingByCategoryChart
                data={metrics.spendingByCategory}
                currency={metrics.currency}
              />
            </div>
          </div>

          {/* Recent Receipts & Attention Needed */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-8 flex flex-col">
              <CardHeader className="flex-row items-center justify-between gap-3">
                <div>
                  <CardTitle>Recent receipts</CardTitle>
                  <CardDescription>
                    Latest uploaded receipts across your vault
                  </CardDescription>
                </div>
                {metrics.recentReceipts.length > 0 && (
                  <Link
                    href="/receipts"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-hover)]"
                  >
                    View all
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </CardHeader>
              <CardContent className="px-0 pb-2 flex-1">
                {metrics.recentReceipts.length === 0 ? (
                  <EmptyState
                    icon={<ReceiptIcon className="h-5 w-5" />}
                    title="No receipts uploaded yet"
                    description="Upload JPG, PNG, or PDF receipts to track them here."
                    action={
                      <Link href="/upload">
                        <Button
                          variant="primary"
                          size="sm"
                          leftIcon={<UploadCloud className="h-3.5 w-3.5" />}
                        >
                          Upload your first receipt
                        </Button>
                      </Link>
                    }
                  />
                ) : (
                  <DataTable
                    columns={columns}
                    data={metrics.recentReceipts}
                    getRowKey={(row) => row.id}
                  />
                )}
              </CardContent>
            </Card>

            <Card className="lg:col-span-4 flex flex-col">
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>Attention needed</CardTitle>
                  {attentionCount > 0 && (
                    <Badge variant="warning" className="tabular-nums">
                      {attentionCount}
                    </Badge>
                  )}
                </div>
                <CardDescription>
                  Items requiring manual review or duplicate verification
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-1">
                {attentionCount === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/40 px-4 py-8 text-center">
                    <span className="mb-2.5 inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#ECFDF5] text-[var(--color-success)] border border-[#A7F3D0]">
                      <CheckCircle2 className="h-5 w-5" />
                    </span>
                    <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                      All clear
                    </p>
                    <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                      No receipts need review or duplicate checks right now.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {metrics.needsReviewCount > 0 && (
                      <Link
                        href="/review"
                        className="flex items-center justify-between gap-3 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB]/60 px-3.5 py-3 hover:bg-[#FFFBEB] transition-colors duration-150"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--color-warning)]" />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                              Needs review
                            </p>
                            <p className="text-[11px] text-[var(--color-text-muted)]">
                              Receipts flagged for verification
                            </p>
                          </div>
                        </div>
                        <Badge variant="warning" className="tabular-nums shrink-0">
                          {metrics.needsReviewCount}
                        </Badge>
                      </Link>
                    )}

                    {policyAlertsCount > 0 && (
                      <Link
                        href="/policies"
                        className="flex items-center justify-between gap-3 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB]/60 px-3.5 py-3 hover:bg-[#FFFBEB] transition-colors duration-150"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--color-warning)]" />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                              Policy violations
                            </p>
                            <p className="text-[11px] text-[var(--color-text-muted)]">
                              Receipts exceeding active policy rules
                            </p>
                          </div>
                        </div>
                        <Badge variant="warning" className="tabular-nums shrink-0">
                          {policyAlertsCount}
                        </Badge>
                      </Link>
                    )}

                    {metrics.possibleDuplicatesCount > 0 && (
                      <Link
                        href="/review"
                        className="flex items-center justify-between gap-3 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2]/60 px-3.5 py-3 hover:bg-[#FEF2F2] transition-colors duration-150"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CopyCheck className="h-4 w-4 shrink-0 text-[var(--color-danger)]" />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                              Possible duplicates
                            </p>
                            <p className="text-[11px] text-[var(--color-text-muted)]">
                              Matching SHA-256 file hashes detected
                            </p>
                          </div>
                        </div>
                        <Badge variant="danger" className="tabular-nums shrink-0">
                          {metrics.possibleDuplicatesCount}
                        </Badge>
                      </Link>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
