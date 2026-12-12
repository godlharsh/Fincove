-- ============================================================================
-- FINCOVE — 007 Schema Sync Migration (Comprehensive & Idempotent)
-- ============================================================================
-- Safe to re-run at any time without dropping tables or deleting existing data.
-- Ensures all tables, columns, constraints, indexes, triggers, and RLS
-- policies match the full FINCOVE application through Phase 5B.
-- ============================================================================

-- Ensure updated_at helper exists
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 1. user_settings
-- ----------------------------------------------------------------------------
create table if not exists public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'User',
  default_currency text not null default 'INR',
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_settings
  add column if not exists display_name text not null default 'User',
  add column if not exists default_currency text not null default 'INR',
  add column if not exists preferences jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

alter table public.user_settings enable row level security;

drop policy if exists "user_settings_select_own" on public.user_settings;
create policy "user_settings_select_own"
  on public.user_settings for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "user_settings_insert_own" on public.user_settings;
create policy "user_settings_insert_own"
  on public.user_settings for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_settings_update_own" on public.user_settings;
create policy "user_settings_update_own"
  on public.user_settings for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_settings_delete_own" on public.user_settings;
create policy "user_settings_delete_own"
  on public.user_settings for delete to authenticated
  using (auth.uid() = user_id);

drop trigger if exists trg_user_settings_updated_at on public.user_settings;
create trigger trg_user_settings_updated_at
  before update on public.user_settings
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. receipts (Phases 1-5B columns, including is_demo, extraction & conversion)
-- ----------------------------------------------------------------------------
create table if not exists public.receipts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  file_path text not null,
  file_name text not null,
  mime_type text not null,
  file_size bigint not null check (file_size > 0),
  file_hash text not null,
  status text not null default 'uploaded'
    check (status in ('uploaded', 'processing', 'needs_review', 'confirmed', 'failed')),
  merchant text,
  receipt_date date,
  total_amount numeric(14, 2),
  original_currency text,
  tax_amount numeric(14, 2),
  category text,
  field_confidence jsonb,
  validation_flags jsonb,
  duplicate_of uuid references public.receipts(id) on delete set null,
  converted_amount numeric(14, 2),
  target_currency text,
  exchange_rate numeric(18, 8),
  rate_date date,
  is_demo boolean not null default false,
  extraction_error text,
  detected_language text,
  image_quality text,
  extracted_at timestamptz,
  raw_extraction jsonb,
  confirmed_at timestamptz,
  user_edited_fields jsonb not null default '[]'::jsonb,
  conversion_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.receipts
  add column if not exists is_demo boolean not null default false,
  add column if not exists extraction_error text,
  add column if not exists detected_language text,
  add column if not exists image_quality text,
  add column if not exists extracted_at timestamptz,
  add column if not exists raw_extraction jsonb,
  add column if not exists confirmed_at timestamptz,
  add column if not exists user_edited_fields jsonb not null default '[]'::jsonb,
  add column if not exists conversion_error text,
  add column if not exists converted_amount numeric(14, 2),
  add column if not exists target_currency text,
  add column if not exists exchange_rate numeric(18, 8),
  add column if not exists rate_date date,
  add column if not exists duplicate_of uuid references public.receipts(id) on delete set null,
  add column if not exists field_confidence jsonb,
  add column if not exists validation_flags jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'uq_receipts_id_user_id'
  ) then
    alter table public.receipts
      add constraint uq_receipts_id_user_id unique (id, user_id);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'chk_receipts_image_quality'
  ) then
    alter table public.receipts
      add constraint chk_receipts_image_quality
      check (image_quality is null or image_quality in ('good', 'poor', 'unreadable'));
  end if;
end $$;

create index if not exists idx_receipts_user_id on public.receipts(user_id);
create index if not exists idx_receipts_receipt_date on public.receipts(receipt_date);
create index if not exists idx_receipts_category on public.receipts(category);
create index if not exists idx_receipts_file_hash on public.receipts(file_hash);
create index if not exists idx_receipts_user_demo on public.receipts(user_id, is_demo);
create index if not exists idx_receipts_user_merchant_date_total
  on public.receipts(user_id, merchant, receipt_date, total_amount);

alter table public.receipts enable row level security;

drop policy if exists "receipts_select_own" on public.receipts;
create policy "receipts_select_own"
  on public.receipts for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "receipts_insert_own" on public.receipts;
create policy "receipts_insert_own"
  on public.receipts for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "receipts_update_own" on public.receipts;
create policy "receipts_update_own"
  on public.receipts for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "receipts_delete_own" on public.receipts;
create policy "receipts_delete_own"
  on public.receipts for delete to authenticated
  using (auth.uid() = user_id);

