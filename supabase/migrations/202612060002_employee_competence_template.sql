begin;

create table public.employee_competence_template (
  id boolean primary key default true check (id),
  revision integer not null default 1 check (revision > 0),
  criteria jsonb not null
);
alter table public.employee_competence_template enable row level security;
revoke all on public.employee_competence_template from public, anon, authenticated;
grant select on public.employee_competence_template to authenticated;
create policy employee_competence_template_admin_read on public.employee_competence_template
  for select to authenticated using (exists (
    select 1 from public.users u
    where u.auth_user_id = (select auth.uid()) and lower(trim(u.role)) = 'admin'
  ));

insert into public.employee_competence_template (criteria) values ($criteria$
[
  {
    "id": "1",
    "group": "الأداء الوظيفي",
    "label": "الإنجاز (إنجاز العمل في الوقت المحدد / عدم التأخير)",
    "maximum": "6"
  },
  {
    "id": "2",
    "group": "الأداء الوظيفي",
    "label": "فهم طبيعة العمل (الإلمام بالمسؤوليات)",
    "maximum": "6"
  },
  {
    "id": "3",
    "group": "الأداء الوظيفي",
    "label": "معرفة الأنظمة والتعليمات والإجراءات (فيما يخص عمله)",
    "maximum": "6"
  },
  {
    "id": "4",
    "group": "الأداء الوظيفي",
    "label": "إعداد التقارير المتعلقة بعمله / رفع تقارير نتائج الاختبار",
    "maximum": "6"
  },
  {
    "id": "5",
    "group": "الأداء الوظيفي",
    "label": "أداء العمل (الإتقان / الشمولية / الدقة)",
    "maximum": "6"
  },
  {
    "id": "6",
    "group": "الأداء الوظيفي",
    "label": "كفاءة الفرد في إنجاز المهام المخولة له",
    "maximum": "6"
  },
  {
    "id": "7",
    "group": "المهارات",
    "label": "استخدام أجهزة المختبر / التعامل مع المعدات",
    "maximum": "6"
  },
  {
    "id": "8",
    "group": "المهارات",
    "label": "تفسير / فهم نتائج الاختبار",
    "maximum": "6"
  },
  {
    "id": "9",
    "group": "المهارات",
    "label": "تحمل المسؤولية",
    "maximum": "6"
  },
  {
    "id": "10",
    "group": "المهارات",
    "label": "التنظيم والترتيب",
    "maximum": "6"
  },
  {
    "id": "11",
    "group": "المهارات",
    "label": "تفسير المعايير المرجعية / الإلمام بها",
    "maximum": "6"
  },
  {
    "id": "12",
    "group": "المهارات",
    "label": "كفاءة التسليمات",
    "maximum": "6"
  },
  {
    "id": "13",
    "group": "العلاقات",
    "label": "حسن التعامل مع الرؤساء وزملائه الموظفين",
    "maximum": "5"
  },
  {
    "id": "14",
    "group": "العلاقات",
    "label": "المساهمة في تحقيق أهداف الشركة",
    "maximum": "5"
  },
  {
    "id": "15",
    "group": "الانضباط",
    "label": "الانضباط بالحضور اليومي وعدم الغياب إلا بعذر",
    "maximum": "6"
  },
  {
    "id": "16",
    "group": "الانضباط",
    "label": "الامتثال لسياسات الشركة",
    "maximum": "6"
  },
  {
    "id": "17",
    "group": "الانضباط",
    "label": "تقبّل تعليمات وتوجيهات الإدارة",
    "maximum": "6"
  }
]
$criteria$::jsonb);

create function public.update_employee_competence_template(p_revision integer, p_criteria jsonb)
returns public.employee_competence_template
language plpgsql security definer set search_path = ''
as $$
declare
  saved public.employee_competence_template%rowtype;
  criterion jsonb;
  normalized jsonb := '[]'::jsonb;
  item_id text;
  item_group text;
  item_label text;
  item_maximum text;
  ids text[] := array[]::text[];
