begin;
alter table public.employee_competence
  add column manager_name text,
  add column manager_signature text;
revoke insert on public.employee_competence from public, anon, authenticated;
drop policy employee_competence_insert on public.employee_competence;

create function public.sign_employee_competence(p_employee bigint, p_assessment jsonb, p_signature text)
returns public.employee_competence
language plpgsql security definer set search_path = ''
as $$
declare
  actor public.users%rowtype;
  saved public.employee_competence%rowtype;
  item text;
  earned numeric;
  maximum numeric;
  total_maximum numeric := 0;
begin
  select u.* into strict actor from public.users u where u.auth_user_id = auth.uid();
  if lower(trim(actor.role)) is distinct from 'admin' then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if nullif(trim(actor.signature), '') is null or p_signature is null
    or octet_length(p_signature) > 2000000
    or p_signature !~ '^data:image/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$' then
    raise exception 'A valid manager signature is required';
  end if;
  if coalesce(p_assessment #>> '{details,date}', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'An assessment date is required';
  end if;
  perform (p_assessment #>> '{details,date}')::date;
  foreach item in array array['1','2','3','4','5','6','7','8','9','10','11','13','14','15','16'] loop
    if coalesce(p_assessment #>> array['rows',item,'grade'], '') !~ '^[0-9]+([.][0-9]{1,2})?$'
      or coalesce(p_assessment #>> array['rows',item,'maximum'], '') !~ '^[0-9]+([.][0-9]{1,2})?$' then
      raise exception 'Missing or invalid numeric score for criterion %', item;
    end if;
    earned := (p_assessment #>> array['rows',item,'grade'])::numeric;
    maximum := (p_assessment #>> array['rows',item,'maximum'])::numeric;
    if earned > maximum or maximum > 100 then raise exception 'Invalid score for criterion %', item; end if;
    total_maximum := total_maximum + maximum;
  end loop;
  if total_maximum <> 100 then raise exception 'Maximum scores must add up to 100'; end if;
  insert into public.employee_competence(employee_id, assessment, manager_name, manager_signature)
    values(p_employee, p_assessment, coalesce(nullif(actor.full_name, ''),actor.username), p_signature)
    returning * into saved;
  return saved;
end;
$$;
revoke all on function public.sign_employee_competence(bigint,jsonb,text) from public, anon, authenticated;
grant execute on function public.sign_employee_competence(bigint,jsonb,text) to authenticated;
commit;
