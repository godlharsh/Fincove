# FINCOVE

Your Expenses, Simplified.

FINCOVE is an expense management and receipt reporting web app that scans uploaded receipts with Gemini, verifies totals and duplicates deterministically, converts foreign currencies using historical Frankfurter rates, enforces spending policies, tracks group splits, and exports auditable CSV and PDF reports.

Built solo for Edvinci AI Hackathon 2026 (PS 02: AI Expense Report Agent).

## Links

- Live app: TODO
- Demo video: TODO
- Screenshots (dashboard, review screen, assistant): TODO

## The Problem and Our Solution

Individuals and small teams lose receipts across camera rolls, PDFs, and chats, mix currencies in spreadsheets, and waste hours checking totals and tax rules before filing expense reports. When AI tools guess illegible numbers or invent calculations, finance records become untrustworthy.

FINCOVE stores every receipt in a private per-user vault, uses AI only to transcribe printed receipt fields and understand natural-language questions, and runs all totals, validation rules, currency conversions, policy evaluations, and splits in deterministic server-side code over confirmed records only.

## Features

| Module | Route / API | What it does |
| :--- | :--- | :--- |
| Dashboard | `/` | Confirmed-only total spend in default currency, receipt counts, spending charts, attention queue, and policy alerts. |
| Multi-receipt upload | `/upload`, `/api/receipts` | Drag-and-drop JPG, PNG, and PDF upload (max 10 MB/file, 20/batch), SHA-256 pre-check, real progress, queued auto-scan. |
| AI receipt scanner | `POST /api/receipts/[id]/extract` | Server-side Gemini multimodal extraction in any language with per-field confidence and retry support. |
| Smart validation | `lib/validation` | Flags missing fields, low confidence (`< 0.6`), invalid ISO currencies, tax/line-item mismatches, and duplicates. |
| Review and correction | `/review`, `/receipts/[id]/review` | Side-by-side image/PDF viewer and editable form; tracks user edits while keeping `raw_extraction` intact. |
| Historical FX conversion | `lib/fx`, `/api/receipts/reconvert` | Fetches historical rates from Frankfurter v2, caches in PostgreSQL, preserves original amounts, batch-reconverts on settings change. |
| AI spending assistant | `/assistant`, `/api/assistant` | Read-only Gemini function calling over server-computed analytics, policies, and splits with receipt source links. |
| Expense policies | `/policies`, `/api/policies` | Evaluates `total_limit`, `meal_limit`, `category_limit`, and `restricted_category` rules live in each policy's currency. |
| Expense splitting | `/splits`, `/api/splits` | Manages members, equal/custom splits on confirmed receipts, exact minor-unit balances, and minimal settle-up transfers. |
| Analytics | `/analytics` | Confirmed-only daily/weekly/monthly trend chart, category donut, top merchants, currency breakdown, and exclusion counts. |
| CSV and PDF reports | `/reports`, `/api/reports/csv`, `/api/reports/pdf` | Detailed, summary, and split-balance CSVs (formula-safe UTF-8 BOM) plus paginated Noto Sans PDF reports matching Analytics. |
| Settings & data management | `/settings`, `/api/settings`, `/api/data/*` | Persists default reporting currency, shows FX source, removes demo receipts, or deletes all receipts with confirmation. |

Email and chat receipt import is **not** implemented; receipts are added via the web uploader. An optional `"Try with sample receipts"` card appears only when receipt files are placed in `public/samples/`; no sample files are bundled in this repository.

## How It Works

```mermaid
flowchart LR
  A["Upload (JPG, PNG, PDF)"] --> B["File & SHA-256 Check"]
  B --> C["Gemini AI Extraction"]
  C --> D["Rule-Based Validation"]
  D --> E["Duplicate Detection"]
  E --> F["Human Review & Edit"]
  F --> G["Historical FX (Frankfurter)"]
  G --> H["Confirmed PostgreSQL Vault"]
  H --> I["Analytics, Assistant, Splits & Reports"]
```

