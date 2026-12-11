-- ============================================================================
-- FINCOVE — Phase 1 Initial Schema, Hardened RLS, Ownership & Storage Setup
-- ============================================================================
-- Paste and run this entire script once in the Supabase Dashboard SQL Editor.
-- Safe to re-run without deleting existing application data (idempotent DDL,
-- constraints, policies, triggers, indexes, and bucket upsert).
--
-- MANUAL DASHBOARD STEPS AFTER RUNNING THIS SQL:
-- 1. Authentication -> Providers -> Email:
--    - Ensure Email provider is enabled.
--    - For quick hackathon/local testing, you may optionally disable
--      "Confirm email" under Authentication -> Providers -> Email so new users
--      are signed in immediately after signup. (If left enabled, users must
--      click the confirmation link in their email before logging in.)
-- 2. Storage -> Buckets:
--    - Verify the private "receipts" bucket was created below.
--    - File size limit (10 MB) and allowed MIME types (image/jpeg, image/png,
--      application/pdf) are configured on the bucket row below and enforced in
--      both client and server validation.
-- ============================================================================

-- Extensions
create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- Shared trigger function: keep updated_at current on row updates
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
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
  display_name text not null default '',
  default_currency text not null default 'INR',
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_settings enable row level security;

drop policy if exists "user_settings_select_own" on public.user_settings;
create policy "user_settings_select_own"
  on public.user_settings
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "user_settings_insert_own" on public.user_settings;
create policy "user_settings_insert_own"
  on public.user_settings
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_settings_update_own" on public.user_settings;
create policy "user_settings_update_own"
  on public.user_settings
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_settings_delete_own" on public.user_settings;
create policy "user_settings_delete_own"
  on public.user_settings
  for delete
  to authenticated
  using (auth.uid() = user_id);

drop trigger if exists trg_user_settings_updated_at on public.user_settings;
create trigger trg_user_settings_updated_at
  before update on public.user_settings
  for each row
  execute function public.set_updated_at();

-- Auto-create a user_settings row when a new auth user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_display_name text;
begin
  v_display_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'User'
  );

  insert into public.user_settings (user_id, display_name, default_currency)
  values (new.id, v_display_name, 'INR')
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- Backfill user_settings for any users who signed up before this migration ran
insert into public.user_settings (user_id, display_name, default_currency)
select
  u.id,
  coalesce(
    nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'User'
  ),
  'INR'
from auth.users u
on conflict (user_id) do nothing;

-- ----------------------------------------------------------------------------
-- 2. receipts
-- All AI extraction & currency conversion fields remain nullable so missing
-- values stay NULL and are never guessed.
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
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Composite unique key enables strict owner-scoped composite FKs from child tables
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'uq_receipts_id_user_id'
  ) then
    alter table public.receipts
      add constraint uq_receipts_id_user_id unique (id, user_id);
  end if;
end $$;

create index if not exists idx_receipts_user_id on public.receipts(user_id);
create index if not exists idx_receipts_receipt_date on public.receipts(receipt_date);
create index if not exists idx_receipts_category on public.receipts(category);
create index if not exists idx_receipts_file_hash on public.receipts(file_hash);
create index if not exists idx_receipts_user_created_at on public.receipts(user_id, created_at desc);

-- Enforce same-user ownership on duplicate_of and user-scoped file_path integrity
create or replace function public.validate_receipt_ownership()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if position('..' in coalesce(new.file_path, '')) > 0
     or new.file_path not like (new.user_id::text || '/%') then
    raise exception 'Invalid file_path for user %', new.user_id
      using errcode = '42501';
  end if;

  if new.duplicate_of is not null then
    if new.duplicate_of = new.id then
      raise exception 'A receipt cannot reference itself in duplicate_of'
        using errcode = '23514';
    end if;

    if not exists (
      select 1
      from public.receipts r
      where r.id = new.duplicate_of
        and r.user_id = new.user_id
    ) then
      raise exception 'duplicate_of must reference a receipt owned by the same user'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_receipts_validate_ownership on public.receipts;
