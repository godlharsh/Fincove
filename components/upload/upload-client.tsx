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
  Sparkles,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { useToast } from '@/components/ui/toast';
import { createClient } from '@/lib/supabase/client';
import { uploadToStorageWithProgress } from '@/lib/supabase/upload-with-progress';
import { computeFileSha256 } from '@/lib/hash';
import { ACCEPTED_MIME_TYPES, MAX_BATCH_FILES } from '@/lib/constants';
import { formatFileSize, sanitizeStorageFilename } from '@/lib/format';
import { validateReceiptFile } from '@/lib/validation';
import { downscaleLargeReceiptImage } from '@/lib/upload/image-downscale';
import { isProcessingReceiptStale } from '@/lib/ai/constants';
import type { Receipt } from '@/types/database';
import type { UploadItemStatus, UploadQueueItem } from '@/types';
import type { SampleFileEntry } from '@/lib/demo/manifest';
import { TrySamplesCard } from '@/components/demo/try-samples-card';
import { cn } from '@/lib/cn';

const MAX_UPLOAD_CONCURRENCY = 3;
const DEFAULT_CONCURRENT_EXTRACTIONS = 2;
const MIN_EXTRACT_SPACING_MS = 1000;
const RATE_LIMIT_SPACING_MS = 2500;
const MAX_CLIENT_RATE_LIMIT_RETRIES = 2;
const POLL_INTERVAL_MS = 2500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
  scanning: { label: 'Scanning', variant: 'teal' },
  waiting_rate_limit: { label: 'Rate limit wait', variant: 'warning' },
  ready_for_review: { label: 'Ready for review', variant: 'success' },
  failed: { label: 'Failed', variant: 'danger' },
  skipped: { label: 'Skipped', variant: 'warning' },
};

export interface UploadClientProps {
  samples?: SampleFileEntry[];
  hasExistingReceipts?: boolean;
  initialPendingReceipts?: Receipt[];
}

