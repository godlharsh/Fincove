-- ============================================================================
-- FINCOVE — 008 Database Hardening Migration (Performance & Security Advisors)
-- ============================================================================
-- Safe to re-run without deleting existing data or weakening any access rule.
-- Paste and run in the Supabase Dashboard SQL Editor after 007_schema_sync.sql.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Pin function search_path and restrict SECURITY DEFINER trigger execution
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.set_updated_at()') is not null then
    alter function public.set_updated_at() set search_path = '';
  end if;

  if to_regprocedure('public.validate_receipt_ownership()') is not null then
    alter function public.validate_receipt_ownership() set search_path = public;
  end if;

  if to_regprocedure('public.handle_new_user()') is not null then
    alter function public.handle_new_user() set search_path = public;
    revoke all on function public.handle_new_user() from public;
    revoke execute on function public.handle_new_user() from anon, authenticated;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Rewrite RLS policies to evaluate (select auth.uid()) once per statement
--    (eliminates Auth RLS Initialization Plan warnings with identical rules)
-- ----------------------------------------------------------------------------

-- 2a. public.user_settings (4 policies)
drop policy if exists "user_settings_select_own" on public.user_settings;
create policy "user_settings_select_own"
  on public.user_settings
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "user_settings_insert_own" on public.user_settings;
create policy "user_settings_insert_own"
  on public.user_settings
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "user_settings_update_own" on public.user_settings;
create policy "user_settings_update_own"
  on public.user_settings
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "user_settings_delete_own" on public.user_settings;
create policy "user_settings_delete_own"
  on public.user_settings
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 2b. public.receipts (4 policies)
drop policy if exists "receipts_select_own" on public.receipts;
create policy "receipts_select_own"
  on public.receipts
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "receipts_insert_own" on public.receipts;
create policy "receipts_insert_own"
  on public.receipts
  for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and position('..' in file_path) = 0
    and file_path like ((select auth.uid())::text || '/%')
  );

drop policy if exists "receipts_update_own" on public.receipts;
create policy "receipts_update_own"
  on public.receipts
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and position('..' in file_path) = 0
    and file_path like ((select auth.uid())::text || '/%')
  );

drop policy if exists "receipts_delete_own" on public.receipts;
create policy "receipts_delete_own"
  on public.receipts
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 2c. public.receipt_line_items (4 policies)
drop policy if exists "receipt_line_items_select_own" on public.receipt_line_items;
create policy "receipt_line_items_select_own"
  on public.receipt_line_items
  for select
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = (select auth.uid())
    )
  );

drop policy if exists "receipt_line_items_insert_own" on public.receipt_line_items;
create policy "receipt_line_items_insert_own"
  on public.receipt_line_items
  for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = (select auth.uid())
    )
  );

drop policy if exists "receipt_line_items_update_own" on public.receipt_line_items;
create policy "receipt_line_items_update_own"
  on public.receipt_line_items
  for update
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = (select auth.uid())
    )
  )
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = (select auth.uid())
    )
  );

drop policy if exists "receipt_line_items_delete_own" on public.receipt_line_items;
create policy "receipt_line_items_delete_own"
  on public.receipt_line_items
  for delete
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = (select auth.uid())
    )
  );

-- 2d. public.policies (4 policies)
drop policy if exists "policies_select_own" on public.policies;
create policy "policies_select_own"
  on public.policies
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "policies_insert_own" on public.policies;
create policy "policies_insert_own"
  on public.policies
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "policies_update_own" on public.policies;
create policy "policies_update_own"
  on public.policies
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "policies_delete_own" on public.policies;
create policy "policies_delete_own"
  on public.policies
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 2e. public.members (4 policies)
drop policy if exists "members_select_own" on public.members;
create policy "members_select_own"
  on public.members
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "members_insert_own" on public.members;
create policy "members_insert_own"
  on public.members
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "members_update_own" on public.members;
create policy "members_update_own"
  on public.members
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "members_delete_own" on public.members;
create policy "members_delete_own"
  on public.members
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 2f. public.split_groups (4 policies)
drop policy if exists "split_groups_select_own" on public.split_groups;
create policy "split_groups_select_own"
  on public.split_groups
  for select
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = (select auth.uid())
    )
  );

