'use client';

import * as React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  FileText,
  Eye,
  Trash2,
  UploadCloud,
  Receipt as ReceiptIcon,
  ExternalLink,
  CopyCheck,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ReceiptStatusBadge } from '@/components/ui/status-badge';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { useToast } from '@/components/ui/toast';
import {
  formatDateTime,
  formatFileSize,
  formatRelativeTime,
} from '@/lib/format';
import type { ReceiptWithUrl } from '@/types';

export interface ReceiptsClientProps {
  initialReceipts: ReceiptWithUrl[];
  initialError?: string | null;
}

export function ReceiptsClient({
  initialReceipts,
  initialError = null,
}: ReceiptsClientProps) {
  const { toast } = useToast();

  const [receipts, setReceipts] =
    React.useState<ReceiptWithUrl[]>(initialReceipts);
  const [isLoading, setIsLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(initialError);

  const [viewerReceipt, setViewerReceipt] =
    React.useState<ReceiptWithUrl | null>(null);
  const [deleteTarget, setDeleteTarget] =
    React.useState<ReceiptWithUrl | null>(null);
  const [isDeleting, setIsDeleting] = React.useState(false);

  const loadReceipts = React.useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/receipts', { cache: 'no-store' });
      const payload = (await response.json().catch(() => null)) as {
        receipts?: ReceiptWithUrl[];
        error?: string;
      } | null;

      if (!response.ok) {
        throw new Error(payload?.error || 'Failed to load receipts.');
      }

      setReceipts(payload?.receipts ?? []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to fetch receipts.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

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
      if (viewerReceipt?.id === deleteTarget.id) {
        setViewerReceipt(null);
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
        return (
          <button
            type="button"
            onClick={() => setViewerReceipt(row)}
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
        );
      },
    },
    {
      key: 'file_name',
      header: 'File',
      render: (row) => (
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setViewerReceipt(row)}
              className="truncate max-w-[220px] sm:max-w-[300px] text-left font-medium text-[var(--color-text-primary)] hover:text-[var(--color-accent)] focus-visible:outline-none focus-visible:underline cursor-pointer"
            >
              {row.file_name}
            </button>
            {row.duplicate_of && (
              <Badge variant="danger">
                <CopyCheck className="h-3 w-3" />
                Duplicate
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[var(--color-text-muted)] tabular-nums">
            {formatFileSize(row.file_size)}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <ReceiptStatusBadge status={row.status} />,
    },
    {
      key: 'uploaded',
      header: 'Uploaded',
      render: (row) => (
        <div>
          <p className="text-sm text-[var(--color-text-primary)]">
            {formatRelativeTime(row.created_at)}
          </p>
          <p className="text-xs text-[var(--color-text-muted)] tabular-nums">
            {formatDateTime(row.created_at)}
          </p>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setViewerReceipt(row)}
            aria-label={`Open ${row.file_name}`}
            className="min-h-[40px] min-w-[40px]"
            leftIcon={<Eye className="h-4 w-4" />}
          >
            <span className="hidden sm:inline">View</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDeleteTarget(row)}
            aria-label={`Delete ${row.file_name}`}
            className="min-h-[40px] min-w-[40px] text-[var(--color-danger)] hover:bg-[#FEF2F2] hover:text-[var(--color-danger)]"
            leftIcon={<Trash2 className="h-4 w-4" />}
          >
            <span className="hidden sm:inline">Delete</span>
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Receipts"
        description="Browse, preview, and manage all receipt files in your vault."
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
            description="Upload JPG, PNG, or PDF receipts to preview and manage them here."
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
        <Card className="overflow-hidden">
          <DataTable
            columns={columns}
            data={receipts}
            getRowKey={(row) => row.id}
          />
        </Card>
      )}

      {/* Receipt Viewer Dialog */}
      <Dialog
        open={Boolean(viewerReceipt)}
        onClose={() => setViewerReceipt(null)}
        title={viewerReceipt?.file_name || 'Receipt preview'}
        description={
          viewerReceipt
            ? `${formatFileSize(viewerReceipt.file_size)} · Uploaded ${formatDateTime(viewerReceipt.created_at)}`
            : undefined
        }
        maxWidthClassName="max-w-3xl"
        footer={
          viewerReceipt && (
            <>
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
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-muted)]">
              <ReceiptStatusBadge status={viewerReceipt.status} />
              <span className="font-mono">
                SHA-256: {viewerReceipt.file_hash.slice(0, 16)}…
              </span>
              {viewerReceipt.duplicate_of && (
                <Badge variant="danger">Marked as duplicate upload</Badge>
              )}
            </div>

            {!viewerReceipt.signedUrl ? (
              <ErrorState
                title="Preview unavailable"
                message="Could not generate a signed storage URL for this file."
              />
            ) : viewerReceipt.mime_type.startsWith('image/') ? (
              <div className="flex items-center justify-center rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-3 max-h-[65vh] overflow-auto">
                <Image
                  src={viewerReceipt.signedUrl}
                  alt={viewerReceipt.file_name}
                  width={1200}
                  height={900}
                  unoptimized
                  className="max-h-[60vh] w-auto h-auto rounded-[6px] object-contain"
                />
              </div>
            ) : (
              <iframe
                src={viewerReceipt.signedUrl}
                title={viewerReceipt.file_name}
                className="h-[65vh] w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]"
              />
            )}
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
    </div>
  );
}
