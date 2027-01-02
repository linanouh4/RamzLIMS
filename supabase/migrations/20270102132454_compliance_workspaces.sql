-- Independent compliance module. Apply only after review and backup.
begin;

create schema if not exists ramz_compliance_private;
revoke all on schema ramz_compliance_private from public;
grant usage on schema ramz_compliance_private to authenticated, anon;

create function ramz_compliance_private.can_access(target_branch bigint, for_write boolean)
returns boolean language sql stable security invoker set search_path = '' as $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.users u where u.auth_user_id = (select auth.uid())
      and (
        (u.id = 1 and pg_catalog.lower(pg_catalog.btrim(u.role)) = 'admin')
        or (
          (u.branch_id = target_branch or
           (u.id = 8 and u.branch_id = 1 and target_branch in (1, 4) and pg_catalog.lower(pg_catalog.btrim(u.role)) = 'quality_manager'))
          and (pg_catalog.lower(pg_catalog.btrim(u.role)) = 'quality_manager'
            or (not for_write and pg_catalog.lower(pg_catalog.btrim(u.role)) in ('technical_manager','branch_manager','lab_manager')))
        )
      )
  );
$$;
revoke all on function ramz_compliance_private.can_access(bigint,boolean) from public;
grant execute on function ramz_compliance_private.can_access(bigint,boolean) to authenticated, anon;

create function ramz_compliance_private.file_access(object_name text, for_write boolean)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case when object_name ~ '^[0-9]{1,18}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|doc|docx|xls|xlsx|png|jpg|jpeg)$'
    then ramz_compliance_private.can_access(pg_catalog.split_part(object_name,'/',1)::bigint,for_write)
    else false end;
$$;
revoke all on function ramz_compliance_private.file_access(text,boolean) from public;
grant execute on function ramz_compliance_private.file_access(text,boolean) to authenticated, anon;

