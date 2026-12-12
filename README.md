# FINCOVE — Your Expenses, Simplified.

## Overview

FINCOVE is an expense management and receipt vault web application built for a 48-hour hackathon.

**Current status (Phase 3 — Human Review, Historical FX Conversion & Recalculation):**
- Authenticated workspace using Supabase Auth (email & password signup, login, logout, and route protection).
- Private, row-level-isolated PostgreSQL schema and private Storage bucket (`receipts`).
- Multi-receipt upload pipeline with client-side SHA-256 hashing, pre-upload duplicate warnings, file validation (JPG, PNG, PDF up to 10 MB, 20 files per batch), real upload progress events, automatic queued AI scanning (max 2 concurrent), and retryable failures.
- Server-only Gemini multimodal extraction (`POST /api/receipts/[id]/extract`), deterministic validation rules, and post-extraction duplicate detection.
- Review Queue (`/review`) and split-screen Review & Correction screen (`/receipts/[id]/review`) with live validation, edited-field tracking, line-item editing, historical FX conversion, and confirmation controls.
- Single-source-of-truth Dashboard totals over confirmed receipts in the user's default reporting currency, plus batch re-conversion on currency changes.

Features planned for later phases (analytics charts, policy evaluation, split expenses, AI assistant, and report exports) remain marked **Soon** or empty until Phase 4+.

## Problem Statement

Individuals and small teams often lose track of receipts scattered across emails, messaging apps, and camera rolls—leading to missing expense records, duplicate submissions, and time-consuming manual reconciliation. FINCOVE provides one calm, verifiable ledger where every receipt is stored securely, transcribed conservatively, converted using auditable historical FX rates, and reviewed before confirmation.

## Planned Architecture

```text
upload → validation → AI extraction → review → conversion → storage → analytics/reports
```

Phase 5B completes FINCOVE with **"Try with sample receipts"** (`public/samples/`) and **Settings data management** (`Remove demo data`, `Delete all my receipts`).

## AI Extraction

- **Model & SDK:** Server-side `@google/genai` SDK calling `GEMINI_MODEL` (default `gemini-2.5-flash`, configurable in `.env.local`) with `temperature: 0`, strict JSON `responseSchema`, and `inlineData` for JPG, PNG, and PDF receipts (up to 10 MB). `GEMINI_API_KEY` stays strictly server-side.
- **No-guessing rule:** The model transcribes only visibly printed text. Absent, cropped, or ambiguous values (such as ambiguous `DD/MM` vs `MM/DD` dates or unclear currency symbols) remain `null` and receive low confidence rather than being guessed.
- **Per-field confidence:** Every extraction outputs a `0`–`1` confidence score for `merchant`, `receipt_date`, `total_amount`, `original_currency`, `tax_amount`, and `category` (rendered as High `>= 0.85`, Medium `0.6–0.85`, Low `< 0.6`, or `Not found`).
- **Deterministic validation (`lib/validation`):** Pure TypeScript checks flag missing required fields, `poor`/`unreadable` image quality, field confidence `< 0.6`, non-positive or implausibly large totals, future or `> 10`-year-old dates, `tax > total`, invalid ISO 4217 currency codes, and line-item sum mismatches (`> max(1%, 0.05)`).
- **Duplicate detection:** Checks both exact SHA-256 `file_hash` matches and content matches (normalized lowercase punctuation-stripped merchant + `receipt_date` + `total_amount` + `original_currency`), linking `duplicate_of` to the earliest receipt and flagging `POSSIBLE_DUPLICATE` without auto-deleting anything.

## Currency Conversion

- **Source & attribution:** Exchange rates are fetched exclusively from the **Frankfurter v2 API** (`https://api.frankfurter.dev/v2/rate/{base}/{quote}?date={YYYY-MM-DD}`), with no API key required. Exchange rates: Frankfurter (frankfurter.dev).
- **No AI-generated rates:** AI models never produce, estimate, or calculate exchange rates or converted amounts. All conversion math uses exact integer-scaled BigInt decimal multiplication (`lib/fx/convert.ts`), rounding half-up to 2 decimal places (or 0 decimal places for zero-decimal currencies such as `JPY`).
- **Original vs converted separation:** `total_amount` and `original_currency` are never overwritten. `converted_amount`, `target_currency`, `exchange_rate`, `rate_date`, and `conversion_error` are stored separately. Same-currency pairs use rate `1` (`identity`) with no API call.
- **Rate cache & weekend handling:** Fetched rates are cached in PostgreSQL (`exchange_rates`, keyed by `(base, quote, requested_date)`). When a receipt date falls on a weekend or holiday and the API returns an earlier published date, that published `rate_date` is stored and highlighted in the UI.
- **Known limits:** Future receipt dates and currencies unsupported by Frankfurter fail cleanly with a readable `conversion_error` and a Retry button without discarding edits. Changing the default reporting currency triggers a streaming batch re-conversion across all eligible receipts with `(from, date)` deduplication.