drop trigger if exists trg_receipts_updated_at on public.receipts;
create trigger trg_receipts_updated_at
  before update on public.receipts
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. receipt_line_items
-- ----------------------------------------------------------------------------
create table if not exists public.receipt_line_items (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.receipts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  description text,
  quantity numeric(12, 3),
  unit_price numeric(14, 2),
  amount numeric(14, 2),
  created_at timestamptz not null default now()
);

create index if not exists idx_receipt_line_items_receipt_id on public.receipt_line_items(receipt_id);
create index if not exists idx_receipt_line_items_user_id on public.receipt_line_items(user_id);

alter table public.receipt_line_items enable row level security;

drop policy if exists "receipt_line_items_select_own" on public.receipt_line_items;
create policy "receipt_line_items_select_own"
  on public.receipt_line_items for select to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.receipts r
      where r.id = receipt_id and r.user_id = auth.uid()
    )
  );

drop policy if exists "receipt_line_items_insert_own" on public.receipt_line_items;
create policy "receipt_line_items_insert_own"
  on public.receipt_line_items for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.receipts r
      where r.id = receipt_id and r.user_id = auth.uid()
    )
  );

drop policy if exists "receipt_line_items_update_own" on public.receipt_line_items;
create policy "receipt_line_items_update_own"
  on public.receipt_line_items for update to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.receipts r
      where r.id = receipt_id and r.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.receipts r
      where r.id = receipt_id and r.user_id = auth.uid()
    )
  );

drop policy if exists "receipt_line_items_delete_own" on public.receipt_line_items;
create policy "receipt_line_items_delete_own"
  on public.receipt_line_items for delete to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.receipts r
      where r.id = receipt_id and r.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 4. exchange_rates (public cached rates: authenticated select + insert)
-- ----------------------------------------------------------------------------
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
  on public.exchange_rates for select to authenticated
  using (true);

drop policy if exists "exchange_rates_insert_authenticated" on public.exchange_rates;
create policy "exchange_rates_insert_authenticated"
  on public.exchange_rates for insert to authenticated
  with check (
    rate > 0
    and char_length(trim(base)) = 3
    and char_length(trim(quote)) = 3
  );

-- ----------------------------------------------------------------------------
-- 5. policies
-- ----------------------------------------------------------------------------
create table if not exists public.policies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  type text not null
    check (type in ('total_limit', 'meal_limit', 'restricted_category', 'category_limit')),
  category text,
  limit_amount numeric(14, 2),
  currency text not null default 'INR',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_policies_user_id on public.policies(user_id);

alter table public.policies enable row level security;

drop policy if exists "policies_select_own" on public.policies;
create policy "policies_select_own"
  on public.policies for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "policies_insert_own" on public.policies;
create policy "policies_insert_own"
  on public.policies for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "policies_update_own" on public.policies;
create policy "policies_update_own"
  on public.policies for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "policies_delete_own" on public.policies;
create policy "policies_delete_own"
  on public.policies for delete to authenticated
  using (auth.uid() = user_id);

drop trigger if exists trg_policies_updated_at on public.policies;
create trigger trg_policies_updated_at
  before update on public.policies
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. members
-- ----------------------------------------------------------------------------
create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  email text,
  is_self boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.members
  add column if not exists email text,
  add column if not exists is_self boolean not null default false,
  add column if not exists created_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'uq_members_id_user_id'
  ) then
    alter table public.members
      add constraint uq_members_id_user_id unique (id, user_id);
  end if;
end $$;

create index if not exists idx_members_user_id on public.members(user_id);
create unique index if not exists uq_members_user_lower_name
  on public.members(user_id, lower(btrim(name)));

alter table public.members enable row level security;

drop policy if exists "members_select_own" on public.members;
create policy "members_select_own"
  on public.members for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "members_insert_own" on public.members;
create policy "members_insert_own"
  on public.members for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "members_update_own" on public.members;
create policy "members_update_own"
  on public.members for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "members_delete_own" on public.members;
create policy "members_delete_own"
  on public.members for delete to authenticated
  using (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 7. split_groups
-- ----------------------------------------------------------------------------
create table if not exists public.split_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  receipt_id uuid not null references public.receipts(id) on delete cascade,
  paid_by_member_id uuid references public.members(id) on delete restrict,
  split_mode text not null default 'equal' check (split_mode in ('equal', 'custom')),
  needs_attention boolean not null default false,
  original_total_snapshot numeric(14, 2),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.split_groups
  add column if not exists paid_by_member_id uuid references public.members(id) on delete restrict,
  add column if not exists split_mode text not null default 'equal',
  add column if not exists needs_attention boolean not null default false,
  add column if not exists original_total_snapshot numeric(14, 2),
  add column if not exists notes text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'uq_split_groups_id_user_id'
  ) then
    alter table public.split_groups
      add constraint uq_split_groups_id_user_id unique (id, user_id);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'fk_split_groups_receipt_owner'
  ) then
    alter table public.split_groups
      add constraint fk_split_groups_receipt_owner
      foreign key (receipt_id, user_id)
      references public.receipts(id, user_id)
      on delete cascade;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'fk_split_groups_payer_owner'
  ) then
    alter table public.split_groups
      add constraint fk_split_groups_payer_owner
      foreign key (paid_by_member_id, user_id)
      references public.members(id, user_id)
      on delete restrict;
  end if;
