begin;

create function public.admin_delete_employee_competence(
  p_assessment_id uuid,
  p_employee_id bigint
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.users as u
    where u.auth_user_id = (select auth.uid())
      and lower(btrim(u.role)) = 'admin'
  ) then
    raise exception 'حذف تقييم الموظف متاح للأدمن فقط.' using errcode = '42501';
  end if;

  delete from public.employee_competence as assessment
  where assessment.id = p_assessment_id
    and assessment.employee_id = p_employee_id;

  return found;
end;
$$;

revoke all on function public.admin_delete_employee_competence(uuid, bigint)
  from public, anon, authenticated;
grant execute on function public.admin_delete_employee_competence(uuid, bigint)
  to authenticated;

commit;
