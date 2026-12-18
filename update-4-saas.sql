-- «Рейс»: продажа по подписке. Каждая компания видит только свои данные,
-- пробный период 14 дней, оплаченный срок, лимит экспедиторов по тарифу,
-- панель владельца платформы. Безопасно запускать повторно, данные не стирает:
-- все текущие пользователи и данные переходят в первую компанию (владельца) без срока.

create extension if not exists pgcrypto;

-- 1. Компании-клиенты.
create table if not exists public.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  code text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 6)),
  plan text not null default 'trial' check (plan in ('trial','month','year','own','free')),
  seats int not null default 3 check (seats >= 0),
  paid_until timestamptz not null default now() + interval '14 days',
  blocked boolean not null default false,
  phone text not null default '',
  note text not null default '',
  created_at timestamptz not null default now()
);

-- Настройки платформы (одна строка): как платить, контакт поддержки, цена.
create table if not exists public.platform (
  id int primary key default 1 check (id = 1),
  price int not null default 4900,
  trial_days int not null default 14,
  pay_text text not null default 'Переведите оплату на Kaspi Gold по номеру владельца и напишите в WhatsApp название компании — подписку продлят в течение часа.',
  wa text not null default '',
  updated_at timestamptz not null default now()
);
insert into public.platform (id) values (1) on conflict do nothing;

-- 2. Пользователь принадлежит компании; super — владелец платформы.
alter table public.profiles add column if not exists org uuid references public.orgs(id) on delete cascade;
alter table public.profiles add column if not exists super boolean not null default false;

do $$ declare o uuid; begin
  if exists (select 1 from public.profiles where org is null) then
    select id into o from public.orgs where plan = 'own' order by created_at limit 1;
    if o is null then
      insert into public.orgs (name, plan, seats, paid_until)
      values ('Моя компания', 'own', 1000, '2100-01-01') returning id into o;
    end if;
    update public.profiles set org = o where org is null;
    -- Владелец платформы — офис первой компании (если ещё не назначен).
    if not exists (select 1 from public.profiles where super) then
      update public.profiles set super = true
      where id = (select id from public.profiles where org = o and role = 'admin' order by created_at limit 1);
    end if;
  end if;
end $$;
create index if not exists profiles_org_idx on public.profiles (org);

create or replace function public.my_org() returns uuid
language sql stable security definer set search_path = public as $$
  select org from public.profiles where id = auth.uid()
$$;
create or replace function public.is_super() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select super from public.profiles where id = auth.uid()), false)
$$;
-- Подписка действует: не заблокирована и срок не вышел.
create or replace function public.org_active() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.orgs where id = public.my_org() and not blocked and paid_until > now())
$$;

-- 3. Данные компании: колонка org, ключ (org, path).
alter table public.docs add column if not exists org uuid references public.orgs(id) on delete cascade;
update public.docs set org = (select org from public.profiles where super order by created_at limit 1) where org is null;
update public.docs set org = (select id from public.orgs where plan = 'own' order by created_at limit 1) where org is null;
alter table public.docs alter column org set default public.my_org();
alter table public.docs alter column org set not null;
do $$ begin
  if exists (select 1 from information_schema.key_column_usage
             where table_schema = 'public' and table_name = 'docs' and constraint_name = 'docs_pkey' and column_name = 'org') is false then
    alter table public.docs drop constraint if exists docs_pkey;
    alter table public.docs add constraint docs_pkey primary key (org, path);
  end if;
end $$;
drop index if exists public.docs_col_idx;
create index if not exists docs_org_col_idx on public.docs (org, col);

create or replace function public.merge_doc(p text, c text, patch jsonb) returns void
language plpgsql security invoker set search_path = public as $$
begin
  insert into public.docs (org, path, col, data, updated_at) values (public.my_org(), p, c, patch, now())
  on conflict (org, path) do update set data = public.jsonb_deep_merge(public.docs.data, excluded.data), updated_at = now();
end $$;

-- 4. Доступ: только своя компания. Чтение остаётся и после окончания подписки
-- (можно посмотреть и выгрузить данные), запись — только при действующей подписке.
drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select to authenticated
  using (org = public.my_org() and (public.my_role() = 'admin'
         or (public.my_role() = 'driver' and col not in ('sup','sop','exp'))));
drop policy if exists docs_write on public.docs;
create policy docs_write on public.docs for all to authenticated
  using (org = public.my_org() and public.org_active() and (public.my_role() = 'admin'
         or (public.my_role() = 'driver' and col in ('runs','visits'))))
  with check (org = public.my_org() and public.org_active() and (public.my_role() = 'admin'
         or (public.my_role() = 'driver' and col in ('runs','visits'))));

drop policy if exists prof_read on public.profiles;
create policy prof_read on public.profiles for select to authenticated
  using (id = auth.uid() or (public.my_role() = 'admin' and org = public.my_org()));
drop policy if exists prof_admin on public.profiles;
create policy prof_admin on public.profiles for update to authenticated
  using (public.my_role() = 'admin' and org = public.my_org())
  with check (org = public.my_org());