Uploaded files are hashed in the browser, saved to private Supabase Storage, and queued (max 2 concurrent) for server-side Gemini extraction. Deterministic rules in `lib/validation` inspect the extracted fields, line items, and prior user receipts before placing each receipt in the Review Queue (`needs_review`). Only after a user confirms the receipt and Frankfurter v2 historical conversion succeeds does it enter Dashboard totals, Analytics charts, Expense Splits, and CSV/PDF reports. Unconfirmed or failed-FX receipts remain explicitly listed in exclusion counts so nothing is silently dropped.

## Where AI Is Used, and Where It Is Not

| AI (Gemini) | Code (not AI) |
| :--- | :--- |
| Reads printed fields and line items from receipts in any language | All money arithmetic (`BigInt` minor units / scaled integers) |
| Outputs a `0`–`1` confidence score per extracted field | Deterministic validation rules and line-item subtotal/tax checks |
| Interprets user questions and date ranges in `/assistant` | Duplicate file-hash and normalized content detection |
| Chooses read-only tool calls and drafts plain-English answers | Historical FX fetching, caching, policy evaluation, splits, and totals |

Safeguards:
- Unreadable, cropped, or missing receipt fields stay `null` and receive validation flags rather than guessed values.
- The AI assistant writes `{{placeholder}}` tokens that the server replaces with server-computed figures; ungrounded numbers or leftover tokens trigger regeneration or a deterministic server-built summary.
- Every assistant response states the checked date range and confirmed/excluded receipt basis and links directly to its underlying receipts.

## How This Project Was Built with AI

- **Claude** served as planning partner and prompt engineer: breaking down requirements, designing the architecture and build order, authoring prompts for the coding agent, and reviewing test outputs and bug reports.
- **Google Antigravity** acted as the AI coding agent that wrote and edited the codebase stage by stage (foundation, AI extraction, human review and FX conversion, analytics and reports, policies and assistant, expense splits).
- **Gemini API** powers the in-app multimodal receipt extraction and spending assistant function calling.

Workflow per stage: plan the slice and prompt, build with Antigravity, run and test locally in the browser and test suite, report bugs, fix them, and commit. Real issues caught through testing and fixed include updating line-item validation (`96a8fa1`) so receipts whose line items sum to the pre-tax subtotal are not falsely flagged when tax is listed separately, adding `007_schema_sync.sql` when live Supabase testing revealed missing split columns in the schema cache, and removing `BigInt` values from split API/Server Component boundaries after hitting `"Do not know how to serialize a BigInt"`.

The developer reviewed and tested the generated code throughout the hackathon window (11 Dec 2026 9 PM IST to 13 Dec 2026 9 PM IST). The repository was pushed to GitHub after the main build, as agreed with the organizers; the commit history is unmodified.

## Tech Stack

| Layer | Technology & `package.json` Version |
| :--- | :--- |
| Framework & Language | Next.js `16.5.1` (App Router), React `19.3.1`, TypeScript `^5` |
| Styling & Icons | Tailwind CSS `4.3.3` (`@tailwindcss/turbopack`), Lucide React `^1.90.0` |
| Database, Auth & Storage | Supabase (`@supabase/supabase-js` `^2.120.0`, `@supabase/ssr` `^0.12.7`) |
| AI & Exchange Rates | Google GenAI SDK (`@google/genai` `^3.9.0`), Frankfurter v2 (`frankfurter.dev`) |
| Charts, PDF & Dates | Recharts `^3.11.3`, `pdf-lib` `^1.17.1`, `@pdf-lib/fontkit` `^1.1.1`, `@fontsource/noto-sans` `^5.3.1`, `date-fns` `^4.4.0` |
| Validation, Testing & Lint | Zod `^4.6.7`, Vitest `^5.1.2`, ESLint `^10` (`eslint-config-next` `16.5.1`) |

## Getting Started

1. **Prerequisites:** Node.js (LTS), `npm`, a Supabase project, and a Google Gemini API key.
2. **Install dependencies:**
   ```bash
   npm install
   ```
3. **Configure environment variables:** Copy `.env.example` to `.env.local` and fill in your values:
   - `NEXT_PUBLIC_SUPABASE_URL` — Supabase project API URL.
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase publishable/anon key for browser and SSR auth.
   - `GEMINI_API_KEY` — Server-side Gemini API key (never exposed to the client).
   - `GEMINI_MODEL` — Gemini model ID used by extraction and assistant (default: `gemini-3.5-flash-lite`).