## Human Review

- **Review Queue (`/review`):** Lists all `needs_review` receipts newest-first with flag counts, severity colors, and duplicate indicators.
- **Review screen (`/receipts/[id]/review`):** Displays the original image (with zoom/pan) or PDF beside editable receipt fields and line items. `raw_extraction` stays untouched as the AI baseline while user changes are tracked in `user_edited_fields` with `"Edited"` badges.
- **Confirmation & confirmed-only totals:** Confirming requires merchant, date, total, original currency, successful FX conversion, and explicit acknowledgement of warning/error flags. Dashboard **Total Spend** sums `converted_amount` strictly across `confirmed` receipts in the target currency, while confirmed receipts remain editable and automatically recalculate on save.

## Analytics

- **Confirmed-only, receipt-date basis:** All Dashboard and Analytics totals count ONLY `confirmed` receipts with a valid `converted_amount` in the user's current target currency, dated strictly by plain `receipt_date` (never `created_at` upload time and never shifted across timezones).
- **Shared aggregation (`lib/analytics`):** Dashboard, Analytics (`/analytics`), and Reports (`/reports`) use the same tested BigInt decimal-safe aggregation functions (`getSpendingSummary`, `spendingOverTime`, `spendingByCategory`, `spendingByMerchant`, `spendingByOriginalCurrency`), so totals always match across every view and export.
- **Explicit exclusions:** Unconfirmed receipts and confirmed receipts missing FX conversion are never silently dropped — FINCOVE displays exact excluded counts (`N receipts excluded (M awaiting review, K conversion failed)`) with links to `/review`.
- **Global range & drill-down:** The top-bar date picker (`All time` default, `Last 7 days`, `Last 30 days`, `This month`, `Last month`, `This year`, and `Custom range`) automatically selects daily, weekly (ISO Mon–Sun), or monthly buckets and links category/merchant charts directly to filtered `/receipts` views.

## Reports

- **Live export preview (`/reports`):** Filters confirmed, converted receipts by date range and optional category, previews totals and summaries, and surfaces excluded receipts with direct review links.
- **CSV exports (`/api/reports/csv`):** Generates both a detailed per-receipt CSV (`receipt_id`, `merchant`, `receipt_date`, `category`, `original_amount`, `original_currency`, `tax_amount`, `converted_amount`, `target_currency`, `exchange_rate`, `rate_date`, `status`, `flags`, `file_name`) and a summary CSV. Outputs include a UTF-8 BOM for Excel and prefix leading `=`, `+`, `-`, `@` characters with `'` to prevent CSV formula injection.
- **PDF reports (`/api/reports/pdf`):** Uses `pdf-lib` + `@pdf-lib/fontkit` (Vercel serverless-safe, no headless browser) with bundled Noto Sans Unicode subsets supporting `₹` and non-Latin merchant names, repeated table headers across pages, and a max limit of 2,000 receipts per PDF export. Exchange rates: Frankfurter (frankfurter.dev).

## Expense Policies

- **Policy types (`/policies`):** Supports `total_limit` (cap across all categories), `meal_limit` (cap on `Meals`), `category_limit` (cap on a chosen category), and `restricted_category` (flags any receipt in a blocked category). Only active policies are evaluated against non-failed receipts.
- **Exact semantics:** Equal-to-limit receipts are allowed; only amounts strictly greater than `limit_amount` trigger a violation warning (`evaluated_amount > limit_amount`). Violations are recomputed on read from live receipt and policy data rather than stored as stale copies.
- **Currency handling:** Amounts are compared in the policy's currency. When the policy currency matches the receipt's `target_currency`, FINCOVE uses `converted_amount`; otherwise it converts the original receipt amount to the policy currency via `lib/fx` (using the `exchange_rates` cache, deduplicated by `(from, to, date)`). If a rate is unavailable or currency/date is missing, the check is marked `"Could not evaluate"` rather than pass or fail.
- **Integrations:** Violations appear live on the Review screen, as badges on Review Queue and Receipts, in the Dashboard **Policy Alerts** card and Attention panel, in the CSV `policy_violations` column (`;`-separated), and in a dedicated **Policy Violations** PDF section when present.

## AI Spending Assistant

