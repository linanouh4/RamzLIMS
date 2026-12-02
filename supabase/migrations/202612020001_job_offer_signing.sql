begin;
create table public.job_offers (
  id uuid primary key default gen_random_uuid(),
  token text unique not null default replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''),
  language text not null check (language in ('ar','en')),
  terms jsonb not null check (jsonb_typeof(terms) = 'object' and octet_length(terms::text) <= 12000),
  company_name text not null,
  company_signature text not null,
  company_signed_at timestamptz not null default now(),
  candidate_signature text,
  candidate_signature_image text,
  candidate_signed_at timestamptz
);
alter table public.job_offers enable row level security;
revoke all on public.job_offers from public, anon, authenticated;

create function public.job_offer_admin()
returns public.users language plpgsql stable security definer set search_path = ''
as $$
declare actor public.users;
begin
  select u.* into strict actor from public.users u where u.auth_user_id = auth.uid();
  if lower(trim(actor.role)) is distinct from 'admin' then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return actor;
end;
$$;

create function public.issue_job_offer(p_language text, p_terms jsonb, p_signature text)
returns public.job_offers language plpgsql security definer set search_path = ''
as $$
declare actor public.users := public.job_offer_admin();
declare offer public.job_offers;
begin
  if coalesce(length(trim(p_terms->>'candidate')),0) = 0
    or coalesce(length(trim(p_terms->>'jobTitle')),0) = 0 then
    raise exception 'Candidate and job title are required';
  end if;
  if coalesce(trim(actor.signature),'') = '' or p_signature is null
    or octet_length(p_signature) > 2000000
    or p_signature !~ '^data:image/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$' then
    raise exception 'Add a company representative signature to the admin account first';
  end if;
  insert into public.job_offers(language, terms, company_name, company_signature)
  values(p_language, p_terms, coalesce(nullif(actor.full_name,''),actor.username), p_signature)
  returning * into offer;
  return offer;
end;
$$;

create function public.list_job_offers()
returns setof public.job_offers language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.job_offer_admin();
  return query select * from public.job_offers order by company_signed_at desc;
end;
$$;

create function public.read_job_offer(p_token text)
returns public.job_offers language sql stable security definer set search_path = ''
as $$
  select o from public.job_offers o where length(p_token) = 64 and o.token = p_token;
$$;

create function public.sign_job_offer(p_token text, p_name text, p_image text)
returns public.job_offers language plpgsql security definer set search_path = ''
as $$
declare offer public.job_offers;
begin
  if coalesce(length(trim(p_name)),0) not between 2 and 120 then
    raise exception 'Enter your full name';
  end if;
  if p_image is null or octet_length(p_image) > 250000 or p_image !~ '^data:image/png;base64,[a-zA-Z0-9+/=]+$' then
    raise exception 'A drawn signature is required';
  end if;
  update public.job_offers set candidate_signature = trim(p_name),
    candidate_signature_image = p_image, candidate_signed_at = now()
  where length(p_token) = 64 and token = p_token and candidate_signed_at is null
  returning * into offer;
  if not found then raise exception 'Offer unavailable or already signed'; end if;
  return offer;
end;
$$;
revoke all on function public.job_offer_admin(), public.issue_job_offer(text,jsonb,text), public.list_job_offers(),
  public.read_job_offer(text), public.sign_job_offer(text,text,text) from public, anon, authenticated;
grant execute on function public.issue_job_offer(text,jsonb,text), public.list_job_offers() to authenticated;
grant execute on function public.read_job_offer(text), public.sign_job_offer(text,text,text) to anon, authenticated;
commit;