drop policy if exists "split_groups_insert_own" on public.split_groups;
create policy "split_groups_insert_own"
  on public.split_groups
  for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = (select auth.uid())
    )
    and (
      paid_by_member_id is null
      or exists (
        select 1
        from public.members m
        where m.id = paid_by_member_id
          and m.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "split_groups_update_own" on public.split_groups;
create policy "split_groups_update_own"
  on public.split_groups
  for update
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = (select auth.uid())
    )
  )
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = (select auth.uid())
    )
    and (
      paid_by_member_id is null
      or exists (
        select 1
        from public.members m
        where m.id = paid_by_member_id
          and m.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "split_groups_delete_own" on public.split_groups;
create policy "split_groups_delete_own"
  on public.split_groups
  for delete
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.receipts r
      where r.id = receipt_id
        and r.user_id = (select auth.uid())
    )
  );

-- 2g. public.split_shares (4 policies)
drop policy if exists "split_shares_select_own" on public.split_shares;
create policy "split_shares_select_own"
  on public.split_shares
  for select
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.split_groups sg
      where sg.id = split_group_id
        and sg.user_id = (select auth.uid())
    )
    and exists (
      select 1
      from public.members m
      where m.id = member_id
        and m.user_id = (select auth.uid())
    )
  );

drop policy if exists "split_shares_insert_own" on public.split_shares;
create policy "split_shares_insert_own"
  on public.split_shares
  for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.split_groups sg
      where sg.id = split_group_id
        and sg.user_id = (select auth.uid())
    )
    and exists (
      select 1
      from public.members m
      where m.id = member_id
        and m.user_id = (select auth.uid())
    )
  );

drop policy if exists "split_shares_update_own" on public.split_shares;
create policy "split_shares_update_own"
  on public.split_shares
  for update
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.split_groups sg
      where sg.id = split_group_id
        and sg.user_id = (select auth.uid())
    )
    and exists (
      select 1
      from public.members m
      where m.id = member_id
        and m.user_id = (select auth.uid())
    )
  )
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.split_groups sg
      where sg.id = split_group_id
        and sg.user_id = (select auth.uid())
    )
    and exists (
      select 1
      from public.members m
      where m.id = member_id
        and m.user_id = (select auth.uid())
    )
  );

drop policy if exists "split_shares_delete_own" on public.split_shares;
create policy "split_shares_delete_own"
  on public.split_shares
  for delete
  to authenticated
  using (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.split_groups sg
      where sg.id = split_group_id
        and sg.user_id = (select auth.uid())
    )
    and exists (
      select 1
      from public.members m
      where m.id = member_id
        and m.user_id = (select auth.uid())
    )
  );

-- 2h. storage.objects — receipts bucket (4 policies)
drop policy if exists "receipts_storage_select_own" on storage.objects;
create policy "receipts_storage_select_own"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'receipts'
    and (select auth.uid()) is not null
    and position('..' in name) = 0
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "receipts_storage_insert_own" on storage.objects;
create policy "receipts_storage_insert_own"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'receipts'
    and (select auth.uid()) is not null
    and position('..' in name) = 0
    and coalesce(storage.filename(name), '') <> ''
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "receipts_storage_update_own" on storage.objects;
create policy "receipts_storage_update_own"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'receipts'
    and (select auth.uid()) is not null
    and position('..' in name) = 0
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'receipts'
    and (select auth.uid()) is not null
    and position('..' in name) = 0
    and coalesce(storage.filename(name), '') <> ''
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "receipts_storage_delete_own" on storage.objects;
create policy "receipts_storage_delete_own"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'receipts'
    and (select auth.uid()) is not null
    and position('..' in name) = 0
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ----------------------------------------------------------------------------
-- 3. Add covering indexes for all unindexed single & composite foreign keys
-- ----------------------------------------------------------------------------
create index if not exists idx_receipts_duplicate_of
  on public.receipts(duplicate_of);

create index if not exists idx_receipt_line_items_receipt_id
  on public.receipt_line_items(receipt_id);

create index if not exists idx_receipt_line_items_receipt_owner
  on public.receipt_line_items(receipt_id, user_id);

create index if not exists idx_split_groups_receipt_id
  on public.split_groups(receipt_id);

create index if not exists idx_split_groups_paid_by_member_id
  on public.split_groups(paid_by_member_id);

create index if not exists idx_split_groups_receipt_owner
  on public.split_groups(receipt_id, user_id);

create index if not exists idx_split_groups_payer_owner
  on public.split_groups(paid_by_member_id, user_id);

create index if not exists idx_split_shares_split_group_id
  on public.split_shares(split_group_id);

create index if not exists idx_split_shares_member_id
  on public.split_shares(member_id);

create index if not exists idx_split_shares_group_owner
  on public.split_shares(split_group_id, user_id);

create index if not exists idx_split_shares_member_owner
  on public.split_shares(member_id, user_id);

-- Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
