begin;

create function public.admin_delete_assigned_task(p_task_id bigint)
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
    raise exception 'حذف المهمة متاح للأدمن فقط.' using errcode = '42501';
  end if;

  perform 1 from public.tasks as task where task.id = p_task_id for update;
  if not found then
    return false;
  end if;

  delete from public.drilling_drafts as draft where draft.task_id = p_task_id;
  delete from public.tasks as task where task.id = p_task_id;
  if not found then
    raise exception 'تعذّر حذف المهمة.';
  end if;

  return true;
end;
$$;

revoke all on function public.admin_delete_assigned_task(bigint) from public, anon, authenticated;
grant execute on function public.admin_delete_assigned_task(bigint) to authenticated;

create function public.admin_update_assigned_task(
  p_task_id bigint, p_expected jsonb, p_changes jsonb
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  task public.tasks%rowtype;
  changes public.tasks%rowtype;
begin
  if not exists (
    select 1 from public.users as u
    where u.auth_user_id = (select auth.uid()) and lower(btrim(u.role)) = 'admin'
  ) then
    raise exception 'تعديل المهمة متاح للأدمن فقط.' using errcode = '42501';
  end if;

  select * into task from public.tasks where id = p_task_id for update;
  if not found then return false; end if;

  if p_expected is distinct from jsonb_build_object(
    'task_name', task.task_name, 'task_description', task.task_description,
    'priority', task.priority, 'technician_id', task.technician_id
  ) then
    raise exception 'تغيّرت المهمة. حدّثي الصفحة قبل الحفظ.';
  end if;

  changes := jsonb_populate_record(null::public.tasks, p_changes);
  if nullif(btrim(changes.task_name), '') is null or (
    changes.priority is distinct from task.priority
    and (changes.priority is null or changes.priority not in ('منخفضة', 'عادي', 'عالية'))
  ) then
    raise exception 'يلزم اسم المهمة وأولوية صالحة.';
  end if;

  if changes.technician_id is distinct from task.technician_id then
    if task.arrival_time is not null or task.started_at is not null or task.completed_at is not null
      or (task.status is not null and task.status <> 'بانتظار البدء') then
      raise exception 'يمكن تغيير الفني قبل بدء المهمة فقط.';
    end if;
    if not exists (
      select 1 from public.users where id = changes.technician_id and lower(btrim(role)) = 'technician'
    ) then
      raise exception 'اختاري فنيًا صالحًا لإسناد المهمة.';
    end if;
  end if;

  update public.tasks set
    task_name = btrim(changes.task_name), task_description = changes.task_description,
    priority = changes.priority, technician_id = changes.technician_id
  where id = p_task_id;
  return found;
end;
$$;

revoke all on function public.admin_update_assigned_task(bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.admin_update_assigned_task(bigint, jsonb, jsonb) to authenticated;

commit;
