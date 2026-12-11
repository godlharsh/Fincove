# FINCOVE — Your Expenses, Simplified.

## Overview

FINCOVE is an expense management and receipt vault web application built for a 48-hour hackathon.

**Current status (Phase 1 — Foundation Only):**
- Authenticated workspace using Supabase Auth (email & password signup, login, logout, and route protection).
- Private, row-level-isolated PostgreSQL schema and private Storage bucket (`receipts`).
- Multi-receipt upload pipeline with client-side SHA-256 hashing, duplicate detection warnings, file validation (JPG, PNG, PDF up to 10 MB, 20 files per batch), real upload progress events, retryable failures, and orphan cleanup.
- Receipts vault page with signed-URL previews (image & PDF viewer dialog) and paired DB + Storage deletion.
- Honest, database-backed Dashboard and Settings (persisted default reporting currency).

Features planned for later phases (AI extraction, currency conversion, review queue, policy evaluation, split expenses, AI assistant, and report exports) are currently marked **Soon** in the navigation and are not yet implemented.

## Problem Statement

Individuals and small teams often lose track of receipts scattered across emails, messaging apps, and camera rolls—leading to missing expense records, duplicate submissions, and time-consuming manual reconciliation. FINCOVE aims to provide one calm, verifiable ledger where every receipt is stored securely, deduplicated early, and prepared for structured extraction and reporting.

## Planned Architecture

```text
upload → validation → AI extraction → review → conversion → storage → analytics/reports
```

In Phase 1, the **upload → validation → storage** backbone and the **Dashboard / Receipts / Settings** shell are implemented. Subsequent phases will plug into the nullable extraction, conversion, policy, and split columns already defined in `supabase/migrations/001_init.sql`.

## Tech Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript (strict)
- **Styling:** Tailwind CSS v4 with CSS design tokens
- **Backend & Storage:** Supabase (`@supabase/supabase-js`, `@supabase/ssr`) — PostgreSQL with Row Level Security, Auth, and private Storage
- **Validation & Utilities:** Zod, date-fns, Recharts, Lucide React

## Setup & Environment Variables

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment variables**

   Copy `.env.example` to `.env.local` and fill in your Supabase project credentials:

   - `NEXT_PUBLIC_SUPABASE_URL` — Your Supabase project URL
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Your Supabase project anon/publishable key

3. **Run the database migration**

   Open the SQL Editor in your Supabase Dashboard and execute `supabase/migrations/001_init.sql`. This creates all tables, indexes, RLS policies, the `user_settings` signup trigger, and the private `receipts` Storage bucket with user-scoped folder policies.

4. **Start the development server**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

## AI Tools Used

- **Google Antigravity** — coding assistance
- **Claude** — planning and prompt design
