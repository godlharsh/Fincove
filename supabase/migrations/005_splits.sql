-- ============================================================================
-- FINCOVE Phase 5A: Expense Splitting Migration
-- Paste and run this script once in the Supabase Dashboard SQL Editor.
-- Safe to re-run without deleting existing application data.
-- ============================================================================

-- 1. Members enhancements: self flag & per-user case-insensitive unique name
alter table public.members
  add column if not exists is_self boolean not null default false;

create unique index if not exists uq_members_user_lower_name
  on public.members (user_id, lower(btrim(name)));

-- 2. Split groups enhancements: payer member, attention flag, original total snapshot
alter table public.split_groups
  add column if not exists paid_by_member_id uuid references public.members(id) on delete restrict,
  add column if not exists needs_attention boolean not null default false,
  add column if not exists original_total_snapshot numeric(14, 2);

do $$
begin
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

create unique index if not exists uq_split_groups_receipt_id
  on public.split_groups (receipt_id);

-- Harden split_groups insert/update RLS to ensure paid_by_member_id belongs to auth.uid()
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
    and (
      paid_by_member_id is null
      or exists (
        select 1
        from public.members m
        where m.id = paid_by_member_id
          and m.user_id = auth.uid()
      )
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
    and (
      paid_by_member_id is null
      or exists (
        select 1
        from public.members m
        where m.id = paid_by_member_id
          and m.user_id = auth.uid()
      )
    )
  );

NOTIFY pgrst, 'reload schema';
