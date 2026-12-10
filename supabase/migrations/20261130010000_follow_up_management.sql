create unique index if not exists church_members_church_user_key
  on public.church_members (church_id, user_id);

create table public.follow_ups (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches (id) on delete cascade,
  person_name text not null check (length(trim(person_name)) between 1 and 200),
  phone text check (phone is null or length(phone) <= 50),
  email text check (email is null or length(email) <= 254),
  source text not null default 'manual' check (length(source) between 1 and 100),
  status text not null default 'new'
    check (status in ('new', 'contacted', 'in_progress', 'completed')),
  assigned_to uuid,
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint follow_ups_church_id_id_key unique (church_id, id),
  constraint follow_ups_assignee_same_church_fkey
    foreign key (church_id, assigned_to)
    references public.church_members (church_id, user_id)
    on delete set null (assigned_to)
);

create index follow_ups_church_status_idx
  on public.follow_ups (church_id, status, due_date);
create index follow_ups_assigned_status_idx
  on public.follow_ups (assigned_to, status, due_date);

create table public.follow_up_notes (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches (id) on delete cascade,
  follow_up_id uuid not null,
  author_id uuid not null default auth.uid()
    references auth.users (id) on delete cascade,
  note text not null check (length(trim(note)) between 1 and 4000),
  created_at timestamptz not null default now(),
  constraint follow_up_notes_parent_same_church_fkey
    foreign key (church_id, follow_up_id)
    references public.follow_ups (church_id, id)
    on delete cascade
);

create index follow_up_notes_follow_up_created_idx
  on public.follow_up_notes (follow_up_id, created_at);

create or replace function public.touch_follow_up_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public, auth, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.touch_follow_up_updated_at()
  from public, anon, authenticated;

create trigger follow_ups_touch_updated_at
  before update on public.follow_ups
  for each row execute function public.touch_follow_up_updated_at();

alter table public.follow_ups enable row level security;
alter table public.follow_up_notes enable row level security;

revoke all on public.follow_ups, public.follow_up_notes from anon, authenticated;
grant select on public.follow_ups, public.follow_up_notes to authenticated;
grant update (status, due_date) on public.follow_ups to authenticated;
grant insert (church_id, follow_up_id, note)
  on public.follow_up_notes to authenticated;

create policy "Church administrators can read all follow-ups"
  on public.follow_ups for select to authenticated
  using (
    church_id = public.current_church_id()
    and public.has_church_permission('followup.manage')
  );

create policy "Follow-up workers can read assigned follow-ups"
  on public.follow_ups for select to authenticated
  using (
    church_id = public.current_church_id()
    and public.has_church_permission('followup.work_own')
    and assigned_to = auth.uid()
  );

create policy "Church administrators can create follow-ups"
  on public.follow_ups for insert to authenticated
  with check (
    church_id = public.current_church_id()
    and public.has_church_permission('followup.manage')
  );

create policy "Church administrators can update follow-ups"
  on public.follow_ups for update to authenticated
  using (
    church_id = public.current_church_id()
    and public.has_church_permission('followup.manage')
  )
  with check (
    church_id = public.current_church_id()
    and public.has_church_permission('followup.manage')
  );

create policy "Follow-up workers can update assigned follow-ups"
  on public.follow_ups for update to authenticated
  using (
    church_id = public.current_church_id()
    and public.has_church_permission('followup.work_own')
    and assigned_to = auth.uid()
  )
  with check (
    church_id = public.current_church_id()
    and public.has_church_permission('followup.work_own')
    and assigned_to = auth.uid()
  );

create policy "Church administrators can read follow-up notes"
  on public.follow_up_notes for select to authenticated
  using (
    church_id = public.current_church_id()
    and public.has_church_permission('followup.manage')
  );

create policy "Assigned workers can read follow-up notes"
  on public.follow_up_notes for select to authenticated
  using (
    church_id = public.current_church_id()
    and public.has_church_permission('followup.work_own')
    and exists (
      select 1
      from public.follow_ups as follow_up
      where follow_up.id = follow_up_notes.follow_up_id
        and follow_up.church_id = follow_up_notes.church_id
        and follow_up.assigned_to = auth.uid()
    )
  );

create policy "Church administrators can add follow-up notes"
  on public.follow_up_notes for insert to authenticated
  with check (
    church_id = public.current_church_id()
    and author_id = auth.uid()
    and public.has_church_permission('followup.manage')
  );

create policy "Assigned workers can add follow-up notes"
  on public.follow_up_notes for insert to authenticated
  with check (
    church_id = public.current_church_id()
    and author_id = auth.uid()
    and public.has_church_permission('followup.work_own')
    and exists (
      select 1
      from public.follow_ups as follow_up
      where follow_up.id = follow_up_notes.follow_up_id
        and follow_up.church_id = follow_up_notes.church_id
        and follow_up.assigned_to = auth.uid()
    )
  );

create or replace function public.create_follow_up(
  p_person_name text,
  p_phone text default null,
  p_email text default null,
  p_source text default 'manual',
  p_assigned_to uuid default null,
  p_due_date date default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  current_church uuid := public.current_church_id();
  follow_up_id uuid;
begin
  if auth.uid() is null
    or current_church is null
    or not public.has_church_permission('followup.manage')
  then
    raise exception 'You do not have permission to create follow-ups.';
  end if;

  if length(trim(coalesce(p_person_name, ''))) not between 1 and 200
    or (p_phone is not null and length(trim(p_phone)) > 50)
    or (p_email is not null and length(trim(p_email)) > 254)
    or length(trim(coalesce(p_source, 'manual'))) not between 1 and 100
  then
    raise exception 'The follow-up details are invalid.';
  end if;

  if p_assigned_to is not null and not exists (
    select 1
    from public.church_members as member
    where member.user_id = p_assigned_to
      and member.church_id = current_church
      and member.role = 'follow_up'
  ) then
    raise exception 'Follow-ups can only be assigned to a follow-up worker in your church.';
  end if;

  insert into public.follow_ups (
    church_id,
    person_name,
    phone,
    email,
    source,
    assigned_to,
    due_date
  )
  values (
    current_church,
    trim(p_person_name),
    nullif(trim(p_phone), ''),
    nullif(trim(p_email), ''),
    trim(coalesce(p_source, 'manual')),
    p_assigned_to,
    p_due_date
  )
  returning id into follow_up_id;

  return follow_up_id;
end;
$$;

revoke all on function public.create_follow_up(text, text, text, text, uuid, date)
  from public, anon;
grant execute on function public.create_follow_up(text, text, text, text, uuid, date)
  to authenticated;

create or replace function public.assign_follow_up(
  p_follow_up_id uuid,
  p_assigned_to uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  current_church uuid := public.current_church_id();
begin
  if auth.uid() is null
    or current_church is null
    or not public.has_church_permission('followup.manage')
  then
    raise exception 'You do not have permission to assign follow-ups.';
  end if;

  if p_assigned_to is not null and not exists (
    select 1
    from public.church_members as member
    where member.user_id = p_assigned_to
      and member.church_id = current_church
      and member.role = 'follow_up'
  ) then
    raise exception 'Follow-ups can only be assigned to a follow-up worker in your church.';
  end if;

  update public.follow_ups
    set assigned_to = p_assigned_to,
        updated_at = now()
    where id = p_follow_up_id
      and church_id = current_church;

  if not found then
    raise exception 'The follow-up was not found in your church.';
  end if;
end;
$$;

revoke all on function public.assign_follow_up(uuid, uuid) from public, anon;
grant execute on function public.assign_follow_up(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
