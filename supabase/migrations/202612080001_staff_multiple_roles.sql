begin;

create table public.staff_role_assignments (
  user_id bigint primary key references public.users(id) on delete cascade,
  roles text[] not null check (cardinality(roles) between 1 and 8)
);
alter table public.staff_role_assignments enable row level security;
revoke all on public.staff_role_assignments from public, anon, authenticated;

create function public.available_staff_roles(p_user_id bigint, p_active text, p_branch bigint)
returns text[]
language sql stable set search_path = ''
as $$
  select array_remove(coalesce(
    (select a.roles from public.staff_role_assignments a where a.user_id = p_user_id),
    (
      select case
        when o.secondary_role is not null
          and p_branch is not null and p_active in ('branch_manager', o.secondary_role)
        then array['branch_manager', o.secondary_role] ||
          case when o.jeddah_technical_manager and p_branch = 2
            then array['technical_manager'] else array[]::text[] end
        when o.jeddah_technical_manager and p_active = 'technical_manager'
        then case when p_branch = 2
          then array['branch_manager', o.secondary_role, 'technical_manager']
          else array['branch_manager', o.secondary_role] end
        else array[p_active]
      end
      from public.staff_role_options o where o.user_id = p_user_id
    ),
    array[p_active]
  ), null);
$$;

create or replace function public.my_staff_roles()
returns text[]
language sql stable security definer set search_path = ''
as $$
  select public.available_staff_roles(u.id, lower(btrim(u.role)), u.branch_id)
  from public.users u
  where u.auth_user_id = (select auth.uid());
$$;

create or replace function public.switch_staff_role(p_role text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  employee public.users%rowtype;
  active_role text;
  next_role text := lower(btrim(p_role));
begin
  select * into strict employee
  from public.users where auth_user_id = (select auth.uid()) for update;
  active_role := lower(btrim(employee.role));

  if not coalesce(
    next_role = any(public.available_staff_roles(employee.id, active_role, employee.branch_id)),
    false
  ) or (next_role is distinct from active_role and (
    active_role = 'admin' or next_role = 'admin' or
    (employee.branch_id is null and next_role in ('branch_manager', 'technical_manager', 'quality_manager'))
  )) then
    raise exception 'الدور المختار غير متاح لهذا الحساب.' using errcode = '42501';
  end if;

  update public.users set role = next_role
  where id = employee.id and lower(btrim(role)) is distinct from next_role;
end;
$$;

create function public.admin_staff_roles()
returns table (user_id bigint, available_roles text[])
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.users u
    where u.id = 1 and u.auth_user_id = (select auth.uid()) and lower(btrim(u.role)) = 'admin'
  ) then
    raise exception 'إدارة أدوار الموظفين متاحة للأدمن الرئيسي.' using errcode = '42501';
  end if;

  return query select u.id, public.available_staff_roles(u.id, lower(btrim(u.role)), u.branch_id)
    from public.users u;
end;
$$;

create function public.admin_save_staff_roles(
  p_user_id bigint, p_username text, p_full_name text, p_password text,
  p_signature text, p_branch_id bigint, p_active text, p_roles text[],
  p_expected_active text, p_expected_roles text[]
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  existing public.users%rowtype;
  current_roles text[];
  branch bigint := p_branch_id;
  saved_id bigint := p_user_id;
  known_roles constant text[] := array[
    'admin', 'lab_manager', 'technical_manager', 'branch_manager', 'quality_manager',
    'accountant', 'technician', 'reception', 'lab'
  ];
begin
  if not exists (
    select 1 from public.users u
    where u.id = 1 and u.auth_user_id = (select auth.uid()) and lower(btrim(u.role)) = 'admin'
  ) then
    raise exception 'إدارة أدوار الموظفين متاحة للأدمن الرئيسي.' using errcode = '42501';
  end if;

  if p_user_id is not null then
    select * into existing from public.users where id = p_user_id for update;
    if not found then raise exception 'الموظف غير موجود.'; end if;
    current_roles := public.available_staff_roles(existing.id, lower(btrim(existing.role)), existing.branch_id);
    if lower(btrim(existing.role)) is distinct from p_expected_active
      or current_roles is distinct from p_expected_roles then
      raise exception 'تغيّرت أدوار الموظف أو دوره النشط. حدّثي الصفحة قبل الحفظ.';
    end if;
    branch := coalesce(existing.branch_id, p_branch_id);
  end if;

  if nullif(btrim(p_username), '') is null or nullif(btrim(p_full_name), '') is null
    or (p_user_id is null and nullif(btrim(p_password), '') is null) then
    raise exception 'يرجى إدخال اسم المستخدم والاسم الكامل وكلمة مرور للحساب الجديد.';
  end if;

  if p_roles is null or cardinality(p_roles) not between 1 and 8
    or (select count(distinct r) from unnest(p_roles) as r) <> cardinality(p_roles)
    or (p_roles is distinct from current_roles and not (p_roles <@ known_roles))
    or not coalesce(p_active = any(p_roles), false) then
    raise exception 'اختاري أدوارًا صالحة ودورًا نشطًا من بينها.';
  end if;

  if (p_user_id = 1 and p_roles is distinct from array['admin']::text[])
    or ('admin' = any(p_roles) and cardinality(p_roles) <> 1) then
    raise exception 'دور الأدمن يُسند وحده، ولا يمكن تغييره للحساب الرئيسي.';
  end if;

  if branch is distinct from existing.branch_id and not exists (
    select 1 from public.branches b where b.id = branch
  ) then
    raise exception 'الفرع المختار غير موجود.';
  end if;

  if branch is null
    and p_roles && array['branch_manager','technical_manager','quality_manager']
    and (p_roles is distinct from current_roles or p_active is distinct from p_expected_active) then
    raise exception 'اختاري فرع الموظف قبل إسناد دور إداري أو فني مرتبط بفرع.';
  end if;

  if p_user_id is null then
    insert into public.users (username, full_name, password, role, signature, branch_id)
    values (btrim(p_username), btrim(p_full_name), btrim(p_password), p_active, p_signature, branch)
    returning id into saved_id;
  else
    update public.users set username = btrim(p_username), full_name = btrim(p_full_name),
      password = coalesce(nullif(btrim(p_password), ''), existing.password),
      role = p_active, signature = p_signature, branch_id = branch
    where id = p_user_id;
  end if;

  if p_roles is distinct from current_roles then
    insert into public.staff_role_assignments (user_id, roles) values (saved_id, p_roles)
    on conflict (user_id) do update set roles = excluded.roles;
  end if;
  return saved_id;
end;
$$;

revoke all on function public.available_staff_roles(bigint, text, bigint) from public, anon, authenticated;
revoke all on function public.my_staff_roles(), public.switch_staff_role(text),
  public.admin_staff_roles(), public.admin_save_staff_roles(bigint,text,text,text,text,bigint,text,text[],text,text[])
  from public, anon, authenticated;
grant execute on function public.my_staff_roles(), public.switch_staff_role(text),
  public.admin_staff_roles(), public.admin_save_staff_roles(bigint,text,text,text,text,bigint,text,text[],text,text[])
  to authenticated;

commit;
