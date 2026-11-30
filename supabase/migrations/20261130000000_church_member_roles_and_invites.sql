alter table public.church_members
  drop constraint if exists church_members_role_check;

alter table public.church_members
  add constraint church_members_role_check
  check (role in ('super_admin', 'admin', 'finance', 'follow_up'));

create or replace function public.current_church_id()
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
  select member.church_id
  from public.church_members as member
  where member.user_id = auth.uid()
  limit 1
$$;

revoke all on function public.current_church_id() from public, anon;
grant execute on function public.current_church_id() to authenticated;

create or replace function public.has_church_permission(p_permission text)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  member_role text;
begin
  if auth.uid() is null or p_permission is null then
    return false;
  end if;

  select member.role
    into member_role
    from public.church_members as member
    where member.user_id = auth.uid();

  if member_role is null then
    return false;
  end if;

  if member_role = 'super_admin' then
    return true;
  elsif member_role = 'admin' then
    return p_permission not in (
      'giving.view_individual',
      'giving.record',
      'church.delete',
      'managing_super_admins',
      'managing super_admins',
      'managing.super_admins',
      'members.manage_super_admins',
      'super_admins.manage'
    );
  elsif member_role = 'finance' then
    return p_permission = 'people.view'
      or p_permission like 'giving.%';
  elsif member_role = 'follow_up' then
    return p_permission = 'followup.work_own';
  end if;

  return false;
end;
$$;

revoke all on function public.has_church_permission(text) from public, anon;
grant execute on function public.has_church_permission(text) to authenticated;

drop policy if exists "Users can read their own church membership" on public.church_members;
drop policy if exists "Church members can read their church memberships" on public.church_members;
create policy "Church members can read their church memberships"
  on public.church_members for select to authenticated
  using (church_id = public.current_church_id());

