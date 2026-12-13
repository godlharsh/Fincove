import { ApiError, FinishReason, GoogleGenAI, Type, type Schema } from '@google/genai';
import {
  extractionResultSchema,
  RECEIPT_CATEGORIES,
  type ExtractionResult,
} from '@/lib/validation';
import { ACCEPTED_MIME_TYPES, MAX_FILE_SIZE_BYTES } from '@/lib/constants';
import { parseGeminiRetryDelaySeconds } from '@/lib/ai/constants';
import { logPerfMs, perfEnabled } from '@/lib/perf';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const REQUEST_TIMEOUT_MS = 45_000;
const MAX_EXTRACTION_BUDGET_MS = 95_000;
const MAX_TRANSIENT_RETRIES = 2;
const MAX_INVALID_JSON_RETRIES = 1;
const MAX_INLINE_RATE_LIMIT_DELAY_SEC = 8;

export class ExtractionError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly retryAfterSeconds: number | null;

  constructor(
    code: string,
    message: string,
    httpStatus = 500,
    retryAfterSeconds: number | null = null
  ) {
    super(message);
    this.name = 'ExtractionError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const RECEIPT_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    merchant: {
      type: Type.STRING,
      nullable: true,
      description: 'Merchant or vendor name exactly as printed, or null if absent/unreadable.',
    },
    receipt_date: {
      type: Type.STRING,
      nullable: true,
      description:
        'Receipt date in strict ISO YYYY-MM-DD format, or null if absent, unreadable, or ambiguous between day and month.',
    },
    original_currency: {
      type: Type.STRING,
      nullable: true,
      description:
        'ISO 4217 3-letter currency code (e.g. INR, USD, EUR, GBP, JPY) ONLY if clearly indicated by symbol or text, else null.',
    },
    total_amount: {
      type: Type.NUMBER,
      nullable: true,
      description: 'Final total amount paid as a plain number, or null if absent/unreadable.',
    },
    tax_amount: {
      type: Type.NUMBER,
      nullable: true,
      description: 'Total tax/VAT/GST amount as a plain number, or null if absent/unreadable.',
    },
    category: {
      type: Type.STRING,
      nullable: true,
      enum: [...RECEIPT_CATEGORIES],
      description: 'Best matching expense category from the fixed list, or null if unclear.',
    },
    detected_language: {
      type: Type.STRING,
      nullable: true,
      description: 'Primary language of the receipt text (e.g. English, Japanese, French), or null.',
    },
    image_quality: {
      type: Type.STRING,
      enum: ['good', 'poor', 'unreadable'],
      description: 'Assessment of image legibility: good, poor, or unreadable.',
    },
    line_items: {
      type: Type.ARRAY,
      description: 'Clearly legible line items only. Empty array if none are legible.',
      items: {
        type: Type.OBJECT,
        properties: {
          description: { type: Type.STRING, nullable: true },
          quantity: { type: Type.NUMBER, nullable: true },
          unit_price: { type: Type.NUMBER, nullable: true },
          amount: { type: Type.NUMBER, nullable: true },
        },
        required: ['description', 'quantity', 'unit_price', 'amount'],
      },
    },
    field_confidence: {
      type: Type.OBJECT,
      description: 'Confidence score from 0.0 to 1.0 for each extracted field.',
      properties: {
        merchant: { type: Type.NUMBER },
        receipt_date: { type: Type.NUMBER },
        total_amount: { type: Type.NUMBER },
        original_currency: { type: Type.NUMBER },
        tax_amount: { type: Type.NUMBER },
        category: { type: Type.NUMBER },
      },
      required: [
        'merchant',
        'receipt_date',
        'total_amount',
        'original_currency',
        'tax_amount',
        'category',
      ],
    },
  },
  required: [
    'merchant',
    'receipt_date',
    'original_currency',
    'total_amount',
    'tax_amount',
    'category',
    'detected_language',
    'image_quality',
    'line_items',
    'field_confidence',
  ],
};

