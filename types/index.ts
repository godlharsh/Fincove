import type { Receipt, ReceiptLineItem, ReceiptStatus } from './database';

export type DateRangeKey = '7d' | '30d' | '90d' | 'all';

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
}

export const RECEIPT_STATUS_LABELS: Record<ReceiptStatus, string> = {
  uploaded: 'Uploaded',
  processing: 'Processing',
  needs_review: 'Needs Review',
  confirmed: 'Confirmed',
  failed: 'Failed',
};