begin
  if not exists (
    select 1 from public.users u where u.auth_user_id = auth.uid() and lower(trim(u.role)) = 'admin'
  ) then
    raise exception 'تعديل نموذج التقييم متاح للإدارة فقط.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_criteria) is distinct from 'array' then
    raise exception 'يرجى إدخال بنود التقييم.';
  end if;
  if jsonb_array_length(p_criteria) not between 1 and 40 or octet_length(p_criteria::text) > 30000 then
    raise exception 'يمكن حفظ 1 إلى 40 بندًا في النموذج.';
  end if;

  for criterion in select value from jsonb_array_elements(p_criteria) loop
    item_id := trim(coalesce(criterion ->> 'id', ''));
    item_group := trim(coalesce(criterion ->> 'group', ''));
    item_label := trim(coalesce(criterion ->> 'label', ''));
    item_maximum := trim(coalesce(criterion ->> 'maximum', ''));
    if item_id !~ '^[1-9][0-9]{0,3}$' or item_id = any (ids)
      or char_length(item_group) not between 1 and 80
      or char_length(item_label) not between 1 and 200
      or item_maximum !~ '^[0-9]{1,4}([.][0-9]{1,2})?$' then
      raise exception 'يرجى إدخال رقم فريد ومحور وبند ودرجة قصوى صحيحة لكل صف.';
    end if;
    if item_maximum::numeric <= 0 then
      raise exception 'الدرجة القصوى لكل بند يجب أن تكون أكبر من صفر.';
    end if;
    ids := array_append(ids, item_id);
    normalized := normalized || jsonb_build_array(jsonb_build_object(
      'id', item_id, 'group', item_group, 'label', item_label, 'maximum', item_maximum
    ));
  end loop;

  update public.employee_competence_template
  set criteria = normalized, revision = revision + 1
  where id and revision = p_revision
  returning * into saved;
  if not found then
    raise exception 'تغيّرت إعدادات النموذج. يرجى تحديث الصفحة قبل الحفظ.';
  end if;
  return saved;
end;
$$;

revoke all on function public.update_employee_competence_template(integer,jsonb) from public, anon, authenticated;
grant execute on function public.update_employee_competence_template(integer,jsonb) to authenticated;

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
  template public.employee_competence_template%rowtype;
  criterion jsonb;
  validated_rows jsonb := '{}'::jsonb;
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
  select * into strict template from public.employee_competence_template where id for share;
  if (p_assessment ->> 'template_revision') is distinct from template.revision::text then
    raise exception 'تغيّرت إعدادات التقييم. يرجى تحديث الصفحة قبل اعتماده.';
  end if;
  for criterion in select value from jsonb_array_elements(template.criteria) loop
    item := criterion ->> 'id';
    if coalesce(p_assessment #>> array['rows',item,'grade'], '') !~ '^[0-9]{1,4}([.][0-9]{1,2})?$' then
      raise exception 'Missing or invalid numeric score for criterion %', item;
    end if;
    earned := (p_assessment #>> array['rows',item,'grade'])::numeric;
    maximum := (criterion ->> 'maximum')::numeric;
    if earned > maximum then raise exception 'الدرجة المستحقة تتجاوز الحد الأقصى للبند %.', item; end if;
    validated_rows := validated_rows || jsonb_build_object(item, jsonb_build_object(
      'grade', earned::text,
      'maximum', maximum::text,
      'evaluation', left(p_assessment #>> array['rows',item,'evaluation'], 100),
      'notes', left(p_assessment #>> array['rows',item,'notes'], 320)
    ));
  end loop;
  p_assessment := jsonb_build_object(
    'details', p_assessment -> 'details',
    'rows', validated_rows,
    'criteria', template.criteria,
    'template_revision', template.revision
  );
  insert into public.employee_competence(employee_id, assessment, manager_name, manager_signature)
    values(p_employee, p_assessment, coalesce(nullif(actor.full_name, ''),actor.username), p_signature)
    returning * into saved;
  return saved;
end;
$$;
commit;
