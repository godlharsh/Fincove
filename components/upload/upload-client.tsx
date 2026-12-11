'use client';

import * as React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  UploadCloud,
  FileText,
  X,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  AlertCircle,
  Loader2,
  ArrowRight,
  Trash2,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { useToast } from '@/components/ui/toast';
import { createClient } from '@/lib/supabase/client';
import { uploadToStorageWithProgress } from '@/lib/supabase/upload-with-progress';
import { computeFileSha256 } from '@/lib/hash';
import {
  ACCEPTED_MIME_TYPES,
  MAX_BATCH_FILES,
} from '@/lib/constants';
import { formatFileSize, sanitizeStorageFilename } from '@/lib/format';
import { validateReceiptFile } from '@/lib/validation';
import type { UploadItemStatus, UploadQueueItem } from '@/types';
import { cn } from '@/lib/cn';

interface RejectedFile {
  id: string;
  name: string;
  size: number;
  reason: string;
}

const STATUS_BADGE: Record<
  UploadItemStatus,
  { label: string; variant: BadgeVariant }
> = {
  queued: { label: 'Queued', variant: 'neutral' },
  uploading: { label: 'Uploading', variant: 'teal' },
  uploaded: { label: 'Uploaded', variant: 'success' },
  failed: { label: 'Failed', variant: 'danger' },
  skipped: { label: 'Skipped', variant: 'warning' },
};

