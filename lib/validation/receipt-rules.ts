import type {
  FieldConfidence,
  ImageQuality,
  ValidationFlag,
} from '@/types/database';

const MAX_PLAUSIBLE_TOTAL = 10_000_000;
const LOW_CONFIDENCE_THRESHOLD = 0.6;
const MAX_RECEIPT_AGE_YEARS = 10;

const FIELD_LABELS: Record<keyof FieldConfidence, string> = {
  merchant: 'merchant',
  receipt_date: 'receipt date',
  total_amount: 'total amount',
  original_currency: 'currency',
  tax_amount: 'tax amount',
  category: 'category',
};

const FALLBACK_ISO_CURRENCIES = new Set([
  'AED', 'AFN', 'ALL', 'AMD', 'ANG', 'AOA', 'ARS', 'AUD', 'AWG', 'AZN',
  'BAM', 'BBD', 'BDT', 'BGN', 'BHD', 'BIF', 'BMD', 'BND', 'BOB', 'BRL',
  'BSD', 'BTN', 'BWP', 'BYN', 'BZD', 'CAD', 'CDF', 'CHF', 'CLP', 'CNY',
  'COP', 'CRC', 'CUP', 'CVE', 'CZK', 'DJF', 'DKK', 'DOP', 'DZD', 'EGP',
  'ERN', 'ETB', 'EUR', 'FJD', 'FKP', 'GBP', 'GEL', 'GHS', 'GIP', 'GMD',
  'GNF', 'GTQ', 'GYD', 'HKD', 'HNL', 'HTG', 'HUF', 'IDR', 'ILS', 'INR',
  'IQD', 'IRR', 'ISK', 'JMD', 'JOD', 'JPY', 'KES', 'KGS', 'KHR', 'KMF',
  'KPW', 'KRW', 'KWD', 'KYD', 'KZT', 'LAK', 'LBP', 'LKR', 'LRD', 'LSL',
  'LYD', 'MAD', 'MDL', 'MGA', 'MKD', 'MMK', 'MNT', 'MOP', 'MRU', 'MUR',
  'MVR', 'MWK', 'MXN', 'MYR', 'MZN', 'NAD', 'NGN', 'NIO', 'NOK', 'NPR',
  'NZD', 'OMR', 'PAB', 'PEN', 'PGK', 'PHP', 'PKR', 'PLN', 'PYG', 'QAR',
  'RON', 'RSD', 'RUB', 'RWF', 'SAR', 'SBD', 'SCR', 'SDG', 'SEK', 'SGD',
  'SHP', 'SLE', 'SOS', 'SRD', 'SSP', 'STN', 'SYP', 'SZL', 'THB', 'TJS',
  'TMT', 'TND', 'TOP', 'TRY', 'TTD', 'TWD', 'TZS', 'UAH', 'UGX', 'USD',
  'UYU', 'UZS', 'VES', 'VND', 'VUV', 'WST', 'XAF', 'XCD', 'XOF', 'XPF',
  'YER', 'ZAR', 'ZMW', 'ZWL',
]);

let cachedIsoCurrencies: Set<string> | null = null;

export function getValidIso4217Currencies(): Set<string> {
  if (cachedIsoCurrencies) return cachedIsoCurrencies;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.supportedValuesOf === 'function') {
      const codes = Intl.supportedValuesOf('currency');
      if (codes.length > 0) {
        cachedIsoCurrencies = new Set(codes.map((c) => c.toUpperCase()));
        return cachedIsoCurrencies;
      }
    }
  } catch {
    // Fallback below
  }
  cachedIsoCurrencies = FALLBACK_ISO_CURRENCIES;
  return cachedIsoCurrencies;
}

export function isValidIso4217Currency(code: string): boolean {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) return false;
  return getValidIso4217Currencies().has(normalized);
}

function parseStrictIsoDate(
  isoDate: string
): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export interface ReceiptValidationInput {
  merchant: string | null;
  receipt_date: string | null;
  total_amount: number | null;
  original_currency: string | null;
  tax_amount: number | null;
  subtotal?: number | null;
  category?: string | null;
  image_quality: ImageQuality | null;
  field_confidence: Partial<FieldConfidence> | null;
  line_items?: Array<{ amount: number | null }>;
}

