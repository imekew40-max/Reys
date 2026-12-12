-- «Рейс»: обновление базы для новой версии (каждый визит хранится отдельной записью).
-- Если вы уже запускали schema.sql раньше, вставьте ЭТОТ файл целиком в Supabase → SQL Editor → Run.
-- Он безопасен для повторного запуска и ничего не стирает.

drop policy if exists docs_write on public.docs;
create policy docs_write on public.docs for all to authenticated
  using (public.my_role() = 'admin' or (public.my_role() = 'driver' and col in ('runs','visits')))
  with check (public.my_role() = 'admin' or (public.my_role() = 'driver' and col in ('runs','visits')));

-- Права на таблицы (если вход даёт «Нет связи с базой»).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.docs to authenticated;
grant select, update on public.profiles to authenticated;
grant all on public.docs to service_role;
grant all on public.profiles to service_role;
