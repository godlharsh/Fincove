'use client';

import * as React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  FileText,
  Eye,
  Trash2,
  UploadCloud,
  Receipt as ReceiptIcon,
  ExternalLink,
  CopyCheck,
  ScanSearch,
  RotateCcw,
  AlertCircle,
  AlertTriangle,
  Info,
  CheckCircle2,
  ClipboardEdit,
  ShieldAlert,
  Split,
  X,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { ReceiptStatusBadge } from '@/components/ui/status-badge';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { useToast } from '@/components/ui/toast';
import {
  formatCurrency,
  formatDateTime,
  formatFileSize,
  formatShortDate,
} from '@/lib/format';
import type {
  FieldConfidence,
  Member,
  Receipt,
  ReceiptLineItem,
  ValidationFlag,
} from '@/types/database';
import type { ReceiptWithUrl } from '@/types';
import type { ReceiptPolicySummary, WorkspacePolicyEvaluation } from '@/lib/policies';
import type { SplitGroupWithShares, SplitsWorkspaceData } from '@/lib/splits';
import { isProcessingReceiptStale } from '@/lib/ai/constants';
import { cn } from '@/lib/cn';

const SplitReceiptDialog = dynamic(
  () =>
    import('@/components/splits/split-receipt-dialog').then(
      (mod) => mod.SplitReceiptDialog
    ),
  { ssr: false }
);

export interface ReceiptsClientProps {
  initialReceipts: ReceiptWithUrl[];
  initialPolicyByReceiptId?: Record<string, ReceiptPolicySummary>;
  initialMembers?: Member[];
  initialSplits?: SplitGroupWithShares[];
  initialError?: string | null;
}

function getConfidenceBadge(
  value: string | number | null | undefined,
  confidence: number | undefined
): { label: string; variant: BadgeVariant } {
  if (value === null || value === undefined || value === '') {
    return { label: 'Not found', variant: 'neutral' };
  }
  if (typeof confidence !== 'number' || !Number.isFinite(confidence)) {
    return { label: 'Extracted', variant: 'neutral' };
  }
  const pct = Math.round(confidence * 100);
  if (confidence >= 0.85) return { label: `High ${pct}%`, variant: 'success' };
  if (confidence >= 0.6) return { label: `Medium ${pct}%`, variant: 'warning' };
  return { label: `Low ${pct}%`, variant: 'danger' };
}

function getFlagSummary(flags: ValidationFlag[] | null) {
  const list = Array.isArray(flags) ? flags : [];
  const errors = list.filter((f) => f.severity === 'error').length;
  const warnings = list.filter((f) => f.severity === 'warning').length;
  return { total: list.length, errors, warnings, list };
}

