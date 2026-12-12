-- «Рейс»: обновление базы для новой версии (каждый визит хранится отдельной записью).
-- Если вы уже запускали schema.sql раньше, вставьте ЭТОТ файл целиком в Supabase → SQL Editor → Run.
-- Он безопасен для повторного запуска и ничего не стирает.

drop policy if exists docs_write on public.docs;
create policy docs_write on public.docs for all to authenticated
  using (public.my_role() = 'admin' or (public.my_role() = 'driver' and col in ('runs','visits')))
  with check (public.my_role() = 'admin' or (public.my_role() = 'driver' and col in ('runs','visits')));
