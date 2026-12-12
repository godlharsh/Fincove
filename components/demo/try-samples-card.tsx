'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  ArrowRight,
  FileText,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { formatFileSize } from '@/lib/format';
import type { SampleFileEntry } from '@/lib/demo/manifest';
import { useRouter } from 'next/navigation';

type DemoFileStatus =
  | 'queued'
  | 'uploading'
  | 'scanning'
  | 'ready_for_review'
  | 'failed';

interface DemoRunItem {
  fileName: string;
  label: string;
  sizeBytes: number;
  receiptId: string | null;
  status: DemoFileStatus;
  error: string | null;
}

const DEMO_STATUS_BADGE: Record<
  DemoFileStatus,
  { label: string; variant: BadgeVariant }
> = {
  queued: { label: 'Queued', variant: 'neutral' },
  uploading: { label: 'Uploading', variant: 'teal' },
  scanning: { label: 'Scanning', variant: 'teal' },
  ready_for_review: { label: 'Ready for review', variant: 'success' },
  failed: { label: 'Failed', variant: 'danger' },
};

export interface TrySamplesCardProps {
  samples: SampleFileEntry[];
  onLoaded?: () => void;
}

export function TrySamplesCard({ samples, onLoaded }: TrySamplesCardProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [isRunning, setIsRunning] = React.useState(false);
  const [runItems, setRunItems] = React.useState<DemoRunItem[] | null>(null);
  const [runError, setRunError] = React.useState<string | null>(null);
  const [finished, setFinished] = React.useState(false);
  const [retryingIds, setRetryingIds] = React.useState<Record<string, boolean>>(
    {}
  );

  if (samples.length === 0) {
    return null;
  }

  const handleStartLoad = async () => {
    setConfirmOpen(false);
    setIsRunning(true);
    setFinished(false);
    setRunError(null);
    setRunItems(
      samples.map((s) => ({
        fileName: s.fileName,
        label: s.label,
        sizeBytes: s.sizeBytes,
        receiptId: null,
        status: 'queued',
        error: null,
      }))
    );

    try {
      const response = await fetch('/api/demo/load', { method: 'POST' });

      if (!response.ok || !response.body) {
        const payload = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          payload?.error || 'Could not load sample receipts right now.'
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const evt = JSON.parse(trimmed) as {
            type: 'init' | 'progress' | 'done' | 'error';
            fileName?: string;
            status?: DemoFileStatus;
            receiptId?: string | null;
            error?: string | null;
            readyCount?: number;
            failedCount?: number;
          };

          if (evt.type === 'progress' && evt.fileName && evt.status) {
            setRunItems((prev) =>
              prev
                ? prev.map((item) =>
                    item.fileName === evt.fileName
                      ? {
                          ...item,
                          status: evt.status!,
                          receiptId: evt.receiptId ?? item.receiptId,
                          error: evt.error ?? null,
                        }
                      : item
                  )
                : prev
            );
          } else if (evt.type === 'error' && evt.error) {
            setRunError(evt.error);
          } else if (evt.type === 'done') {
            setFinished(true);
          }
        }
      }

      setFinished(true);
      onLoaded?.();
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to load sample receipts.';
      setRunError(msg);
      toast({
        variant: 'error',
        title: 'Sample load failed',
        description: msg,
      });
    } finally {
      setIsRunning(false);
    }
  };

  const handleRetrySample = async (item: DemoRunItem) => {
    if (!item.receiptId) return;
    const rid = item.receiptId;
    setRetryingIds((prev) => ({ ...prev, [rid]: true }));
    setRunItems((prev) =>
      prev
        ? prev.map((entry) =>
            entry.fileName === item.fileName
              ? { ...entry, status: 'scanning', error: null }
              : entry
          )
        : prev
    );

    try {
      const res = await fetch(`/api/receipts/${rid}/extract`, {
        method: 'POST',
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;

      if (!res.ok) {
        throw new Error(payload?.error || 'Extraction failed. Please retry.');
      }

      setRunItems((prev) =>
        prev
          ? prev.map((entry) =>
              entry.fileName === item.fileName
                ? { ...entry, status: 'ready_for_review', error: null }
                : entry
            )
          : prev
      );
      onLoaded?.();
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Extraction failed. Please retry.';
      setRunItems((prev) =>
        prev
          ? prev.map((entry) =>
              entry.fileName === item.fileName
                ? { ...entry, status: 'failed', error: msg }
                : entry
            )
          : prev
      );
    } finally {
      setRetryingIds((prev) => ({ ...prev, [rid]: false }));
    }
  };

  const readyCount =
    runItems?.filter((i) => i.status === 'ready_for_review').length ?? 0;

  return (
    <>
      <Card className="border-dashed border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)]/25">
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[var(--color-accent-soft)] text-[var(--color-accent)] border border-[var(--color-accent)]/25">
                <Sparkles className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                  Try with sample receipts
                </p>
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                  Load {samples.length} example receipt
                  {samples.length === 1 ? '' : 's'} through the real upload, AI scan, validation, and FX pipeline.
                </p>
              </div>
            </div>

            {!runItems && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirmOpen(true)}
                leftIcon={<Sparkles className="h-3.5 w-3.5" />}
              >
                Try with sample receipts
              </Button>
            )}
          </div>

          {runError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-[var(--color-danger)]" />
              <span>{runError}</span>
            </div>
          )}

          {runItems && (
            <ul className="divide-y divide-[var(--color-border)] rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)]">
              {runItems.map((item) => {
                const badge = DEMO_STATUS_BADGE[item.status];
                const isBusy =
                  item.status === 'uploading' ||
                  item.status === 'scanning' ||
                  Boolean(item.receiptId && retryingIds[item.receiptId]);

                return (
                  <li
                    key={item.fileName}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-[var(--color-text-primary)] truncate">
                            {item.label}
                          </span>
                          <Badge variant="neutral">Demo</Badge>
                        </div>
                        <p className="text-[11px] text-[var(--color-text-muted)]">
                          {item.fileName} · {formatFileSize(item.sizeBytes)}
                        </p>
                        {item.error && (
                          <p className="text-[11px] text-[var(--color-danger)] mt-0.5">
                            {item.error}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant={badge.variant}>
                        {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                        {badge.label}
                      </Badge>
                      {item.status === 'failed' && item.receiptId && (
                        <Button
                          variant="outline"
                          size="sm"
                          isLoading={Boolean(retryingIds[item.receiptId])}
                          onClick={() => void handleRetrySample(item)}
                          leftIcon={<RotateCcw className="h-3 w-3" />}
                        >
                          Retry
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {finished && readyCount > 0 && !isRunning && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs text-[#065F46]">
              <span className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--color-success)]" />
                Sample receipts added. Review and confirm them in the Review Queue to see analytics
              </span>
              <Link
                href="/review"
                className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
              >
                Review Queue
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Try with sample receipts?"
        description="Load starter example receipts into your vault."
        maxWidthClassName="max-w-md"
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleStartLoad()}
              leftIcon={<Sparkles className="h-4 w-4" />}
            >
              Load {samples.length} sample{samples.length === 1 ? '' : 's'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-[var(--color-text-secondary)]">
          <p>
            These are example receipts (marked Demo). They are scanned with AI using the same pipeline as your own receipts. Uses a few AI requests.
          </p>
          <ul className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/40 divide-y divide-[var(--color-border)] text-xs">
            {samples.map((s, idx) => (
              <li
                key={s.fileName}
                className="flex items-center justify-between px-3 py-2"
              >
                <span className="font-medium text-[var(--color-text-primary)]">
                  {idx + 1}. {s.label}
                </span>
                <span className="text-[var(--color-text-muted)]">
                  {formatFileSize(s.sizeBytes)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>
    </>
  );
}
