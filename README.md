# FINCOVE

**Your Expenses, Simplified.**

FINCOVE is an AI-assisted expense vault, review workflow, and reporting web application built for **Edvinci AI Hackathon 2026** (**Problem Statement 02 — AI Expense Report Agent**). It separates multimodal receipt transcription (Google Gemini) from deterministic financial arithmetic: every validation check, duplicate match, historical exchange-rate conversion, policy evaluation, group split, analytics chart, and CSV/PDF export runs in typed server/client TypeScript backed by Supabase PostgreSQL and private Storage.

---

## Links & Demo

- **Live application:** https://fincove-web.vercel.app/
- **Demo video folder:** https://drive.google.com/drive/folders/1TtMmtYkyvYBA3tlJkpKhHUtt0EHsL5u1?usp=drive_link
- **GitHub repository:** https://github.com/godlharsh/Fincove

---

## Screenshots

> **Pending:** No screenshot image files are currently stored in this repository.
>
> To add verified captures later (for example in `docs/screenshots/`), include views of:
> - **Dashboard** (`/`) — Confirmed spend KPIs, spending charts, recent receipts, and attention queue
> - **Receipt Review & Correction** (`/receipts/[id]/review`) — Side-by-side image/PDF viewer, per-field confidence badges, live validation flags, policy alerts, and Frankfurter FX panel
> - **AI Spending Assistant** (`/assistant`) — Tool-grounded expense Q&A with checked date ranges, confirmed/excluded basis counts, and source receipt links

---

## Problem Statement & Solution

### The Problem

Individuals and small teams routinely scatter receipts across camera rolls and email downloads, mix currencies inside manual spreadsheets, and spend hours reconciling taxes, duplicates, and group shares before filing expense reports. Conversely, asking an LLM directly to sum totals, invent currency rates, or fill in blurry receipt values introduces silent accounting errors that cannot be audited.

### Our Solution

FINCOVE isolates **language and vision transcription** from **financial math and compliance**:

- **Private per-user vault:** Uploaded JPG, PNG, and PDF receipts are hashed (`SHA-256`), uploaded to private per-user Supabase Storage folders (`{user_id}/{receipt_id}/...`), and protected with PostgreSQL Row Level Security (`(select auth.uid()) = user_id`).
- **Conservative AI extraction:** Gemini reads only what is visibly printed on each document, outputs structured JSON with per-field confidence (`0`–`1`), and leaves missing or ambiguous fields `null`.
- **Human review & confirmation:** Deterministic rules flag anomalies and duplicates. Receipts wait in `/review` (`needs_review`) until a user verifies/edits fields and confirms them.
- **Single-source deterministic math:** Confirmed, successfully converted receipts drive `lib/analytics`, `lib/policies`, `lib/splits`, `lib/assistant`, and `lib/reports` using exact integer/`BigInt` arithmetic — never LLM math.

---

## Key Features

