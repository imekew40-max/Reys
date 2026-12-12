-- «Рейс»: база данных. Вставьте целиком в Supabase → SQL Editor → Run.

create table if not exists public.docs (
  path text primary key,
  col text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists docs_col_idx on public.docs (col);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  role text not null default 'pending' check (role in ('pending','driver','admin','off')),
  created_at timestamptz not null default now()
);

-- Первый зарегистрированный — офис (admin), остальные ждут разрешения.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, role)
  values (new.id, new.email,
    case when exists (select 1 from public.profiles where role = 'admin') then 'pending' else 'admin' end);
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

alter table public.docs enable row level security;
alter table public.profiles enable row level security;

drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select to authenticated
  using (public.my_role() in ('admin','driver'));
drop policy if exists docs_write on public.docs;
create policy docs_write on public.docs for all to authenticated
  using (public.my_role() = 'admin' or (public.my_role() = 'driver' and col in ('runs','visits')))
  with check (public.my_role() = 'admin' or (public.my_role() = 'driver' and col in ('runs','visits')));

drop policy if exists prof_read on public.profiles;
create policy prof_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.my_role() = 'admin');
drop policy if exists prof_admin on public.profiles;
create policy prof_admin on public.profiles for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

-- Глубокое слияние JSON (для отметок визитов без потери соседних визитов).
create or replace function public.jsonb_deep_merge(a jsonb, b jsonb) returns jsonb
language sql immutable as $$
  select case
    when jsonb_typeof(a) = 'object' and jsonb_typeof(b) = 'object' then
      (select coalesce(jsonb_object_agg(k,
         case when a ? k and b ? k then public.jsonb_deep_merge(a->k, b->k)
              when b ? k then b->k else a->k end), '{}'::jsonb)
       from (select jsonb_object_keys(a) k union select jsonb_object_keys(b)) s)
    else b end
$$;

create or replace function public.merge_doc(p text, c text, patch jsonb) returns void
language plpgsql security invoker set search_path = public as $$
begin
  insert into public.docs (path, col, data, updated_at) values (p, c, patch, now())
  on conflict (path) do update set data = public.jsonb_deep_merge(public.docs.data, excluded.data), updated_at = now();
end $$;

-- Обновления в реальном времени.
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;
alter table public.docs replica identity full;

-- Права на таблицы для вошедших пользователей (в новых проектах Supabase они не выдаются сами;
-- без этого приложение пишет «Нет связи с базой»). Строки по-прежнему защищены политиками выше.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.docs to authenticated;
grant select, update on public.profiles to authenticated;
grant all on public.docs to service_role;
grant all on public.profiles to service_role;