export function UploadClient({
  samples = [],
  hasExistingReceipts = false,
  initialPendingReceipts = [],
}: UploadClientProps) {
  const { toast } = useToast();
  const inputRef = React.useRef<HTMLInputElement>(null);

  const [items, setItems] = React.useState<UploadQueueItem[]>([]);
  const [vaultPendingReceipts, setVaultPendingReceipts] = React.useState<
    Receipt[]
  >(initialPendingReceipts);
  const [scanningVaultIds, setScanningVaultIds] = React.useState<
    Record<string, boolean>
  >({});
  const [rejectedFiles, setRejectedFiles] = React.useState<RejectedFile[]>([]);
  const [isDragging, setIsDragging] = React.useState(false);
  const [isHashing, setIsHashing] = React.useState(false);
  const [isProcessingBatch, setIsProcessingBatch] = React.useState(false);
  const isMountedRef = React.useRef(true);

  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const itemsRef = React.useRef<UploadQueueItem[]>(items);
  React.useEffect(() => {
    itemsRef.current = items;
  }, [items]);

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
        uploadedReceiptId: null,
        failedStage: null,
      }));

      setItems((prev) => [...prev, ...staged]);
      setIsHashing(true);

      try {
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

  const refreshStatusFromDb = React.useCallback(async () => {
    try {
      const response = await fetch('/api/receipts', { cache: 'no-store' });
      if (!response.ok || !isMountedRef.current) return;
      const payload = (await response.json().catch(() => null)) as {
        receipts?: Receipt[];
      } | null;
      const allReceipts = payload?.receipts;
      if (!allReceipts || !isMountedRef.current) return;

      const byId = new Map(allReceipts.map((r) => [r.id, r]));

      setItems((prev) =>
        prev.map((entry) => {
          if (!entry.uploadedReceiptId) return entry;
          const dbRow = byId.get(entry.uploadedReceiptId);
          if (!dbRow) return entry;

          if (dbRow.status === 'needs_review' || dbRow.status === 'confirmed') {
            if (entry.status !== 'ready_for_review') {
              return {
                ...entry,
                status: 'ready_for_review',
                progress: 100,
                error: null,
                failedStage: null,
                retryWaitSeconds: null,
              };
            }
          } else if (
            dbRow.status === 'failed' &&
            entry.status !== 'waiting_rate_limit' &&
            entry.status !== 'uploading'
          ) {
            return {
              ...entry,
              status: 'failed',
              error: dbRow.extraction_error || entry.error || 'Extraction failed.',
              failedStage: 'extract',
              retryWaitSeconds: null,
            };
          }
          return entry;
        })
      );

      setVaultPendingReceipts(
        allReceipts.filter(
          (r) => r.status === 'uploaded' || r.status === 'processing'
        )
      );
    } catch {
      // Ignore transient poll errors; next tick will retry.
    }
  }, []);

  const hasActivePollingTarget = React.useMemo(() => {
    const hasInFlightItem = items.some(
      (i) =>
        i.status === 'uploading' ||
        i.status === 'scanning' ||
        i.status === 'waiting_rate_limit'
    );
    const hasActiveVaultRow = vaultPendingReceipts.some(
      (r) =>
        r.status === 'uploaded' ||
        (r.status === 'processing' && !isProcessingReceiptStale(r.updated_at))
    );
    return hasInFlightItem || hasActiveVaultRow;
  }, [items, vaultPendingReceipts]);

  React.useEffect(() => {
    if (!hasActivePollingTarget) return;
    const timer = setInterval(() => {
      void refreshStatusFromDb();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [hasActivePollingTarget, refreshStatusFromDb]);

  const uploadFileOnly = React.useCallback(
    async (
      item: UploadQueueItem,
      authContext?: { userId: string; accessToken: string }
    ): Promise<string | null> => {
      const supabase = createClient();

      const receiptId =
        item.status === 'failed' && item.failedStage === 'upload'
          ? crypto.randomUUID()
          : item.receiptId;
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
                failedStage: null,
                retryWaitSeconds: null,
              }
            : entry
        )
      );

      let uploadedFilePath: string | null = null;

      try {
        let userId = authContext?.userId;
        let accessToken = authContext?.accessToken;

        if (!userId || !accessToken) {
          const [userRes, sessionRes] = await Promise.all([
            supabase.auth.getUser(),
            supabase.auth.getSession(),
          ]);

          if (userRes.error || !userRes.data.user) {
            throw new Error('Your session expired. Please sign in again.');
          }
          if (!sessionRes.data.session?.access_token) {
            throw new Error(
              'Missing active session token. Please sign in again.'
            );
          }

          userId = userRes.data.user.id;
          accessToken = sessionRes.data.session.access_token;
        }

        const validation = validateReceiptFile(item.file);
        if (!validation.valid) {
          throw new Error(validation.reason);
        }

        const [fileHash, uploadFile] = await Promise.all([
          item.fileHash ? Promise.resolve(item.fileHash) : computeFileSha256(item.file),
          downscaleLargeReceiptImage(item.file),
        ]);

        const uploadMime = uploadFile.type || validation.mimeType;
        const filePath = `${userId}/${receiptId}/${safeName}`;

        await uploadToStorageWithProgress({
          bucket: 'receipts',
          filePath,
          file: uploadFile,
          accessToken,
          onProgress: (percent) => {
            setItems((prev) =>
              prev.map((entry) =>
                entry.localId === item.localId
                  ? { ...entry, progress: Math.min(95, percent) }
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
            mime_type: uploadMime,
            file_size: uploadFile.size,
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
              ? {
                  ...entry,
                  progress: 100,
                  status: 'scanning',
                  uploadedReceiptId: receiptId,
                  error: null,
                  failedStage: null,
                  retryWaitSeconds: null,
                }
              : entry
          )
        );

        return receiptId;
      } catch (err) {
        if (uploadedFilePath) {
          await supabase.storage.from('receipts').remove([uploadedFilePath]);
        }

        const message =
          err instanceof Error ? err.message : 'Upload failed. Please retry.';

        setItems((prev) =>
          prev.map((entry) =>
            entry.localId === item.localId
              ? {
                  ...entry,
                  status: 'failed',
                  progress: 0,
                  error: message,
                  failedStage: 'upload',
                  retryWaitSeconds: null,
                }
              : entry
          )
        );
        return null;
      }
    },
    []
  );

  const extractUploadedItem = React.useCallback(
    async (
      localId: string,
      receiptId: string,
      onRateLimited?: () => void
    ): Promise<boolean> => {
      let rateLimitAttempts = 0;

      while (true) {
        setItems((prev) =>
          prev.map((entry) =>
            entry.localId === localId
              ? {
                  ...entry,
                  status: 'scanning',
                  error: null,
                  failedStage: null,
                  retryWaitSeconds: null,
                }
              : entry
          )
        );

        try {
          const response = await fetch(`/api/receipts/${receiptId}/extract`, {
            method: 'POST',
          });

          const payload = (await response.json().catch(() => null)) as {
            error?: string;
            code?: string | null;
            retryAfterSeconds?: number | null;
            receipt?: Receipt | null;
          } | null;

          if (response.status === 409 && payload?.code === 'ALREADY_PROCESSING') {
            // Another request owns the lock; keep scanning badge so polling finishes cleanly.
            return true;
          }

          if (response.status === 429) {
            onRateLimited?.();
            const waitSec =
              typeof payload?.retryAfterSeconds === 'number' &&
              payload.retryAfterSeconds > 0
                ? payload.retryAfterSeconds
                : 15;

            if (rateLimitAttempts < MAX_CLIENT_RATE_LIMIT_RETRIES) {
              rateLimitAttempts += 1;
              for (let remaining = waitSec; remaining > 0; remaining -= 1) {
                if (!isMountedRef.current) return false;
                setItems((prev) =>
                  prev.map((entry) =>
                    entry.localId === localId
                      ? {
                          ...entry,
                          status: 'waiting_rate_limit',
                          retryWaitSeconds: remaining,
                          rateLimitRetries: rateLimitAttempts,
                          error: null,
                        }
                      : entry
                  )
                );
                await sleep(1000);
              }
              continue;
            }

            throw new Error(
              payload?.error ||
                'Gemini API rate limit reached. Wait a moment and click Retry.'
            );
          }

          if (!response.ok) {
            throw new Error(payload?.error || 'AI extraction failed. Please retry.');
          }

          setItems((prev) =>
            prev.map((entry) =>
              entry.localId === localId
                ? {
                    ...entry,
                    status: 'ready_for_review',
                    progress: 100,
                    error: null,
                    failedStage: null,
                    retryWaitSeconds: null,
                  }
                : entry
            )
          );
          return true;
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Receipt extraction failed. Please retry.';

          setItems((prev) =>
            prev.map((entry) =>
              entry.localId === localId
                ? {
                    ...entry,
                    status: 'failed',
                    error: message,
                    failedStage: 'extract',
                    retryWaitSeconds: null,
                  }
                : entry
            )
          );
          return false;
        }
      }
    },
    []
  );

  const handleScanVaultReceipt = React.useCallback(
    async (receipt: Receipt) => {
      setScanningVaultIds((prev) => ({ ...prev, [receipt.id]: true }));
      setVaultPendingReceipts((prev) =>
        prev.map((r) =>
          r.id === receipt.id
            ? { ...r, status: 'processing', extraction_error: null }
            : r
        )
      );

      try {
        const res = await fetch(`/api/receipts/${receipt.id}/extract`, {
          method: 'POST',
        });
        const payload = (await res.json().catch(() => null)) as {
          error?: string;
          code?: string | null;
        } | null;

        if (!res.ok && !(res.status === 409 && payload?.code === 'ALREADY_PROCESSING')) {
          throw new Error(payload?.error || 'Failed to scan queued receipt.');
        }

        await refreshStatusFromDb();
      } catch (err) {
        toast({
          variant: 'error',
          title: 'Scan failed',
          description:
            err instanceof Error ? err.message : 'Unable to scan receipt.',
        });
        await refreshStatusFromDb();
      } finally {
        setScanningVaultIds((prev) => {
          const next = { ...prev };
          delete next[receipt.id];
          return next;
        });
      }
    },
    [refreshStatusFromDb, toast]
  );

  const handleRetryItem = React.useCallback(
    async (item: UploadQueueItem) => {
      if (item.uploadedReceiptId && item.failedStage === 'extract') {
        await extractUploadedItem(item.localId, item.uploadedReceiptId);
        return;
      }
      const receiptId = await uploadFileOnly(item);
      if (receiptId) {
        await extractUploadedItem(item.localId, receiptId);
      }
    },
    [extractUploadedItem, uploadFileOnly]
  );

  const handleUploadAll = async () => {
    const readyItems = items.filter(
      (item) => item.status === 'queued' && item.duplicateChoice !== 'pending'
    );

    if (readyItems.length === 0) return;

    setIsProcessingBatch(true);

    // Fetch auth/session once for the batch instead of repeating on every file
    const supabase = createClient();
    let authContext: { userId: string; accessToken: string } | undefined;
    try {
      const [userRes, sessionRes] = await Promise.all([
        supabase.auth.getUser(),
        supabase.auth.getSession(),
      ]);
      if (userRes.data.user && sessionRes.data.session?.access_token) {
        authContext = {
          userId: userRes.data.user.id,
          accessToken: sessionRes.data.session.access_token,
        };
      }
    } catch {
      // uploadFileOnly falls back safely to explicit auth check + error display
    }

    let uploadCursor = 0;
    let uploadFailures = 0;
    let uploadsFinished = false;

    const scanQueue: Array<{ localId: string; receiptId: string }> = [];
    let scanConcurrencyCap = DEFAULT_CONCURRENT_EXTRACTIONS;
    let extractSpacingMs = MIN_EXTRACT_SPACING_MS;
    let nextDispatchAt = 0;
    let activeScans = 0;
    let extractSucceeded = 0;
    let extractFailures = 0;

    let resolveWakeup: (() => void) | null = null;
    const waitForSignal = () =>
      new Promise<void>((resolve) => {
        resolveWakeup = resolve;
      });
    const notifyCoordinator = () => {
      const fn = resolveWakeup;
      resolveWakeup = null;
      fn?.();
    };

    const runUploadWorkers = async () => {
      const workerCount = Math.min(MAX_UPLOAD_CONCURRENCY, readyItems.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (uploadCursor < readyItems.length) {
            const index = uploadCursor;
            uploadCursor += 1;
            const item = readyItems[index];
            const receiptId = await uploadFileOnly(item, authContext);
            if (receiptId) {
              scanQueue.push({ localId: item.localId, receiptId });
            } else {
              uploadFailures += 1;
            }
            notifyCoordinator();
          }
        })
      );
      uploadsFinished = true;
      notifyCoordinator();
    };

    const runScanCoordinator = async () => {
      const inFlightPromises = new Set<Promise<void>>();

      while (
        !uploadsFinished ||
        scanQueue.length > 0 ||
        inFlightPromises.size > 0
      ) {
        while (
          scanQueue.length > 0 &&
          activeScans < scanConcurrencyCap
        ) {
          const waitNeeded = nextDispatchAt - Date.now();
          if (waitNeeded > 0) {
            await sleep(waitNeeded);
            // Re-check cap in case a concurrent 429 lowered it while sleeping
            if (activeScans >= scanConcurrencyCap) {
              break;
            }
          }

          const job = scanQueue.shift();
          if (!job) break;

          nextDispatchAt = Date.now() + extractSpacingMs;
          activeScans += 1;

          const p = (async () => {
            try {
              const ok = await extractUploadedItem(
                job.localId,
                job.receiptId,
                () => {
                  // Drop concurrency to 1 and widen spacing after any 429
                  scanConcurrencyCap = 1;
                  extractSpacingMs = RATE_LIMIT_SPACING_MS;
                }
              );
              if (ok) extractSucceeded += 1;
              else extractFailures += 1;
            } finally {
              activeScans -= 1;
              notifyCoordinator();
            }
          })();

          inFlightPromises.add(p);
          p.finally(() => inFlightPromises.delete(p));
        }

        if (
          (scanQueue.length === 0 && !uploadsFinished) ||
          (scanQueue.length > 0 && activeScans >= scanConcurrencyCap) ||
          (uploadsFinished && scanQueue.length === 0 && inFlightPromises.size > 0)
        ) {
          await waitForSignal();
        }
      }
    };

    await Promise.all([runUploadWorkers(), runScanCoordinator()]);
    await refreshStatusFromDb();

    setIsProcessingBatch(false);

    const totalFailures = uploadFailures + extractFailures;
    if (extractSucceeded > 0 && totalFailures === 0) {
      toast({
        variant: 'success',
        title: `${extractSucceeded} receipt${extractSucceeded > 1 ? 's' : ''} ready for review`,
        description: 'Uploaded and scanned with AI extraction.',
      });
    } else if (extractSucceeded > 0 && totalFailures > 0) {
      toast({
        variant: 'warning',
        title: 'Batch completed with errors',
        description: `${extractSucceeded} ready for review, ${totalFailures} failed. Retry failed items below.`,
      });
    } else if (totalFailures > 0) {
      toast({
        variant: 'error',
        title: 'Processing failed',
        description: `${totalFailures} receipt${totalFailures > 1 ? 's' : ''} failed. Retry individually below.`,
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
          (item.status === 'ready_for_review' || item.status === 'skipped') &&
          item.previewUrl
        ) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
      return prev.filter(
        (item) =>
          item.status !== 'ready_for_review' && item.status !== 'skipped'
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
  const savedCount = items.filter((i) => i.uploadedReceiptId !== null).length;
  const completedOrSkippedCount = items.filter(
    (i) => i.status === 'ready_for_review' || i.status === 'skipped'
  ).length;
  const trackedReceiptIds = React.useMemo(
    () =>
      new Set(
        items
          .map((i) => i.uploadedReceiptId)
          .filter((id): id is string => Boolean(id))
      ),
    [items]
  );
  const visibleVaultPending = React.useMemo(
    () => vaultPendingReceipts.filter((r) => !trackedReceiptIds.has(r.id)),
    [vaultPendingReceipts, trackedReceiptIds]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Upload receipts"
        description="Add JPG, PNG, or PDF receipts (up to 10 MB per file, 20 files per batch). Uploaded files are automatically scanned."
        actions={
          savedCount > 0 ? (
            <Link href="/receipts">
              <Button
                variant="outline"
                rightIcon={<ArrowRight className="h-4 w-4" />}
              >
                View receipts ({savedCount})
              </Button>
            </Link>
          ) : undefined
        }
      />

      {!hasExistingReceipts && samples.length > 0 && items.length === 0 && (
        <TrySamplesCard samples={samples} />
      )}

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
            Supports JPG, PNG, and PDF up to 10 MB each. Duplicate hashes are detected before upload, and extracted fields are validated automatically.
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
                  disabled={isProcessingBatch}
                >
                  Clear completed
                </Button>
              )}
              <Button
                variant="primary"
                onClick={() => void handleUploadAll()}
                isLoading={isProcessingBatch}
                disabled={readyToUploadCount === 0 || isHashing}
                leftIcon={<UploadCloud className="h-4 w-4" />}
              >
                {readyToUploadCount > 0
                  ? `Upload & scan ${readyToUploadCount} file${readyToUploadCount > 1 ? 's' : ''}`
                  : 'Upload & scan'}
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
              const isPdf =
                item.file.type === 'application/pdf' ||
                item.file.name.toLowerCase().endsWith('.pdf');
              const isInFlight =
                item.status === 'uploading' ||
                item.status === 'scanning' ||
                item.status === 'waiting_rate_limit';

              return (
                <Card key={item.localId} className="overflow-hidden">
                  <CardContent className="p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-center gap-3.5 min-w-0">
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
                            <Badge variant={badge.variant}>
                              {item.status === 'scanning' && (
                                <Sparkles className="h-3 w-3 animate-pulse" />
                              )}
                              {item.status === 'waiting_rate_limit' &&
                              item.retryWaitSeconds
                                ? `Retrying in ${item.retryWaitSeconds}s`
                                : badge.label}
                            </Badge>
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

                      <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                        {item.status === 'failed' && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void handleRetryItem(item)}
                            disabled={isProcessingBatch}
                            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                          >
                            Retry
                          </Button>
                        )}
                        {item.status === 'ready_for_review' && (
                          <Link
                            href="/receipts"
                            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-success)] hover:underline"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            Review in Receipts
                          </Link>
                        )}
                        {!isInFlight && (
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

                    {/* Real upload progress, scanning & rate-limit countdown */}
                    {(item.status === 'uploading' ||
                      item.status === 'scanning' ||
                      item.status === 'waiting_rate_limit' ||
                      item.status === 'ready_for_review') && (
                      <div className="mt-3 space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-[var(--color-text-muted)] tabular-nums">
                          <span className="inline-flex items-center gap-1.5">
                            {(item.status === 'scanning' ||
                              item.status === 'waiting_rate_limit') && (
                              <Loader2 className="h-3 w-3 animate-spin text-[var(--color-accent)]" />
                            )}
                            {item.status === 'ready_for_review'
                              ? 'Upload & AI scan complete'
                              : item.status === 'waiting_rate_limit'
                                ? `Waiting for the AI rate limit, retrying in ${item.retryWaitSeconds ?? 1}s…`
                                : item.status === 'scanning'
                                  ? 'Scanning receipt with AI extraction…'
                                  : 'Uploading to private storage…'}
                          </span>
                          <span>{item.progress}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-surface-muted)]">
                          <div
                            className={cn(
                              'h-full rounded-full transition-all duration-150',
                              item.status === 'ready_for_review'
                                ? 'bg-[var(--color-success)]'
                                : item.status === 'waiting_rate_limit'
                                  ? 'bg-[var(--color-warning)]'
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

                    {/* Upload or extraction error detail */}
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

      {/* DB-synced pending / in-flight vault receipts (persisted across reloads) */}
      {visibleVaultPending.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-text-primary)]">
                In-progress vault receipts ({visibleVaultPending.length})
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Synced directly from your database so progress persists if you reload or leave the page.
              </p>
            </div>
            <Link href="/receipts">
              <Button variant="ghost" size="sm">
                Open Receipts
              </Button>
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-2.5">
            {visibleVaultPending.map((receipt) => {
              const isStale =
                receipt.status === 'processing' &&
                isProcessingReceiptStale(receipt.updated_at);
              const isActivelyScanning =
                Boolean(scanningVaultIds[receipt.id]) ||
                (receipt.status === 'processing' && !isStale);
              const canTriggerScan = receipt.status === 'uploaded' || isStale;

              return (
                <Card key={receipt.id}>
                  <CardContent className="p-3.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText className="h-5 w-5 shrink-0 text-[var(--color-navy)]" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-medium text-[var(--color-text-primary)]">
                            {receipt.file_name}
                          </p>
                          <Badge
                            variant={
                              isStale
                                ? 'warning'
                                : isActivelyScanning
                                  ? 'teal'
                                  : 'neutral'
                            }
                          >
                            {isStale
                              ? 'Stalled scan'
                              : isActivelyScanning
                                ? 'Scanning'
                                : 'Queued'}
                          </Badge>
                        </div>
                        <p className="text-xs text-[var(--color-text-muted)] tabular-nums">
                          {formatFileSize(receipt.file_size)}
                        </p>
                      </div>
                    </div>

                    {canTriggerScan && (
                      <Button
                        variant="outline"
                        size="sm"
                        isLoading={Boolean(scanningVaultIds[receipt.id])}
                        onClick={() => void handleScanVaultReceipt(receipt)}
                        leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                      >
                        {isStale ? 'Retry scan' : 'Scan now'}
                      </Button>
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