create table public.ramz_compliance_workspaces (
  branch_id bigint primary key references public.branches(id) on delete restrict,
  state jsonb not null,
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.ramz_compliance_workspaces enable row level security;
revoke all on public.ramz_compliance_workspaces from anon, authenticated, public;
grant select, insert, update on public.ramz_compliance_workspaces to authenticated;
create policy compliance_select on public.ramz_compliance_workspaces for select to authenticated
  using (ramz_compliance_private.can_access(branch_id,false));
create policy compliance_insert on public.ramz_compliance_workspaces for insert to authenticated
  with check (ramz_compliance_private.can_access(branch_id,true));
create policy compliance_update on public.ramz_compliance_workspaces for update to authenticated
  using (ramz_compliance_private.can_access(branch_id,true))
  with check (ramz_compliance_private.can_access(branch_id,true));

create function ramz_compliance_private.validate_workspace()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  section_key text;
  item jsonb;
  old_case jsonb;
  position bigint;
  required_key text;
  case_count integer;
  evidence_ok boolean;
begin
  if pg_catalog.octet_length(new.state::text) > 1572864 then
    raise exception 'Compliance workspace exceeds 1.5 MiB; contact the administrator';
  end if;
  if pg_catalog.jsonb_typeof(new.state) is distinct from 'object'
    or pg_catalog.jsonb_typeof(new.state->'records') is distinct from 'object'
    or pg_catalog.jsonb_typeof(new.state->'custom') is distinct from 'object'
  then raise exception 'Invalid compliance workspace'; end if;
  foreach section_key in array array['cases','evidence','auditors','distribution','procedures','iso','saac','audit','documents','templates']
  loop
    if pg_catalog.jsonb_typeof(new.state->'records'->section_key) is distinct from 'array'
    then raise exception 'Invalid section: %', section_key; end if;
    for item in select value from pg_catalog.jsonb_array_elements(new.state->'records'->section_key)
    loop
      if pg_catalog.jsonb_typeof(item) is distinct from 'object'
        or nullif(pg_catalog.btrim(item->>'id'),'') is null
      then raise exception 'Invalid record: %', section_key; end if;
    end loop;
  end loop;
  case_count := pg_catalog.jsonb_array_length(new.state->'records'->'cases');
  if pg_catalog.jsonb_typeof(new.state->'nextSeq') is distinct from 'number'
    or new.state->>'nextSeq' is distinct from (case_count+1)::text
  then raise exception 'Invalid next case sequence'; end if;
  if (select count(distinct value->>'id') from pg_catalog.jsonb_array_elements(new.state->'records'->'cases')) <> case_count
  then raise exception 'Duplicate case identifiers'; end if;

  for item, position in select value, ordinality from pg_catalog.jsonb_array_elements(new.state->'records'->'cases') with ordinality
  loop
    if pg_catalog.jsonb_typeof(item->'seq') is distinct from 'number'
      or item->>'seq' is distinct from position::text
      or nullif(pg_catalog.btrim(item->>'title'),'') is null
    then raise exception 'Case order and sequential reference must be preserved'; end if;
    if item->>'status' = 'مغلقة' then
      foreach required_key in array array['correction','cause','action','owner','due','verification','verifier','closedAt']
      loop
        if nullif(pg_catalog.btrim(item->>required_key),'') is null
        then raise exception 'Closing a case requires %', required_key; end if;
      end loop;
      evidence_ok := nullif(pg_catalog.btrim(item->>'evidence'),'') is not null
        or case when pg_catalog.jsonb_typeof(item->'attachments') = 'array' then pg_catalog.jsonb_array_length(item->'attachments') > 0 else false end
        or exists (
          select 1 from pg_catalog.jsonb_array_elements(new.state->'records'->'evidence') e
          where e->>'caseRef'=position::text and e->>'status'='مقبول'
            and (nullif(pg_catalog.btrim(e->>'evidence'),'') is not null
              or case when pg_catalog.jsonb_typeof(e->'attachments')='array' then pg_catalog.jsonb_array_length(e->'attachments')>0 else false end)
        );
      if not evidence_ok then raise exception 'A closed case requires evidence'; end if;
    end if;
  end loop;
  if tg_op = 'INSERT' then
    if new.revision <> 1 then raise exception 'Invalid initial revision'; end if;
  else
    if old.branch_id <> new.branch_id or new.revision <> old.revision + 1
    then raise exception 'Workspace branch/revision conflict'; end if;
    if pg_catalog.jsonb_array_length(old.state->'records'->'cases') > case_count
    then raise exception 'Case records cannot be deleted; archive them instead'; end if;
    for old_case, position in select value, ordinality from pg_catalog.jsonb_array_elements(old.state->'records'->'cases') with ordinality
    loop
      if old_case->>'id' is distinct from new.state->'records'->'cases'->(position::integer-1)->>'id'
      then raise exception 'Case identifiers and order are immutable'; end if;
    end loop;
  end if;
  new.updated_at := pg_catalog.now();
  new.updated_by := (select auth.uid());
  return new;
end;
$$;
revoke all on function ramz_compliance_private.validate_workspace() from public;
create trigger validate_ramz_compliance_workspace before insert or update on public.ramz_compliance_workspaces
for each row execute function ramz_compliance_private.validate_workspace();

-- Private evidence storage. Restrictive policies protect this bucket even if
-- other existing permissive storage policies have wider scope.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('ramz-compliance-evidence','ramz-compliance-evidence',false,10485760,
 array['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','image/png','image/jpeg']);

create policy compliance_evidence_read_guard on storage.objects as restrictive for select to public
using (bucket_id <> 'ramz-compliance-evidence' or ramz_compliance_private.file_access(name,false));
create policy compliance_evidence_write_guard on storage.objects as restrictive for insert to public
with check (bucket_id <> 'ramz-compliance-evidence' or ramz_compliance_private.file_access(name,true));
create policy compliance_evidence_no_update on storage.objects as restrictive for update to public
using (bucket_id <> 'ramz-compliance-evidence') with check (bucket_id <> 'ramz-compliance-evidence');
create policy compliance_evidence_no_delete on storage.objects as restrictive for delete to public
using (bucket_id <> 'ramz-compliance-evidence');
create policy compliance_evidence_read on storage.objects for select to authenticated
using (bucket_id = 'ramz-compliance-evidence' and ramz_compliance_private.file_access(name,false));
create policy compliance_evidence_insert on storage.objects for insert to authenticated
with check (bucket_id = 'ramz-compliance-evidence' and ramz_compliance_private.file_access(name,true));

commit;