| Module | Routes & Endpoints | Implemented Behavior |
| :--- | :--- | :--- |
| **Dashboard** | `/`, `lib/dashboard.ts` | Personalized greeting, confirmed-only total spend in default currency, processed & needs-review counts, live policy alert count, spending-over-time & category charts, recent receipts, and attention queue with empty states. |
| **Multi-receipt upload & pipeline** | `/upload`, `POST /api/receipts`, `POST /api/receipts/check-duplicates` | Drag-and-drop / picker for JPG, PNG, and PDF (`<= 10 MB`/file, `<= 20` files/batch), browser `SHA-256` duplicate pre-check, client downscaling of raster images `> 2048px` (PDFs untouched), pipelined concurrent uploads (`3`) with real progress into paced AI scans (`2` concurrent, `1s` spacing; throttles to `1` concurrent + `2.5s` spacing with `Retry-After` countdown on `429`), DB status polling across reloads, and orphan Storage cleanup on insert errors. Optional *"Try with sample receipts"* (`POST /api/demo/load`) only renders if files are added to `public/samples/`. |
| **Gemini receipt extraction** | `POST /api/receipts/[id]/extract`, `lib/ai/` | Atomic DB claim (`uploaded`, `failed`, or stale `processing` `> 3m`) prevents duplicate Gemini calls. Runs Storage download, duplicate-candidate query, and user settings query in parallel; calls `@google/genai` (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`, `temperature: 0`, strict JSON schema); persists extracted fields, raw JSON, language, image quality, and line items (`95s` budget, `maxDuration = 120`). |
| **Deterministic validation** | `lib/validation/receipt-rules.ts` | Flags missing merchant/date/total/currency, `poor`/`unreadable` quality, field confidence `< 0.6`, total `<= 0` or `> 10,000,000`, future or `> 10`-year-old dates, `tax > total`, invalid ISO 4217 codes, and line-item mismatches (consistent when item sum matches `total`, `total - tax`, or extracted subtotal within `max(1%, 0.05)`). |
| **Duplicate detection** | `lib/validation/duplicate-detection.ts` | Matches per user by exact `file_hash` or normalized content (lowercase punctuation-stripped merchant, `receipt_date`, `total_amount`, `original_currency`), setting `duplicate_of` to the earliest match without auto-deleting. |
| **Review Queue & correction** | `/review`, `/receipts/[id]/review`, `PATCH /api/receipts/[id]` | Lists `needs_review` receipts and provides a two-column zoom/pan image or PDF viewer beside editable fields & line items. Preserves `raw_extraction`, tracks `user_edited_fields` (`Edited` badges), re-validates live, re-runs FX/splits/duplicates on save, and requires complete required fields + valid conversion + flag acknowledgement before confirming. |
| **Historical FX conversion** | `lib/fx/`, `POST /api/receipts/reconvert` | Fetches historical rates from **Frankfurter v2** (`https://api.frankfurter.dev/v2/rate/{base}/{quote}?date={YYYY-MM-DD}`), caches in `exchange_rates`, preserves weekend/holiday `rate_date` fallback, rejects future dates, uses rate `1` (`identity`) for matching currencies, keeps `total_amount`/`original_currency` intact, and batch-reconverts up to 500 receipts on default currency change. |
| **Expense policies** | `/policies`, `/api/policies/*`, `lib/policies/` | CRUD for `total_limit`, `meal_limit`, `category_limit`, and `restricted_category` policies (`limit_amount` strictly exceeded; equal passes). Cross-currency policies convert via cached Frankfurter rates (`Could not evaluate` when offline). Live violations appear on Review, Receipts, Dashboard, Assistant, CSV, and PDF. |
| **Expense splitting** | `/splits`, `/api/members/*`, `/api/splits/*`, `lib/splits/` | Group member management (auto-creates `is_self` member; blocks deleting members referenced in active splits), equal or custom splits on confirmed converted receipts, deterministic largest-remainder minor-unit rounding, net balances summing to `0.00`, greedy settle-up transfers, and `needs_attention` flagging if a split receipt total changes. |
| **Analytics** | `/analytics`, `lib/analytics/` | Confirmed-only, receipt-date insights (`All time` default plus `7d`, `30d`, `this_month`, `last_month`, `this_year`, `custom`) using `10^8`-scaled `BigInt` aggregation: KPI row, daily/weekly/monthly spend chart, category donut, top merchants bar chart, original-currency breakdown, click-to-filter `/receipts` navigation, and excluded receipt counts. |
| **CSV & PDF reports** | `/reports`, `GET /api/reports/csv`, `GET /api/reports/pdf`, `lib/reports/` | Live preview matching Analytics totals; warning panel listing excluded receipts. Generates UTF-8 BOM formula-safe CSVs (detailed with `policy_violations`, summary, split balances) and multi-page Noto Sans PDFs (`pdf-lib` + `@pdf-lib/fontkit`, capped at `2,000` receipt rows, supporting `₹` and non-Latin text). |
| **AI Spending Assistant** | `/assistant`, `POST /api/assistant`, `lib/assistant/` | Read-only Gemini function calling (max `3` rounds, `40s` per-round timeout, `15` req/min/user rate limit, `maxDuration = 120`) across 8 analytics/policy/split tools. Model outputs `{{placeholder}}` tokens substituted server-side and verified against ungrounded currency numbers with deterministic fallback. Client-only session history. |
| **Settings & data controls** | `/settings`, `/api/settings`, `/api/data/*` | Persists default currency with batch re-conversion summary, shows Frankfurter attribution, removes `is_demo` receipts/files, or deletes all receipts/files (requiring typed `DELETE`) while keeping members, policies, and settings intact. |
| **Auth & uptime health** | `/login`, `/signup`, `proxy.ts`, `GET /api/health` | Supabase email+password login/signup Server Actions with single-flight pending guards, prefilled signup-to-login redirect, route protection in `proxy.ts`, and a public `GET /api/health` (`Cache-Control: no-store`, 5s timeout Postgres ping returning `200 {"status":"ok"}` or `503 {"status":"degraded"}`). |

> **Not implemented:** Inbound email/chat-bot receipt ingestion is not implemented; receipts enter only through `/upload` (or optional local `public/samples/`). Split payment tracking (`split_shares.is_settled` UI toggle / payments ledger) is schema-only and not wired in the UI.

---

## How FINCOVE Works

```mermaid
flowchart LR
  A["Upload (JPG, PNG, PDF)"] --> B["SHA-256 Hash & Optional Image Downscale"]
  B --> C["Private Storage + Receipt Row"]
  C --> D["Atomic Claim + Gemini Extraction"]
  D --> E["Deterministic Validation & Duplicate Check"]
  E --> F["Human Review Queue"]
  F --> G["Historical FX (Frankfurter v2)"]
  G --> H["Confirmed Ledger"]
  H --> I["Dashboard, Analytics, Policies, Splits, Assistant & Reports"]
```

1. **Ingest:** Validated files (`JPG`, `PNG`, `PDF`, `<= 10 MB`) are hashed in-browser (`SHA-256`), oversized raster images (`> 2048px`) are downscaled without altering PDFs or the original duplicate hash, and up to `3` files upload concurrently into private Supabase Storage.
2. **Extract & Validate:** Each uploaded receipt triggers `POST /api/receipts/[id]/extract` (paced `2` concurrent scans with `1s` spacing, `1` concurrent + `2.5s` spacing with countdown on `429`). An atomic Postgres claim locks the row (`processing`), downloads the file alongside duplicate/settings lookups, extracts structured JSON via Gemini, evaluates TypeScript validation and duplicate rules, computes initial FX conversion, and moves the receipt to `needs_review` (or `failed` with retry).
3. **Human Review:** On `/receipts/[id]/review`, users inspect the receipt image/PDF beside editable fields, see confidence/edited badges and policy alerts, and confirm once required fields and FX conversion succeed.
4. **Report & Query:** Only `confirmed` receipts with a valid `converted_amount` in the user's target currency feed totals, charts, splits, assistant answers, and CSV/PDF reports; unconfirmed and unconverted receipts remain visible in explicit exclusion notes.

---

## AI vs. Deterministic Code & Financial Accuracy Safeguards

| AI (`@google/genai` — Google Gemini) | Deterministic TypeScript Code (Zero AI) |
| :--- | :--- |
| Transcribes merchant, date, currency, totals, tax, category, and line items across languages | File validation (`MIME`/extension/`10 MB`/`20` files) and `SHA-256` duplicate hashing |
| Scores field confidence (`0`–`1`) and image legibility (`good`, `poor`, `unreadable`) | Validation rules (required fields, `< 0.6` confidence, date bounds, ISO 4217 check, line-item math) |
| Parses natural-language questions and selects read-only assistant tool calls | Exact duplicate detection (`file_hash` and normalized content fields) |
| Formats conversational responses using `{{placeholder}}` tokens | Frankfurter v2 rate fetches/caching, scaled `BigInt` FX/analytics/split math, policy checks, and CSV/PDF exports |

**Financial accuracy safeguards:**
- Unreadable or missing receipt fields stay `null` instead of being guessed, raising validation flags on review.
- Assistant answers never rely on model-generated numbers: the server executes read-only analytics/policy/split functions, substitutes `{{placeholder}}` tokens (`lib/assistant/guard.ts`), checks for leftover placeholders or ungrounded currency amounts, regenerates once if needed, and falls back to a deterministic template if checks still fail.
- Every assistant response states the interpreted date range and confirmed/excluded receipt basis, linking directly to the underlying receipts.

---

## Tech Stack

Verified from `package.json`:

| Layer | Packages & Versions |
| :--- | :--- |
| Framework & Language | `next` `16.5.1` (App Router), `react` `19.3.1`, `react-dom` `19.3.1`, `typescript` `^5` (strict) |
| Styling & Icons | `tailwindcss` `4.3.3`, `@tailwindcss/turbopack` `4.3.3`, `lucide-react` `^1.90.0` |
| Backend, Auth & Storage | `@supabase/supabase-js` `^2.120.0`, `@supabase/ssr` `^0.12.7` (PostgreSQL, Auth, Storage) |
| AI & Exchange Rates | `@google/genai` `^3.9.0`, Frankfurter v2 REST API (`https://api.frankfurter.dev/v2`) |
| Charts, PDF & Dates | `recharts` `^3.11.3`, `pdf-lib` `^1.17.1`, `@pdf-lib/fontkit` `^1.1.1`, `@fontsource/noto-sans` `^5.3.1`, `regenerator-runtime` `^0.14.1`, `date-fns` `^4.4.0` |
| Validation, Testing & Lint | `zod` `^4.6.7`, `vitest` `^5.1.2`, `eslint` `^10`, `eslint-config-next` `16.5.1` |

---

## Project Structure

```text
app/
  (auth)/                 Login, signup, and email+password Server Actions (actions.ts)
  (app)/                  Authenticated workspace pages with AppShell and Suspense loading
    page.tsx              Dashboard (/)
    receipts/             Vault (/receipts) and split-pane Review (/receipts/[id]/review)
    upload/               Multi-receipt uploader & DB-synced pending scans (/upload)
    review/               Needs-review queue (/review)
    analytics/            Confirmed spending charts & currency breakdown (/analytics)
    assistant/            Tool-grounded AI spending assistant (/assistant)
    policies/             Expense policy CRUD & live violations (/policies)
    splits/               Group members, net balances & settle-up transfers (/splits)
    reports/              CSV/PDF preview and downloads (/reports)
    settings/             Default currency reconversion & data deletion (/settings)
  api/                    Route Handlers (health, receipts, extract, check-duplicates, reconvert,
                          assistant, policies, members, splits, reports/csv, reports/pdf, demo/load, data/*)
components/               UI primitives (ui/), AppShell/Sidebar/Topbar (layout/), feature clients
lib/                      Business logic & server/browser helpers (ai, analytics, assistant, demo, fx,
                          policies, reports, splits, supabase, upload, validation, constants, format, hash, perf)
supabase/migrations/      6 idempotent SQL migrations (001_init.sql through 008_hardening.sql)
types/                    Supabase table types & shared DTO interfaces
proxy.ts                  Next.js 16 request proxy gating routes via Supabase JWT claims (excludes /api/health)
```

---

## Free-Tier Hosting & Performance Transparency

FINCOVE currently runs entirely on **free-tier** cloud infrastructure (**Vercel Hobby**, **Supabase Free**, and **Google Gemini API free tier**):

- **Cold starts after inactivity:** First requests after idle periods on Vercel serverless functions or Supabase free-tier databases may take a few extra seconds to respond. (`GET /api/health` is exposed specifically for lightweight uptime pings.)
- **AI & export execution time:** Multimodal Gemini receipt extraction, multi-round assistant calls, and multi-page Noto Sans PDF exports take noticeably longer than plain database reads depending on upstream API latency and payload size (`maxDuration = 120` is configured on heavy routes).
- **Gemini quota & transient upstream limits:** Burst uploads can hit Gemini free-tier RPM/RPD limits (`429`) or temporary service capacity spikes (`503`). FINCOVE limits scan concurrency (`2`, dropping to `1` after `429`), displays a live retry countdown when rate-limited, and keeps failed scans retryable from `/upload` and `/receipts`.

---

## Getting Started

### Prerequisites

- Node.js (LTS; tested on Node 24) and `npm`
- A Supabase project
- A Google Gemini API key from Google AI Studio

### Local Setup

```bash
git clone https://github.com/godlharsh/Fincove.git
cd Fincove
npm install
```

Copy `.env.example` to `.env.local`, fill in your values (never commit `.env.local`), apply all Supabase migrations below, and start the dev server:

```bash
cp .env.example .env.local
npm run dev
```

Available scripts in `package.json`:

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `npm run dev` | `next dev` | Start development server at `http://localhost:3000` |
| `npm run build` | `next build` | Build production bundle (Turbopack) |
| `npm start` | `next start` | Serve compiled production build |
| `npm run lint` | `eslint` | Run ESLint across repository |
| `npm test` | `vitest run` | Run Vitest unit test suites |

---

## Environment Variables

Template in `.env.example` contains variable names (plus `GEMINI_MODEL=gemini-3.5-flash-lite` default) with no secret values:

| Variable | Exposure | Required | Purpose |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Public (`NEXT_PUBLIC_`) | Yes | Supabase project URL (`https://<project-ref>.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public (`NEXT_PUBLIC_`) | Yes | Supabase anon / publishable key (`lib/supabase/env.ts` also accepts `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`). |
| `GEMINI_API_KEY` | Server-only | Yes (AI features) | Google Gemini API key read exclusively on the server (`lib/ai/extract-receipt.ts`, `lib/assistant/orchestrator.ts`). |
| `GEMINI_MODEL` | Server-only | No | Gemini model ID; defaults to `gemini-3.5-flash-lite` when omitted. |
| `FINCOVE_PERF_LOG` | Server-only | No | Optional timing flag; set to `1` to emit `[PERF]` logs (off by default). |

---

## Supabase Setup & Migrations

Open the **Supabase Dashboard -> SQL Editor** and execute **all 6 files** in `supabase/migrations/` in exact filename order (all scripts use `IF NOT EXISTS` / `DROP POLICY IF EXISTS` and preserve existing data):

1. `supabase/migrations/001_init.sql` — Core tables (`user_settings`, `receipts`, `receipt_line_items`, `policies`, `members`, `split_groups`, `split_shares`), triggers (`handle_new_user()`, `validate_receipt_ownership()`, `set_updated_at()`), base RLS policies, private `receipts` Storage bucket (`10 MB`, JPG/PNG/PDF), and `{user_id}/...` Storage RLS policies.
2. `supabase/migrations/002_extraction.sql` — AI extraction metadata columns (`extraction_error`, `detected_language`, `image_quality`, `extracted_at`, `raw_extraction`) and content duplicate index on `receipts`.
3. `supabase/migrations/003_conversion.sql` — `exchange_rates` cache table (`authenticated` select/insert) and `confirmed_at`, `user_edited_fields`, `conversion_error` on `receipts`.
4. `supabase/migrations/005_splits.sql` — `members.is_self`, unique case-insensitive member index, `split_groups.paid_by_member_id`, `needs_attention`, `original_total_snapshot`, unique `receipt_id` split constraint, and payer ownership RLS checks.
5. `supabase/migrations/007_schema_sync.sql` — Idempotent catch-up sync ensuring all tables, columns, composite constraints, triggers, and RLS policies exist in PostgREST's schema cache.
6. `supabase/migrations/008_hardening.sql` — Pins function `search_path`, revokes `EXECUTE` on `handle_new_user()` from `public`/`anon`/`authenticated`, rewrites all 32 RLS policies (28 table + 4 `storage.objects`) to `(select auth.uid())`, and adds covering indexes for all unindexed foreign keys.

Every migration ends with PostgREST schema reload (`NOTIFY pgrst, 'reload schema';`):

```sql
NOTIFY pgrst, 'reload schema';
```

**Manual Supabase Dashboard checks:**
- **Storage -> Buckets:** Verify the private `receipts` bucket exists (create it manually as **Private** with a 10 MB limit if SQL insertion into `storage.buckets` was restricted).
- **Authentication -> URL Configuration:** Set **Site URL** to your deployed URL (e.g., `https://fincove-web.vercel.app`) and add `https://fincove-web.vercel.app/**` and `http://localhost:3000/**` to **Redirect URLs**.
- **Authentication -> Providers -> Email:** Disable **Confirm email** for immediate signup -> `/login` -> sign-in testing without email confirmation.

---

## Testing & Verification

### Automated Checks (Verified Locally)

| Command | Result | Coverage & Scope |
| :--- | :--- | :--- |
| `npm test` (`vitest run`) | **Passed** — **11 test files, 56 tests** (`0` skipped) | Unit tests for `auth-errors` (1), `health` & public-path gating (3), `extraction-reliability` retry-delay & atomic claim (7), `analytics` (6), `validation` (11), `fx` (7), `policies` (6), `splits` (7), `reports` (3), `assistant` (3), and `demo` (2) using fixed fixtures and mocked upstream fetch/Supabase clients where external services are tested. |
| `npm run lint` (`eslint`) | **Passed** (`0` errors) | Codebase-wide ESLint and Next.js lint rules. |
| `tsc --noEmit` | **Passed** (`0` errors) | Strict TypeScript type checking. |
| `next build --webpack` / `npm run build` | **Webpack build passed locally**; default `next build` requires outbound access to `fonts.googleapis.com` | Local default Turbopack `next build` fails behind TLS-inspecting environments when `next/font/google` fetches `Inter`/`Geist_Mono` (`SEC_E_UNTRUSTED_ROOT`); `NODE_OPTIONS="--use-system-ca"` with `next build --webpack` compiles locally, and Vercel builds fetch Google Fonts normally. |

### End-to-End Verification Status

- **Verified locally against `next start`:** Public `/api/health` (`200 {"status":"ok"}`, `Cache-Control: no-store`) vs. unauthenticated `/api/receipts` (`401 {"error":"Unauthorized"}`) and `/` (`307 /login`); signup -> signout -> `/login` banner/prefill -> login -> signout flow; 7-receipt batch upload & live Gemini extraction pipeline (`47–48s` baseline -> `31–33s` optimized with zero lost receipts and verified extraction fields) followed by Settings `"Delete all my receipts"` cleanup.
- **Requires manual verification on `https://fincove-web.vercel.app/`:** Live production verification on Vercel for Tailwind CSS typography, multi-receipt Gemini extraction/assistant responses, Frankfurter FX conversion, policy alerts, group splits, CSV/PDF downloads, and `GET /api/health` uptime monitoring.

---

## Security & Privacy

- **Server-only secrets:** `GEMINI_API_KEY` stays strictly in server-side route handlers and `lib/` modules; `.gitignore` blocks `.env*` files while tracking `.env.example`.
- **PostgreSQL RLS & ownership constraints:** All user tables enforce `(select auth.uid()) = user_id` (`008_hardening.sql`), backed by composite foreign keys and `validate_receipt_ownership()` triggers to prevent cross-tenant references.
- **Private file storage:** Receipt files sit in the private `receipts` bucket scoped to `{user_id}/...` with path-traversal checks and short-lived signed URLs (`3600s`) generated server-side for authenticated owners.
- **API & export hygiene:** `proxy.ts` gates application pages and API routes (only `/login`, `/signup`, and `/api/health` are public); `/api/health` returns only `{ status: "ok" | "degraded" }` with no error details or secrets; CSV exports escape formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).

---

## Known Limitations

- **No email or chat-bot ingestion:** Receipts are added only through the `/upload` web interface (plus optional local files placed in `public/samples/`).
- **No bundled demo samples:** `public/samples/` has no sample receipt files in the repository, so *"Try with sample receipts"* stays hidden unless files are added manually.
- **Split settlement toggle not in UI:** `split_shares.is_settled` exists in the database schema, but the UI computes net balances and suggested *"A pays B"* transfers without a *"Mark as settled"* action or payment ledger.
- **Frankfurter coverage & dates:** Historical FX rates cover ECB-supported currencies published by Frankfurter v2 and reject future dates (`conversion_error` blocks confirmation until corrected).
- **OCR limits & Gemini quotas:** Heavily faded, cropped, or handwritten receipts may yield `null` fields; free-tier Gemini rate limits (`429`) or temporary upstream `503` responses may require retrying individual scans.
- **Google Fonts TLS fetch locally:** Behind TLS-intercepting environments, standard `npm run build` fails on `next/font/google` without system CA / `--webpack`; Vercel cloud builds are unaffected.

---

## How FINCOVE Was Built

FINCOVE was developed solo during the **Edvinci AI Hackathon 2026** window (**11 Dec 2026 9:00 PM IST – 13 Dec 2026 9:00 PM IST**) using an iterative, phase-by-phase workflow with human review and testing at every checkpoint:

- **Claude** — Planning partner and prompt engineer: requirements breakdown, system architecture, phased build prompts, and review of test failures and bug reports.
- **Google Antigravity** — AI coding agent used to implement and refine the Next.js routes, TypeScript engines, Supabase SQL migrations, and Vitest test suites.
- **Google Gemini API** — In-app multimodal AI engine for receipt extraction and tool-grounded assistant Q&A.
- **Developer ownership & verification:** All schema migrations, live Supabase testing, security hardening, bug triage, and acceptance verification were directed and tested by the solo developer. Real defects identified and fixed during testing include supporting pre-tax subtotal matches in line-item validation (`96a8fa1`), syncing missing split columns (`007_schema_sync.sql`), eliminating `BigInt` serialization across Next.js server/client boundaries, removing auth/layout query waterfalls (`3de59a1`), and making receipt scans atomic and pipelined (`380c0a7`). Git history is unmodified.

---

## Credits

- **Exchange rates:** Frankfurter (`https://frankfurter.dev`)
- **Database, Auth & Storage:** Supabase
- **AI Models:** Google Gemini (`@google/genai`)
- **Event:** Edvinci AI Hackathon 2026 — Problem Statement 02: AI Expense Report Agent
