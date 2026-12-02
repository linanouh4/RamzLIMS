begin;
create table public.employee_duties (
  employee_id bigint primary key references public.users(id) on delete cascade,
  duties text not null check (char_length(duties) <= 6000)
);
alter table public.employee_duties enable row level security;
revoke all on public.employee_duties from public, anon, authenticated;
grant select, insert, update on public.employee_duties to authenticated;

create function public.can_access_employee_duties(p_employee bigint, p_write boolean)
returns boolean language sql stable security definer set search_path = ''
as $$
  select count(*) = 1 and coalesce(bool_and(
    lower(trim(u.role)) = 'admin' or (not p_write and u.id = p_employee)
  ), false)
  from public.users u
  where u.auth_user_id = auth.uid();
$$;
revoke all on function public.can_access_employee_duties(bigint, boolean) from public, anon, authenticated;
grant execute on function public.can_access_employee_duties(bigint, boolean) to authenticated;

create policy employee_duties_read on public.employee_duties
  for select to authenticated using (public.can_access_employee_duties(employee_id, false));
create policy employee_duties_insert on public.employee_duties
  for insert to authenticated with check (public.can_access_employee_duties(employee_id, true));
create policy employee_duties_update on public.employee_duties
  for update to authenticated using (public.can_access_employee_duties(employee_id, true))
  with check (public.can_access_employee_duties(employee_id, true));
commit;
