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

export const POLICY_TYPES = [
  'total_limit',
  'meal_limit',
  'category_limit',
  'restricted_category',
] as const;

export const policyTypeSchema = z.enum(POLICY_TYPES);

export const policyIdSchema = z.object({
  id: z.string().uuid('Invalid policy ID.'),
});

export const policyUpsertSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Policy name must be at least 2 characters.')
      .max(80, 'Policy name must be 80 characters or fewer.'),
    type: policyTypeSchema,
    category: z.enum(RECEIPT_CATEGORIES).nullable().optional(),
    limit_amount: z
      .number()
      .finite('Limit amount must be a valid number.')
      .positive('Limit amount must be greater than zero.')
      .nullable()
      .optional(),
    currency: currencySchema.default('INR'),
    is_active: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (val.type === 'category_limit' || val.type === 'restricted_category') {
      if (!val.category) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['category'],
          message: 'Select a category for this policy type.',
        });
      }
    }
    if (
      val.type === 'total_limit' ||
      val.type === 'meal_limit' ||
      val.type === 'category_limit'
    ) {
      if (val.limit_amount === null || val.limit_amount === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['limit_amount'],
          message: 'Enter a positive limit amount.',
        });
      }
    }
  })
  .transform((val) => ({
    name: val.name,
    type: val.type,
    category:
      val.type === 'meal_limit'
        ? 'Meals'
        : val.type === 'total_limit'
          ? null
          : (val.category ?? null),
    limit_amount:
      val.type === 'restricted_category' ? null : (val.limit_amount ?? null),
    currency: val.currency,
    is_active: val.is_active,
  }));

export const policyToggleSchema = z.object({
  is_active: z.boolean(),
});

export const memberIdSchema = z.object({
  id: z.string().uuid('Invalid member ID.'),
});

export const memberUpsertSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Member name is required.')
    .max(60, 'Member name must be 60 characters or fewer.'),
  email: z
    .string()
    .trim()
    .max(120, 'Email is too long.')
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) => v === null || z.string().email().safeParse(v).success,
      'Enter a valid email address.'
    ),
});

export const splitUpsertSchema = z
  .object({
    receipt_id: z.string().uuid('Invalid receipt ID.'),
    paid_by_member_id: z.string().uuid('Select who paid for this receipt.'),
    split_mode: z.enum(['equal', 'custom']),
    notes: z
      .string()
      .trim()
      .max(300, 'Notes must be 300 characters or fewer.')
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
    participants: z
      .array(
        z.object({
          member_id: z.string().uuid('Invalid participant ID.'),
          share_amount: z
            .number()
            .finite('Share amount must be finite.')
            .nonnegative('Share amount cannot be negative.')
            .nullable()
            .optional(),
        })
      )
      .min(1, 'Select at least one participant.'),
  })
  .superRefine((val, ctx) => {
    const ids = new Set<string>();
    for (const p of val.participants) {
      if (ids.has(p.member_id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['participants'],
          message: 'Duplicate participants are not allowed.',
        });
        break;
      }
      ids.add(p.member_id);
    }

    if (val.split_mode === 'custom') {
      for (let i = 0; i < val.participants.length; i += 1) {
        const amt = val.participants[i].share_amount;
        if (amt === null || amt === undefined || !Number.isFinite(amt) || amt < 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['participants', i, 'share_amount'],
            message: 'Enter a non-negative share amount for every participant.',
          });
        }
      }
    }
  });