export function validateExtractedReceipt(
  input: ReceiptValidationInput,
  referenceDate: Date = new Date()
): ValidationFlag[] {
  const flags: ValidationFlag[] = [];

  // 1. Image quality
  if (input.image_quality === 'unreadable') {
    flags.push({
      code: 'UNREADABLE_IMAGE',
      severity: 'error',
      field: 'image_quality',
      message: 'Image is unreadable; manual entry is required.',
    });
  } else if (input.image_quality === 'poor') {
    flags.push({
      code: 'POOR_IMAGE_QUALITY',
      severity: 'warning',
      field: 'image_quality',
      message: 'Image quality is poor; verify extracted values carefully.',
    });
  }

  // 2. Missing required fields
  if (!input.merchant || !input.merchant.trim()) {
    flags.push({
      code: 'MISSING_MERCHANT',
      severity: 'warning',
      field: 'merchant',
      message: 'Merchant name is missing or unreadable.',
    });
  }

  if (!input.receipt_date) {
    flags.push({
      code: 'MISSING_DATE',
      severity: 'warning',
      field: 'receipt_date',
      message: 'Receipt date is missing or ambiguous.',
    });
  }

  if (input.total_amount === null || input.total_amount === undefined) {
    flags.push({
      code: 'MISSING_TOTAL',
      severity: 'error',
      field: 'total_amount',
      message: 'Total amount is missing or unreadable.',
    });
  }

  if (!input.original_currency || !input.original_currency.trim()) {
    flags.push({
      code: 'MISSING_CURRENCY',
      severity: 'warning',
      field: 'original_currency',
      message: 'Original currency could not be determined from the receipt.',
    });
  } else if (!isValidIso4217Currency(input.original_currency)) {
    flags.push({
      code: 'INVALID_CURRENCY',
      severity: 'error',
      field: 'original_currency',
      message: `Currency "${input.original_currency}" is not a valid ISO 4217 currency code.`,
    });
  }

  // 3. Total amount sanity checks
  if (input.total_amount !== null && input.total_amount !== undefined) {
    if (!Number.isFinite(input.total_amount) || input.total_amount <= 0) {
      flags.push({
        code: 'INVALID_TOTAL',
        severity: 'error',
        field: 'total_amount',
        message: 'Total amount must be greater than zero.',
      });
    } else if (input.total_amount > MAX_PLAUSIBLE_TOTAL) {
      flags.push({
        code: 'IMPLAUSIBLE_TOTAL',
        severity: 'warning',
        field: 'total_amount',
        message: 'Total amount is implausibly large; please verify.',
      });
    }
  }

  // 4. Date range checks (future or older than 10 years)
  if (input.receipt_date) {
    const parsed = parseStrictIsoDate(input.receipt_date);
    if (!parsed) {
      flags.push({
        code: 'INVALID_DATE',
        severity: 'error',
        field: 'receipt_date',
        message: 'Receipt date is not a valid calendar date.',
      });
    } else {
      const receiptMs = Date.UTC(parsed.year, parsed.month - 1, parsed.day);
      const todayMs = Date.UTC(
        referenceDate.getUTCFullYear(),
        referenceDate.getUTCMonth(),
        referenceDate.getUTCDate()
      );
      const tenYearsAgoMs = Date.UTC(
        referenceDate.getUTCFullYear() - MAX_RECEIPT_AGE_YEARS,
        referenceDate.getUTCMonth(),
        referenceDate.getUTCDate()
      );

      if (receiptMs > todayMs) {
        flags.push({
          code: 'FUTURE_DATE',
          severity: 'error',
          field: 'receipt_date',
          message: 'Receipt date cannot be in the future.',
        });
      } else if (receiptMs < tenYearsAgoMs) {
        flags.push({
          code: 'STALE_DATE',
          severity: 'warning',
          field: 'receipt_date',
          message: `Receipt date is more than ${MAX_RECEIPT_AGE_YEARS} years old.`,
        });
      }
    }
  }

  // 5. Tax checks
  if (input.tax_amount !== null && input.tax_amount !== undefined) {
    if (!Number.isFinite(input.tax_amount) || input.tax_amount < 0) {
      flags.push({
        code: 'NEGATIVE_TAX',
        severity: 'error',
        field: 'tax_amount',
        message: 'Tax amount cannot be negative.',
      });
    } else if (
      input.total_amount !== null &&
      input.total_amount !== undefined &&
      input.tax_amount > input.total_amount
    ) {
      flags.push({
        code: 'TAX_EXCEEDS_TOTAL',
        severity: 'error',
        field: 'tax_amount',
        message: 'Tax amount cannot be greater than total amount.',
      });
    }
  }

  // 6. Line items sum check (tolerance: max(1% of total, 0.05))
  if (
    input.line_items &&
    input.line_items.length > 0 &&
    input.total_amount !== null &&
    input.total_amount !== undefined &&
    Number.isFinite(input.total_amount)
  ) {
    const pricedItems = input.line_items.filter(
      (item): item is { amount: number } =>
        item.amount !== null &&
        item.amount !== undefined &&
        Number.isFinite(item.amount)
    );

    if (pricedItems.length > 0) {
      const itemsSum = pricedItems.reduce((sum, item) => sum + item.amount, 0);
      const tolerance = Math.max(Math.abs(input.total_amount) * 0.01, 0.05);

      const hasTax =
        input.tax_amount !== null &&
        input.tax_amount !== undefined &&
        Number.isFinite(input.tax_amount);
      const hasSubtotal =
        input.subtotal !== null &&
        input.subtotal !== undefined &&
        Number.isFinite(input.subtotal);

      const targets: number[] = [input.total_amount];
      if (hasTax) {
        targets.push(input.total_amount - input.tax_amount!);
      }
      if (hasSubtotal) {
        targets.push(input.subtotal!);
      }

      const matchesAnyTarget = targets.some(
        (target) => Math.abs(itemsSum - target) <= tolerance
      );

      if (!matchesAnyTarget) {
        const comparedParts = [
          `Line items sum to ${itemsSum.toFixed(2)}`,
          `total is ${input.total_amount.toFixed(2)}`,
        ];
        if (hasTax) {
          comparedParts.push(`tax is ${input.tax_amount!.toFixed(2)}`);
        }
        if (hasSubtotal) {
          comparedParts.push(`subtotal is ${input.subtotal!.toFixed(2)}`);
        }

        flags.push({
          code: 'TOTALS_MISMATCH',
          severity: 'warning',
          field: 'total_amount',
          message: `${comparedParts.join('; ')} — totals do not match.`,
        });
      }
    }
  }

  // 7. Low field confidence (< 0.6)
  if (input.field_confidence) {
    const keys = Object.keys(FIELD_LABELS) as Array<keyof FieldConfidence>;
    for (const key of keys) {
      const score = input.field_confidence[key];
      if (
        typeof score === 'number' &&
        Number.isFinite(score) &&
        score < LOW_CONFIDENCE_THRESHOLD
      ) {
        flags.push({
          code: `LOW_CONFIDENCE_${key.toUpperCase()}`,
          severity: 'warning',
          field: key,
          message: `Low confidence (${Math.round(score * 100)}%) for ${FIELD_LABELS[key]}.`,
        });
      }
    }
  }

  return flags;
}