create table public.church_invites (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches (id) on delete cascade,
  email text not null check (length(email) between 3 and 254),
  role text not null check (role in ('super_admin', 'admin', 'finance', 'follow_up')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz
);

create unique index church_invites_one_pending_per_email
  on public.church_invites (church_id, lower(email))
  where accepted_at is null and revoked_at is null;

alter table public.church_invites enable row level security;
revoke all on public.church_invites from anon, authenticated;
grant select (
  id,
  church_id,
  email,
  role,
  invited_by,
  created_at,
  expires_at,
  accepted_at,
  revoked_at
) on public.church_invites to authenticated;

drop policy if exists "Church managers can read invites" on public.church_invites;
create policy "Church managers can read invites"
  on public.church_invites for select to authenticated
  using (
    church_id = public.current_church_id()
    and public.has_church_permission('members.manage')
  );

create or replace function public.create_church_invite(
  p_email text,
  p_role text,
  p_token_hash text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  current_user_id uuid := auth.uid();
  current_church uuid;
  invite_id uuid;
  normalized_email text := lower(trim(coalesce(p_email, '')));
begin
  if current_user_id is null then
    raise exception 'Sign in before creating a church invite.';
  end if;

  current_church := public.current_church_id();
  if current_church is null then
    raise exception 'You do not have permission to manage church members.';
  end if;

  perform 1
    from public.churches
    where id = current_church
    for update;

  if not public.has_church_permission('members.manage') then
    raise exception 'You do not have permission to manage church members.';
  end if;

  if normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or p_role is null
    or p_role not in ('super_admin', 'admin', 'finance', 'follow_up')
    or p_token_hash is null
    or p_token_hash !~ '^[0-9a-f]{64}$'
  then
    raise exception 'The invite details are invalid.';
  end if;

  if p_role = 'super_admin'
    and not public.has_church_permission('managing_super_admins')
  then
    raise exception 'Only a Super Admin can invite another Super Admin.';
  end if;

  if exists (
    select 1
    from auth.users as auth_user
    join public.church_members as member on member.user_id = auth_user.id
    where lower(auth_user.email) = normalized_email
  ) then
    raise exception 'This user is already a member of a church.';
  end if;

  update public.church_invites
    set revoked_at = now()
    where church_id = current_church
      and lower(email) = normalized_email
      and accepted_at is null
      and revoked_at is null;

  insert into public.church_invites (
    church_id,
    email,
    role,
    token_hash,
    invited_by,
    expires_at
  )
  values (
    current_church,
    normalized_email,
    p_role,
    p_token_hash,
    current_user_id,
    now() + interval '7 days'
  )
  returning id into invite_id;

  return invite_id;
end;
$$;

revoke all on function public.create_church_invite(text, text, text) from public, anon;
grant execute on function public.create_church_invite(text, text, text) to authenticated;

create or replace function public.accept_church_invite(
  p_token_hash text,
  p_username text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  current_user_id uuid := auth.uid();
  current_user_email text;
  current_church uuid;
  invite public.church_invites%rowtype;
  new_username text;
begin
  if current_user_id is null then
    raise exception 'Sign in before accepting a church invite.';
  end if;

  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'The invite token is invalid.';
  end if;

  select church_id
    into current_church
    from public.church_invites
    where token_hash = p_token_hash;

  if current_church is null then
    raise exception 'The invite is invalid or has expired.';
  end if;

  perform 1
    from public.churches
    where id = current_church
    for update;

  select *
    into invite
    from public.church_invites
    where token_hash = p_token_hash
    for update;

  if not found
    or invite.accepted_at is not null
    or invite.revoked_at is not null
    or invite.expires_at <= now()
  then
    raise exception 'The invite is invalid or has expired.';
  end if;

  select lower(auth_user.email)
    into current_user_email
    from auth.users as auth_user
    where auth_user.id = current_user_id
      and auth_user.email_confirmed_at is not null;

  if current_user_email is null or current_user_email <> invite.email then
    raise exception 'Sign in with the confirmed email address that received this invite.';
  end if;

  if exists (
    select 1
    from public.church_members
    where user_id = current_user_id
  ) then
    raise exception 'This user is already a member of a church.';
  end if;

  if p_username is not null then
    if trim(p_username) !~ '^[A-Za-z0-9._-]{3,30}$' then
      raise exception 'The username is invalid.';
    end if;
    new_username := trim(p_username);
  else
    new_username := 'member_' || substr(replace(current_user_id::text, '-', ''), 1, 23);
  end if;

  insert into public.church_members (user_id, church_id, username, role)
    values (current_user_id, invite.church_id, new_username, invite.role);

  update public.church_invites
    set accepted_at = now()
    where id = invite.id;

  return invite.church_id;
end;
$$;

revoke all on function public.accept_church_invite(text, text) from public, anon;
grant execute on function public.accept_church_invite(text, text) to authenticated;

create or replace function public.revoke_church_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  current_church uuid := public.current_church_id();
  invite public.church_invites%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sign in before revoking a church invite.';
  end if;

  if current_church is null then
    raise exception 'You do not have permission to manage church members.';
  end if;

  perform 1
    from public.churches
    where id = current_church
    for update;

  if not public.has_church_permission('members.manage') then
    raise exception 'You do not have permission to manage church members.';
  end if;

  select *
    into invite
    from public.church_invites
    where id = p_invite_id
      and church_id = current_church
    for update;

  if not found then
    raise exception 'The invite was not found.';
  end if;

  if invite.role = 'super_admin'
    and not public.has_church_permission('managing_super_admins')
  then
    raise exception 'Only a Super Admin can revoke a Super Admin invite.';
  end if;

  if invite.accepted_at is not null or invite.revoked_at is not null then
    raise exception 'The invite is no longer pending.';
  end if;

  update public.church_invites
    set revoked_at = now()
    where id = p_invite_id;
end;
$$;

revoke all on function public.revoke_church_invite(uuid) from public, anon;
grant execute on function public.revoke_church_invite(uuid) to authenticated;

create or replace function public.change_member_role(
  p_user_id uuid,
  p_role text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  current_user_id uuid := auth.uid();
  current_church uuid := public.current_church_id();
  target_role text;
  super_admin_count integer;
begin
  if current_user_id is null then
    raise exception 'Sign in before changing a church member role.';
  end if;

  if p_user_id = current_user_id then
    raise exception 'You cannot change your own role.';
  end if;

  if p_role is null
    or p_role not in ('super_admin', 'admin', 'finance', 'follow_up')
  then
    raise exception 'The member role is invalid.';
  end if;

  if current_church is null then
    raise exception 'You are not a member of a church.';
  end if;

  perform 1
    from public.churches
    where id = current_church
    for update;

  if not public.has_church_permission('members.manage') then
    raise exception 'You do not have permission to manage church members.';
  end if;

  select member.role
    into target_role
    from public.church_members as member
    where member.user_id = p_user_id
      and member.church_id = current_church
    for update;

  if not found then
    raise exception 'The member was not found in your church.';
  end if;

  if (target_role = 'super_admin' or p_role = 'super_admin')
    and not public.has_church_permission('managing_super_admins')
  then
    raise exception 'Only a Super Admin can manage Super Admin roles.';
  end if;

  if target_role = 'super_admin' and p_role <> 'super_admin' then
    select count(*)
      into super_admin_count
      from public.church_members
      where church_id = current_church
        and role = 'super_admin';

    if super_admin_count <= 1 then
      raise exception 'A church must retain at least one Super Admin.';
    end if;
  end if;

  update public.church_members
    set role = p_role
    where user_id = p_user_id
      and church_id = current_church;
end;
$$;

revoke all on function public.change_member_role(uuid, text) from public, anon;
grant execute on function public.change_member_role(uuid, text) to authenticated;

create or replace function public.remove_church_member(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  current_church uuid := public.current_church_id();
  target_role text;
  super_admin_count integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in before removing a church member.';
  end if;

  if current_church is null then
    raise exception 'You are not a member of a church.';
  end if;

  perform 1
    from public.churches
    where id = current_church
    for update;

  if not public.has_church_permission('members.manage') then
    raise exception 'You do not have permission to manage church members.';
  end if;

  select member.role
    into target_role
    from public.church_members as member
    where member.user_id = p_user_id
      and member.church_id = current_church
    for update;

  if not found then
    raise exception 'The member was not found in your church.';
  end if;

  if target_role = 'super_admin' then
    if not public.has_church_permission('managing_super_admins') then
      raise exception 'Only a Super Admin can remove a Super Admin.';
    end if;

    select count(*)
      into super_admin_count
      from public.church_members
      where church_id = current_church
        and role = 'super_admin';

    if super_admin_count <= 1 then
      raise exception 'A church must retain at least one Super Admin.';
    end if;
  end if;

  delete from public.church_members
    where user_id = p_user_id
      and church_id = current_church;
end;
$$;

revoke all on function public.remove_church_member(uuid) from public, anon;
grant execute on function public.remove_church_member(uuid) to authenticated;

notify pgrst, 'reload schema';