- **Tool-based grounding (`/assistant`):** `POST /api/assistant` uses `@google/genai` function calling (`GEMINI_MODEL`) with up to 3 read-only tool rounds per question (`get_spending_summary`, `spending_by_category`, `spending_by_merchant`, `spending_over_time`, `list_receipts`, `get_policy_violations`, `compare_periods`).
- **Server-computed numbers:** Every spending total, count, percentage, and policy violation is computed strictly on the server via `lib/analytics` and `lib/policies` over confirmed, converted receipts in the user's target currency (reporting awaiting-review and failed-conversion exclusions explicitly).
- **Placeholder numbers guard:** The model writes answers using `{{placeholder}}` tokens substituted by the server. Any leftover placeholder or ungrounded numeric figure triggers a single regeneration and, if still invalid, falls back to a deterministic server-built summary.
- **Receipt citations & limits:** Every answer states the interpreted date range and basis and links directly to underlying receipts (plus `/receipts` with matching filters). Requests are rate-limited (15/min/user), time-bounded (40s), treat receipt text strictly as untrusted data against prompt injection, and keep recent chat turns in client state only.

## Expense Splitting

- **Members (`/splits`):** Auto-creates a self member (`Me` / user's display name) on first use; supports adding, renaming, and deleting members (deletion is blocked when a member is referenced as a payer or participant on any existing split).
- **Equal & custom splits:** Only `confirmed` receipts with a valid positive `converted_amount` can be split. Equal splits divide `converted_amount` in the target currency; custom splits accept participant amounts in the receipt's original currency (validated to sum exactly to the receipt total) and derive proportional shares in the target currency without overwriting original amounts.
- **Largest-remainder rounding (`lib/splits`):** All share, balance, and settlement math runs in exact BigInt minor units (`allocateLargestRemainder`), distributing indivisible remainders deterministically so per-member shares always sum to the exact receipt amount and net balances always sum to `0.00`.
- **Balances & settle-up:** `computeBalances` credits each payer and debits each participant across active splits; `settleUp` greedily pairs the largest creditor and debtor into minimal `"A pays B amount"` transfers.
- **Needs-attention behavior:** If a split receipt is edited or re-converted, equal splits recompute automatically; custom splits recompute proportionally if the original total still matches, or are flagged `needs_attention` (excluded from balances and surfaced on `/splits` and the receipt's review screen) without silently modifying entered shares.

## Sample Receipts

- **Synthetic / owner-supplied files (`public/samples/`):** Discovers up to 6 JPG/JPEG/PNG/PDF files sorted by filename, deriving clean UI labels. When `public/samples/` is empty or missing, the `"Try with sample receipts"` prompt is hidden automatically. Configured with `outputFileTracingIncludes` (and origin URL fallback) in `next.config.ts` so serverless production builds can read bundled samples.
- **Real pipeline execution (`POST /api/demo/load`):** Sample receipts upload to private Storage, insert with `is_demo = true`, and run through the exact Gemini extraction, deterministic validation, duplicate detection, and Frankfurter conversion pipeline (max 2 concurrent scans, no pre-filled fake values).
- **Once per account & clear labelling:** Allowed once per account while demo receipts exist; all demo records carry a `"Demo"` badge across Receipts, Review Queue, Review screen, and AI Assistant sources, plus `"Includes N demo receipts"` notes on Dashboard and Analytics.
- **Data management (`/settings`):** `"Remove demo data"` deletes all `is_demo` receipts, line items, split references, and Storage files (allowing samples to be re-tried later). `"Delete all my receipts"` requires typing `DELETE` and clears all receipts and stored files while keeping members, policies, and settings intact.

## Tech Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript (strict)
- **Styling:** Tailwind CSS v4 with CSS design tokens
- **Backend & Storage:** Supabase (`@supabase/supabase-js`, `@supabase/ssr`) — PostgreSQL with Row Level Security, Auth, and private Storage
- **AI Extraction & FX:** Google Gemini API (`@google/genai`), Frankfurter v2 API (`frankfurter.dev`)
- **Validation, Testing & Utilities:** Zod, Vitest, date-fns, Recharts, Lucide React, pdf-lib (`@pdf-lib/fontkit`, bundled Noto Sans)

## Setup & Environment Variables

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment variables**

   Copy `.env.example` to `.env.local` and fill in your credentials:

   - `NEXT_PUBLIC_SUPABASE_URL` — Your Supabase project URL
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Your Supabase project anon/publishable key
   - `GEMINI_API_KEY` — Server-side Google Gemini API key (never expose to client)
   - `GEMINI_MODEL` — Gemini model ID (default: `gemini-2.5-flash`)

3. **Run database migrations**

   Open the SQL Editor in your Supabase Dashboard and execute in order:
   1. `supabase/migrations/001_init.sql`
   2. `supabase/migrations/002_extraction.sql`
   3. `supabase/migrations/003_conversion.sql`
   4. `supabase/migrations/005_splits.sql`

4. **Run tests & development server**

   ```bash
   npm test
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

## AI Tools Used

- **Google Antigravity** — coding assistance
- **Claude** — planning and prompt design
