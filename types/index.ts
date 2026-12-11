import type { Receipt, ReceiptStatus } from './database';

export type DateRangeKey = '7d' | '30d' | '90d' | 'all';

export interface ReceiptWithUrl extends Receipt {
  signedUrl: string | null;
}

export interface DashboardMetrics {
  totalSpend: number | null;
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

export type UploadItemStatus = 'queued' | 'uploading' | 'uploaded' | 'failed' | 'skipped';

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
}

export const RECEIPT_STATUS_LABELS: Record<ReceiptStatus, string> = {
  uploaded: 'Uploaded',
  processing: 'Processing',
  needs_review: 'Needs Review',
  confirmed: 'Confirmed',
  failed: 'Failed',
};
