'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  CopyCheck,
  ArrowRight,
  UploadCloud,
  ShieldAlert,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { formatCurrency, formatShortDate } from '@/lib/format';
import type { ValidationFlag } from '@/types/database';
import type { ReceiptWithUrl } from '@/types';
import type { ReceiptPolicySummary, WorkspacePolicyEvaluation } from '@/lib/policies';

export interface ReviewQueueClientProps {
  initialReceipts: ReceiptWithUrl[];
  initialPolicyByReceiptId?: Record<string, ReceiptPolicySummary>;
  initialError?: string | null;
}

function getFlagSummary(flags: ValidationFlag[] | null) {
  const list = Array.isArray(flags) ? flags : [];
  const errors = list.filter((f) => f.severity === 'error').length;
  const warnings = list.filter((f) => f.severity === 'warning').length;
  return { total: list.length, errors, warnings };
}

export function ReviewQueueClient({
  initialReceipts,
  initialPolicyByReceiptId = {},
  initialError = null,
}: ReviewQueueClientProps) {
  const router = useRouter();
  const [receipts, setReceipts] = React.useState<ReceiptWithUrl[]>(initialReceipts);
  const [policyByReceiptId, setPolicyByReceiptId] = React.useState<
    Record<string, ReceiptPolicySummary>
  >(initialPolicyByReceiptId);
  const [error, setError] = React.useState<string | null>(initialError);

  const reloadQueue = React.useCallback(async () => {
    setError(null);
    try {
      const [receiptsRes, policiesRes] = await Promise.all([
        fetch('/api/receipts', { cache: 'no-store' }),
        fetch('/api/policies', { cache: 'no-store' }),
      ]);
      const receiptsPayload = (await receiptsRes.json().catch(() => null)) as {
        receipts?: ReceiptWithUrl[];
        error?: string;
      } | null;
      const policiesPayload = (await policiesRes.json().catch(() => null)) as {
        evaluation?: WorkspacePolicyEvaluation;
      } | null;

      if (!receiptsRes.ok) {
        throw new Error(receiptsPayload?.error || 'Failed to load review queue.');
      }
      setReceipts(
        (receiptsPayload?.receipts ?? []).filter(
          (r) => r.status === 'needs_review'
        )
      );
      if (policiesRes.ok && policiesPayload?.evaluation?.byReceiptId) {
        setPolicyByReceiptId(policiesPayload.evaluation.byReceiptId);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to refresh review queue.'
      );
    }
  }, []);

  const columns: DataTableColumn<ReceiptWithUrl>[] = [
    {
      key: 'merchant',
      header: 'Merchant',
      render: (row) => (
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium text-[var(--color-text-primary)] truncate max-w-[220px]">
              {row.merchant ?? '—'}
            </span>
            {row.is_demo && <Badge variant="neutral">Demo</Badge>}
            {row.duplicate_of && (
              <Badge variant="danger">
                <CopyCheck className="h-3 w-3" />
                Duplicate
              </Badge>
            )}
          </div>
          <p className="text-xs text-[var(--color-text-muted)] truncate max-w-[240px]">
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
      key: 'amount',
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
      header: 'Converted',
      align: 'right',
      render: (row) => (
        <span className="text-[var(--color-text-secondary)]">
          {row.converted_amount !== null
            ? formatCurrency(
                Number(row.converted_amount),
                row.target_currency || 'INR'
              )
            : '—'}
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
        const unevalCount = policySummary?.unevaluated.length ?? 0;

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

        return (
          <div className="flex flex-wrap items-center gap-1.5">
            {flagBadge}
            {policyCount > 0 && (
              <Badge variant="warning" className="tabular-nums">
                <ShieldAlert className="h-3 w-3" />
                {policyCount} policy
              </Badge>
            )}
            {policyCount === 0 && unevalCount > 0 && (
              <Badge variant="neutral">Policy FX pending</Badge>
            )}
          </div>
        );
      },
    },
    {
      key: 'action',
      header: '',
      align: 'right',
      render: (row) => (
        <Link
          href={`/receipts/${row.id}/review?from=review`}
          onClick={(e) => e.stopPropagation()}
        >
          <Button
            variant="outline"
            size="sm"
            rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
          >
            Review
          </Button>
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Review Queue"
        description="Verify AI-extracted fields, resolve validation flags, and confirm receipts."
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
          title="Could not load review queue"
          message={error}
          onRetry={() => void reloadQueue()}
        />
      ) : receipts.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CheckCircle2 className="h-5 w-5 text-[var(--color-success)]" />}
            title="Nothing to review"
            description="All scanned receipts have been confirmed or no receipts are awaiting review."
            action={
              <Link href="/receipts">
                <Button variant="outline">View all receipts</Button>
              </Link>
            }
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <DataTable
            columns={columns}
            data={receipts}
            getRowKey={(row) => row.id}
            onRowClick={(row) =>
              router.push(`/receipts/${row.id}/review?from=review`)
            }
          />
        </Card>
      )}
    </div>
  );
}
