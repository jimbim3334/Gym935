-- Sync-Speicher der Trainings-App. Einmal komplett im Supabase SQL Editor ausführen (mehrfach ist unschädlich).
--
-- Eine Tabelle für alles: jede lokale Zeile liegt als JSON in `data`. Neue Felder oder lokale Tabellen
-- brauchen so keine Migration. Ausgewertet wird immer lokal auf dem Gerät.

create sequence if not exists public.sync_rows_seq;

create table if not exists public.sync_rows (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tbl        text not null,
  id         text not null,
  data       jsonb not null,
  updated_at timestamptz not null,
  -- Steigt mit jeder Änderung; Geräte laden alles mit seq > zuletzt gesehen.
  seq        bigint not null,
  primary key (user_id, tbl, id)
);

create index if not exists sync_rows_user_seq on public.sync_rows (user_id, seq);

-- Zugriff: nur angemeldet, nur die eigenen Zeilen. Der öffentliche Key allein sieht nichts.
alter table public.sync_rows enable row level security;

drop policy if exists "own rows select" on public.sync_rows;
create policy "own rows select" on public.sync_rows for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "own rows insert" on public.sync_rows;
create policy "own rows insert" on public.sync_rows for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "own rows update" on public.sync_rows;
create policy "own rows update" on public.sync_rows for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.sync_rows from anon, authenticated;
grant select, insert, update on public.sync_rows to authenticated;
revoke all on sequence public.sync_rows_seq from anon, authenticated;
grant usage on sequence public.sync_rows_seq to authenticated;

-- Hochladen: [{ tbl, id, data }]. Eine Zeile wird nur ersetzt, wenn die neue Version jünger ist.
-- Der Lock pro Nutzer sorgt dafür, dass seq in der Reihenfolge der Commits steigt. Sonst könnte ein
-- Gerät eine Zeile verpassen, die parallel mit kleinerer seq, aber später gespeichert wurde.
create or replace function public.push_rows(rows jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 0));
  insert into public.sync_rows as s (user_id, tbl, id, data, updated_at, seq)
  select uid, r ->> 'tbl', r ->> 'id', r -> 'data', (r -> 'data' ->> 'updated_at')::timestamptz,
         pg_catalog.nextval('public.sync_rows_seq')
  from pg_catalog.jsonb_array_elements(rows) as r
  on conflict (user_id, tbl, id) do update
    set data = excluded.data, updated_at = excluded.updated_at, seq = excluded.seq
    where excluded.updated_at > s.updated_at;
end;
$$;

revoke all on function public.push_rows(jsonb) from public, anon;
grant execute on function public.push_rows(jsonb) to authenticated;