export function ReceiptsClient({
  initialReceipts,
  initialPolicyByReceiptId = {},
  initialMembers = [],
  initialSplits = [],
  initialError = null,
}: ReceiptsClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();

  const [members, setMembers] = React.useState<Member[]>(initialMembers);
  const [splits, setSplits] = React.useState<SplitGroupWithShares[]>(initialSplits);
  const [splitTargetReceipt, setSplitTargetReceipt] =
    React.useState<ReceiptWithUrl | null>(null);

  const splitByReceiptId = React.useMemo(
    () => new Map(splits.map((s) => [s.receipt_id, s])),
    [splits]
  );

  const categoryFilter = searchParams.get('category')?.trim() || '';
  const merchantFilter = searchParams.get('merchant')?.trim() || '';
  const currencyFilter = searchParams.get('currency')?.trim().toUpperCase() || '';
  const statusFilter = searchParams.get('status')?.trim() || '';
  const fromDateFilter = searchParams.get('from_date')?.trim() || '';
  const toDateFilter = searchParams.get('to_date')?.trim() || '';
  const idsFilterRaw = searchParams.get('ids')?.trim() || '';
  const idsFilterSet = React.useMemo(() => {
    if (!idsFilterRaw) return null;
    const parts = idsFilterRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.length > 0 ? new Set(parts) : null;
  }, [idsFilterRaw]);

  const [receipts, setReceipts] =
    React.useState<ReceiptWithUrl[]>(initialReceipts);
  const [policyByReceiptId, setPolicyByReceiptId] = React.useState<
    Record<string, ReceiptPolicySummary>
  >(initialPolicyByReceiptId);

  const updateFilterParam = React.useCallback(
    (key: 'category' | 'merchant' | 'currency' | 'status', value: string) => {
      const params = new URLSearchParams(searchParams.toString());
      const trimmed = value.trim();
      if (trimmed) {
        params.set(key, trimmed);
      } else {
        params.delete(key);
      }
      const qs = params.toString();
      router.replace(qs ? `/receipts?${qs}` : '/receipts', { scroll: false });
    },
    [router, searchParams]
  );

  const clearFilters = React.useCallback(() => {
    router.replace('/receipts', { scroll: false });
  }, [router]);

  const categoryOptions = React.useMemo(() => {
    const set = new Set<string>();
    for (const r of receipts) {
      set.add(r.category?.trim() || 'Uncategorized');
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [receipts]);

  const filteredReceipts = React.useMemo(() => {
    return receipts.filter((r) => {
      if (idsFilterSet && !idsFilterSet.has(r.id)) {
        return false;
      }
      if (categoryFilter) {
        const cat = r.category?.trim() || 'Uncategorized';
        if (cat.toLowerCase() !== categoryFilter.toLowerCase()) return false;
      }
      if (merchantFilter) {
        const merch = r.merchant?.trim() || 'Unknown merchant';
        if (!merch.toLowerCase().includes(merchantFilter.toLowerCase())) {
          return false;
        }
      }
      if (currencyFilter) {
        const orig = (r.original_currency || '').trim().toUpperCase();
        if (orig !== currencyFilter) return false;
      }
      if (statusFilter && r.status !== statusFilter) {
        return false;
      }
      if (fromDateFilter) {
        if (!r.receipt_date || r.receipt_date < fromDateFilter) return false;
      }
      if (toDateFilter) {
        if (!r.receipt_date || r.receipt_date > toDateFilter) return false;
      }
      return true;
    });
  }, [
    receipts,
    idsFilterSet,
    categoryFilter,
    merchantFilter,
    currencyFilter,
    statusFilter,
    fromDateFilter,
    toDateFilter,
  ]);

  const hasActiveFilters = Boolean(
    idsFilterSet ||
      categoryFilter ||
      merchantFilter ||
      currencyFilter ||
      statusFilter ||
      fromDateFilter ||
      toDateFilter
  );
  const [isLoading, setIsLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(initialError);
  const [scanningIds, setScanningIds] = React.useState<Record<string, boolean>>({});

  const [viewerReceiptId, setViewerReceiptId] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] =
    React.useState<ReceiptWithUrl | null>(null);
  const [isDeleting, setIsDeleting] = React.useState(false);

  const viewerReceipt = React.useMemo(
    () => receipts.find((r) => r.id === viewerReceiptId) ?? null,
    [receipts, viewerReceiptId]
  );

  const loadReceipts = React.useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    setError(null);
    try {
      const [response, policiesRes] = await Promise.all([
        fetch('/api/receipts', { cache: 'no-store' }),
        fetch('/api/policies', { cache: 'no-store' }),
      ]);
      const payload = (await response.json().catch(() => null)) as {
        receipts?: ReceiptWithUrl[];
        error?: string;
      } | null;
      const policiesPayload = (await policiesRes.json().catch(() => null)) as {
        evaluation?: WorkspacePolicyEvaluation;
      } | null;

      if (!response.ok) {
        throw new Error(payload?.error || 'Failed to load receipts.');
      }

      setReceipts(payload?.receipts ?? []);
      if (policiesRes.ok && policiesPayload?.evaluation?.byReceiptId) {
        setPolicyByReceiptId(policiesPayload.evaluation.byReceiptId);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to fetch receipts.'
      );
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  const hasInFlightReceipts = React.useMemo(
    () =>
      receipts.some(
        (r) =>
          r.status === 'uploaded' ||
          (r.status === 'processing' && !isProcessingReceiptStale(r.updated_at))
      ),
    [receipts]
  );

  React.useEffect(() => {
    if (!hasInFlightReceipts) return;
    const timer = setInterval(() => {
      void loadReceipts(true);
    }, 3000);
    return () => clearInterval(timer);
  }, [hasInFlightReceipts, loadReceipts]);

  const handleScanReceipt = async (row: ReceiptWithUrl) => {
    if (scanningIds[row.id]) return;
    setScanningIds((prev) => ({ ...prev, [row.id]: true }));
    setReceipts((prev) =>
      prev.map((item) =>
        item.id === row.id
          ? { ...item, status: 'processing', extraction_error: null }
          : item
      )
    );

    try {
      const response = await fetch(`/api/receipts/${row.id}/extract`, {
        method: 'POST',
      });
      const payload = (await response.json().catch(() => null)) as {
        receipt?: Receipt;
        line_items?: ReceiptLineItem[];
        error?: string;
        code?: string | null;
        retryAfterSeconds?: number | null;
      } | null;

      if (response.status === 409 && payload?.code === 'ALREADY_PROCESSING') {
        await loadReceipts(true);
        toast({
          variant: 'info',
          title: 'Scan already in progress',
          description: `${row.file_name} is currently being scanned.`,
        });
        return;
      }

      if (!response.ok) {
        if (payload?.receipt) {
          setReceipts((prev) =>
            prev.map((item) =>
              item.id === row.id ? { ...item, ...payload.receipt } : item
            )
          );
        }
        const message =
          response.status === 429 && payload?.retryAfterSeconds
            ? `Gemini API rate limit reached. Try retrying in ${payload.retryAfterSeconds}s.`
            : payload?.error || 'AI extraction failed.';
        throw new Error(message);
      }

      await loadReceipts(true);
      toast({
        variant: 'success',
        title: 'Receipt scanned',
        description: `${row.file_name} is ready for review.`,
      });
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Scan failed',
        description:
          err instanceof Error ? err.message : 'Could not extract receipt.',
      });
      await loadReceipts(true);
    } finally {
      setScanningIds((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);

    try {
      const response = await fetch(`/api/receipts/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;

      if (!response.ok) {
        throw new Error(payload?.error || 'Failed to delete receipt.');
      }

      setReceipts((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      if (viewerReceiptId === deleteTarget.id) {
        setViewerReceiptId(null);
      }

      toast({
        variant: 'success',
        title: 'Receipt deleted',
        description: `${deleteTarget.file_name} and its stored file were removed.`,
      });
      setDeleteTarget(null);
    } catch (err) {
      toast({
        variant: 'error',
        title: 'Could not delete receipt',
        description:
          err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const columns: DataTableColumn<ReceiptWithUrl>[] = [
    {
      key: 'preview',
      header: 'Preview',
      render: (row) => {
        const isImage = row.mime_type.startsWith('image/');
        const summary = getFlagSummary(row.validation_flags);
        const hasIssue =
          row.status === 'failed' || summary.errors > 0 || summary.warnings > 0;

        return (
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'h-8 w-1 rounded-full shrink-0',
                row.status === 'failed' || summary.errors > 0
                  ? 'bg-[var(--color-danger)]'
                  : summary.warnings > 0
                    ? 'bg-[var(--color-warning)]'
                    : hasIssue
                      ? 'bg-[var(--color-warning)]'
                      : 'bg-transparent'
              )}
              aria-hidden="true"
            />
            <button
              type="button"
              onClick={() => setViewerReceiptId(row.id)}
              aria-label={`Preview ${row.file_name}`}
              className="h-11 w-11 overflow-hidden rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)] flex items-center justify-center hover:border-[var(--color-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] transition-colors duration-150 cursor-pointer"
            >
              {isImage && row.signedUrl ? (
                <Image
                  src={row.signedUrl}
                  alt={row.file_name}
                  width={44}
                  height={44}
                  unoptimized
                  className="h-full w-full object-cover"
                />
              ) : (
                <FileText className="h-5 w-5 text-[var(--color-navy)]" />
              )}
            </button>
          </div>
        );
      },
    },
    {
      key: 'merchant',
      header: 'Merchant / File',
      render: (row) => (
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setViewerReceiptId(row.id)}
              className="truncate max-w-[200px] sm:max-w-[260px] text-left font-medium text-[var(--color-text-primary)] hover:text-[var(--color-accent)] focus-visible:outline-none focus-visible:underline cursor-pointer"
            >
              {row.merchant ?? row.file_name}
            </button>
            {row.is_demo && <Badge variant="neutral">Demo</Badge>}
            {row.duplicate_of && (
              <Badge variant="danger">
                <CopyCheck className="h-3 w-3" />
                Duplicate
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[var(--color-text-muted)] truncate max-w-[240px]">
            {row.merchant ? `${row.file_name} · ` : ''}
            {formatFileSize(row.file_size)}
          </p>
        </div>
      ),
    },
    {
      key: 'date',
      header: 'Date',
      render: (row) => (
        <span className="text-sm text-[var(--color-text-secondary)] tabular-nums">
          {formatShortDate(row.receipt_date)}
        </span>
      ),
    },
    {
      key: 'original_amount',
      header: 'Original amount',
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
      header: 'Converted amount',
      align: 'right',
      render: (row) => (
        <div className="flex flex-col items-end">
          <span className="font-medium text-[var(--color-text-primary)]">
            {row.converted_amount !== null
              ? formatCurrency(
                  Number(row.converted_amount),
                  row.target_currency || 'INR'
                )
              : '—'}
          </span>
          {row.conversion_error && (
            <span className="text-[11px] text-[var(--color-danger)]">
              Conversion failed
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      render: (row) => (
        <span className="text-sm text-[var(--color-text-secondary)]">
          {row.category ?? '—'}
        </span>
      ),
    },
    {
      key: 'flags',
      header: 'Flags',
      render: (row) => {
        const summary = getFlagSummary(row.validation_flags);
        const policySummary = policyByReceiptId[row.id];
        const policyCount = policySummary?.violations.length ?? 0;

        if (row.status === 'uploaded' || row.status === 'processing') {
          return <span className="text-xs text-[var(--color-text-muted)]">—</span>;
        }
        if (row.status === 'failed') {
          return (
            <Badge variant="danger">
              <AlertCircle className="h-3 w-3" />
              Error
            </Badge>
          );
        }

        const flagBadge =
          summary.total === 0 ? (
            <Badge variant="success">
              <CheckCircle2 className="h-3 w-3" />
              0 flags
            </Badge>
          ) : (
            <Badge
              variant={
                summary.errors > 0
                  ? 'danger'
                  : summary.warnings > 0
                    ? 'warning'
                    : 'neutral'
              }
              className="tabular-nums"
            >
              {summary.errors > 0 ? (
                <AlertCircle className="h-3 w-3" />
              ) : (
                <AlertTriangle className="h-3 w-3" />
              )}
              {summary.total} flag{summary.total > 1 ? 's' : ''}
            </Badge>
          );

        const existingSplit = splitByReceiptId.get(row.id);

        return (
          <div className="flex flex-wrap items-center gap-1.5">
            {flagBadge}
            {policyCount > 0 && (
              <Badge variant="warning" className="tabular-nums">
                <ShieldAlert className="h-3 w-3" />
                {policyCount} policy
              </Badge>
            )}
            {existingSplit?.needs_attention && (
              <Badge variant="warning">Split attention</Badge>
            )}
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <ReceiptStatusBadge status={row.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => {
        const isStaleProcessing =
          row.status === 'processing' &&
          isProcessingReceiptStale(row.updated_at);
        const isScanning =
          Boolean(scanningIds[row.id]) ||
          (row.status === 'processing' && !isStaleProcessing);
        const canScan =
          row.status === 'uploaded' ||
          row.status === 'failed' ||
          isStaleProcessing;

        return (
          <div className="inline-flex items-center justify-end gap-1">
            {canScan && (
              <Button
                variant="outline"
                size="sm"
                isLoading={isScanning}
                disabled={isScanning}
                onClick={() => void handleScanReceipt(row)}
                className="min-h-[40px]"
                leftIcon={
                  row.status === 'failed' || isStaleProcessing ? (
                    <RotateCcw className="h-3.5 w-3.5" />
                  ) : (
                    <ScanSearch className="h-3.5 w-3.5" />
                  )
                }
              >
                {row.status === 'failed' || isStaleProcessing
                  ? 'Retry scan'
                  : 'Scan'}
              </Button>
            )}
            <Link href={`/receipts/${row.id}/review?from=receipts`}>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[40px]"
                leftIcon={<ClipboardEdit className="h-3.5 w-3.5" />}
              >
                Review
              </Button>
            </Link>
            {row.status === 'confirmed' &&
              row.converted_amount !== null &&
              Number(row.converted_amount) > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSplitTargetReceipt(row)}
                  className="min-h-[40px]"
                  leftIcon={<Split className="h-3.5 w-3.5" />}
                >
                  {splitByReceiptId.has(row.id) ? 'Edit split' : 'Split'}
                </Button>
              )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setViewerReceiptId(row.id)}
              aria-label={`Open ${row.file_name}`}
              className="min-h-[40px] min-w-[40px]"
              leftIcon={<Eye className="h-4 w-4" />}
            >
              <span className="hidden xl:inline">View</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDeleteTarget(row)}
              aria-label={`Delete ${row.file_name}`}
              className="min-h-[40px] min-w-[40px] text-[var(--color-danger)] hover:bg-[#FEF2F2] hover:text-[var(--color-danger)]"
              leftIcon={<Trash2 className="h-4 w-4" />}
            >
              <span className="hidden xl:inline">Delete</span>
            </Button>
          </div>
        );
      },
    },
  ];

  const renderConfidenceRow = (
    label: string,
    displayValue: string,
    rawValue: string | number | null | undefined,
    confidenceKey: keyof FieldConfidence
  ) => {
    const conf = viewerReceipt?.field_confidence?.[confidenceKey];
    const badge = getConfidenceBadge(rawValue, conf);

    return (
      <div className="flex items-start justify-between gap-3 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2.5">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--color-text-muted)]">
            {label}
          </p>
          <p
            className={cn(
              'mt-0.5 text-sm font-medium break-words',
              rawValue === null || rawValue === undefined || rawValue === ''
                ? 'text-[var(--color-text-muted)]'
                : 'text-[var(--color-text-primary)]'
            )}
          >
            {displayValue}
          </p>
        </div>
        <Badge variant={badge.variant} className="shrink-0 mt-0.5 tabular-nums">
          {badge.label}
        </Badge>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Receipts"
        description="Browse, scan, inspect extracted fields, and manage receipt files in your vault."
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
          title="Could not load receipts"
          message={error}
          onRetry={() => void loadReceipts()}
        />
      ) : isLoading ? (
        <Card className="p-5 space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </Card>
      ) : receipts.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ReceiptIcon className="h-5 w-5" />}
            title="Your receipt vault is empty"
            description="Upload JPG, PNG, or PDF receipts to preview and scan them here."
            action={
              <Link href="/upload">
                <Button
                  variant="primary"
                  leftIcon={<UploadCloud className="h-4 w-4" />}
                >
                  Upload your first receipt
                </Button>
              </Link>
            }
          />
        </Card>
      ) : (
        <div className="space-y-4">
          <Card className="p-3.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-[180px] flex-1">
                <input
                  type="search"
                  aria-label="Filter receipts by merchant"
                  placeholder="Filter by merchant..."
                  value={merchantFilter}
                  onChange={(e) => updateFilterParam('merchant', e.target.value)}
                  className="h-10 w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                />
              </div>

              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => updateFilterParam('category', e.target.value)}
                className="h-10 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              >
                <option value="">All categories</option>
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => updateFilterParam('status', e.target.value)}
                className="h-10 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              >
                <option value="">All statuses</option>
                <option value="confirmed">Confirmed</option>
                <option value="needs_review">Needs Review</option>
                <option value="uploaded">Uploaded</option>
                <option value="processing">Processing</option>
                <option value="failed">Failed</option>
              </select>

              {hasActiveFilters && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearFilters}
                  leftIcon={<X className="h-3.5 w-3.5" />}
                >
                  Clear filters
                </Button>
              )}

              <span className="ml-auto text-xs text-[var(--color-text-muted)] tabular-nums">
                Showing {filteredReceipts.length} of {receipts.length}
              </span>
            </div>
          </Card>

          {filteredReceipts.length === 0 ? (
            <Card>
              <EmptyState
                icon={<ReceiptIcon className="h-5 w-5" />}
                title="No matching receipts"
                description="No receipts match the current filters."
                action={
                  <Button variant="outline" onClick={clearFilters}>
                    Clear filters
                  </Button>
                }
              />
            </Card>
          ) : (
            <Card className="overflow-hidden">
              <DataTable
                columns={columns}
                data={filteredReceipts}
                getRowKey={(row) => row.id}
              />
            </Card>
          )}
        </div>
      )}

      {/* Read-Only Receipt Detail & Preview Dialog */}
      <Dialog
        open={Boolean(viewerReceipt)}
        onClose={() => setViewerReceiptId(null)}
        title={viewerReceipt?.merchant || viewerReceipt?.file_name || 'Receipt details'}
        description={
          viewerReceipt
            ? `${viewerReceipt.file_name} · ${formatFileSize(viewerReceipt.file_size)} · Uploaded ${formatDateTime(viewerReceipt.created_at)}`
            : undefined
        }
        maxWidthClassName="max-w-5xl"
        footer={
          viewerReceipt && (
            <>
              <Link href={`/receipts/${viewerReceipt.id}/review?from=receipts`}>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<ClipboardEdit className="h-3.5 w-3.5" />}
                >
                  Open in Review
                </Button>
              </Link>
              {(viewerReceipt.status === 'uploaded' || viewerReceipt.status === 'failed') && (
                <Button
                  variant="outline"
                  size="sm"
                  isLoading={Boolean(scanningIds[viewerReceipt.id])}
                  onClick={() => void handleScanReceipt(viewerReceipt)}
                  leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                >
                  {viewerReceipt.status === 'failed' ? 'Retry scan' : 'Scan receipt'}
                </Button>
              )}
              {viewerReceipt.signedUrl && (
                <a
                  href={viewerReceipt.signedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Button
                    variant="outline"
                    size="sm"
                    rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
                  >
                    Open in new tab
                  </Button>
                </a>
              )}
              <Button
                variant="danger"
                size="sm"
                onClick={() => setDeleteTarget(viewerReceipt)}
                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
              >
                Delete
              </Button>
            </>
          )
        }
      >
        {viewerReceipt && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left: Original file preview */}
            <div className="lg:col-span-6 space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-muted)]">
                <ReceiptStatusBadge status={viewerReceipt.status} />
                {viewerReceipt.is_demo && <Badge variant="neutral">Demo</Badge>}
                {viewerReceipt.detected_language && (
                  <Badge variant="neutral">
                    Language: {viewerReceipt.detected_language}
                  </Badge>
                )}
                {viewerReceipt.image_quality && (
                  <Badge
                    variant={
                      viewerReceipt.image_quality === 'good'
                        ? 'success'
                        : viewerReceipt.image_quality === 'poor'
                          ? 'warning'
                          : 'danger'
                    }
                  >
                    Quality: {viewerReceipt.image_quality}
                  </Badge>
                )}
              </div>

              {!viewerReceipt.signedUrl ? (
                <ErrorState
                  title="Preview unavailable"
                  message="Could not generate a signed storage URL for this file."
                />
              ) : viewerReceipt.mime_type.startsWith('image/') ? (
                <div className="flex items-center justify-center rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-3 max-h-[60vh] overflow-auto">
                  <Image
                    src={viewerReceipt.signedUrl}
                    alt={viewerReceipt.file_name}
                    width={1200}
                    height={900}
                    unoptimized
                    className="max-h-[55vh] w-auto h-auto rounded-[6px] object-contain"
                  />
                </div>
              ) : (
                <iframe
                  src={viewerReceipt.signedUrl}
                  title={viewerReceipt.file_name}
                  className="h-[58vh] w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]"
                />
              )}

              <p className="text-[11px] font-mono text-[var(--color-text-muted)] break-all">
                SHA-256: {viewerReceipt.file_hash}
              </p>
            </div>

            {/* Right: Extracted fields, validation flags, duplicate link, line items */}
            <div className="lg:col-span-6 space-y-5">
              {viewerReceipt.status === 'failed' && viewerReceipt.extraction_error && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-danger)]" />
                  <div>
                    <p className="font-semibold">Extraction failed</p>
                    <p className="mt-0.5">{viewerReceipt.extraction_error}</p>
                  </div>
                </div>
              )}

              {/* Duplicate link */}
              {viewerReceipt.duplicate_of && (
                <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2]/60 p-3 text-xs">
                  <div className="flex items-start gap-2 min-w-0 text-[#991B1B]">
                    <CopyCheck className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-danger)]" />
                    <div className="min-w-0">
                      <p className="font-semibold">Possible duplicate detected</p>
                      <p className="mt-0.5 truncate">
                        Matches{' '}
                        <span className="font-medium">
                          {viewerReceipt.duplicate_receipt?.merchant ||
                            viewerReceipt.duplicate_receipt?.file_name ||
                            viewerReceipt.duplicate_of}
                        </span>
                        {viewerReceipt.duplicate_receipt?.receipt_date
                          ? ` (${formatShortDate(viewerReceipt.duplicate_receipt.receipt_date)})`
                          : ''}
                      </p>
                    </div>
                  </div>
                  {receipts.some((r) => r.id === viewerReceipt.duplicate_of) && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setViewerReceiptId(viewerReceipt.duplicate_of)
                      }
                    >
                      Open original
                    </Button>
                  )}
                </div>
              )}

              {/* Policy violations */}
              {(policyByReceiptId[viewerReceipt.id]?.violations.length ?? 0) > 0 && (
                <div className="space-y-1.5 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <ShieldAlert className="h-4 w-4 text-[var(--color-warning)]" />
                      Policy violations
                    </span>
                    <Link href="/policies" className="font-semibold underline">
                      Policies
                    </Link>
                  </div>
                  <ul className="space-y-1">
                    {policyByReceiptId[viewerReceipt.id].violations.map((v) => (
                      <li key={v.policy_id}>
                        <strong>{v.policy_name}:</strong> {v.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Extracted fields (read-only) */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
                  Extracted fields
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {renderConfidenceRow(
                    'Merchant',
                    viewerReceipt.merchant ?? 'Not found',
                    viewerReceipt.merchant,
                    'merchant'
                  )}
                  {renderConfidenceRow(
                    'Receipt date',
                    viewerReceipt.receipt_date
                      ? formatShortDate(viewerReceipt.receipt_date)
                      : 'Not found',
                    viewerReceipt.receipt_date,
                    'receipt_date'
                  )}
                  {renderConfidenceRow(
                    'Total amount',
                    viewerReceipt.total_amount !== null
                      ? formatCurrency(
                          Number(viewerReceipt.total_amount),
                          viewerReceipt.original_currency
                        )
                      : 'Not found',
                    viewerReceipt.total_amount,
                    'total_amount'
                  )}
                  {renderConfidenceRow(
                    'Currency',
                    viewerReceipt.original_currency ?? 'Not found',
                    viewerReceipt.original_currency,
                    'original_currency'
                  )}
                  {renderConfidenceRow(
                    'Tax amount',
                    viewerReceipt.tax_amount !== null
                      ? formatCurrency(
                          Number(viewerReceipt.tax_amount),
                          viewerReceipt.original_currency
                        )
                      : 'Not found',
                    viewerReceipt.tax_amount,
                    'tax_amount'
                  )}
                  {renderConfidenceRow(
                    'Category',
                    viewerReceipt.category ?? 'Not found',
                    viewerReceipt.category,
                    'category'
                  )}
                </div>
              </div>

              {/* Conversion summary */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
                  Currency conversion
                </h3>
                {viewerReceipt.conversion_error ? (
                  <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2]/70 px-3 py-2.5 text-xs text-[#991B1B]">
                    {viewerReceipt.conversion_error}
                  </div>
                ) : viewerReceipt.converted_amount !== null &&
                  viewerReceipt.total_amount !== null ? (
                  <div className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/50 px-3 py-2.5 text-xs space-y-1">
                    <p className="font-medium text-[var(--color-text-primary)] tabular-nums">
                      {formatCurrency(
                        Number(viewerReceipt.total_amount),
                        viewerReceipt.original_currency
                      )}{' '}
                      →{' '}
                      {formatCurrency(
                        Number(viewerReceipt.converted_amount),
                        viewerReceipt.target_currency || 'INR'
                      )}
                    </p>
                    <p className="text-[var(--color-text-muted)] tabular-nums">
                      Rate {viewerReceipt.exchange_rate ?? '—'} on{' '}
                      {viewerReceipt.rate_date
                        ? formatShortDate(viewerReceipt.rate_date)
                        : '—'}{' '}
                      · Exchange rates: Frankfurter (frankfurter.dev)
                    </p>
                  </div>
                ) : (
                  <div className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/50 px-3 py-2.5 text-xs text-[var(--color-text-muted)]">
                    Pending amount, currency, or receipt date.
                  </div>
                )}
              </div>

              {/* Validation flags */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
                  Validation flags
                </h3>
                {(() => {
                  const summary = getFlagSummary(viewerReceipt.validation_flags);
                  if (summary.total === 0) {
                    return (
                      <div className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/50 px-3 py-2.5 text-xs text-[var(--color-text-muted)]">
                        {viewerReceipt.extracted_at
                          ? 'No validation issues detected.'
                          : 'Not scanned yet.'}
                      </div>
                    );
                  }
                  return (
                    <ul className="space-y-2">
                      {summary.list.map((flag, idx) => (
                        <li
                          key={`${flag.code}-${idx}`}
                          className={cn(
                            'flex items-start gap-2 rounded-[8px] border px-3 py-2 text-xs',
                            flag.severity === 'error'
                              ? 'border-[#FECACA] bg-[#FEF2F2]/70 text-[#991B1B]'
                              : flag.severity === 'warning'
                                ? 'border-[#FDE68A] bg-[#FFFBEB]/80 text-[#92400E]'
                                : 'border-[var(--color-border)] bg-[var(--color-surface-muted)]/50 text-[var(--color-text-secondary)]'
                          )}
                        >
                          {flag.severity === 'error' ? (
                            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--color-danger)]" />
                          ) : flag.severity === 'warning' ? (
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--color-warning)]" />
                          ) : (
                            <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--color-accent)]" />
                          )}
                          <span className="min-w-0 flex-1">{flag.message}</span>
                        </li>
                      ))}
                    </ul>
                  );
                })()}
              </div>

              {/* Line items table */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
                  Line items ({viewerReceipt.line_items?.length ?? 0})
                </h3>
                {!viewerReceipt.line_items || viewerReceipt.line_items.length === 0 ? (
                  <div className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/50 px-3 py-2.5 text-xs text-[var(--color-text-muted)]">
                    No line items extracted.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-[8px] border border-[var(--color-border)]">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-muted)]/70">
                          <th className="px-3 py-2 font-semibold text-[var(--color-text-muted)]">
                            Description
                          </th>
                          <th className="px-3 py-2 text-right font-semibold text-[var(--color-text-muted)]">
                            Qty
                          </th>
                          <th className="px-3 py-2 text-right font-semibold text-[var(--color-text-muted)]">
                            Unit
                          </th>
                          <th className="px-3 py-2 text-right font-semibold text-[var(--color-text-muted)]">
                            Amount
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-border)]">
                        {viewerReceipt.line_items.map((item) => (
                          <tr key={item.id}>
                            <td className="px-3 py-2 text-[var(--color-text-primary)]">
                              {item.description ?? '—'}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-[var(--color-text-secondary)]">
                              {item.quantity !== null ? item.quantity : '—'}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-[var(--color-text-secondary)]">
                              {item.unit_price !== null
                                ? formatCurrency(
                                    Number(item.unit_price),
                                    viewerReceipt.original_currency
                                  )
                                : '—'}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums font-medium text-[var(--color-text-primary)]">
                              {item.amount !== null
                                ? formatCurrency(
                                    Number(item.amount),
                                    viewerReceipt.original_currency
                                  )
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        title="Delete receipt?"
        description="This permanently removes both the database record and the stored file."
        maxWidthClassName="max-w-md"
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              isLoading={isDeleting}
              onClick={() => void handleConfirmDelete()}
            >
              {isDeleting ? 'Deleting...' : 'Delete permanently'}
            </Button>
          </>
        }
      >
        {deleteTarget && (
          <div className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/60 p-3.5 text-sm">
            <p className="font-medium text-[var(--color-text-primary)] break-all">
              {deleteTarget.file_name}
            </p>
            <p className="mt-1 text-xs text-[var(--color-text-muted)]">
              {formatFileSize(deleteTarget.file_size)} · Uploaded{' '}
              {formatDateTime(deleteTarget.created_at)}
            </p>
          </div>
        )}
      </Dialog>
      {/* Split Receipt Dialog */}
      <SplitReceiptDialog
        open={Boolean(splitTargetReceipt)}
        onClose={() => setSplitTargetReceipt(null)}
        receipt={splitTargetReceipt}
        members={members}
        existingSplit={
          splitTargetReceipt
            ? (splitByReceiptId.get(splitTargetReceipt.id) ?? null)
            : null
        }
        onMembersChanged={setMembers}
        onSaved={(workspace?: SplitsWorkspaceData) => {
          if (workspace) {
            setMembers(workspace.members);
            setSplits(workspace.splits);
          } else {
            void fetch('/api/splits', { cache: 'no-store' })
              .then((r) => r.json())
              .then((d: SplitsWorkspaceData) => {
                if (d?.members) setMembers(d.members);
                if (d?.splits) setSplits(d.splits);
              })
              .catch(() => {});
          }
        }}
      />
    </div>
  );
}