-- Офис компании меняет только роль; компанию и super меняет лишь владелец платформы (через функции ниже).
revoke update on public.profiles from authenticated;
grant update (role) on public.profiles to authenticated;

alter table public.orgs enable row level security;
drop policy if exists org_read on public.orgs;
create policy org_read on public.orgs for select to authenticated using (id = public.my_org() or public.is_super());
drop policy if exists org_edit on public.orgs;
create policy org_edit on public.orgs for update to authenticated
  using (id = public.my_org() and public.my_role() = 'admin') with check (id = public.my_org());
revoke all on public.orgs from authenticated;
grant select on public.orgs to authenticated;
grant update (name, phone) on public.orgs to authenticated;
grant all on public.orgs to service_role;

alter table public.platform enable row level security;
drop policy if exists plat_read on public.platform;
create policy plat_read on public.platform for select to authenticated using (true);
drop policy if exists plat_edit on public.platform;
create policy plat_edit on public.platform for update to authenticated using (public.is_super()) with check (public.is_super());
revoke all on public.platform from authenticated;
grant select on public.platform to authenticated;
grant update (price, trial_days, pay_text, wa) on public.platform to authenticated;
grant all on public.platform to service_role;

-- 5. Лимит экспедиторов по тарифу.
create or replace function public.check_seats() returns trigger
language plpgsql security definer set search_path = public as $$
declare lim int; used int;
begin
  if new.role = 'driver' and coalesce(old.role, '') <> 'driver' then
    select seats into lim from public.orgs where id = new.org;
    select count(*) into used from public.profiles where org = new.org and role = 'driver' and id <> new.id;
    if used >= lim then
      raise exception 'Лимит экспедиторов по тарифу: %. Увеличьте тариф в разделе «Подписка».', lim using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists profiles_seats on public.profiles;
create trigger profiles_seats before update of role on public.profiles
  for each row execute function public.check_seats();

-- 6. Регистрация: с кодом компании — экспедитор ждёт разрешения офиса этой компании;
-- без кода — новая компания, пользователь её офис, пробный период.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare o uuid; c text; n text; d int;
begin
  c := upper(trim(coalesce(new.raw_user_meta_data->>'code', '')));
  n := trim(coalesce(new.raw_user_meta_data->>'company', ''));
  if c <> '' then
    select id into o from public.orgs where code = c;
    if o is null then raise exception 'Код компании не найден' using errcode = 'P0001'; end if;
    insert into public.profiles (id, email, role, org) values (new.id, new.email, 'pending', o);
  else
    select trial_days into d from public.platform where id = 1;
    insert into public.orgs (name, phone, paid_until)
    values (coalesce(nullif(n, ''), new.email), trim(coalesce(new.raw_user_meta_data->>'phone', '')),
            now() + make_interval(days => coalesce(d, 14)))
    returning id into o;
    insert into public.profiles (id, email, role, org) values (new.id, new.email, 'admin', o);
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 7. Панель владельца платформы.
create or replace function public.saas_orgs() returns table (
  id uuid, name text, code text, plan text, seats int, paid_until timestamptz, blocked boolean,
  phone text, note text, created_at timestamptz, admin_email text, drivers int, users int, last_at timestamptz, docs int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super() then raise exception 'Нет доступа' using errcode = '42501'; end if;
  return query
  select o.id, o.name, o.code, o.plan, o.seats, o.paid_until, o.blocked, o.phone, o.note, o.created_at,
    (select p.email from public.profiles p where p.org = o.id and p.role = 'admin' order by p.created_at limit 1),
    (select count(*)::int from public.profiles p where p.org = o.id and p.role = 'driver'),
    (select count(*)::int from public.profiles p where p.org = o.id),
    (select max(d.updated_at) from public.docs d where d.org = o.id),
    (select count(*)::int from public.docs d where d.org = o.id)
  from public.orgs o order by o.created_at desc;
end $$;

-- Продлить подписку (дни считаются от сегодня или от конца текущего срока), сменить тариф/места/пометку.
create or replace function public.saas_set(o uuid, add_days int default 0, new_plan text default null,
  new_seats int default null, new_blocked boolean default null, new_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super() then raise exception 'Нет доступа' using errcode = '42501'; end if;
  update public.orgs set
    paid_until = case when coalesce(add_days, 0) <> 0 then greatest(paid_until, now()) + make_interval(days => add_days) else paid_until end,
    plan = coalesce(new_plan, plan), seats = coalesce(new_seats, seats),
    blocked = coalesce(new_blocked, blocked), note = coalesce(new_note, note)
  where id = o;
end $$;

revoke all on function public.saas_orgs() from public, anon;
revoke all on function public.saas_set(uuid,int,text,int,boolean,text) from public, anon;
grant execute on function public.saas_orgs() to authenticated;
grant execute on function public.saas_set(uuid,int,text,int,boolean,text) to authenticated;
grant execute on function public.my_org(), public.is_super(), public.org_active() to authenticated;
