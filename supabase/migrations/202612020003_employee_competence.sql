begin;
create table public.employee_competence (
  employee_id bigint primary key references public.users(id) on delete cascade,
  assessment jsonb not null check (jsonb_typeof(assessment) = 'object' and octet_length(assessment::text) <= 30000)
);
alter table public.employee_competence enable row level security;
revoke all on public.employee_competence from public, anon, authenticated;
grant select, insert, update on public.employee_competence to authenticated;
create policy employee_competence_read on public.employee_competence
  for select to authenticated using (public.can_access_employee_duties(employee_id, false));
create policy employee_competence_insert on public.employee_competence
  for insert to authenticated with check (public.can_access_employee_duties(employee_id, true));
create policy employee_competence_update on public.employee_competence
  for update to authenticated using (public.can_access_employee_duties(employee_id, true))
  with check (public.can_access_employee_duties(employee_id, true));
commit;
