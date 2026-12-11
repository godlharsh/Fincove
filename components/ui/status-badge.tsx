import * as React from 'react';
import { Badge, type BadgeVariant } from './badge';
import type { ReceiptStatus } from '@/types/database';
import { RECEIPT_STATUS_LABELS } from '@/types';

const STATUS_VARIANTS: Record<ReceiptStatus, BadgeVariant> = {
  uploaded: 'neutral',
  processing: 'teal',
  needs_review: 'warning',
  confirmed: 'success',
  failed: 'danger',
};

export function ReceiptStatusBadge({ status }: { status: ReceiptStatus }) {
  return (
    <Badge variant={STATUS_VARIANTS[status]}>
      {RECEIPT_STATUS_LABELS[status]}
    </Badge>
  );
}
