-- Run once in your Supabase project's SQL Editor.
-- Only the backend service-role/secret key can access these records.
create table if not exists public.vocal_store_data (
  namespace text not null check (namespace in ('sessions', 'credentials')),
  id text not null,
  value jsonb not null,
  primary key (namespace, id)
);

alter table public.vocal_store_data enable row level security;
revoke all on table public.vocal_store_data from public, anon, authenticated;
grant select, insert, update, delete on table public.vocal_store_data to service_role;