4. **Apply database migrations:** In your Supabase Dashboard **SQL Editor**, run every file in `supabase/migrations/` in exact order:
   1. `supabase/migrations/001_init.sql` (also creates the private `receipts` Storage bucket and `{user_id}/...` folder policies)
   2. `supabase/migrations/002_extraction.sql`
   3. `supabase/migrations/003_conversion.sql`
   4. `supabase/migrations/005_splits.sql`
   5. `supabase/migrations/007_schema_sync.sql`
   Then execute:
   ```sql
   NOTIFY pgrst, 'reload schema';
   ```
5. **Storage & Auth settings:** Verify the private `receipts` bucket exists under **Storage** (create it manually as private with a 10 MB limit if SQL bucket insertion was skipped). Under **Authentication > Providers > Email**, disable email confirmation for local testing.
6. **Run the app:**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`, sign up, and upload any JPG, PNG or PDF receipt to get started.

## Testing

Run the automated Vitest suite (`vitest run`), ESLint, and Next.js build checks:

```bash
npm test
npm run lint
npm run build
```

| Hackathon Scenario | Coverage | Notes |
| :--- | :--- | :--- |
| 1. AI receipt extraction (multilingual / blurry receipts) | manual | Requires live `GEMINI_API_KEY`; Zod schema & error handling in `lib/ai`. |
| 2. Deterministic validation & line-item subtotal/tax checks | automated | `lib/validation/__tests__/receipt-validation.test.ts` (11 tests). |
| 3. Duplicate receipt detection (SHA-256 & normalized content) | automated | Covered in `lib/validation/__tests__/receipt-validation.test.ts`. |
| 4. Historical FX conversion & weekend rate fallback | automated | `lib/fx/__tests__/fx.test.ts` (7 tests, mocked fetch). |
| 5. Review Queue, human edits & confirmation flow | manual | End-to-end UI + Supabase persistence on `/review` and `/receipts/[id]/review`. |
| 6. Shared analytics & confirmed-only receipt-date totals | automated | `lib/analytics/__tests__/analytics.test.ts` (6 tests). |
| 7. Expense policies & cross-currency evaluation | automated | `lib/policies/__tests__/policies.test.ts` (6 tests). |
| 8. Grounded AI assistant tools & placeholder number guard | automated | `lib/assistant/__tests__/assistant.test.ts` (3 tests); live Gemini turn is manual. |
| 9. Expense splits, JSON round-trip & CSV/PDF reports | automated | `lib/splits/__tests__/splits.test.ts` (7 tests) & `lib/reports/__tests__/reports.test.ts` (3 tests); live `/splits` browser flow pending final sign-in check. |

## Security and Privacy

- Secret keys (`GEMINI_API_KEY`) stay strictly on the server and are never imported into client bundles.
- PostgreSQL Row Level Security (`auth.uid() = user_id` plus composite ownership checks on child tables) is enabled on all user tables.
- Uploaded receipts live in a private Supabase Storage bucket restricted to `{user_id}/...` paths with short-lived signed URLs.
- No secrets, credentials, or `.env.local` values are committed to the repository.

## Known Limitations

- **No email or chat ingestion:** Receipts must be uploaded through the web app (no forwarding inbox or messaging bot).
- **Frankfurter coverage:** Historical conversion supports only currencies published by the European Central Bank via Frankfurter and rejects future receipt dates.
- **Handwriting & scan quality:** Handwritten or heavily cropped receipts can still produce missing fields (`null`) that require manual entry during review.
- **Gemini rate limits:** Free-tier Gemini API quotas can return `429` errors under bursts; failed scans stay retryable after waiting a minute.
- **Build & verification gaps:** `next build` downloads `Inter` and `Geist_Mono` via `next/font/google` and fails when `fonts.googleapis.com` is unreachable; live authenticated browser walkthrough of `/splits` after the `BigInt` serialization fix is pending manual sign-in verification.

## Credits

- Exchange rates: Frankfurter (`https://frankfurter.dev`)
- Built for Edvinci AI Hackathon 2026 (PS 02: AI Expense Report Agent)