end $$;

create index if not exists idx_split_groups_user_id on public.split_groups(user_id);
create index if not exists idx_split_groups_receipt_id on public.split_groups(receipt_id);
create unique index if not exists uq_split_groups_receipt_id on public.split_groups(receipt_id);

alter table public.split_groups enable row level security;

drop policy if exists "split_groups_select_own" on public.split_groups;
create policy "split_groups_select_own"
  on public.split_groups for select to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.receipts r
      where r.id = receipt_id and r.user_id = auth.uid()
    )
  );

drop policy if exists "split_groups_insert_own" on public.split_groups;
create policy "split_groups_insert_own"
  on public.split_groups for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.receipts r
      where r.id = receipt_id and r.user_id = auth.uid()
    )
    and (
      paid_by_member_id is null
      or exists (
        select 1 from public.members m
        where m.id = paid_by_member_id and m.user_id = auth.uid()
      )
    )
  );

drop policy if exists "split_groups_update_own" on public.split_groups;
create policy "split_groups_update_own"
  on public.split_groups for update to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.receipts r
      where r.id = receipt_id and r.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.receipts r
      where r.id = receipt_id and r.user_id = auth.uid()
    )
    and (
      paid_by_member_id is null
      or exists (
        select 1 from public.members m
        where m.id = paid_by_member_id and m.user_id = auth.uid()
      )
    )
  );

drop policy if exists "split_groups_delete_own" on public.split_groups;
create policy "split_groups_delete_own"
  on public.split_groups for delete to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.receipts r
      where r.id = receipt_id and r.user_id = auth.uid()
    )
  );

drop trigger if exists trg_split_groups_updated_at on public.split_groups;
create trigger trg_split_groups_updated_at
  before update on public.split_groups
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. split_shares
-- ----------------------------------------------------------------------------
create table if not exists public.split_shares (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  split_group_id uuid not null references public.split_groups(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  share_amount numeric(14, 2),
  share_percentage numeric(6, 3),
  is_settled boolean not null default false,
  created_at timestamptz not null default now(),
  unique (split_group_id, member_id)
);

alter table public.split_shares
  add column if not exists share_amount numeric(14, 2),
  add column if not exists share_percentage numeric(6, 3),
  add column if not exists is_settled boolean not null default false,
  add column if not exists created_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'fk_split_shares_group_owner'
  ) then
    alter table public.split_shares
      add constraint fk_split_shares_group_owner
      foreign key (split_group_id, user_id)
      references public.split_groups(id, user_id)
      on delete cascade;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'fk_split_shares_member_owner'
  ) then
    alter table public.split_shares
      add constraint fk_split_shares_member_owner
      foreign key (member_id, user_id)
      references public.members(id, user_id)
      on delete cascade;
  end if;
end $$;

create index if not exists idx_split_shares_user_id on public.split_shares(user_id);
create index if not exists idx_split_shares_split_group_id on public.split_shares(split_group_id);
create index if not exists idx_split_shares_member_id on public.split_shares(member_id);

alter table public.split_shares enable row level security;

drop policy if exists "split_shares_select_own" on public.split_shares;
create policy "split_shares_select_own"
  on public.split_shares for select to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.split_groups sg
      where sg.id = split_group_id and sg.user_id = auth.uid()
    )
    and exists (
      select 1 from public.members m
      where m.id = member_id and m.user_id = auth.uid()
    )
  );

drop policy if exists "split_shares_insert_own" on public.split_shares;
create policy "split_shares_insert_own"
  on public.split_shares for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.split_groups sg
      where sg.id = split_group_id and sg.user_id = auth.uid()
    )
    and exists (
      select 1 from public.members m
      where m.id = member_id and m.user_id = auth.uid()
    )
  );

drop policy if exists "split_shares_update_own" on public.split_shares;
create policy "split_shares_update_own"
  on public.split_shares for update to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.split_groups sg
      where sg.id = split_group_id and sg.user_id = auth.uid()
    )
    and exists (
      select 1 from public.members m
      where m.id = member_id and m.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.split_groups sg
      where sg.id = split_group_id and sg.user_id = auth.uid()
    )
    and exists (
      select 1 from public.members m
      where m.id = member_id and m.user_id = auth.uid()
    )
  );

drop policy if exists "split_shares_delete_own" on public.split_shares;
create policy "split_shares_delete_own"
  on public.split_shares for delete to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.split_groups sg
      where sg.id = split_group_id and sg.user_id = auth.uid()
    )
    and exists (
      select 1 from public.members m
      where m.id = member_id and m.user_id = auth.uid()
    )
  );

-- Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
