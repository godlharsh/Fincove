-- ============================================================================
-- FINCOVE — Phase 2 AI Extraction, Validation & Duplicate Detection Migration
-- ============================================================================
-- Safe to re-run without deleting existing application data.
-- Paste and run in the Supabase Dashboard SQL Editor after 001_init.sql.
-- ============================================================================

alter table public.receipts
  add column if not exists extraction_error text,
  add column if not exists detected_language text,
  add column if not exists image_quality text,
  add column if not exists extracted_at timestamptz,
  add column if not exists raw_extraction jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chk_receipts_image_quality'
  ) then
    alter table public.receipts
      add constraint chk_receipts_image_quality
      check (image_quality is null or image_quality in ('good', 'poor', 'unreadable'));
  end if;
end $$;

-- Non-unique composite index for fast content-based duplicate lookup
create index if not exists idx_receipts_user_merchant_date_total
  on public.receipts(user_id, merchant, receipt_date, total_amount);

-- Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
