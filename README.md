# FINCOVE

**Your Expenses, Simplified.**

FINCOVE is an AI-assisted expense vault and reporting web application built for **Edvinci AI Hackathon 2026** (**Problem Statement 02 — AI Expense Report Agent**). It pairs conservative multimodal receipt transcription from Google Gemini with deterministic server-side validation, historical Frankfurter currency conversion, live policy checks, exact minor-unit expense splitting, and auditable CSV/PDF reporting.

---

## Live Application & Repository

- **Live application:** https://fincove-web.vercel.app/
- **GitHub repository:** https://github.com/godlharsh/Fincove

---

## Demo Video

> **Status:** Not available yet.
>
> A walkthrough demo video has not been recorded yet. Replace this block with the final demo link before submission:
> - Demo video: _Pending recording_

---

## Screenshots

> **Status:** Pending — no screenshot images are currently stored in this repository.
>
> Add verified captures (for example under `docs/screenshots/`) for:
> - **Dashboard** (`/` — confirmed spend metrics, spending charts, recent receipts, attention queue)
> - **Receipt Review & Correction** (`/receipts/[id]/review` — side-by-side image/PDF viewer, confidence badges, validation flags, FX panel)
> - **AI Spending Assistant** (`/assistant` — grounded Q&A with date range basis and receipt links)

---

## Problem Statement

Individuals and small teams routinely lose receipts across phone galleries and PDF folders, mix currencies inside spreadsheets, and spend hours reconciling totals, taxes, and duplicate submissions before filing reports. Conversely, letting generative AI models compute totals, invent exchange rates, or guess unreadable receipt figures creates silent accounting errors that finance workflows cannot trust.

---

## Our Solution

FINCOVE separates **language and vision transcription** from **financial math and compliance**:

- **Private per-user vault:** Receipts are hashed (`SHA-256`), uploaded directly to private Supabase Storage folders, and isolated with PostgreSQL Row Level Security (`auth.uid()`).
- **Conservative AI extraction:** Gemini transcribes only what is visibly printed on JPG, PNG, or PDF receipts, attaches per-field confidence scores, and leaves missing or ambiguous fields `null`.
- **Human-in-the-loop confirmation:** Deterministic validation flags anomalies and duplicates, and only receipts explicitly confirmed with a valid currency conversion count toward spend totals, analytics, splits, assistant answers, and exports.
- **Deterministic server-side arithmetic:** All totals, FX multiplication, policy checks, and group splits run in exact integer/BigInt minor-unit TypeScript modules — never inside an LLM prompt.

---

## Key Features

