'use client';

import * as React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ExternalLink,
  Plus,
  Trash2,
  AlertCircle,
  AlertTriangle,
  Info,
  CheckCircle2,
  CopyCheck,
  Save,
  RefreshCw,
  ShieldAlert,
  Split,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { ReceiptStatusBadge } from '@/components/ui/status-badge';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { ErrorState } from '@/components/ui/error-state';
import { useToast } from '@/components/ui/toast';
import { CurrencyCombobox } from './currency-combobox';
import {
  RECEIPT_CATEGORIES,
  validateExtractedReceipt,
} from '@/lib/validation';
import {
  evaluatePolicies,
  type ReceiptPolicySummary,
} from '@/lib/policies';
import {
  checkSplitNeedsAttention,
  type SplitGroupWithShares,
  type SplitsWorkspaceData,
} from '@/lib/splits';
import { formatCurrency, formatFileSize, formatShortDate } from '@/lib/format';

const SplitReceiptDialog = dynamic(
  () =>
    import('@/components/splits/split-receipt-dialog').then(
      (mod) => mod.SplitReceiptDialog
    ),
  { ssr: false }
);
import type {
  FieldConfidence,
  Json,
  Member,
  Policy,
  Receipt,
  ReceiptLineItem,
  ValidationFlag,
} from '@/types/database';
import type { ReceiptWithUrl } from '@/types';
import { cn } from '@/lib/cn';

interface EditableLineItem {
  localId: string;
  description: string;
  quantity: string;
  unit_price: string;
  amount: string;
}

export interface ReceiptReviewClientProps {
  initialReceipt: ReceiptWithUrl;
  initialPolicies: Policy[];
  initialPolicySummary: ReceiptPolicySummary;
  initialMembers?: Member[];
  initialSplit?: SplitGroupWithShares | null;
  defaultCurrency: string;
  prevReceiptId: string | null;
  nextReceiptId: string | null;
}

function getConfidenceBadge(
  value: string | number | null | undefined,
  confidence: number | undefined
): { label: string; variant: BadgeVariant; isLow: boolean } {
  if (value === null || value === undefined || value === '') {
    return { label: 'Not found', variant: 'neutral', isLow: false };
  }
  if (typeof confidence !== 'number' || !Number.isFinite(confidence)) {
    return { label: 'Extracted', variant: 'neutral', isLow: false };
  }
  const pct = Math.round(confidence * 100);
  if (confidence >= 0.85) return { label: `High ${pct}%`, variant: 'success', isLow: false };
  if (confidence >= 0.6) return { label: `Medium ${pct}%`, variant: 'warning', isLow: false };
  return { label: `Low ${pct}%`, variant: 'danger', isLow: true };
}

