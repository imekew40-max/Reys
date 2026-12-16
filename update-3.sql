-- «Рейс»: закуп, поставщики и расходы видит только офис.
-- Вставьте этот файл целиком в Supabase → SQL Editor → New query → Run.
-- Безопасно запускать повторно, ничего не стирает.

drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select to authenticated
  using (public.my_role() = 'admin'
         or (public.my_role() = 'driver' and col not in ('sup','sop','exp')));