create trigger trg_receipts_validate_ownership
  before insert or update on public.receipts
  for each row
  execute function public.validate_receipt_ownership();

alter table public.receipts enable row level security;

drop policy if exists "receipts_select_own" on public.receipts;
create policy "receipts_select_own"
  on public.receipts
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "receipts_insert_own" on public.receipts;
create policy "receipts_insert_own"
  on public.receipts
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and position('..' in file_path) = 0
    and file_path like (auth.uid()::text || '/%')
  );

drop policy if exists "receipts_update_own" on public.receipts;
create policy "receipts_update_own"
  on public.receipts
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and position('..' in file_path) = 0
    and file_path like (auth.uid()::text || '/%')
  );

drop policy if exists "receipts_delete_own" on public.receipts;
create policy "receipts_delete_own"
  on public.receipts
  for delete
  to authenticated
  using (auth.uid() = user_id);

drop trigger if exists trg_receipts_updated_at on public.receipts;
create trigger trg_receipts_updated_at
  before update on public.receipts
  for each row
  execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. receipt_line_items
-- Strictly scoped to receipts owned by the same authenticated user.
-- ----------------------------------------------------------------------------
create table if not exists public.receipt_line_items (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.receipts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  description text,
  quantity numeric(12, 4),
  unit_price numeric(14, 2),
  amount numeric(14, 2),
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'fk_receipt_line_items_receipt_owner'
  ) then
    alter table public.receipt_line_items
      add constraint fk_receipt_line_items_receipt_owner
      foreign key (receipt_id, user_id)
      references public.receipts(id, user_id)
      on delete cascade;
  end if;
end $$;

create index if not exists idx_receipt_line_items_user_id on public.receipt_line_items(user_id);
create index if not exists idx_receipt_line_items_receipt_id on public.receipt_line_items(receipt_id);

alter table public.receipt_line_items enable row level security;

drop policy if exists "receipt_line_items_select_own" on public.receipt_line_items;
create policy "receipt_line_items_select_own"
  on public.receipt_line_items
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = auth.uid()
    )
  );

drop policy if exists "receipt_line_items_insert_own" on public.receipt_line_items;
create policy "receipt_line_items_insert_own"
  on public.receipt_line_items
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = auth.uid()
    )
  );

drop policy if exists "receipt_line_items_update_own" on public.receipt_line_items;
create policy "receipt_line_items_update_own"
  on public.receipt_line_items
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = auth.uid()
    )
  );

drop policy if exists "receipt_line_items_delete_own" on public.receipt_line_items;
create policy "receipt_line_items_delete_own"
  on public.receipt_line_items
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 4. policies (schema only in Phase 1)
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
  on public.policies
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "policies_insert_own" on public.policies;
create policy "policies_insert_own"
  on public.policies
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "policies_update_own" on public.policies;
create policy "policies_update_own"
  on public.policies
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "policies_delete_own" on public.policies;
create policy "policies_delete_own"
  on public.policies
  for delete
  to authenticated
  using (auth.uid() = user_id);

drop trigger if exists trg_policies_updated_at on public.policies;
create trigger trg_policies_updated_at
  before update on public.policies
  for each row
  execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. members, split_groups, split_shares (schema only in Phase 1)
-- Strictly owner-scoped across all foreign key relationships.
-- ----------------------------------------------------------------------------
create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  email text,
  created_at timestamptz not null default now()
);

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

alter table public.members enable row level security;

drop policy if exists "members_select_own" on public.members;
create policy "members_select_own"
  on public.members
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "members_insert_own" on public.members;
create policy "members_insert_own"
  on public.members
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "members_update_own" on public.members;
create policy "members_update_own"
  on public.members
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "members_delete_own" on public.members;
create policy "members_delete_own"
  on public.members
  for delete
  to authenticated
  using (auth.uid() = user_id);

