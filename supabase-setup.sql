-- Run in a NEW Supabase project's SQL Editor once.
-- Each pre-created admin account owns exactly one central warehouse.
-- All devices must use the SAME account to view the SAME data.
create table if not exists public.forge_inventory (
  owner uuid primary key references auth.users(id) on delete restrict,
  revision bigint not null check (revision >= 1),
  payload jsonb not null check (coalesce((
    jsonb_typeof(payload) = 'object'
    and jsonb_typeof(payload->'inventory') = 'object'
    and jsonb_typeof(payload->'inventory'->'items') = 'array'
    and jsonb_typeof(payload->'inventory'->'transactions') = 'array'
    and jsonb_typeof(payload->'requests') = 'array'
  ), false)),
  last_write_id uuid not null,
  updated_at timestamptz not null default now()
);
alter table public.forge_inventory enable row level security;
revoke all on public.forge_inventory from anon, authenticated;
grant select, insert, update on public.forge_inventory to authenticated;
create policy "Owner can read warehouse" on public.forge_inventory
  for select to authenticated using ((select auth.uid()) = owner);
create policy "Owner can initialize warehouse" on public.forge_inventory
  for insert to authenticated with check ((select auth.uid()) = owner);
create policy "Owner can update warehouse" on public.forge_inventory
  for update to authenticated using ((select auth.uid()) = owner)
  with check ((select auth.uid()) = owner);

-- A guarded write uses revision = current revision in its WHERE clause.
-- This trigger also prevents a client from decrementing or skipping revisions.
create or replace function public.forge_revision_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.owner <> old.owner or new.revision <> old.revision + 1 then
    raise exception 'Invalid warehouse revision';
  end if;
  return new;
end;
$$;
create trigger forge_revision_guard before update on public.forge_inventory
for each row execute function public.forge_revision_guard();