function toNumericOrNull(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function toLineItemRows(items: ReceiptLineItem[] | undefined): EditableLineItem[] {
  return (items ?? []).map((item) => ({
    localId: item.id || crypto.randomUUID(),
    description: item.description ?? '',
    quantity: item.quantity !== null && item.quantity !== undefined ? String(item.quantity) : '',
    unit_price: item.unit_price !== null && item.unit_price !== undefined ? String(item.unit_price) : '',
    amount: item.amount !== null && item.amount !== undefined ? String(item.amount) : '',
  }));
}

export function ReceiptReviewClient({
  initialReceipt,
  initialPolicies,
  initialPolicySummary,
  initialMembers = [],
  initialSplit = null,
  defaultCurrency,
  prevReceiptId,
  nextReceiptId,
}: ReceiptReviewClientProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [receipt, setReceipt] = React.useState<ReceiptWithUrl>(initialReceipt);
  const [members, setMembers] = React.useState<Member[]>(initialMembers);
  const [currentSplit, setCurrentSplit] =
    React.useState<SplitGroupWithShares | null>(initialSplit);
  const [splitDialogOpen, setSplitDialogOpen] = React.useState(false);
  const [policySummary, setPolicySummary] =
    React.useState<ReceiptPolicySummary>(initialPolicySummary);
  const [merchant, setMerchant] = React.useState(initialReceipt.merchant ?? '');
  const [receiptDate, setReceiptDate] = React.useState(initialReceipt.receipt_date ?? '');
  const [totalAmount, setTotalAmount] = React.useState(
    initialReceipt.total_amount !== null && initialReceipt.total_amount !== undefined
      ? String(initialReceipt.total_amount)
      : ''
  );
  const [originalCurrency, setOriginalCurrency] = React.useState(
    initialReceipt.original_currency ?? ''
  );
  const [taxAmount, setTaxAmount] = React.useState(
    initialReceipt.tax_amount !== null && initialReceipt.tax_amount !== undefined
      ? String(initialReceipt.tax_amount)
      : ''
  );
  const [category, setCategory] = React.useState(initialReceipt.category ?? '');
  const [lineItems, setLineItems] = React.useState<EditableLineItem[]>(() =>
    toLineItemRows(initialReceipt.line_items)
  );

  const [ackWarnings, setAckWarnings] = React.useState(false);
  const [ackErrors, setAckErrors] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [isConfirming, setIsConfirming] = React.useState(false);
  const [isReconverting, setIsReconverting] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  // Image zoom & drag pan
  const [zoom, setZoom] = React.useState(1);
  const [pan, setPan] = React.useState({ x: 0, y: 0 });
  const dragOriginRef = React.useRef<{
    clientX: number;
    clientY: number;
    panX: number;
    panY: number;
  } | null>(null);

  const rawData = React.useMemo(() => {
    if (
      receipt.raw_extraction &&
      typeof receipt.raw_extraction === 'object' &&
      'data' in receipt.raw_extraction &&
      receipt.raw_extraction.data &&
      typeof receipt.raw_extraction.data === 'object'
    ) {
      return receipt.raw_extraction.data as Record<string, Json>;
    }
    return null;
  }, [receipt.raw_extraction]);

  const parsedPayload = React.useMemo(() => {
    const parsedTotal = toNumericOrNull(totalAmount);
    const parsedTax = toNumericOrNull(taxAmount);
    const parsedCategory = RECEIPT_CATEGORIES.includes(
      category as (typeof RECEIPT_CATEGORIES)[number]
    )
      ? (category as (typeof RECEIPT_CATEGORIES)[number])
      : null;

    return {
      merchant: merchant.trim() || null,
      receipt_date: receiptDate.trim() || null,
      total_amount: parsedTotal,
      original_currency: originalCurrency.trim().toUpperCase() || null,
      tax_amount: parsedTax,
      category: parsedCategory,
      line_items: lineItems.map((row) => ({
        description: row.description.trim() || null,
        quantity: toNumericOrNull(row.quantity),
        unit_price: toNumericOrNull(row.unit_price),
        amount: toNumericOrNull(row.amount),
      })),
    };
  }, [category, lineItems, merchant, originalCurrency, receiptDate, taxAmount, totalAmount]);

  const isDirty = React.useMemo(() => {
    if ((receipt.merchant ?? '') !== merchant) return true;
    if ((receipt.receipt_date ?? '') !== receiptDate) return true;
    const savedTotal =
      receipt.total_amount !== null && receipt.total_amount !== undefined
        ? String(receipt.total_amount)
        : '';
    if (savedTotal !== totalAmount) return true;
    if ((receipt.original_currency ?? '') !== originalCurrency) return true;
    const savedTax =
      receipt.tax_amount !== null && receipt.tax_amount !== undefined
        ? String(receipt.tax_amount)
        : '';
    if (savedTax !== taxAmount) return true;
    if ((receipt.category ?? '') !== category) return true;

    const initialRows = toLineItemRows(receipt.line_items);
    if (initialRows.length !== lineItems.length) return true;
    for (let i = 0; i < lineItems.length; i++) {
      if (
        initialRows[i].description !== lineItems[i].description ||
        initialRows[i].quantity !== lineItems[i].quantity ||
        initialRows[i].unit_price !== lineItems[i].unit_price ||
        initialRows[i].amount !== lineItems[i].amount
      ) {
        return true;
      }
    }
    return false;
  }, [
    category,
    lineItems,
    merchant,
    originalCurrency,
    receipt,
    receiptDate,
    taxAmount,
    totalAmount,
  ]);

  // Warn user on browser close/navigation if unsaved changes exist
  React.useEffect(() => {
    if (!isDirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  // Live deterministic validation on every edit
  const liveFlags = React.useMemo(() => {
    const flags: ValidationFlag[] = validateExtractedReceipt({
      merchant: parsedPayload.merchant,
      receipt_date: parsedPayload.receipt_date,
      total_amount: parsedPayload.total_amount,
      original_currency: parsedPayload.original_currency,
      tax_amount: parsedPayload.tax_amount,
      category: parsedPayload.category,
      image_quality: receipt.image_quality,
      field_confidence: receipt.field_confidence,
      line_items: parsedPayload.line_items,
    });

    if (receipt.duplicate_of) {
      const existingDupFlag = Array.isArray(receipt.validation_flags)
        ? receipt.validation_flags.find((f) => f.code === 'POSSIBLE_DUPLICATE')
        : null;
      flags.push(
        existingDupFlag ?? {
          code: 'POSSIBLE_DUPLICATE',
          severity: 'warning',
          field: 'duplicate_of',
          message: 'Possible duplicate of an earlier receipt.',
        }
      );
    }

    return flags;
  }, [
    parsedPayload,
    receipt.duplicate_of,
    receipt.field_confidence,
    receipt.image_quality,
    receipt.validation_flags,
  ]);

  // Live policy evaluation as fields change (instant local match + debounced FX check)
  React.useEffect(() => {
    const activePolicies = initialPolicies.filter((p) => p.is_active);
    if (activePolicies.length === 0) return;

    const numericTotal = toNumericOrNull(totalAmount);
    const trimmedCurrency = originalCurrency.trim().toUpperCase() || null;
    const trimmedDate = receiptDate.trim() || null;
    const trimmedCategory = category.trim() || null;

    const conversionStillValid =
      numericTotal === receipt.total_amount &&
      trimmedCurrency === receipt.original_currency &&
      trimmedDate === receipt.receipt_date;

    const draftReceipt: Receipt = {
      ...receipt,
      merchant: merchant.trim() || null,
      receipt_date: trimmedDate,
      total_amount: numericTotal,
      original_currency: trimmedCurrency,
      category: trimmedCategory,
      converted_amount: conversionStillValid ? receipt.converted_amount : null,
      target_currency: conversionStillValid ? receipt.target_currency : null,
    };

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const localEval = await evaluatePolicies([draftReceipt], activePolicies);
      const localSummary = localEval.byReceiptId[receipt.id] ?? {
        receipt_id: receipt.id,
        violations: [],
        unevaluated: [],
      };

      if (localSummary.unevaluated.length === 0) {
        if (!cancelled) setPolicySummary(localSummary);
        return;
      }

      try {
        const res = await fetch('/api/policies/evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: draftReceipt.id,
            status: draftReceipt.status,
            merchant: draftReceipt.merchant,
            receipt_date: draftReceipt.receipt_date,
            total_amount: draftReceipt.total_amount,
            original_currency: draftReceipt.original_currency,
            converted_amount: draftReceipt.converted_amount,
            target_currency: draftReceipt.target_currency,
            category: draftReceipt.category,
          }),
        });
        const payload = (await res.json().catch(() => null)) as {
          summary?: ReceiptPolicySummary;
        } | null;
        if (!cancelled) {
          setPolicySummary(
            res.ok && payload?.summary ? payload.summary : localSummary
          );
        }
      } catch {
        if (!cancelled) setPolicySummary(localSummary);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    initialPolicies,
    receipt,
    merchant,
    receiptDate,
    totalAmount,
    originalCurrency,
    category,
  ]);

  const hasErrors = liveFlags.some((f) => f.severity === 'error');
  const hasWarnings = liveFlags.some((f) => f.severity === 'warning');

  const isFieldEdited = (fieldName: string, currentValue: unknown): boolean => {
    if (Array.isArray(receipt.user_edited_fields) && receipt.user_edited_fields.includes(fieldName)) {
      return true;
    }
    if (!rawData) return false;
    const aiVal = rawData[fieldName];
    if ((aiVal === null || aiVal === undefined || aiVal === '') && (currentValue === null || currentValue === undefined || currentValue === '')) {
      return false;
    }
    if (typeof aiVal === 'number' || typeof currentValue === 'number') {
      if (aiVal === null || aiVal === undefined || currentValue === null || currentValue === undefined) {
        return aiVal !== currentValue;
      }
      return Math.abs(Number(aiVal) - Number(currentValue)) > 0.0001;
    }
    return String(aiVal) !== String(currentValue);
  };

  const isFieldAttention = (
    fieldKey: keyof FieldConfidence,
    currentVal: string | number | null
  ): boolean => {
    const requiredMissing =
      (fieldKey === 'merchant' ||
        fieldKey === 'receipt_date' ||
        fieldKey === 'total_amount' ||
        fieldKey === 'original_currency') &&
      (currentVal === null || currentVal === '');
    const conf = receipt.field_confidence?.[fieldKey];
    const lowConf = typeof conf === 'number' && conf < 0.6;
    const flagged = liveFlags.some((f) => f.field === fieldKey);
    return requiredMissing || lowConf || flagged;
  };

  const conversionNeedsRefresh = isDirty && (
    (receipt.receipt_date ?? '') !== receiptDate ||
    (receipt.original_currency ?? '') !== originalCurrency ||
    ((receipt.total_amount !== null && receipt.total_amount !== undefined
      ? String(receipt.total_amount)
      : '') !== totalAmount)
  );

  const missingForConfirm: string[] = [];
  if (!parsedPayload.merchant) missingForConfirm.push('merchant');
  if (!parsedPayload.receipt_date) missingForConfirm.push('receipt date');
  if (parsedPayload.total_amount === null) missingForConfirm.push('total amount');
  if (!parsedPayload.original_currency) missingForConfirm.push('original currency');

  const conversionReady =
    !conversionNeedsRefresh &&
    receipt.converted_amount !== null &&
    !receipt.conversion_error;

  const canConfirm =
    missingForConfirm.length === 0 &&
    conversionReady &&
    (!hasErrors || ackErrors) &&
    (!hasWarnings || ackWarnings || ackErrors);

  const submitReview = async (action: 'save' | 'confirm' | 'reconvert') => {
    setActionError(null);
    if (action === 'save') setIsSaving(true);
    else if (action === 'confirm') setIsConfirming(true);
    else setIsReconverting(true);

    try {
      const response = await fetch(`/api/receipts/${receipt.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          ...parsedPayload,
          acknowledge_warnings: ackWarnings,
          acknowledge_errors: ackErrors,
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        receipt?: Receipt;
        line_items?: ReceiptLineItem[];
        policy_summary?: ReceiptPolicySummary;
        error?: string;
      } | null;

      if (!response.ok || !payload?.receipt) {
        throw new Error(payload?.error || 'Could not update receipt.');
      }

      const nextReceipt: ReceiptWithUrl = {
        ...receipt,
        ...payload.receipt,
        line_items: payload.line_items ?? [],
      };
      setReceipt(nextReceipt);
      if (payload.policy_summary) {
        setPolicySummary(payload.policy_summary);
      }
      setMerchant(nextReceipt.merchant ?? '');
      setReceiptDate(nextReceipt.receipt_date ?? '');
      setTotalAmount(
        nextReceipt.total_amount !== null && nextReceipt.total_amount !== undefined
          ? String(nextReceipt.total_amount)
          : ''
      );
      setOriginalCurrency(nextReceipt.original_currency ?? '');
      setTaxAmount(
        nextReceipt.tax_amount !== null && nextReceipt.tax_amount !== undefined
          ? String(nextReceipt.tax_amount)
          : ''
      );
      setCategory(nextReceipt.category ?? '');
      setLineItems(toLineItemRows(nextReceipt.line_items));

      toast({
        variant: 'success',
        title:
          action === 'confirm'
            ? 'Receipt confirmed'
            : action === 'reconvert'
              ? 'Conversion updated'
              : 'Changes saved',
        description:
          action === 'confirm'
            ? 'Included in Dashboard confirmed spend.'
            : 'Saved corrections, validation flags, and FX conversion.',
      });

      router.refresh();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to save receipt.';
      setActionError(message);
      toast({
        variant: 'error',
        title: 'Save failed',
        description: message,
      });
    } finally {
      setIsSaving(false);
      setIsConfirming(false);
      setIsReconverting(false);
    }
  };

  const renderFieldHeader = (
    htmlFor: string,
    label: string,
    fieldKey: keyof FieldConfidence,
    currentVal: string | number | null
  ) => {
    const conf = receipt.field_confidence?.[fieldKey];
    const confBadge = getConfidenceBadge(currentVal, conf);
    const edited = isFieldEdited(fieldKey, currentVal);

    return (
      <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1.5">
        <label
          htmlFor={htmlFor}
          className="text-xs font-medium text-[var(--color-text-primary)]"
        >
          {label}
        </label>
        <div className="flex items-center gap-1.5">
          {edited && (
            <Badge variant="teal" className="text-[10px]">
              Edited
            </Badge>
          )}
          <Badge variant={confBadge.variant} className="text-[10px] tabular-nums">
            {confBadge.label}
          </Badge>
        </div>
      </div>
    );
  };

  const targetCurrency = receipt.target_currency || defaultCurrency || 'INR';
  const rateDiffersFromReceiptDate =
    Boolean(receipt.rate_date) &&
    Boolean(receipt.receipt_date) &&
    receipt.rate_date !== receipt.receipt_date;

  return (
    <div className="space-y-6">
      <PageHeader
        title={receipt.merchant || receipt.file_name}
        description={`Review & correct receipt details · ${receipt.file_name} (${formatFileSize(receipt.file_size)})`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/review">
              <Button
                variant="outline"
                size="sm"
                leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}
              >
                Queue
              </Button>
            </Link>
            <Button
              variant="outline"
              size="sm"
              disabled={!prevReceiptId}
              onClick={() =>
                prevReceiptId && router.push(`/receipts/${prevReceiptId}/review`)
              }
              leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}
            >
              Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!nextReceiptId}
              onClick={() =>
                nextReceiptId && router.push(`/receipts/${nextReceiptId}/review`)
              }
              rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
            >
              Next
            </Button>
            {receipt.status === 'confirmed' &&
              receipt.converted_amount !== null &&
              Number(receipt.converted_amount) > 0 && (
                <Button
                  variant={currentSplit?.needs_attention ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => setSplitDialogOpen(true)}
                  leftIcon={<Split className="h-3.5 w-3.5" />}
                >
                  {currentSplit
                    ? currentSplit.needs_attention
                      ? 'Fix split'
                      : 'Edit split'
                    : 'Split this expense'}
                </Button>
              )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* LEFT COLUMN: Original Receipt Preview */}
        <Card className="lg:col-span-5 overflow-hidden">
          <CardHeader className="flex-row items-center justify-between gap-2 pb-3 border-b border-[var(--color-border)]">
            <div className="flex flex-wrap items-center gap-2">
              <ReceiptStatusBadge status={receipt.status} />
              {receipt.is_demo && <Badge variant="neutral">Demo</Badge>}
              {receipt.detected_language && (
                <Badge variant="neutral">{receipt.detected_language}</Badge>
              )}
              {receipt.image_quality && (
                <Badge
                  variant={
                    receipt.image_quality === 'good'
                      ? 'success'
                      : receipt.image_quality === 'poor'
                        ? 'warning'
                        : 'danger'
                  }
                >
                  {receipt.image_quality}
                </Badge>
              )}
            </div>

            {receipt.signedUrl && (
              <a
                href={receipt.signedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-accent)] hover:underline shrink-0"
              >
                Open
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </CardHeader>

          <CardContent className="p-4 space-y-3">
            {!receipt.signedUrl ? (
              <ErrorState
                title="Preview unavailable"
                message="Could not generate a signed storage URL for this file."
              />
            ) : receipt.mime_type.startsWith('image/') ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[var(--color-text-muted)] tabular-nums">
                    Zoom: {Math.round(zoom * 100)}% (drag to pan)
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label="Zoom out"
                      onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label="Zoom in"
                      onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Reset zoom"
                      onClick={() => {
                        setZoom(1);
                        setPan({ x: 0, y: 0 });
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                <div
                  onMouseDown={(e) => {
                    dragOriginRef.current = {
                      clientX: e.clientX,
                      clientY: e.clientY,
                      panX: pan.x,
                      panY: pan.y,
                    };
                  }}
                  onMouseMove={(e) => {
                    if (!dragOriginRef.current) return;
                    setPan({
                      x: dragOriginRef.current.panX + (e.clientX - dragOriginRef.current.clientX),
                      y: dragOriginRef.current.panY + (e.clientY - dragOriginRef.current.clientY),
                    });
                  }}
                  onMouseUp={() => {
                    dragOriginRef.current = null;
                  }}
                  onMouseLeave={() => {
                    dragOriginRef.current = null;
                  }}
                  className="h-[460px] lg:h-[600px] w-full overflow-hidden rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)] flex items-center justify-center cursor-grab active:cursor-grabbing select-none"
                >
                  <Image
                    src={receipt.signedUrl}
                    alt={receipt.file_name}
                    width={1200}
                    height={1600}
                    unoptimized
                    draggable={false}
                    style={{
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                      transformOrigin: 'center center',
                    }}
                    className="max-h-full w-auto h-auto object-contain transition-transform duration-75"
                  />
                </div>
              </>
            ) : (
              <iframe
                src={receipt.signedUrl}
                title={receipt.file_name}
                className="h-[520px] lg:h-[640px] w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]"
              />
            )}

            <p className="text-[11px] font-mono text-[var(--color-text-muted)] break-all">
              SHA-256: {receipt.file_hash}
            </p>
          </CardContent>
        </Card>

        {/* RIGHT COLUMN: Editable Fields, Live Validation, FX Conversion, Confirm */}
        <div className="lg:col-span-7 space-y-5">
          {/* Conversion Panel */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle>Currency conversion</CardTitle>
                <Button
                  variant="outline"
                  size="sm"
                  isLoading={isReconverting}
                  onClick={() => void submitReview('reconvert')}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  Retry conversion
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {conversionNeedsRefresh ? (
                <div className="rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E]">
                  Amount, currency, or receipt date changed. Click{' '}
                  <strong>Save changes</strong> or <strong>Retry conversion</strong>{' '}
                  to fetch the updated historical rate.
                </div>
              ) : receipt.conversion_error ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-danger)]" />
                  <span>{receipt.conversion_error}</span>
                </div>
              ) : receipt.converted_amount !== null && receipt.total_amount !== null ? (
                <div className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/50 px-3.5 py-3 space-y-1.5">
                  <p className="text-sm font-semibold text-[var(--color-text-primary)] tabular-nums">
                    {formatCurrency(
                      Number(receipt.total_amount),
                      receipt.original_currency
                    )}{' '}
                    →{' '}
                    {formatCurrency(
                      Number(receipt.converted_amount),
                      targetCurrency
                    )}
                    <span className="ml-2 text-xs font-normal text-[var(--color-text-secondary)]">
                      , rate {receipt.exchange_rate ?? '—'} on{' '}
                      {receipt.rate_date || '—'}, source{' '}
                      {receipt.original_currency?.toUpperCase() === targetCurrency.toUpperCase()
                        ? 'identity'
                        : 'Frankfurter'}
                    </span>
                  </p>
                  {rateDiffersFromReceiptDate && (
                    <p className="text-xs text-[var(--color-warning)]">
                      Published rate date ({receipt.rate_date}) differs from receipt date ({receipt.receipt_date}) due to weekend/holiday fallback.
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[var(--color-text-muted)]">
                  Provide total amount, original currency, and receipt date to compute historical conversion.
                </p>
              )}
              <p className="text-[11px] text-[var(--color-text-muted)]">
                Exchange rates: Frankfurter (frankfurter.dev)
              </p>
            </CardContent>
          </Card>

          {/* Duplicate Alert */}
          {receipt.duplicate_of && (
            <div className="flex items-center justify-between gap-3 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs">
              <div className="flex items-start gap-2 text-[#991B1B] min-w-0">
                <CopyCheck className="h-4 w-4 shrink-0 mt-0.5 text-[var(--color-danger)]" />
                <div>
                  <p className="font-semibold">Possible duplicate receipt</p>
                  <p className="mt-0.5">
                    Matches{' '}
                    <span className="font-medium">
                      {receipt.duplicate_receipt?.merchant ||
                        receipt.duplicate_receipt?.file_name ||
                        receipt.duplicate_of}
                    </span>
                    {receipt.duplicate_receipt?.receipt_date
                      ? ` (${formatShortDate(receipt.duplicate_receipt.receipt_date)})`
                      : ''}
                  </p>
                </div>
              </div>
              <Link href={`/receipts/${receipt.duplicate_of}/review`}>
                <Button variant="outline" size="sm">
                  View original
                </Button>
              </Link>
            </div>
          )}

          {/* Editable Receipt Form */}
          <Card>
            <CardHeader>
              <CardTitle>Extracted fields</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  {renderFieldHeader(
                    'review-merchant',
                    'Merchant',
                    'merchant',
                    parsedPayload.merchant
                  )}
                  <Input
                    id="review-merchant"
                    value={merchant}
                    onChange={(e) => setMerchant(e.target.value)}
                    placeholder="Not found"
                    className={cn(
                      isFieldAttention('merchant', parsedPayload.merchant) &&
                        'border-[#F59E0B] bg-[#FFFBEB]/40'
                    )}
                  />
                </div>

                <div>
                  {renderFieldHeader(
                    'review-date',
                    'Receipt date',
                    'receipt_date',
                    parsedPayload.receipt_date
                  )}
                  <Input
                    id="review-date"
                    type="date"
                    value={receiptDate}
                    onChange={(e) => setReceiptDate(e.target.value)}
                    className={cn(
                      isFieldAttention('receipt_date', parsedPayload.receipt_date) &&
                        'border-[#F59E0B] bg-[#FFFBEB]/40'
                    )}
                  />
                </div>

                <div>
                  {renderFieldHeader(
                    'review-total',
                    'Total amount',
                    'total_amount',
                    parsedPayload.total_amount
                  )}
                  <Input
                    id="review-total"
                    type="number"
                    step="0.01"
                    value={totalAmount}
                    onChange={(e) => setTotalAmount(e.target.value)}
                    placeholder="Not found"
                    className={cn(
                      'tabular-nums',
                      isFieldAttention('total_amount', parsedPayload.total_amount) &&
                        'border-[#F59E0B] bg-[#FFFBEB]/40'
                    )}
                  />
                </div>

                <div>
                  {renderFieldHeader(
                    'review-currency',
                    'Original currency',
                    'original_currency',
                    parsedPayload.original_currency
                  )}
                  <CurrencyCombobox
                    id="review-currency"
                    value={originalCurrency}
                    onChange={setOriginalCurrency}
                    highlighted={isFieldAttention(
                      'original_currency',
                      parsedPayload.original_currency
                    )}
                  />
                </div>

                <div>
                  {renderFieldHeader(
                    'review-tax',
                    'Tax amount',
                    'tax_amount',
                    parsedPayload.tax_amount
                  )}
                  <Input
                    id="review-tax"
                    type="number"
                    step="0.01"
                    value={taxAmount}
                    onChange={(e) => setTaxAmount(e.target.value)}
                    placeholder="Not found"
                    className={cn(
                      'tabular-nums',
                      isFieldAttention('tax_amount', parsedPayload.tax_amount) &&
                        'border-[#F59E0B] bg-[#FFFBEB]/40'
                    )}
                  />
                </div>

                <div>
                  {renderFieldHeader(
                    'review-category',
                    'Category',
                    'category',
                    parsedPayload.category
                  )}
                  <Select
                    id="review-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className={cn(
                      isFieldAttention('category', parsedPayload.category) &&
                        'border-[#F59E0B] bg-[#FFFBEB]/40'
                    )}
                    options={[
                      { value: '', label: 'Select category…' },
                      ...RECEIPT_CATEGORIES.map((c) => ({
                        value: c,
                        label: c,
                      })),
                    ]}
                  />
                </div>
              </div>

              {/* Editable Line Items */}
              <div className="pt-2 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
                    Line items ({lineItems.length})
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setLineItems((prev) => [
                        ...prev,
                        {
                          localId: crypto.randomUUID(),
                          description: '',
                          quantity: '',
                          unit_price: '',
                          amount: '',
                        },
                      ])
                    }
                    leftIcon={<Plus className="h-3.5 w-3.5" />}
                  >
                    Add item
                  </Button>
                </div>

                {lineItems.length === 0 ? (
                  <p className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/40 px-3 py-2.5 text-xs text-[var(--color-text-muted)]">
                    No line items. Click &ldquo;Add item&rdquo; if you want to record item breakdown.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-[8px] border border-[var(--color-border)]">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-muted)]/60">
                          <th className="px-2.5 py-2 font-semibold text-[var(--color-text-muted)]">
                            Description
                          </th>
                          <th className="px-2 py-2 w-20 font-semibold text-[var(--color-text-muted)]">
                            Qty
                          </th>
                          <th className="px-2 py-2 w-24 font-semibold text-[var(--color-text-muted)]">
                            Unit price
                          </th>
                          <th className="px-2 py-2 w-24 font-semibold text-[var(--color-text-muted)]">
                            Amount
                          </th>
                          <th className="px-2 py-2 w-10" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-border)]">
                        {lineItems.map((row, idx) => (
                          <tr key={row.localId}>
                            <td className="p-1.5">
                              <input
                                type="text"
                                aria-label={`Item ${idx + 1} description`}
                                value={row.description}
                                onChange={(e) =>
                                  setLineItems((prev) =>
                                    prev.map((item) =>
                                      item.localId === row.localId
                                        ? { ...item, description: e.target.value }
                                        : item
                                    )
                                  )
                                }
                                placeholder="Item description"
                                className="min-h-[36px] w-full min-w-[140px] rounded-[6px] border border-[var(--color-border)] px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                step="any"
                                aria-label={`Item ${idx + 1} quantity`}
                                value={row.quantity}
                                onChange={(e) =>
                                  setLineItems((prev) =>
                                    prev.map((item) =>
                                      item.localId === row.localId
                                        ? { ...item, quantity: e.target.value }
                                        : item
                                    )
                                  )
                                }
                                className="min-h-[36px] w-full rounded-[6px] border border-[var(--color-border)] px-2 py-1 text-right text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                step="0.01"
                                aria-label={`Item ${idx + 1} unit price`}
                                value={row.unit_price}
                                onChange={(e) =>
                                  setLineItems((prev) =>
                                    prev.map((item) =>
                                      item.localId === row.localId
                                        ? { ...item, unit_price: e.target.value }
                                        : item
                                    )
                                  )
                                }
                                className="min-h-[36px] w-full rounded-[6px] border border-[var(--color-border)] px-2 py-1 text-right text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                step="0.01"
                                aria-label={`Item ${idx + 1} amount`}
                                value={row.amount}
                                onChange={(e) =>
                                  setLineItems((prev) =>
                                    prev.map((item) =>
                                      item.localId === row.localId
                                        ? { ...item, amount: e.target.value }
                                        : item
                                    )
                                  )
                                }
                                className="min-h-[36px] w-full rounded-[6px] border border-[var(--color-border)] px-2 py-1 text-right text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
                              />
                            </td>
                            <td className="p-1.5 text-center">
                              <button
                                type="button"
                                aria-label={`Remove line item ${idx + 1}`}
                                onClick={() =>
                                  setLineItems((prev) =>
                                    prev.filter((item) => item.localId !== row.localId)
                                  )
                                }
                                className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--color-text-muted)] hover:bg-[#FEF2F2] hover:text-[var(--color-danger)] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Live Validation Flags & Confirmation Actions */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Validation &amp; confirmation</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {currentSplit &&
                checkSplitNeedsAttention(receipt, currentSplit).needsAttention && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-xs text-[#92400E]">
                    <span className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--color-warning)]" />
                      <span>
                        <strong>Split needs attention:</strong>{' '}
                        {checkSplitNeedsAttention(receipt, currentSplit).reason}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSplitDialogOpen(true)}
                      className="font-semibold underline cursor-pointer"
                    >
                      Review split
                    </button>
                  </div>
                )}

              {liveFlags.length === 0 ? (
                <div className="flex items-center gap-2 rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2.5 text-xs text-[#065F46]">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--color-success)]" />
                  <span>All deterministic validation checks passed.</span>
                </div>
              ) : (
                <ul className="space-y-2">
                  {liveFlags.map((flag, idx) => (
                    <li
                      key={`${flag.code}-${idx}`}
                      className={cn(
                        'flex items-start gap-2 rounded-[8px] border px-3 py-2 text-xs',
                        flag.severity === 'error'
                          ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                          : flag.severity === 'warning'
                            ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                            : 'border-[var(--color-border)] bg-[var(--color-surface-muted)]/60 text-[var(--color-text-secondary)]'
                      )}
                    >
                      {flag.severity === 'error' ? (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--color-danger)]" />
                      ) : flag.severity === 'warning' ? (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--color-warning)]" />
                      ) : (
                        <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--color-accent)]" />
                      )}
                      <span>{flag.message}</span>
                    </li>
                  ))}
                </ul>
              )}

              {/* Policy Violations (evaluated against active expense policies) */}
              {initialPolicies.some((p) => p.is_active) && (
                <div className="space-y-2 border-t border-[var(--color-border)] pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-primary)]">
                      <ShieldAlert className="h-3.5 w-3.5 text-[var(--color-warning)]" />
                      Expense policy checks
                    </span>
                    <Link
                      href="/policies"
                      className="text-[11px] font-medium text-[var(--color-accent)] hover:underline"
                    >
                      Manage policies
                    </Link>
                  </div>

                  {policySummary.violations.length === 0 &&
                  policySummary.unevaluated.length === 0 ? (
                    <div className="flex items-center gap-2 rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs text-[#065F46]">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--color-success)]" />
                      <span>Passes all active expense policies.</span>
                    </div>
                  ) : (
                    <ul className="space-y-2">
                      {policySummary.violations.map((v) => (
                        <li
                          key={v.policy_id}
                          className="flex items-start gap-2 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]"
                        >
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--color-warning)]" />
                          <span>
                            <strong>{v.policy_name}:</strong> {v.reason}
                          </span>
                        </li>
                      ))}
                      {policySummary.unevaluated.map((u) => (
                        <li
                          key={`uneval-${u.policy_id}`}
                          className="flex items-start gap-2 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/60 px-3 py-2 text-xs text-[var(--color-text-secondary)]"
                        >
                          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--color-text-muted)]" />
                          <span>{u.reason}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Confirm blocking reasons */}
              {(missingForConfirm.length > 0 || !conversionReady) && (
                <div className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface-muted)]/60 px-3 py-2.5 text-xs text-[var(--color-text-secondary)] space-y-1">
                  <p className="font-semibold text-[var(--color-text-primary)]">
                    Required before confirming:
                  </p>
                  {missingForConfirm.length > 0 && (
                    <p>Missing fields: {missingForConfirm.join(', ')}.</p>
                  )}
                  {!conversionReady && (
                    <p>
                      {conversionNeedsRefresh
                        ? 'Save changes first so currency conversion recalculates.'
                        : receipt.conversion_error ||
                          'Historical currency conversion must succeed before confirming.'}
                    </p>
                  )}
                </div>
              )}

              {/* Explicit flag acknowledgement checkboxes */}
              {hasWarnings && !hasErrors && (
                <label className="flex items-center gap-2.5 text-xs text-[var(--color-text-primary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={ackWarnings}
                    onChange={(e) => setAckWarnings(e.target.checked)}
                    className="h-4 w-4 rounded border-[var(--color-border-strong)] accent-[var(--color-accent)]"
                  />
                  <span>I acknowledge these validation warnings and want to confirm.</span>
                </label>
              )}

              {hasErrors && (
                <label className="flex items-center gap-2.5 text-xs font-medium text-[#991B1B] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={ackErrors}
                    onChange={(e) => setAckErrors(e.target.checked)}
                    className="h-4 w-4 rounded border-[#FECACA] accent-[var(--color-danger)]"
                  />
                  <span>I have reviewed this receipt and all error flags above.</span>
                </label>
              )}

              {actionError && (
                <div
                  role="alert"
                  className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
                >
                  {actionError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-xs text-[var(--color-text-muted)]">
                  {receipt.status === 'confirmed'
                    ? `Confirmed${receipt.confirmed_at ? ` on ${formatShortDate(receipt.confirmed_at)}` : ''} · edits recalculate totals`
                    : isDirty
                      ? 'Unsaved changes'
                      : 'All changes saved'}
                </span>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Button
                    variant="outline"
                    isLoading={isSaving}
                    disabled={isConfirming || isReconverting}
                    onClick={() => void submitReview('save')}
                    leftIcon={<Save className="h-4 w-4" />}
                  >
                    Save changes
                  </Button>
                  <Button
                    variant="primary"
                    isLoading={isConfirming}
                    disabled={!canConfirm || isSaving || isReconverting}
                    onClick={() => void submitReview('confirm')}
                    leftIcon={<CheckCircle2 className="h-4 w-4" />}
                  >
                    {receipt.status === 'confirmed' ? 'Re-confirm' : 'Confirm'}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
      <SplitReceiptDialog
        open={splitDialogOpen}
        onClose={() => setSplitDialogOpen(false)}
        receipt={receipt}
        members={members}
        existingSplit={currentSplit}
        onMembersChanged={setMembers}
        onSaved={(workspace?: SplitsWorkspaceData) => {
          if (workspace) {
            setMembers(workspace.members);
            setCurrentSplit(
              workspace.splits.find((s) => s.receipt_id === receipt.id) ?? null
            );
          } else {
            setCurrentSplit(null);
          }
          router.refresh();
        }}
      />
    </div>
  );
}