create table if not exists public.split_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  receipt_id uuid not null references public.receipts(id) on delete cascade,
  split_mode text not null default 'equal' check (split_mode in ('equal', 'custom')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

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
end $$;

create index if not exists idx_split_groups_user_id on public.split_groups(user_id);
create index if not exists idx_split_groups_receipt_id on public.split_groups(receipt_id);

alter table public.split_groups enable row level security;

drop policy if exists "split_groups_select_own" on public.split_groups;
create policy "split_groups_select_own"
  on public.split_groups
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = auth.uid()
    )
  );

drop policy if exists "split_groups_insert_own" on public.split_groups;
create policy "split_groups_insert_own"
  on public.split_groups
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = auth.uid()
    )
  );

drop policy if exists "split_groups_update_own" on public.split_groups;
create policy "split_groups_update_own"
  on public.split_groups
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = auth.uid()
    )
  );

drop policy if exists "split_groups_delete_own" on public.split_groups;
create policy "split_groups_delete_own"
  on public.split_groups
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = auth.uid()
    )
  );

drop trigger if exists trg_split_groups_updated_at on public.split_groups;
create trigger trg_split_groups_updated_at
  before update on public.split_groups
  for each row
  execute function public.set_updated_at();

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
  on public.split_shares
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.split_groups sg
      where sg.id = split_group_id
        and sg.user_id = auth.uid()
    )
    and exists (
      select 1
      from public.members m
      where m.id = member_id
        and m.user_id = auth.uid()
    )
  );

drop policy if exists "split_shares_insert_own" on public.split_shares;
create policy "split_shares_insert_own"
  on public.split_shares
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.split_groups sg
      where sg.id = split_group_id
        and sg.user_id = auth.uid()
    )
    and exists (
      select 1
      from public.members m
      where m.id = member_id
        and m.user_id = auth.uid()
    )
  );

drop policy if exists "split_shares_update_own" on public.split_shares;
create policy "split_shares_update_own"
  on public.split_shares
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.split_groups sg
      where sg.id = split_group_id
        and sg.user_id = auth.uid()
    )
    and exists (
      select 1
      from public.members m
      where m.id = member_id
        and m.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.split_groups sg
      where sg.id = split_group_id
        and sg.user_id = auth.uid()
    )
    and exists (
      select 1
      from public.members m
      where m.id = member_id
        and m.user_id = auth.uid()
    )
  );

drop policy if exists "split_shares_delete_own" on public.split_shares;
create policy "split_shares_delete_own"
  on public.split_shares
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.split_groups sg
      where sg.id = split_group_id
        and sg.user_id = auth.uid()
    )
    and exists (
      select 1
      from public.members m
      where m.id = member_id
        and m.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 6. Private Storage Bucket "receipts" & Folder-Scoped Policies ({user_id}/...)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'receipts',
  'receipts',
  false,
  10485760, -- 10 MB
  array['image/jpeg', 'image/png', 'application/pdf']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Restrict objects in the "receipts" bucket so each authenticated user can
-- only read, upload, update, or delete inside their own {user_id}/ prefix.
drop policy if exists "receipts_storage_select_own" on storage.objects;
create policy "receipts_storage_select_own"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'receipts'
    and auth.uid() is not null
    and position('..' in name) = 0
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "receipts_storage_insert_own" on storage.objects;
create policy "receipts_storage_insert_own"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'receipts'
    and auth.uid() is not null
    and position('..' in name) = 0
    and coalesce(storage.filename(name), '') <> ''
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "receipts_storage_update_own" on storage.objects;
create policy "receipts_storage_update_own"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'receipts'
    and auth.uid() is not null
    and position('..' in name) = 0
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'receipts'
    and auth.uid() is not null
    and position('..' in name) = 0
    and coalesce(storage.filename(name), '') <> ''
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "receipts_storage_delete_own" on storage.objects;
create policy "receipts_storage_delete_own"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'receipts'
    and auth.uid() is not null
    and position('..' in name) = 0
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Refresh PostgREST schema cache immediately
notify pgrst, 'reload schema';
