begin;
alter table public.employee_competence
  add column id uuid not null default gen_random_uuid(),
  add column created_at timestamptz not null default now();
alter table public.employee_competence drop constraint employee_competence_pkey;
alter table public.employee_competence add primary key (id);
create index employee_competence_employee_history_idx
  on public.employee_competence (employee_id, created_at desc, id desc);
revoke update on public.employee_competence from authenticated;
drop policy employee_competence_update on public.employee_competence;
commit;
