begin;
create or replace function public.sign_employee_competence(p_employee bigint, p_assessment jsonb, p_signature text)
returns public.employee_competence
language plpgsql security definer set search_path = ''
as $$
declare
  actor public.users%rowtype;
  saved public.employee_competence%rowtype;
  item text;
  earned numeric;
  maximum numeric;
  limits constant jsonb := '{"1":8,"2":8,"3":8,"4":8,"5":8,"6":5,"7":5,"8":5,"9":5,"10":5,"11":7.5,"13":7.5,"14":7,"15":7,"16":6}'::jsonb;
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
    if coalesce(p_assessment #>> array['rows',item,'grade'], '') !~ '^[0-9]+([.][0-9]{1,2})?$' then
      raise exception 'Missing or invalid numeric score for criterion %', item;
    end if;
    earned := (p_assessment #>> array['rows',item,'grade'])::numeric;
    maximum := (limits ->> item)::numeric;
    if earned > maximum or maximum > 100 then raise exception 'Invalid score for criterion %', item; end if;
    p_assessment := jsonb_set(p_assessment, array['rows',item,'maximum'], to_jsonb(maximum::text), true);
  end loop;
  insert into public.employee_competence(employee_id, assessment, manager_name, manager_signature)
    values(p_employee, p_assessment, coalesce(nullif(actor.full_name, ''),actor.username), p_signature)
    returning * into saved;
  return saved;
end;
$$;
commit;
