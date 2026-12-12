# FINCOVE — Your Expenses, Simplified.

## Overview

FINCOVE is an expense management and receipt vault web application built for a 48-hour hackathon.

**Current status (Phase 2 — AI Extraction, Validation & Duplicate Detection):**
- Authenticated workspace using Supabase Auth (email & password signup, login, logout, and route protection).
- Private, row-level-isolated PostgreSQL schema and private Storage bucket (`receipts`).
- Multi-receipt upload pipeline with client-side SHA-256 hashing, pre-upload duplicate warnings, file validation (JPG, PNG, PDF up to 10 MB, 20 files per batch), real upload progress events, automatic queued AI scanning (max 2 concurrent), and retryable failures.
- Server-only Gemini multimodal extraction (`POST /api/receipts/[id]/extract`), deterministic validation rules, and post-extraction duplicate detection.
- Receipts vault with read-only extracted field detail dialog, confidence badges, validation flags, line items table, file preview, manual scan/retry, and paired DB + Storage deletion.
- Honest, database-backed Dashboard (grouped original-currency totals, Needs Review & Receipts Processed counts, Attention Needed panel) and Settings (default reporting currency).

Features planned for later phases (manual field editing & review queue confirmation, currency conversion, charts, policy evaluation, split expenses, AI assistant, and report exports) remain marked **Soon** or empty until Phase 3+.

## Problem Statement

Individuals and small teams often lose track of receipts scattered across emails, messaging apps, and camera rolls—leading to missing expense records, duplicate submissions, and time-consuming manual reconciliation. FINCOVE provides one calm, verifiable ledger where every receipt is stored securely, transcribed conservatively, validated deterministically, and deduplicated before approval.

## Planned Architecture

```text
upload → validation → AI extraction → review → conversion → storage → analytics/reports
```

Phase 1 established upload, storage, auth, and the app shell; Phase 2 implements **AI extraction → deterministic validation → duplicate detection** while leaving review editing, currency conversion, and analytics charts for Phase 3+.

## AI Extraction

- **Model & SDK:** Server-side `@google/genai` SDK calling `GEMINI_MODEL` (default `gemini-2.5-flash`) with `temperature: 0`, strict JSON `responseSchema`, and `inlineData` for JPG, PNG, and PDF receipts (up to 10 MB). `GEMINI_API_KEY` stays strictly server-side.
- **No-guessing rule:** The model transcribes only visibly printed text. Absent, cropped, or ambiguous values (such as ambiguous `DD/MM` vs `MM/DD` dates or unclear currency symbols) must remain `null` and receive low confidence rather than being guessed.
- **Per-field confidence:** Every extraction outputs a `0`–`1` confidence score for `merchant`, `receipt_date`, `total_amount`, `original_currency`, `tax_amount`, and `category` (rendered in the UI as High `>= 0.85`, Medium `0.6–0.85`, Low `< 0.6`, or `Not found`).
- **Deterministic validation (`lib/validation`):** Pure TypeScript checks flag missing required fields, `poor`/`unreadable` image quality, field confidence `< 0.6`, non-positive or implausibly large totals, future or `> 10`-year-old dates, `tax > total`, invalid ISO 4217 currency codes, and line-item sum mismatches (`> max(1%, 0.05)`).
- **Duplicate detection:** Checks both exact SHA-256 `file_hash` matches and content matches (normalized lowercase punctuation-stripped merchant + `receipt_date` + `total_amount` + `original_currency`), linking `duplicate_of` to the earliest receipt and flagging `POSSIBLE_DUPLICATE` without auto-deleting anything.
- **Known limits:** Free-tier Gemini quotas can rate-limit large batches (uploads automatically cap extraction concurrency at 2 and retry transient 429/5xx errors up to 2 times); multi-currency conversion and manual field editing are not yet implemented, so Dashboard Spend displays totals grouped by original currency and charts remain empty until Phase 3.

## Tech Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript (strict)
- **Styling:** Tailwind CSS v4 with CSS design tokens
- **Backend & Storage:** Supabase (`@supabase/supabase-js`, `@supabase/ssr`) — PostgreSQL with Row Level Security, Auth, and private Storage
- **AI Extraction:** Google Gemini API (`@google/genai`)
- **Validation, Testing & Utilities:** Zod, Vitest, date-fns, Recharts, Lucide React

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

4. **Run the development server & tests**

   ```bash
   npm test
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

## AI Tools Used

- **Google Antigravity** — coding assistance
- **Claude** — planning and prompt design
