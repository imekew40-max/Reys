-- «Рейс»: защита маршрутов и визитов от удаления и задним числом.
-- Вставьте этот файл целиком в Supabase → SQL Editor → New query → Run.
-- Безопасно запускать повторно, ничего не стирает.
--
-- Что меняется для экспедитора:
--   • удалять записи может только офис;
--   • маршрут и визиты можно добавлять и менять только за сегодня и 2 предыдущих дня
--     (запас на случай, если телефон был без связи);
--   • после того как офис закрыл рейс («Закрыть рейс»), экспедитор его больше не меняет.
-- Офис, как и раньше, может всё.
-- Дополнительно в каждой записи запоминается, кто и когда её последним изменил (updated_by, updated_at).

-- Сколько прошлых дней экспедитор ещё может исправлять. Поменяйте число, если нужно.
create or replace function public.driver_days_back() returns int
language sql immutable as $$ select 2 $$;

-- Можно ли экспедитору писать в эту запись. Дата и рейс берутся из адреса записи:
--   runs/ГГГГ-ММ-ДД_<экспедитор>          visits/ГГГГ-ММ-ДД_<экспедитор>_<клиент>
create or replace function public.driver_can_write(p text, c text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare d date; trip text;
begin
  if c not in ('runs','visits') then return false; end if;
  trip := substring(p from '^(?:runs|visits)/(\d{4}-\d{2}-\d{2}_[^_/]+)');
  if trip is null then return false; end if;
  begin
    d := left(trip, 10)::date;
  exception when others then return false;
  end;
  -- Время Казахстана (UTC+5).
  if d < (now() at time zone 'UTC' + interval '5 hours')::date - public.driver_days_back() then
    return false;
  end if;
  -- Рейс закрыт офисом.
  if exists (select 1 from public.docs where path = 'closes/' || trip) then return false; end if;
  return true;
end $$;

-- Правила записи: офис — всё; экспедитор — только добавить и изменить, без удаления.
drop policy if exists docs_write on public.docs;
drop policy if exists docs_admin_write on public.docs;
create policy docs_admin_write on public.docs for all to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

drop policy if exists docs_driver_insert on public.docs;
create policy docs_driver_insert on public.docs for insert to authenticated
  with check (public.my_role() = 'driver' and public.driver_can_write(path, col));

drop policy if exists docs_driver_update on public.docs;
create policy docs_driver_update on public.docs for update to authenticated
  using (public.my_role() = 'driver' and public.driver_can_write(path, col))
  with check (public.my_role() = 'driver' and public.driver_can_write(path, col));

-- Кто и когда последним изменил запись.
alter table public.docs add column if not exists updated_by uuid;

create or replace function public.docs_stamp() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists docs_stamp on public.docs;
create trigger docs_stamp before insert or update on public.docs
  for each row execute function public.docs_stamp();