const EXTRACTION_PROMPT = `You are a precision receipt transcription engine. Examine the attached receipt/invoice image or PDF and extract ONLY what is visibly printed.

Strict rules:
1. NEVER guess, infer, calculate, or invent missing values. If any field is absent, cut off, or illegible, output null for that field.
2. Works for any language. Report the primary language name in detected_language.
3. merchant: transcribe the store/vendor name exactly as printed, or null.
4. receipt_date: output strict ISO YYYY-MM-DD ONLY when the date is unambiguous. If day vs month is ambiguous (for example 04/05/2026 with no clear locale/month-name context on the document) or illegible, output null and give receipt_date a low confidence score (< 0.5).
5. original_currency: output the 3-letter ISO 4217 code (e.g., INR, USD, EUR, GBP, JPY, AED, SGD) ONLY if clearly indicated by currency text or unambiguous symbol/context. Otherwise output null.
6. total_amount and tax_amount: plain numbers only (no currency symbols or commas), or null if absent/unreadable.
7. category: choose strictly from [Travel, Meals, Software, Supplies, Utilities, Accommodation, Entertainment, Health, Other], or null if unclear.
8. line_items: include ONLY clearly legible line items (description, quantity, unit_price, amount). Use [] if none are legible.
9. image_quality: "good" if clearly readable, "poor" if blurry/cropped/low-contrast but partially readable, "unreadable" if text cannot be reliably read.
10. field_confidence: a number between 0 and 1 for EACH of merchant, receipt_date, total_amount, original_currency, tax_amount, category. Use lower scores (< 0.6) whenever text is faint, cropped, ambiguous, or unreadable.`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeErrorMessage(raw: string, apiKey: string): string {
  const withoutKey = apiKey ? raw.split(apiKey).join('[redacted]') : raw;
  return withoutKey.slice(0, 300);
}

function isTransientStatus(status: number | undefined): boolean {
  return status === 429 || (typeof status === 'number' && status >= 500);
}

function isSafetyBlockReason(reason: unknown): boolean {
  return (
    reason === FinishReason.SAFETY ||
    reason === FinishReason.PROHIBITED_CONTENT ||
    reason === FinishReason.RECITATION ||
    reason === FinishReason.BLOCKLIST ||
    reason === FinishReason.SPII ||
    reason === 'SAFETY' ||
    reason === 'PROHIBITED_CONTENT'
  );
}

export interface ExtractReceiptParams {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}

