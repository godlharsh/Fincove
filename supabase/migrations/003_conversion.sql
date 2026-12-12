-- ============================================================================
-- FINCOVE — Phase 3 Historical Currency Conversion & Human Review Migration
-- ============================================================================
-- Safe to re-run without deleting existing application data.
-- Paste and run in the Supabase Dashboard SQL Editor after 002_extraction.sql.
-- ============================================================================

-- 1. Public FX rate cache table (select + insert only for authenticated users)
create table if not exists public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  base text not null,
  quote text not null,
  requested_date date not null,
  rate_date date not null,
  rate numeric not null check (rate > 0),
  source text not null default 'frankfurter',
  fetched_at timestamptz not null default now(),
  constraint uq_exchange_rates_pair_date unique (base, quote, requested_date)
);

create index if not exists idx_exchange_rates_lookup
  on public.exchange_rates(base, quote, requested_date);

alter table public.exchange_rates enable row level security;

drop policy if exists "exchange_rates_select_authenticated" on public.exchange_rates;
create policy "exchange_rates_select_authenticated"
  on public.exchange_rates
  for select
  to authenticated
  using (true);

drop policy if exists "exchange_rates_insert_authenticated" on public.exchange_rates;
create policy "exchange_rates_insert_authenticated"
  on public.exchange_rates
  for insert
  to authenticated
  with check (
    rate > 0
    and char_length(trim(base)) = 3
    and char_length(trim(quote)) = 3
  );

-- 2. Review & conversion columns on receipts
alter table public.receipts
  add column if not exists confirmed_at timestamptz,
  add column if not exists user_edited_fields jsonb not null default '[]'::jsonb,
  add column if not exists conversion_error text;

-- Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
