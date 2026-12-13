import type { Receipt, ReceiptLineItem, ReceiptStatus } from './database';

export type DateRangeKey =
  | 'all'
  | '7d'
  | '30d'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'custom';

export interface DateRangeFilter {
  key: DateRangeKey;
  from?: string | null;
  to?: string | null;
}

export interface AnalyticsFilters {
  dateRange: DateRangeFilter;
  targetCurrency: string;
  category?: string | null;
  merchant?: string | null;
  originalCurrency?: string | null;
}

export type TimeGranularity = 'daily' | 'weekly' | 'monthly';

export interface ExcludedReceiptsSummary {
  totalExcluded: number;
  awaitingReviewCount: number;
  conversionFailedCount: number;
  missingDateCount: number;
  otherExcludedCount: number;
}

export interface SpendingSummary {
  totalConverted: number;
  receiptCount: number;
  averagePerReceipt: number;
  topCategory: {
    category: string;
    amount: number;
    percent: number;
  } | null;
  targetCurrency: string;
  excluded: ExcludedReceiptsSummary;
}

export interface TimeSeriesBucket {
  bucketKey: string;
  label: string;
  startDate: string;
  endDate: string;
  amount: number;
  count: number;
}

export interface CategoryBreakdown {
  category: string;
  amount: number;
  percent: number;
  count: number;
}

export interface MerchantBreakdown {
  merchant: string;
  amount: number;
  count: number;
}

export interface CurrencyBreakdown {
  originalCurrency: string;
  originalTotal: number;
  convertedTotal: number;
  targetCurrency: string;
  count: number;
}

export interface ReceiptWithUrl extends Receipt {
  signedUrl: string | null;
  line_items?: ReceiptLineItem[];
  duplicate_receipt?: {
    id: string;
    file_name: string;
    merchant: string | null;
    receipt_date: string | null;
  } | null;
}

export interface CurrencySpendTotal {
  currency: string;
  amount: number;
  count: number;
}

export interface DashboardMetrics {
  confirmedSpend: number | null;
  confirmedCount: number;
  awaitingReviewCount: number;
  unconvertedConfirmedCount: number;
  currency: string;
  receiptsCount: number;
  receiptsProcessedCount: number;
  needsReviewCount: number;
  possibleDuplicatesCount: number;
  policyAlertsCount: number;
  spendingOverTime: Array<{
    date: string;
    amount: number;
  }>;
  spendingByCategory: Array<{
    category: string;
    amount: number;
    percentage: number;
  }>;
  recentReceipts: Receipt[];
}

export type UploadItemStatus =
  | 'queued'
  | 'uploading'
  | 'scanning'
  | 'waiting_rate_limit'
  | 'ready_for_review'
  | 'failed'
  | 'skipped';

export interface UploadQueueItem {
  localId: string;
  receiptId: string;
  file: File;
  previewUrl: string | null;
  fileHash: string | null;
  duplicateOfId: string | null;
  duplicateOfName: string | null;
  duplicateChoice: 'pending' | 'upload_anyway' | 'skip';
  status: UploadItemStatus;
  progress: number;
  error: string | null;
  uploadedReceiptId: string | null;
  failedStage: 'upload' | 'extract' | null;
  retryWaitSeconds?: number | null;
  rateLimitRetries?: number;
}

export const RECEIPT_STATUS_LABELS: Record<ReceiptStatus, string> = {
  uploaded: 'Uploaded',
  processing: 'Processing',
  needs_review: 'Needs Review',
  confirmed: 'Confirmed',
  failed: 'Failed',
};
