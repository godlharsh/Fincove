import { z } from 'zod';
import {
  ACCEPTED_EXTENSIONS,
  ACCEPTED_MIME_TYPES,
  MAX_FILE_SIZE_BYTES,
  SUPPORTED_CURRENCY_CODES,
} from '../constants';

export const RECEIPT_CATEGORIES = [
  'Travel',
  'Meals',
  'Software',
  'Supplies',
  'Utilities',
  'Accommodation',
  'Entertainment',
  'Health',
  'Other',
] as const;

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(6, 'Password must be at least 6 characters.'),
});

export const signupSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, 'Display name must be at least 2 characters.')
    .max(60, 'Display name must be 60 characters or fewer.'),
  email: z.string().trim().email('Enter a valid email address.'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password is too long.'),
});

export const currencySchema = z.enum(
  SUPPORTED_CURRENCY_CODES as [string, ...string[]]
);

export const userSettingsUpdateSchema = z.object({
  default_currency: currencySchema,
});

export const receiptCreateSchema = z.object({
  id: z.string().uuid('Invalid receipt identifier.'),
  file_path: z.string().min(1, 'Missing storage file path.'),
  file_name: z.string().min(1, 'Missing file name.').max(255),
  mime_type: z.enum(ACCEPTED_MIME_TYPES),
  file_size: z
    .number()
    .int()
    .positive('File cannot be empty.')
    .max(MAX_FILE_SIZE_BYTES, 'File exceeds the 10 MB limit.'),
  file_hash: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, 'Invalid SHA-256 file hash.'),
  duplicate_of: z.string().uuid().nullable().optional(),
});

export const dateRangeSchema = z.enum([
  'all',
  '7d',
  '30d',
  'this_month',
  'last_month',
  'this_year',
  'custom',
]);

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD.');

export const receiptIdSchema = z.object({
  id: z.string().uuid('Invalid receipt ID.'),
});

export const reviewLineItemInputSchema = z.object({
  id: z.string().uuid().optional(),
  description: z
    .string()
    .trim()
    .max(300, 'Line item description is too long.')
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  quantity: z.number().finite().nullable(),
  unit_price: z.number().finite().nullable(),
  amount: z.number().finite().nullable(),
});

export const receiptReviewPatchSchema = z.object({
  action: z.enum(['save', 'confirm', 'reconvert']).default('save'),
  merchant: z
    .string()
    .trim()
    .max(200, 'Merchant name is too long.')
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  receipt_date: z
    .string()
    .trim()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v),
      'Receipt date must be YYYY-MM-DD.'
    ),
  total_amount: z.number().finite().nullable(),
  original_currency: z
    .string()
    .trim()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v.toUpperCase() : null))
    .refine(
      (v) => v === null || /^[A-Z]{3}$/.test(v),
      'Currency must be a 3-letter ISO 4217 code.'
    ),
  tax_amount: z.number().finite().nullable(),
  category: z.enum(RECEIPT_CATEGORIES).nullable(),
  line_items: z.array(reviewLineItemInputSchema).max(200),
  acknowledge_warnings: z.boolean().optional(),
  acknowledge_errors: z.boolean().optional(),
});

export type ReceiptReviewPatchInput = z.infer<typeof receiptReviewPatchSchema>;

export const extractionLineItemSchema = z.object({
  description: z.string().trim().nullable(),
  quantity: z.number().finite().nullable(),
  unit_price: z.number().finite().nullable(),
  amount: z.number().finite().nullable(),
});

export const extractionFieldConfidenceSchema = z.object({
  merchant: z.number().finite().min(0).max(1),
  receipt_date: z.number().finite().min(0).max(1),
  total_amount: z.number().finite().min(0).max(1),
  original_currency: z.number().finite().min(0).max(1),
  tax_amount: z.number().finite().min(0).max(1),
  category: z.number().finite().min(0).max(1),
});

export const extractionResultSchema = z.object({
  merchant: z
    .string()
    .trim()
    .transform((v) => (v.length > 0 ? v : null))
    .nullable(),
  receipt_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'receipt_date must be YYYY-MM-DD or null')
    .nullable(),
  original_currency: z
    .string()
    .trim()
    .transform((v) => (v.length > 0 ? v.toUpperCase() : null))
    .nullable(),
  total_amount: z.number().finite().nullable(),
  tax_amount: z.number().finite().nullable(),
  category: z.enum(RECEIPT_CATEGORIES).nullable(),
  detected_language: z
    .string()
    .trim()
    .transform((v) => (v.length > 0 ? v : null))
    .nullable(),
  image_quality: z.enum(['good', 'poor', 'unreadable']),
  line_items: z.array(extractionLineItemSchema),
  field_confidence: extractionFieldConfidenceSchema,
});

export type ExtractionResult = z.infer<typeof extractionResultSchema>;

export function validateReceiptFile(file: {
  name: string;
  type: string;
  size: number;
}): { valid: true; mimeType: (typeof ACCEPTED_MIME_TYPES)[number] } | { valid: false; reason: string } {
  const lowerName = file.name.toLowerCase();
  const hasValidExt = ACCEPTED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  const mime = file.type as (typeof ACCEPTED_MIME_TYPES)[number];
  const hasValidMime = ACCEPTED_MIME_TYPES.includes(mime);

  // Infer MIME from extension only when the browser omits file.type; reject mismatched types.
  let resolvedMime: (typeof ACCEPTED_MIME_TYPES)[number] | null = hasValidMime ? mime : null;
  if (!resolvedMime && !file.type && hasValidExt) {
    if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) resolvedMime = 'image/jpeg';
    else if (lowerName.endsWith('.png')) resolvedMime = 'image/png';
    else if (lowerName.endsWith('.pdf')) resolvedMime = 'application/pdf';
  }

  if (!hasValidExt || !resolvedMime) {
    return {
      valid: false,
      reason: 'Unsupported file type. Only JPG, PNG, and PDF files are allowed.',
    };
  }

  if (file.size <= 0) {
    return {
      valid: false,
      reason: 'File is empty (0 bytes).',
    };
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      reason: 'Exceeds 10 MB maximum file size.',
    };
  }

  return { valid: true, mimeType: resolvedMime };
}