export async function extractReceiptWithGemini({
  buffer,
  mimeType,
}: ExtractReceiptParams): Promise<{
  extraction: ExtractionResult;
  model: string;
  rawText: string;
}> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ExtractionError(
      'MISSING_API_KEY',
      'AI extraction is not configured: GEMINI_API_KEY is missing on the server.',
      500
    );
  }

  if (!ACCEPTED_MIME_TYPES.includes(mimeType as (typeof ACCEPTED_MIME_TYPES)[number])) {
    throw new ExtractionError(
      'UNSUPPORTED_MIME_TYPE',
      `Unsupported file type (${mimeType}) for AI extraction.`,
      400
    );
  }

  if (buffer.byteLength <= 0 || buffer.byteLength > MAX_FILE_SIZE_BYTES) {
    throw new ExtractionError(
      'INVALID_FILE_SIZE',
      'Receipt file size must be between 1 byte and 10 MB.',
      400
    );
  }

  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const ai = new GoogleGenAI({ apiKey });
  const prepStart = performance.now();
  const base64Data = buffer.toString('base64');
  logPerfMs(
    `extract.imagePrep(${mimeType}, ${buffer.byteLength}B -> ${base64Data.length}chars)`,
    prepStart
  );

  const extractionStartMs = performance.now();
  let transientRetries = 0;
  let invalidJsonRetries = 0;
  let attemptNumber = 0;

  while (true) {
    const remainingBudgetMs =
      MAX_EXTRACTION_BUDGET_MS - (performance.now() - extractionStartMs);
    if (remainingBudgetMs <= 1000) {
      throw new ExtractionError(
        'TIMEOUT',
        'AI extraction took too long to respond. Please retry.',
        504
      );
    }

    attemptNumber += 1;
    const attemptStart = performance.now();
    const attemptTimeoutMs = Math.min(REQUEST_TIMEOUT_MS, remainingBudgetMs);
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), attemptTimeoutMs);

    try {
      const response = await ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: base64Data,
                },
              },
              {
                text: EXTRACTION_PROMPT,
              },
            ],
          },
        ],
        config: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: RECEIPT_RESPONSE_SCHEMA,
          abortSignal: controller.signal,
        },
      });

      clearTimeout(timeoutHandle);

      const blockReason = response.promptFeedback?.blockReason;
      if (blockReason) {
        throw new ExtractionError(
          'SAFETY_BLOCKED',
          'Extraction was blocked by the AI safety filter for this document.',
          422
        );
      }

      const finishReason = response.candidates?.[0]?.finishReason;
      if (isSafetyBlockReason(finishReason)) {
        throw new ExtractionError(
          'SAFETY_BLOCKED',
          'Extraction output was blocked by the AI safety filter.',
          422
        );
      }

      const rawText = response.text?.trim();
      if (!rawText) {
        if (invalidJsonRetries < MAX_INVALID_JSON_RETRIES) {
          invalidJsonRetries += 1;
          continue;
        }
        throw new ExtractionError(
          'EMPTY_RESPONSE',
          'The AI model returned an empty response.',
          502
        );
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        if (invalidJsonRetries < MAX_INVALID_JSON_RETRIES) {
          invalidJsonRetries += 1;
          continue;
        }
        throw new ExtractionError(
          'INVALID_JSON',
          'The AI model returned malformed JSON twice; please retry.',
          502
        );
      }

      const validated = extractionResultSchema.safeParse(parsedJson);
      if (!validated.success) {
        if (invalidJsonRetries < MAX_INVALID_JSON_RETRIES) {
          invalidJsonRetries += 1;
          continue;
        }
        throw new ExtractionError(
          'SCHEMA_MISMATCH',
          'The AI response did not match the expected receipt schema.',
          502
        );
      }

      logPerfMs(`extract.geminiCall(attempt=${attemptNumber}, status=200)`, attemptStart);
      return {
        extraction: validated.data,
        model,
        rawText,
      };
    } catch (err) {
      clearTimeout(timeoutHandle);
      logPerfMs(`extract.geminiCall(attempt=${attemptNumber}, status=200)`, attemptStart);

      if (err instanceof ExtractionError) {
        throw err;
      }

      const isAbort =
        err instanceof Error &&
        (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));

      if (isAbort) {
        logPerfMs(`extract.geminiCall(attempt=${attemptNumber}, status=ABORT)`, attemptStart);
        if (transientRetries < MAX_TRANSIENT_RETRIES) {
          transientRetries += 1;
          await sleep(1500 * transientRetries);
          continue;
        }
        throw new ExtractionError(
          'TIMEOUT',
          'AI extraction timed out after multiple attempts. Please retry.',
          504
        );
      }

      if (err instanceof ApiError) {
        const retryAfterSec =
          err.status === 429 ? parseGeminiRetryDelaySeconds(err) : null;
        if (perfEnabled()) {
          console.info(
            `[PERF] extract.geminiError(attempt=${attemptNumber}, status=${err.status}, retryDelay=${retryAfterSec ?? 'none'}, elapsed=${(performance.now() - attemptStart).toFixed(1)}ms)`
          );
        }

        if (err.status === 429) {
          const waitSec = retryAfterSec ?? 15;
          const inlineDelayMs = (retryAfterSec ?? 2) * 1000;
          const remainingMs =
            MAX_EXTRACTION_BUDGET_MS - (performance.now() - extractionStartMs);

          if (
            transientRetries === 0 &&
            (retryAfterSec === null ||
              retryAfterSec <= MAX_INLINE_RATE_LIMIT_DELAY_SEC) &&
            remainingMs > inlineDelayMs + 10_000
          ) {
            transientRetries += 1;
            await sleep(inlineDelayMs);
            continue;
          }

          throw new ExtractionError(
            'RATE_LIMITED',
            `Gemini API rate limit reached. Retrying in ${waitSec}s.`,
            429,
            waitSec
          );
        }

        if (isTransientStatus(err.status) && transientRetries < MAX_TRANSIENT_RETRIES) {
          transientRetries += 1;
          const delayMs = 1500 * transientRetries;
          const remainingMs =
            MAX_EXTRACTION_BUDGET_MS - (performance.now() - extractionStartMs);
          if (remainingMs > delayMs + 8_000) {
            await sleep(delayMs);
            continue;
          }
        }

        if (err.status === 400 || err.status === 401 || err.status === 403) {
          const msgLower = err.message.toLowerCase();
          if (msgLower.includes('api key') || msgLower.includes('permission') || err.status === 401 || err.status === 403) {
            throw new ExtractionError(
              'AUTH_ERROR',
              'Gemini API key is invalid or unauthorized. Verify GEMINI_API_KEY on the server.',
              502
            );
          }
          throw new ExtractionError(
            'BAD_REQUEST',
            sanitizeErrorMessage(`AI service rejected the file: ${err.message}`, apiKey),
            422
          );
        }

        throw new ExtractionError(
          'UPSTREAM_ERROR',
          `AI extraction service returned an error (HTTP ${err.status}). Please retry.`,
          502
        );
      }

      const message = err instanceof Error ? err.message : 'Unexpected extraction error.';
      if (
        (message.toLowerCase().includes('fetch') || message.toLowerCase().includes('network')) &&
        transientRetries < MAX_TRANSIENT_RETRIES
      ) {
        transientRetries += 1;
        await sleep(1500 * transientRetries);
        continue;
      }

      throw new ExtractionError(
        'EXTRACTION_FAILED',
        sanitizeErrorMessage(message, apiKey) || 'Receipt extraction failed.',
        500
      );
    }
  }
}