| Feature | Routes / Modules | Verified Behavior & Scope |
| :--- | :--- | :--- |
| **Dashboard** | `/`, `lib/dashboard.ts` | Displays user greeting, confirmed-only total spend in default currency, processed & review counts, policy alerts, spending charts, recent receipts table, and attention panel (empty states when no receipts exist). |
| **Multi-receipt upload** | `/upload`, `POST /api/receipts`, `POST /api/receipts/check-duplicates` | Drag-and-drop / file-picker batch upload for JPG, PNG, and PDF (up to 10 MB per file, 20 files per batch), browser `SHA-256` hashing, pre-upload duplicate warning, real progress events, queued auto-scan (max 2 concurrent), per-file retry, and orphan cleanup on partial failure. Optional *"Try with sample receipts"* (`POST /api/demo/load`) renders only when files exist in `public/samples/` (no samples are bundled in this repo). |
| **Gemini AI receipt extraction** | `POST /api/receipts/[id]/extract`, `lib/ai/` | Downloads file server-side from private Storage and calls `@google/genai` (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`, `temperature: 0`) with strict JSON schema output for merchant, date, currency, total, tax, fixed category list, line items, detected language, image quality, and per-field confidence (`0`–`1`), plus timeout/429/invalid-JSON retries. |
| **Deterministic receipt validation** | `lib/validation/receipt-rules.ts`, `schemas.ts` | Pure TypeScript rules flag missing required fields, `poor`/`unreadable` quality, field confidence `< 0.6`, non-positive or implausibly large (`> 10,000,000`) totals, future or `> 10`-year-old dates, `tax > total`, invalid ISO 4217 codes, and line-item mismatches (consistent if sum matches `total`, `total - tax`, or subtotal within `max(1%, 0.05)`). |
| **Duplicate detection** | `lib/validation/duplicate-detection.ts` | Detects both exact `file_hash` matches and content matches (normalized lowercase punctuation-stripped merchant, `receipt_date`, `total_amount`, `original_currency`) per user, linking `duplicate_of` to the earliest receipt without auto-deleting. |
| **Human review & correction** | `/review`, `/receipts/[id]/review`, `PATCH /api/receipts/[id]` | Queue of `needs_review` receipts plus split-screen image (zoom/pan) or PDF viewer alongside editable fields and line items. Preserves `raw_extraction`, tracks `user_edited_fields` (`Edited` badges), recomputes flags/FX/splits on save, and gates confirmation on required fields, successful conversion, and flag acknowledgement. |
| **Historical FX conversion** | `lib/fx/`, `POST /api/receipts/reconvert` | Fetches historical pair rates from **Frankfurter v2** (`https://api.frankfurter.dev/v2/rate/{base}/{quote}?date={YYYY-MM-DD}`), caches in `exchange_rates`, handles weekend/holiday fallback (`rate_date`), rejects future dates, uses rate `1` (`identity`) for matching currencies, keeps `total_amount`/`original_currency` untouched, and batch-reconverts on default currency changes. |
| **AI spending assistant** | `/assistant`, `POST /api/assistant`, `lib/assistant/` | Read-only Gemini function calling (max 3 tool rounds, 40s timeout, 15 req/min/user limit) over 8 read-only tools (`get_spending_summary`, `spending_by_category`, `spending_by_merchant`, `spending_over_time`, `list_receipts`, `get_policy_violations`, `compare_periods`, `get_split_balances`). Uses `{{placeholder}}` token substitution with server verification and deterministic fallback if ungrounded numbers appear. Chat history stays in client state only. |
| **Expense policies** | `/policies`, `/api/policies`, `/api/policies/[id]`, `lib/policies/` | CRUD for `total_limit`, `meal_limit`, `category_limit`, and `restricted_category` policies. Equal-to-limit receipts pass (`evaluated_amount > limit_amount`); cross-currency policies convert via cached Frankfurter rates (`Could not evaluate` if rate unavailable). Live alerts surface on Review, Receipts, Dashboard, Assistant, CSV, and PDF. |
| **Expense splitting** | `/splits`, `/api/members/*`, `/api/splits/*`, `lib/splits/` | Manages group members (auto-creating self member; blocks deleting members used in active splits), equal or custom splits on confirmed converted receipts, deterministic largest-remainder rounding in minor units, net balances summing to `0.00`, greedy minimal settle-up transfers, and `needs_attention` flagging when a split receipt's total changes. |
| **Analytics** | `/analytics`, `lib/analytics/` | Confirmed-only, receipt-date metrics (`All time` default plus `7d`, `30d`, `this_month`, `last_month`, `this_year`, `custom`) using exact scaled-BigInt math: summary KPIs, dynamic daily/weekly/monthly spend chart, category donut, top merchants bar chart, original-currency breakdown table, click-to-filter navigation, and explicit excluded receipt counts. |
| **CSV & PDF reports** | `/reports`, `GET /api/reports/csv`, `GET /api/reports/pdf`, `lib/reports/` | Live export preview matching Dashboard/Analytics totals. Exports UTF-8 BOM formula-safe CSVs (detailed receipts with `policy_violations`, summary breakdown, and split balances) and multi-page Noto Sans PDFs (`pdf-lib` + `@pdf-lib/fontkit`, max 2,000 rows, supporting `₹` and non-Latin text). |
| **Settings & data management** | `/settings`, `/api/settings`, `POST /api/data/remove-demo`, `POST /api/data/delete-all-receipts` | Persists default reporting currency with batch re-conversion progress, displays Frankfurter attribution, removes demo receipts/files, or deletes all user receipts (`DELETE` typed confirmation) while preserving members, policies, and settings. |
| **Authentication & security** | `/login`, `/signup`, `app/(auth)/actions.ts`, `proxy.ts` | Supabase email+password auth via Server Actions with single-flight pending guards, disabled submit state through redirect, signup-to-login redirect with prefilled email when email confirmation is off, duplicate-email `"Sign in with this email"` link, and route protection in `proxy.ts`. |

> **Not implemented:** Email forwarding or chat-bot receipt ingestion is **not** implemented; receipts are uploaded exclusively through the web UI. Split payment tracking (`split_shares.is_settled` ledger / marking individual transfers paid) is schema-only and not exposed in the UI.

---

## How FINCOVE Works

```mermaid
flowchart LR
  A["Upload (JPG, PNG, PDF)"] --> B["Client Validation & SHA-256"]
  B --> C["Private Storage + Receipt Row"]
  C --> D["Gemini AI Extraction"]
  D --> E["Deterministic Validation & Duplicate Check"]
  E --> F["Human Review Queue"]
  F --> G["Historical FX (Frankfurter v2)"]
  G --> H["Confirmed Ledger"]
  H --> I["Dashboard, Analytics, Policies, Splits, Assistant & Reports"]
```

1. **Ingest:** Validated files (`JPG`, `PNG`, `PDF`, `<= 10 MB`) are hashed client-side, uploaded to private Supabase Storage (`{user_id}/{receipt_id}/{filename}`), and recorded in `receipts` with status `uploaded`.
2. **Extract & check:** Up to 2 files at a time trigger `POST /api/receipts/[id]/extract`, which downloads the file server-side, runs Gemini structured extraction, evaluates deterministic validation & duplicate rules, computes initial FX conversion, stores line items, and moves the receipt to `needs_review` (or `failed` with retry).
3. **Review & confirm:** Users inspect the original image/PDF beside extracted fields on `/receipts/[id]/review`, correct any values (`user_edited_fields`), verify FX conversion, acknowledge flags, and confirm.
4. **Aggregate & report:** Confirmed, FX-converted receipts feed `lib/analytics`, `lib/policies`, `lib/splits`, `lib/assistant`, and `lib/reports` as a single source of truth; unconfirmed or failed-FX items remain visible in explicit exclusion counts.

---

## Where AI Is Used and Where Deterministic Code Is Used

| AI (Google Gemini via `@google/genai`) | Deterministic Server / Client Code (No AI) |
| :--- | :--- |
| Transcribes printed merchant, date, currency, totals, tax, category, and line items in any language | File validation (MIME/extension/10 MB/20-file limits) and browser `SHA-256` duplicate pre-check |
| Assigns `0`–`1` confidence scores and image quality (`good`, `poor`, `unreadable`) | Validation flags (missing fields, confidence `< 0.6`, date bounds, ISO 4217 check, line-item subtotal/tax math) |
| Interprets natural-language expense questions and resolves relative date ranges in `/assistant` | Duplicate detection (`file_hash` and normalized merchant/date/amount/currency match) |
| Selects read-only tool calls and phrases answers using `{{placeholder}}` tokens | Historical Frankfurter v2 rate fetching/caching, FX conversion, totals, policies, splits, CSV/PDF exports, and placeholder verification |

**Key reliability safeguards:**
- Unreadable or missing receipt fields stay `null` rather than inferred, and surface as validation warnings/errors.
- The AI assistant never emits verified numbers directly; the server replaces `{{placeholder}}` tokens from `lib/analytics`, `lib/policies`, and `lib/splits`, regenerating or falling back to a deterministic summary if any leftover token or ungrounded currency figure is detected.
- Every assistant response states the checked date range and confirmed/excluded receipt basis and links directly to source receipts.

---

## Technical Architecture

```text
app/
  (auth)/           Login, signup, and auth Server Actions (actions.ts)
  (app)/            Protected workspace routes with AppShell, Suspense, and server loaders
    page.tsx        Dashboard (/)
    receipts/       Vault (/receipts) and split-pane Review (/receipts/[id]/review)
    upload/         Multi-receipt uploader (/upload)
    review/         Needs-review queue (/review)
    analytics/      Charts & currency breakdown (/analytics)
    assistant/      Grounded AI chat (/assistant)
    policies/       Policy CRUD & live violations (/policies)
    splits/         Members, balances & settle-up (/splits)
    reports/        Export preview (/reports)
    settings/       Default currency & data management (/settings)
  api/              Authenticated Route Handlers (extract, reconvert, assistant, reports, splits, policies, demo, data)
components/         Reusable UI primitives (ui/), AppShell/Topbar/Sidebar (layout/), feature clients
lib/                Pure business logic & server helpers (ai, analytics, assistant, demo, fx, policies, reports, splits, supabase, validation, perf)
types/              Database row interfaces & shared DTO types
supabase/migrations/ Ordered idempotent SQL schema, RLS, triggers, storage policies & hardening migrations
proxy.ts            Next.js 16 request proxy running Supabase JWT claims session gating
```

- **Auth & caching path:** `proxy.ts` delegates to `lib/supabase/middleware.ts` (`supabase.auth.getClaims()`), while SSR layouts and pages share per-request React `cache()` helpers (`getAppLayoutContext`, `getSessionUser`) with parallelized queries and `RECEIPT_LIST_COLUMNS` projections (excluding `raw_extraction` blobs outside `/receipts/[id]/review`).
- **Bundle splitting:** Heavy Recharts visualizations (`components/dashboard/charts.tsx`) and `SplitReceiptDialog` are `React.memo`-wrapped and loaded via `next/dynamic`.

---

## Tech Stack

Versions verified against `package.json`:

| Layer | Packages & Versions |
| :--- | :--- |
| Framework & Runtime | `next` `16.5.1` (App Router), `react` `19.3.1`, `react-dom` `19.3.1`, `typescript` `^5` (strict) |
| Styling & Icons | `tailwindcss` `4.3.3`, `@tailwindcss/turbopack` `4.3.3`, `lucide-react` `^1.90.0` |
| Backend, Auth & Storage | `@supabase/supabase-js` `^2.120.0`, `@supabase/ssr` `^0.12.7` (PostgreSQL, Auth, Storage) |
| AI & Exchange Rates | `@google/genai` `^3.9.0`, Frankfurter v2 REST API (`https://api.frankfurter.dev/v2`) |
| Charts, PDF & Dates | `recharts` `^3.11.3`, `pdf-lib` `^1.17.1`, `@pdf-lib/fontkit` `^1.1.1`, `@fontsource/noto-sans` `^5.3.1`, `regenerator-runtime` `^0.14.1`, `date-fns` `^4.4.0` |
| Validation, Testing & Lint | `zod` `^4.6.7`, `vitest` `^5.1.2`, `eslint` `^10`, `eslint-config-next` `16.5.1` |

---

## Security and Privacy

- **Server-only secrets:** `GEMINI_API_KEY` is read exclusively in server-side modules (`lib/ai/extract-receipt.ts`, `lib/assistant/orchestrator.ts`) and never bundled into client components.
- **Row Level Security (`008_hardening.sql`):** All user tables (`user_settings`, `receipts`, `receipt_line_items`, `policies`, `members`, `split_groups`, `split_shares`) enforce `(select auth.uid()) = user_id` policies plus composite foreign keys and `EXISTS` ownership checks preventing cross-user references.
- **Trigger & function hardening:** `public.set_updated_at()`, `public.validate_receipt_ownership()`, and `public.handle_new_user()` pin `search_path`, and `EXECUTE` on `SECURITY DEFINER` function `public.handle_new_user()` is revoked from `public`, `anon`, and `authenticated`.
- **Private Storage isolation:** Uploaded receipts reside in the private `receipts` bucket with storage policies restricting read/write/delete to `{user_id}/...` paths without `..` traversal, served via 1-hour signed URLs.
- **Export safety & repo hygiene:** CSV cells neutralize spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`), and `.gitignore` excludes `.env*` (except `.env.example`), `node_modules/`, and `.next/`.

---

## Testing and Verification

### Automated Checks (Verified Locally)

| Command (`package.json`) | Latest Observed Result | Notes |
| :--- | :--- | :--- |
| `npm test` (`vitest run`) | **Passed** — **9 test files, 46 tests** (`0` skipped) | Unit tests for `analytics` (6), `validation` (11), `fx` (7), `policies` (6), `splits` (7), `reports` (3), `assistant` (3), `demo` (2), and `auth-errors` (1). Uses fixed fixtures and mocked `fetch`/storage where external services are tested. |
| `npm run lint` (`eslint`) | **Passed** — **0 errors, 0 warnings** | Full ESLint + Next.js rules check across the codebase. |
| `npm run build` (`next build`) | **Failed locally** (exit code `1`) | Fails in this local environment only when `next/font/google` fetches `Inter` and `Geist_Mono` from `fonts.googleapis.com` due to local TLS root certificate interception (`SEC_E_UNTRUSTED_ROOT`). TypeScript compilation (`tsc --noEmit`) and `next build --webpack` succeed locally, while full styled Turbopack builds run on Vercel. |

### Production & Manual Verification Status

- **Verified against local `next start` (`next build --webpack`):** Signup -> auto-signout -> `/login?signup=success&email=...` prefill & banner -> single-click login -> `/` greeting -> sidebar navigation across all 10 routes -> duplicate signup `"Sign in with this email"` link -> sign-out -> single-click re-login.
- **Requires manual verification on `https://fincove-web.vercel.app/`:**
  - Live Tailwind CSS styling and `next/font/google` rendering from Vercel Turbopack build.
  - Live multi-receipt JPG/PNG/PDF upload, Gemini extraction, validation flags, and duplicate detection with a real `GEMINI_API_KEY`.
  - Live review edits, confirmation, and Frankfurter v2 historical FX conversion + batch currency re-conversion.
  - Live Expense Policies violations, `/splits` equal/custom create/edit/delete flows, AI Assistant live Gemini questions, and CSV/PDF report downloads.

---

## Installation and Setup

### Prerequisites

- Node.js (LTS; tested with Node 24) and `npm`
- A Supabase project
- A Google Gemini API key (Google AI Studio)

### Local Setup

```bash
git clone https://github.com/godlharsh/Fincove.git
cd Fincove
npm install
```

Copy `.env.example` to `.env.local` and configure the environment variables below, run the Supabase migrations in exact order, then start the development server:

```bash
npm run dev
```

Available scripts in `package.json`:

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `npm run dev` | `next dev` | Start local development server on `http://localhost:3000` |
| `npm run build` | `next build` | Create production Turbopack build |
| `npm start` | `next start` | Serve production build |
| `npm run lint` | `eslint` | Run ESLint across project files |
| `npm test` | `vitest run` | Run all Vitest unit suites |

---

## Environment Variables

Copy `.env.example` to `.env.local` and supply your own values (never commit `.env.local`):

| Variable | Visibility | Required | Description |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Public (`NEXT_PUBLIC_`) | Yes | Supabase project API URL (`https://<project-ref>.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public (`NEXT_PUBLIC_`) | Yes | Supabase anon / publishable key (`lib/supabase/env.ts` also accepts `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` as fallback). |
| `GEMINI_API_KEY` | Server-only | Yes (for AI features) | Google Gemini API key used strictly on the server for receipt extraction and `/assistant`. |
| `GEMINI_MODEL` | Server-only | No | Gemini model ID; defaults to `gemini-3.5-flash-lite` if omitted (`.env.example`, `lib/ai/extract-receipt.ts`, `lib/assistant/orchestrator.ts`). |
| `FINCOVE_PERF_LOG` | Server-only | No | Optional debug flag; set to `1` to emit `[PERF]` server timing logs (off by default). |

---

## Database Migrations

In your Supabase Dashboard, open **SQL Editor** and run **all 6 files** in `supabase/migrations/` in exact filename order (all scripts are safe to re-run without deleting existing data):

1. `supabase/migrations/001_init.sql` — Creates core tables (`user_settings`, `receipts`, `receipt_line_items`, `policies`, `members`, `split_groups`, `split_shares`), `handle_new_user()` signup trigger, `validate_receipt_ownership()` trigger, base RLS policies, and automatically creates/updates the private `receipts` Storage bucket (`10 MB` limit, `image/jpeg`, `image/png`, `application/pdf`) plus `{user_id}/...` Storage RLS policies.
2. `supabase/migrations/002_extraction.sql` — Adds AI extraction metadata columns (`extraction_error`, `detected_language`, `image_quality`, `extracted_at`, `raw_extraction`) and duplicate lookup index on `receipts`.
3. `supabase/migrations/003_conversion.sql` — Creates the `exchange_rates` cache table (`select`/`insert` for `authenticated`) and adds `confirmed_at`, `user_edited_fields`, and `conversion_error` to `receipts`.
4. `supabase/migrations/005_splits.sql` — Adds `members.is_self`, case-insensitive per-user member name index, `split_groups.paid_by_member_id`, `needs_attention`, `original_total_snapshot`, unique receipt split constraint, and payer ownership RLS checks.
5. `supabase/migrations/007_schema_sync.sql` — Comprehensive idempotent sync ensuring all Phase 1–5B tables, columns, composite constraints, triggers, and RLS policies exist in PostgREST's schema cache.
6. `supabase/migrations/008_hardening.sql` — Pins `search_path` on functions, revokes `EXECUTE` on `handle_new_user()` from `public`/`anon`/`authenticated`, rewrites all 32 RLS policies (28 table + 4 `storage.objects`) to use `(select auth.uid())`, and adds covering indexes for all unindexed single and composite foreign keys.

After running the migrations, refresh PostgREST's schema cache (already included at the end of `001`, `002`, `003`, `005`, `007`, `008`):

```sql
NOTIFY pgrst, 'reload schema';
```

**Manual Supabase Dashboard checks:**
- **Storage -> Buckets:** Confirm the private `receipts` bucket exists (create it manually as **Private** with a 10 MB limit if SQL insertion into `storage.buckets` was restricted in your project).
- **Authentication -> URL Configuration:** Set **Site URL** to your deployment URL (e.g., `https://fincove-web.vercel.app`) and include `https://fincove-web.vercel.app/**` and `http://localhost:3000/**` in **Redirect URLs**.
- **Authentication -> Providers -> Email:** Disable **Confirm email** for immediate signup -> `/login` -> sign-in testing without email delivery.

---

## Known Limitations

- **No email or chat ingestion:** Receipts must be uploaded through the web uploader (`/upload`).
- **No bundled sample files:** `public/samples/` is not included in this repository, so *"Try with sample receipts"* stays hidden unless sample JPG/PNG/PDF files are added there.
- **Split settlement status is schema-only:** FINCOVE calculates net balances and minimal *"A pays B"* transfers, but `split_shares.is_settled` is not yet wired to a *"Mark as settled"* action or payments ledger in the UI.
- **Frankfurter coverage & dates:** Historical FX conversion supports ECB-published currencies covered by Frankfurter v2 and rejects future receipt dates (`conversion_error` blocks confirmation until resolved).
- **Receipt legibility & Gemini quotas:** Handwritten, faded, or heavily cropped receipts can leave fields `null`; free-tier Gemini quotas may return `429` under heavy bursts (retryable individually from Upload or Receipts).
- **Local Turbopack `next build` font fetch:** Environments where `fonts.googleapis.com` is blocked or TLS-intercepted fail `npm run build` on `next/font/google` (`Inter` / `Geist_Mono`); Vercel production builds fetch fonts normally.
- **Pending live production checks:** End-to-end authenticated Gemini extraction, policy alerts, split CRUD, and report downloads on `https://fincove-web.vercel.app/` require manual verification after pushing recent changes.

---

## AI Development Workflow and Attribution

FINCOVE was built solo during the **Edvinci AI Hackathon 2026** window (**11 Dec 2026 9:00 PM IST – 13 Dec 2026 9:00 PM IST**) using a structured AI-assisted workflow with human review and testing at every step:

- **Claude** — Planning partner and prompt engineer: breaking down hackathon requirements, designing the phase plan and architecture, writing prompts for the coding agent, and reviewing test outputs and bug reports.
- **Google Antigravity** — AI coding agent: implemented and refined the Next.js codebase, TypeScript engines, Supabase migrations, and Vitest suites iteratively.
- **Google Gemini API** — In-app AI provider for multimodal receipt extraction and read-only spending assistant function calling.
- **Developer ownership:** All requirements, live Supabase testing, bug reports, security/hardening reviews, and acceptance checks were driven and verified by the solo developer. Real bugs caught and resolved during testing include allowing line-item validation to match pre-tax subtotals (`96a8fa1`), syncing missing split columns via `007_schema_sync.sql`, hardening RLS/FK indexes via `008_hardening.sql`, removing `BigInt` values from split API/Server Component boundaries, and eliminating auth/layout waterfalls. Git commit history is unmodified.

---

## Future Improvements

- Add genuine screenshots (Dashboard, Receipt Review, AI Assistant) and a recorded demo video.
- Wire `split_shares.is_settled` to a *"Mark as settled"* workflow on `/splits`.
- Add inbound email forwarding or webhook ingestion to complement manual receipt uploads.
- Self-host `Inter` and `Geist_Mono` font files (or `next/font/local`) so `npm run build` works offline or behind TLS-inspecting proxies.
- Add end-to-end Playwright tests covering authenticated upload, review, FX conversion, splits, and exports.

---

## Credits

- **Exchange rates:** Frankfurter (`https://frankfurter.dev`)
- **Backend, Auth & Storage:** Supabase
- **AI Models:** Google Gemini (`@google/genai`)
- **Hackathon:** Edvinci AI Hackathon 2026 — Problem Statement 02: AI Expense Report Agent
