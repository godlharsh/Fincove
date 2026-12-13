import { describe, expect, it, vi } from 'vitest';
import {
  isProcessingReceiptStale,
  parseGeminiRetryDelaySeconds,
  STALE_PROCESSING_THRESHOLD_MS,
} from '@/lib/ai/constants';
import { claimReceiptForProcessing } from '@/lib/ai/process-receipt';
import type { Receipt, ReceiptLineItem } from '@/types/database';

function makeReceipt(overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    user_id: '22222222-2222-4222-8222-222222222222',
    file_path: 'user/receipt/sample.pdf',
    file_name: 'sample.pdf',
    mime_type: 'application/pdf',
    file_size: 1200,
    file_hash: 'abc123',
    status: 'uploaded',
    merchant: null,
    receipt_date: null,
    total_amount: null,
    original_currency: null,
    tax_amount: null,
    category: null,
    field_confidence: null,
    validation_flags: [],
    duplicate_of: null,
    converted_amount: null,
    target_currency: null,
    exchange_rate: null,
    rate_date: null,
    extraction_error: null,
    detected_language: null,
    image_quality: null,
    extracted_at: null,
    raw_extraction: null,
    confirmed_at: null,
    user_edited_fields: [],
    conversion_error: null,
    is_demo: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('parseGeminiRetryDelaySeconds', () => {
  it('parses Google RetryInfo JSON retryDelay values', () => {
    const err = new Error('{"error":{"details":[{"retryDelay":"34.2s"}]}}');
    expect(parseGeminiRetryDelaySeconds(err)).toBe(35);
  });

  it('parses prose retry delay strings', () => {
    const err = new Error('Quota exceeded. Please retry in 18.4s.');
    expect(parseGeminiRetryDelaySeconds(err)).toBe(19);
  });

  it('parses numeric Retry-After header and clamps to max 120s', () => {
    const headers = new Headers({ 'retry-after': '42' });
    expect(parseGeminiRetryDelaySeconds({ headers })).toBe(42);
    expect(
      parseGeminiRetryDelaySeconds({ headers: new Headers({ 'retry-after': '999' }) })
    ).toBe(120);
    expect(parseGeminiRetryDelaySeconds(new Error('Unknown error'))).toBeNull();
  });
});

describe('isProcessingReceiptStale', () => {
  it('treats recent processing timestamps as active and old ones as stale', () => {
    const now = Date.UTC(2026, 11, 13, 12, 0, 0);
    const fresh = new Date(now - 30_000).toISOString();
    const stale = new Date(now - STALE_PROCESSING_THRESHOLD_MS - 1000).toISOString();

    expect(isProcessingReceiptStale(fresh, now)).toBe(false);
    expect(isProcessingReceiptStale(stale, now)).toBe(true);
    expect(isProcessingReceiptStale(null, now)).toBe(true);
  });
});

describe('claimReceiptForProcessing idempotency', () => {
  it('claims uploaded/failed receipts atomically', async () => {
    const claimed = makeReceipt({ status: 'processing' });

    const updateBuilder = {
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: claimed, error: null }),
    };

    const supabase = {
      from: vi.fn().mockReturnValue({
        update: vi.fn().mockReturnValue(updateBuilder),
      }),
    } as unknown as Parameters<typeof claimReceiptForProcessing>[0];

    const result = await claimReceiptForProcessing(
      supabase,
      claimed.id,
      claimed.user_id
    );

    expect(result.kind).toBe('claimed');
    expect(updateBuilder.or).toHaveBeenCalledWith(
      expect.stringContaining('status.in.(uploaded,failed),and(status.eq.processing,updated_at.lt.')
    );
  });

  it('rejects concurrent requests with 409 ALREADY_PROCESSING when already active', async () => {
    const active = makeReceipt({ status: 'processing' });

    const updateBuilder = {
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    const selectBuilder = {
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: active, error: null }),
    };

    const supabase = {
      from: vi.fn().mockReturnValue({
        update: vi.fn().mockReturnValue(updateBuilder),
        select: vi.fn().mockReturnValue(selectBuilder),
      }),
    } as unknown as Parameters<typeof claimReceiptForProcessing>[0];

    const result = await claimReceiptForProcessing(
      supabase,
      active.id,
      active.user_id
    );

    expect(result).toMatchObject({
      kind: 'rejected',
      status: 409,
      code: 'ALREADY_PROCESSING',
    });
  });

  it('returns already_completed without calling AI when receipt is already extracted', async () => {
    const done = makeReceipt({ status: 'needs_review', merchant: 'Blue Tokai' });
    const items: ReceiptLineItem[] = [
      {
        id: 'item-1',
        receipt_id: done.id,
        user_id: done.user_id,
        description: 'Latte',
        quantity: 1,
        unit_price: 250,
        amount: 250,
        created_at: done.created_at,
      },
    ];

    const updateBuilder = {
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    const receiptSelectBuilder = {
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: done, error: null }),
    };
    const itemsSelectBuilder = {
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: items, error: null }),
    };

    const fromMock = vi
      .fn()
      .mockReturnValueOnce({ update: vi.fn().mockReturnValue(updateBuilder) })
      .mockReturnValueOnce({ select: vi.fn().mockReturnValue(receiptSelectBuilder) })
      .mockReturnValueOnce({ select: vi.fn().mockReturnValue(itemsSelectBuilder) });

    const supabase = {
      from: fromMock,
    } as unknown as Parameters<typeof claimReceiptForProcessing>[0];

    const result = await claimReceiptForProcessing(supabase, done.id, done.user_id);

    expect(result).toEqual({
      kind: 'already_completed',
      receipt: done,
      line_items: items,
    });
  });
});