export function UploadClient() {
  const { toast } = useToast();
  const inputRef = React.useRef<HTMLInputElement>(null);

  const [items, setItems] = React.useState<UploadQueueItem[]>([]);
  const [rejectedFiles, setRejectedFiles] = React.useState<RejectedFile[]>([]);
  const [isDragging, setIsDragging] = React.useState(false);
  const [isHashing, setIsHashing] = React.useState(false);
  const [isUploadingBatch, setIsUploadingBatch] = React.useState(false);

  const itemsRef = React.useRef<UploadQueueItem[]>(items);
  React.useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Revoke object URLs on unmount to avoid memory leaks
  React.useEffect(() => {
    return () => {
      for (const item of itemsRef.current) {
        if (item.previewUrl) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
    };
  }, []);

  const handleIncomingFiles = React.useCallback(
    async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      const currentCount = itemsRef.current.length;
      const remainingSlots = Math.max(0, MAX_BATCH_FILES - currentCount);

      const newRejected: RejectedFile[] = [];
      const accepted: File[] = [];

      for (const file of incoming) {
        const validation = validateReceiptFile(file);
        if (!validation.valid) {
          newRejected.push({
            id: crypto.randomUUID(),
            name: file.name,
            size: file.size,
            reason: validation.reason,
          });
          continue;
        }

        if (accepted.length >= remainingSlots) {
          newRejected.push({
            id: crypto.randomUUID(),
            name: file.name,
            size: file.size,
            reason: `Exceeds maximum batch limit of ${MAX_BATCH_FILES} files.`,
          });
          continue;
        }

        accepted.push(file);
      }

      if (newRejected.length > 0) {
        setRejectedFiles((prev) => [...newRejected, ...prev]);
      }

      if (accepted.length === 0) return;

      const staged: UploadQueueItem[] = accepted.map((file) => ({
        localId: crypto.randomUUID(),
        receiptId: crypto.randomUUID(),
        file,
        previewUrl: file.type.startsWith('image/')
          ? URL.createObjectURL(file)
          : null,
        fileHash: null,
        duplicateOfId: null,
        duplicateOfName: null,
        duplicateChoice: 'upload_anyway',
        status: 'queued',
        progress: 0,
        error: null,
      }));

      setItems((prev) => [...prev, ...staged]);
      setIsHashing(true);

      try {
        // Compute SHA-256 hashes in the browser before upload
        const hashedPairs = await Promise.all(
          staged.map(async (item) => ({
            localId: item.localId,
            fileName: item.file.name,
            hash: await computeFileSha256(item.file),
          }))
        );

        const hashes = hashedPairs.map((p) => p.hash);
        let serverDuplicates: Record<
          string,
          { id: string; file_name: string; created_at: string }
        > = {};

        try {
          const resp = await fetch('/api/receipts/check-duplicates', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hashes }),
          });
          if (resp.ok) {
            const payload = (await resp.json()) as {
              duplicates?: Record<
                string,
                { id: string; file_name: string; created_at: string }
              >;
            };
            serverDuplicates = payload.duplicates ?? {};
          }
        } catch {
          // Non-fatal: continue with client-side batch duplicate detection
        }

        const existingHashes = new Map<string, { id: string; name: string }>();
        for (const existing of itemsRef.current) {
          if (existing.fileHash && !staged.some((s) => s.localId === existing.localId)) {
            existingHashes.set(existing.fileHash, {
              id: existing.receiptId,
              name: existing.file.name,
            });
          }
        }

        const hashByLocalId = new Map<
          string,
          {
            hash: string;
            duplicateOfId: string | null;
            duplicateOfName: string | null;
          }
        >();

        for (const pair of hashedPairs) {
          const dbMatch = serverDuplicates[pair.hash];
          const batchMatch = existingHashes.get(pair.hash);

          if (dbMatch) {
            hashByLocalId.set(pair.localId, {
              hash: pair.hash,
              duplicateOfId: dbMatch.id,
              duplicateOfName: dbMatch.file_name,
            });
          } else if (batchMatch) {
            hashByLocalId.set(pair.localId, {
              hash: pair.hash,
              duplicateOfId: null,
              duplicateOfName: `${batchMatch.name} (in current queue)`,
            });
          } else {
            existingHashes.set(pair.hash, {
              id: staged.find((s) => s.localId === pair.localId)?.receiptId || '',
              name: pair.fileName,
            });
            hashByLocalId.set(pair.localId, {
              hash: pair.hash,
              duplicateOfId: null,
              duplicateOfName: null,
            });
          }
        }

        setItems((prev) =>
          prev.map((item) => {
            const info = hashByLocalId.get(item.localId);
            if (!info) return item;
            const isDup = Boolean(info.duplicateOfName);
            return {
              ...item,
              fileHash: info.hash,
              duplicateOfId: info.duplicateOfId,
              duplicateOfName: info.duplicateOfName,
              duplicateChoice: isDup ? 'pending' : 'upload_anyway',
            };
          })
        );
      } finally {
        setIsHashing(false);
      }
    },
    []
  );

  const uploadSingleItem = React.useCallback(
    async (item: UploadQueueItem): Promise<boolean> => {
      const supabase = createClient();

      // Generate a fresh receiptId on retry so storage path never collides
      const receiptId = item.status === 'failed' ? crypto.randomUUID() : item.receiptId;
      const safeName = sanitizeStorageFilename(item.file.name);

      setItems((prev) =>
        prev.map((entry) =>
          entry.localId === item.localId
            ? {
                ...entry,
                receiptId,
                status: 'uploading',
                progress: 0,
                error: null,
              }
            : entry
        )
      );

      let uploadedFilePath: string | null = null;

      try {
        const {
          data: { user },
          error: userError,
        } = await supabase.auth.getUser();

        if (userError || !user) {
          throw new Error('Your session expired. Please sign in again.');
        }

        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!session?.access_token) {
          throw new Error('Missing active session token. Please sign in again.');
        }

        const validation = validateReceiptFile(item.file);
        if (!validation.valid) {
          throw new Error(validation.reason);
        }

        const fileHash = item.fileHash ?? (await computeFileSha256(item.file));
        const filePath = `${user.id}/${receiptId}/${safeName}`;

        await uploadToStorageWithProgress({
          bucket: 'receipts',
          filePath,
          file: item.file,
          accessToken: session.access_token,
          onProgress: (percent) => {
            setItems((prev) =>
              prev.map((entry) =>
                entry.localId === item.localId
                  ? { ...entry, progress: percent }
                  : entry
              )
            );
          },
        });

        uploadedFilePath = filePath;

        const response = await fetch('/api/receipts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: receiptId,
            file_path: filePath,
            file_name: item.file.name,
            mime_type: validation.mimeType,
            file_size: item.file.size,
            file_hash: fileHash,
            duplicate_of: item.duplicateOfId,
          }),
        });

        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(payload?.error || 'Failed to save receipt record.');
        }

        setItems((prev) =>
          prev.map((entry) =>
            entry.localId === item.localId
              ? { ...entry, status: 'uploaded', progress: 100, error: null }
              : entry
          )
        );
        return true;
      } catch (err) {
        if (uploadedFilePath) {
          // Clean up orphaned file in Storage if DB insert failed or aborted
          await supabase.storage.from('receipts').remove([uploadedFilePath]);
        }

        const message =
          err instanceof Error ? err.message : 'Upload failed. Please retry.';

        setItems((prev) =>
          prev.map((entry) =>
            entry.localId === item.localId
              ? { ...entry, status: 'failed', progress: 0, error: message }
              : entry
          )
        );
        return false;
      }
    },
    []
  );

  const handleUploadAll = async () => {
    const readyItems = items.filter(
      (item) =>
        item.status === 'queued' && item.duplicateChoice !== 'pending'
    );

    if (readyItems.length === 0) return;

    setIsUploadingBatch(true);
    let succeeded = 0;
    let failed = 0;

    // Upload sequentially/small concurrency so individual failures never block others
    for (const item of readyItems) {
      const ok = await uploadSingleItem(item);
      if (ok) succeeded += 1;
      else failed += 1;
    }

    setIsUploadingBatch(false);

    if (succeeded > 0 && failed === 0) {
      toast({
        variant: 'success',
        title: `${succeeded} receipt${succeeded > 1 ? 's' : ''} uploaded`,
        description: 'Stored securely and added to your receipt vault.',
      });
    } else if (succeeded > 0 && failed > 0) {
      toast({
        variant: 'warning',
        title: 'Batch completed with errors',
        description: `${succeeded} uploaded, ${failed} failed. Retry failed files below.`,
      });
    } else if (failed > 0) {
      toast({
        variant: 'error',
        title: 'Upload failed',
        description: `${failed} file${failed > 1 ? 's' : ''} failed to upload. You can retry individually.`,
      });
    }
  };

  const handleDuplicateDecision = (
    localId: string,
    choice: 'skip' | 'upload_anyway'
  ) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.localId !== localId) return item;
        return {
          ...item,
          duplicateChoice: choice,
          status: choice === 'skip' ? 'skipped' : 'queued',
        };
      })
    );
  };

  const handleRemoveItem = (localId: string) => {
    setItems((prev) => {
      const target = prev.find((i) => i.localId === localId);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((i) => i.localId !== localId);
    });
  };

  const handleClearCompleted = () => {
    setItems((prev) => {
      for (const item of prev) {
        if (
          (item.status === 'uploaded' || item.status === 'skipped') &&
          item.previewUrl
        ) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
      return prev.filter(
        (item) => item.status !== 'uploaded' && item.status !== 'skipped'
      );
    });
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleIncomingFiles(e.dataTransfer.files);
    }
  };

  const pendingDuplicatesCount = items.filter(
    (i) => i.status === 'queued' && i.duplicateChoice === 'pending'
  ).length;
  const readyToUploadCount = items.filter(
    (i) => i.status === 'queued' && i.duplicateChoice !== 'pending'
  ).length;
  const uploadedCount = items.filter((i) => i.status === 'uploaded').length;
  const completedOrSkippedCount = items.filter(
    (i) => i.status === 'uploaded' || i.status === 'skipped'
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Upload receipts"
        description="Add JPG, PNG, or PDF receipts (up to 10 MB per file, 20 files per batch)."
        actions={
          uploadedCount > 0 ? (
            <Link href="/receipts">
              <Button
                variant="outline"
                rightIcon={<ArrowRight className="h-4 w-4" />}
              >
                View receipts ({uploadedCount})
              </Button>
            </Link>
          ) : undefined
        }
      />

      {/* Dropzone */}
      <Card
        className={cn(
          'transition-colors duration-150 border-2 border-dashed',
          isDragging
            ? 'border-[var(--color-accent-bright)] bg-[#E6F6F4]/50'
            : 'border-[var(--color-border-strong)] bg-[var(--color-surface)] hover:border-[var(--color-accent)]'
        )}
      >
        <div
          role="button"
          tabIndex={0}
          aria-label="Drop receipt files here or click to browse"
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
          }}
          onDrop={onDrop}
          className="flex flex-col items-center justify-center px-6 py-12 sm:py-14 text-center cursor-pointer rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPTED_MIME_TYPES.join(',')}
            className="sr-only"
            onChange={(e) => {
              if (e.target.files) {
                void handleIncomingFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />

          <div
            className={cn(
              'mb-4 inline-flex h-14 w-14 items-center justify-center rounded-[12px] border transition-colors duration-150',
              isDragging
                ? 'border-[#0F9D8F] bg-[#0F9D8F] text-white'
                : 'border-[var(--color-border)] bg-[var(--color-surface-muted)] text-[var(--color-accent)]'
            )}
          >
            <UploadCloud className="h-6 w-6" />
          </div>

          <p className="text-base font-semibold text-[var(--color-text-primary)]">
            {isDragging
              ? 'Release to add receipts to queue'
              : 'Drop receipt files here, or click to browse'}
          </p>
          <p className="mt-1.5 text-xs text-[var(--color-text-muted)] max-w-md">
            Supports JPG, PNG, and PDF up to 10 MB each. Duplicate files are detected automatically via SHA-256 before uploading.
          </p>

          <div className="mt-5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                inputRef.current?.click();
              }}
            >
              Select files
            </Button>
          </div>
        </div>
      </Card>

      {/* Rejected files alert */}
      {rejectedFiles.length > 0 && (
        <Card
          role="alert"
          className="border-[#FECACA] bg-[#FEF2F2]/60 p-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-danger)]" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#991B1B]">
                  {rejectedFiles.length} file{rejectedFiles.length > 1 ? 's' : ''} rejected
                </p>
                <ul className="mt-2 space-y-1.5 text-xs text-[#7F1D1D]">
                  {rejectedFiles.map((file) => (
                    <li key={file.id} className="break-words">
                      <span className="font-medium">{file.name}</span>{' '}
                      <span className="text-[#991B1B]/80">
                        ({formatFileSize(file.size)})
                      </span>{' '}
                      — {file.reason}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setRejectedFiles([])}
              aria-label="Dismiss rejected files notice"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-[#991B1B] hover:bg-[#FEE2E2] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </Card>
      )}

      {/* Batch Queue */}
      {items.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5">
              <h2 className="text-sm font-semibold text-[var(--color-text-primary)]">
                Upload queue ({items.length}/{MAX_BATCH_FILES})
              </h2>
              {isHashing && (
                <span className="inline-flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-accent)]" />
                  Checking SHA-256 hashes...
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {completedOrSkippedCount > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleClearCompleted}
                  disabled={isUploadingBatch}
                >
                  Clear completed
                </Button>
              )}
              <Button
                variant="primary"
                onClick={() => void handleUploadAll()}
                isLoading={isUploadingBatch}
                disabled={readyToUploadCount === 0 || isHashing}
                leftIcon={<UploadCloud className="h-4 w-4" />}
              >
                {readyToUploadCount > 0
                  ? `Upload ${readyToUploadCount} ready file${readyToUploadCount > 1 ? 's' : ''}`
                  : 'Upload ready files'}
              </Button>
            </div>
          </div>

          {pendingDuplicatesCount > 0 && (
            <div className="flex items-center gap-2 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs text-[#92400E]">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--color-warning)]" />
              <span>
                {pendingDuplicatesCount} file{pendingDuplicatesCount > 1 ? 's' : ''} matched an existing receipt hash. Choose{' '}
                <strong>Skip</strong> or <strong>Upload anyway</strong> on those cards before uploading them.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3">
            {items.map((item) => {
              const badge = STATUS_BADGE[item.status];
              const isPdf = item.file.type === 'application/pdf' || item.file.name.toLowerCase().endsWith('.pdf');

              return (
                <Card key={item.localId} className="overflow-hidden">
                  <CardContent className="p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-center gap-3.5 min-w-0">
                        {/* Thumbnail */}
                        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)] flex items-center justify-center">
                          {item.previewUrl ? (
                            <Image
                              src={item.previewUrl}
                              alt={`Preview of ${item.file.name}`}
                              width={56}
                              height={56}
                              unoptimized
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex flex-col items-center justify-center text-[var(--color-navy)]">
                              <FileText className="h-6 w-6" />
                              <span className="text-[9px] font-semibold uppercase tracking-wider mt-0.5">
                                {isPdf ? 'PDF' : 'FILE'}
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-medium text-[var(--color-text-primary)] max-w-[240px] sm:max-w-md">
                              {item.file.name}
                            </p>
                            <Badge variant={badge.variant}>{badge.label}</Badge>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--color-text-muted)] tabular-nums">
                            <span>{formatFileSize(item.file.size)}</span>
                            {item.fileHash ? (
                              <span className="font-mono text-[11px]">
                                SHA-256: {item.fileHash.slice(0, 12)}…
                              </span>
                            ) : (
                              <span>Computing SHA-256…</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                        {item.status === 'failed' && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void uploadSingleItem(item)}
                            disabled={isUploadingBatch}
                            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                          >
                            Retry
                          </Button>
                        )}
                        {item.status === 'uploaded' && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-success)]">
                            <CheckCircle2 className="h-4 w-4" />
                            Saved
                          </span>
                        )}
                        {item.status !== 'uploading' && (
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(item.localId)}
                            aria-label={`Remove ${item.file.name}`}
                            className="inline-flex h-10 w-10 items-center justify-center rounded-[8px] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Real upload progress bar */}
                    {(item.status === 'uploading' || item.status === 'uploaded') && (
                      <div className="mt-3 space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-[var(--color-text-muted)] tabular-nums">
                          <span>
                            {item.status === 'uploaded'
                              ? 'Upload complete'
                              : 'Uploading to private storage…'}
                          </span>
                          <span>{item.progress}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-surface-muted)]">
                          <div
                            className={cn(
                              'h-full rounded-full transition-all duration-150',
                              item.status === 'uploaded'
                                ? 'bg-[var(--color-success)]'
                                : 'bg-[var(--color-accent-bright)]'
                            )}
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Duplicate warning prompt */}
                    {item.duplicateOfName &&
                      item.duplicateChoice === 'pending' &&
                      item.status === 'queued' && (
                        <div className="mt-3 flex flex-col gap-2.5 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] p-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex items-start gap-2 text-xs text-[#92400E]">
                            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-warning)]" />
                            <span>
                              This file matches existing receipt{' '}
                              <strong className="font-semibold">
                                {item.duplicateOfName}
                              </strong>
                              . Skip it or upload anyway?
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                handleDuplicateDecision(item.localId, 'skip')
                              }
                            >
                              Skip
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                handleDuplicateDecision(
                                  item.localId,
                                  'upload_anyway'
                                )
                              }
                            >
                              Upload anyway
                            </Button>
                          </div>
                        </div>
                      )}

                    {/* Upload error detail */}
                    {item.status === 'failed' && item.error && (
                      <div
                        role="alert"
                        className="mt-3 flex items-start gap-2 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
                      >
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-danger)]" />
                        <span>{item.error}</span>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
