-- Replace identity literals with a separately owner-controlled authorization list.
-- Apply only after a Staging backup/restore gate and verified migration preflight.
begin;
do $preflight$
begin
  if pg_catalog.to_regclass('public.search_quota_special_users') is null
     or pg_catalog.to_regclass('public.search_quota_settings') is null
     or pg_catalog.to_regclass('public.search_quota_reservations') is null
     or pg_catalog.to_regprocedure('public.search_quota_is_admin(uuid)') is null
     or pg_catalog.to_regprocedure('public.get_search_quota_status()') is null
     or pg_catalog.to_regprocedure('public.reserve_search_quota(uuid, uuid, uuid)') is null
     or pg_catalog.to_regprocedure('public.admin_set_search_quota_limits(integer)') is null
     or pg_catalog.to_regprocedure('public.admin_set_shelly_user(uuid)') is null then
    raise exception 'special_user_authorization_prerequisites_missing';
  end if;
end;
$preflight$;

-- CREATE TABLE IF NOT EXISTS alone would silently accept a conflicting table
-- left by a manual/partial rollout. Validate any existing registry shape
-- before changing quota functions so drift fails inside this transaction.
do $registry_shape_preflight$
declare
  relation oid;
  auth_relation oid := pg_catalog.to_regclass('auth.users');
  auth_id_attribute smallint;
  user_attribute smallint;
  actor_attribute smallint;
begin
  select attribute.attnum into auth_id_attribute
    from pg_catalog.pg_attribute as attribute
   where attribute.attrelid = auth_relation and attribute.attname = 'id'
     and not attribute.attisdropped;

  relation := pg_catalog.to_regclass('public.search_quota_authorized_users');
  if relation is not null then
    select attribute.attnum into user_attribute
      from pg_catalog.pg_attribute as attribute
     where attribute.attrelid = relation and attribute.attname = 'user_id'
       and not attribute.attisdropped;
    if (select pg_catalog.count(*) from pg_catalog.pg_attribute
         where attrelid = relation and attnum > 0 and not attisdropped) <> 3
       or not exists(select 1 from pg_catalog.pg_attribute where attrelid = relation and attname = 'user_id' and atttypid = 'uuid'::regtype and attnotnull and not attisdropped)
       or not exists(select 1 from pg_catalog.pg_attribute where attrelid = relation and attname = 'authorized_at' and atttypid = 'timestamptz'::regtype and attnotnull and not attisdropped)
       or not exists(select 1 from pg_catalog.pg_attribute where attrelid = relation and attname = 'revoked_at' and atttypid = 'timestamptz'::regtype and not attnotnull and not attisdropped)
       or (select pg_catalog.count(*) from pg_catalog.pg_constraint where conrelid = relation) <> 2
       or not exists(select 1 from pg_catalog.pg_constraint where conrelid = relation and contype = 'p' and conkey = array[user_attribute]::smallint[])
       or not exists(select 1 from pg_catalog.pg_constraint where conrelid = relation and contype = 'f' and conkey = array[user_attribute]::smallint[] and confrelid = auth_relation and confkey = array[auth_id_attribute]::smallint[] and confdeltype = 'c')
       or not exists(select 1 from pg_catalog.pg_attrdef where adrelid = relation and adnum = (select attnum from pg_catalog.pg_attribute where attrelid = relation and attname = 'authorized_at' and not attisdropped)) then
      raise exception 'special_user_authorization_registry_shape_mismatch: authorized_users';
    end if;
  end if;

  relation := pg_catalog.to_regclass('public.search_quota_authorization_events');
  if relation is not null then
    select attribute.attnum into user_attribute
      from pg_catalog.pg_attribute as attribute
     where attribute.attrelid = relation and attribute.attname = 'event_id'
       and not attribute.attisdropped;
    select attribute.attnum into actor_attribute
      from pg_catalog.pg_attribute as attribute
     where attribute.attrelid = relation and attribute.attname = 'actor_user_id'
       and not attribute.attisdropped;
    if (select pg_catalog.count(*) from pg_catalog.pg_attribute
         where attrelid = relation and attnum > 0 and not attisdropped) <> 7
       or not exists(select 1 from pg_catalog.pg_attribute where attrelid = relation and attname = 'event_id' and atttypid = 'bigint'::regtype and attnotnull and attidentity = 'a' and not attisdropped)
       or not exists(select 1 from pg_catalog.pg_attribute where attrelid = relation and attname = 'user_id' and atttypid = 'uuid'::regtype and attnotnull and not attisdropped)
       or not exists(select 1 from pg_catalog.pg_attribute where attrelid = relation and attname = 'actor_user_id' and atttypid = 'uuid'::regtype and not attnotnull and not attisdropped)
       or not exists(select 1 from pg_catalog.pg_attribute where attrelid = relation and attname = 'action' and atttypid = 'text'::regtype and attnotnull and not attisdropped)
       or not exists(select 1 from pg_catalog.pg_attribute where attrelid = relation and attname = 'reason' and atttypid = 'text'::regtype and attnotnull and not attisdropped)
       or not exists(select 1 from pg_catalog.pg_attribute where attrelid = relation and attname = 'database_role' and atttypid = 'name'::regtype and attnotnull and not attisdropped)
       or not exists(select 1 from pg_catalog.pg_attribute where attrelid = relation and attname = 'occurred_at' and atttypid = 'timestamptz'::regtype and attnotnull and not attisdropped)
       or (select pg_catalog.count(*) from pg_catalog.pg_constraint where conrelid = relation) <> 4
       or not exists(select 1 from pg_catalog.pg_constraint where conrelid = relation and contype = 'p' and conkey = array[user_attribute]::smallint[])
       or not exists(select 1 from pg_catalog.pg_constraint where conrelid = relation and contype = 'f' and conkey = array[actor_attribute]::smallint[] and confrelid = auth_relation and confkey = array[auth_id_attribute]::smallint[] and confdeltype = 'n')
       or not exists(select 1 from pg_catalog.pg_constraint as constraint_row where conrelid = relation and contype = 'c' and pg_catalog.strpos(pg_catalog.lower(pg_catalog.pg_get_constraintdef(constraint_row.oid)), 'authorize') > 0 and pg_catalog.strpos(pg_catalog.lower(pg_catalog.pg_get_constraintdef(constraint_row.oid)), 'revoke') > 0)
       or not exists(select 1 from pg_catalog.pg_constraint as constraint_row where conrelid = relation and contype = 'c' and pg_catalog.strpos(pg_catalog.lower(pg_catalog.pg_get_constraintdef(constraint_row.oid)), 'length') > 0 and pg_catalog.strpos(pg_catalog.lower(pg_catalog.pg_get_constraintdef(constraint_row.oid)), 'btrim') > 0 and pg_catalog.strpos(pg_catalog.pg_get_constraintdef(constraint_row.oid), '12') > 0 and pg_catalog.strpos(pg_catalog.pg_get_constraintdef(constraint_row.oid), '500') > 0)
       or (select pg_catalog.count(*) from pg_catalog.pg_attrdef where adrelid = relation) <> 2 then
      raise exception 'special_user_authorization_registry_shape_mismatch: authorization_events';
    end if;
  end if;
end;
$registry_shape_preflight$;

create table if not exists public.search_quota_authorized_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  authorized_at timestamptz not null default pg_catalog.clock_timestamp(),
  revoked_at timestamptz
);
alter table public.search_quota_authorized_users enable row level security;
revoke all on public.search_quota_authorized_users from public, anon, authenticated, service_role;

create table if not exists public.search_quota_authorization_events (
  event_id bigint generated always as identity primary key,
  user_id uuid not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null check (action in ('authorize', 'revoke')),
  reason text not null check (pg_catalog.length(pg_catalog.btrim(reason)) between 12 and 500),
  database_role name not null default session_user,
  occurred_at timestamptz not null default pg_catalog.clock_timestamp()
);
alter table public.search_quota_authorization_events enable row level security;
revoke all on public.search_quota_authorization_events from public, anon, authenticated, service_role;

-- Deliberately do not authorize an existing active binding implicitly.
-- An owner must review Staging state and explicitly authorize the identity after this migration.
create or replace function public.get_search_quota_status()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  is_admin boolean := public.search_quota_is_admin(current_user_id);
  is_quota_owner boolean := false;
  configured_shelly_id uuid;
  is_shelly boolean := false;
  utc_now timestamptz := pg_catalog.transaction_timestamp();
  utc_date date := pg_catalog.timezone('UTC', utc_now)::date;
  utc_month date := pg_catalog.date_trunc('month', pg_catalog.timezone('UTC', utc_now))::date;
  daily_cap integer;
  monthly_cap integer;
  daily_used integer := 0;
  monthly_used integer := 0;
  daily_remaining integer;
  monthly_remaining integer;
  remaining integer;
begin
  if current_user_id is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  select coalesce(users.raw_app_meta_data ->> 'role' = 'admin' and users.raw_app_meta_data ->> 'quota_authorization_owner' = 'true', false)
    into is_quota_owner from auth.users as users where users.id = current_user_id;
  select 5, least(settings.monthly_limit, 1000) into daily_cap, monthly_cap
    from public.search_quota_settings as settings where settings.singleton = true;
  if not found then raise exception 'quota_settings_missing' using errcode = '55000'; end if;
  select special.user_id into configured_shelly_id from public.search_quota_special_users as special
    join public.search_quota_authorized_users as authorized on authorized.user_id = special.user_id
   where special.slot = 'shelly' and authorized.revoked_at is null;
  is_shelly := configured_shelly_id is not null and configured_shelly_id = current_user_id;
  if is_shelly then daily_cap := null;
  elsif is_admin then daily_cap := 60;
  end if;

  -- Recover orphaned reservations from the previous UTC month at rollover.
  if exists (select 1 from public.search_quota_reservations as reservation
             where reservation.usage_month < utc_month and reservation.status = 'reserved'
               and reservation.expires_at <= utc_now) then
    perform public.expire_search_quota_reservations(pending.usage_month)
      from (select distinct reservation.usage_month
              from public.search_quota_reservations as reservation
             where reservation.usage_month < utc_month and reservation.status = 'reserved'
               and reservation.expires_at <= utc_now
             order by reservation.usage_month) as pending;
  end if;
  perform public.expire_search_quota_reservations(utc_month);
  select usage.request_count into daily_used from public.search_daily_usage as usage
   where usage.owner_id = current_user_id and usage.usage_date = utc_date;
  select usage.request_count into monthly_used from public.search_monthly_usage as usage
   where usage.usage_month = utc_month;
  daily_remaining := case when daily_cap is null then null else greatest(0, daily_cap - coalesce(daily_used, 0)) end;
  monthly_remaining := greatest(0, monthly_cap - coalesce(monthly_used, 0));
  remaining := case when daily_remaining is null then monthly_remaining else least(daily_remaining, monthly_remaining) end;
  return pg_catalog.jsonb_build_object(
    'today_used', coalesce(daily_used, 0), 'daily_limit', daily_cap,
    'today_remaining', daily_remaining, 'daily_unlimited', daily_cap is null,
    'is_admin', is_admin, 'is_quota_owner', coalesce(is_quota_owner, false),
    'is_shelly_user', is_shelly,
    'special_quota_configured', case when is_quota_owner then configured_shelly_id is not null else null end,
    'month_used', coalesce(monthly_used, 0), 'monthly_limit', monthly_cap,
    'month_remaining', monthly_remaining, 'remaining', remaining,
    'daily_resets_at', ((utc_date + 1)::timestamp) at time zone 'UTC',
    'monthly_resets_at', ((utc_month + interval '1 month')::timestamp) at time zone 'UTC');
end;
$$;

create or replace function public.reserve_search_quota(p_request_id uuid, p_user_id uuid, p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := p_user_id;
  is_admin boolean := public.search_quota_is_admin(current_user_id);
  configured_shelly_id uuid;
  is_shelly boolean := false;
  utc_now timestamptz := pg_catalog.transaction_timestamp();
  utc_date date := pg_catalog.timezone('UTC', utc_now)::date;
  utc_month date := pg_catalog.date_trunc('month', pg_catalog.timezone('UTC', utc_now))::date;
  daily_cap integer;
  monthly_cap integer;
  daily_used integer := 0;
  monthly_used integer := 0;
  daily_remaining integer;
  monthly_remaining integer;
  prior_status text;
  prior_expiry timestamptz;
begin
  if current_user_id is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_request_id is null or p_attempt_id is null then raise exception 'request_id_required' using errcode = '22023'; end if;
  select 5, least(settings.monthly_limit, 1000) into daily_cap, monthly_cap
    from public.search_quota_settings as settings where settings.singleton = true for share;
  if not found then raise exception 'quota_settings_missing' using errcode = '55000'; end if;
  -- Shared advisory locking preserves parallel reservations while excluding
  -- owner changes to the single special-user slot until settlement is safe.
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('search_quota_special_users:shelly', 0));
  select special.user_id into configured_shelly_id from public.search_quota_special_users as special
    join public.search_quota_authorized_users as authorized on authorized.user_id = special.user_id
   where special.slot = 'shelly' and authorized.revoked_at is null for share;
  is_shelly := configured_shelly_id is not null and configured_shelly_id = current_user_id;
  if is_shelly then daily_cap := null;
  elsif is_admin then daily_cap := 60;
  end if;

  insert into public.search_monthly_usage(usage_month, request_count)
  values (utc_month, 0) on conflict (usage_month) do nothing;
  insert into public.search_daily_usage(owner_id, usage_date, request_count)
  values (current_user_id, utc_date, 0) on conflict (owner_id, usage_date) do nothing;
  -- Serialize on the shared project/month row, then the caller's daily row.
  perform usage.request_count from public.search_monthly_usage as usage
   where usage.usage_month = utc_month for update;
  perform usage.request_count from public.search_daily_usage as usage
   where usage.owner_id = current_user_id and usage.usage_date = utc_date for update;
  perform public.expire_search_quota_reservations(utc_month);
  utc_now := pg_catalog.clock_timestamp();

  select reservation.status, reservation.expires_at into prior_status, prior_expiry
    from public.search_quota_reservations as reservation
   where reservation.owner_id = current_user_id and reservation.request_id = p_request_id for update;
  if found then
    select usage.request_count into daily_used from public.search_daily_usage as usage
     where usage.owner_id = current_user_id and usage.usage_date = utc_date;
    select usage.request_count into monthly_used from public.search_monthly_usage as usage
     where usage.usage_month = utc_month;
    daily_remaining := case when daily_cap is null then null else greatest(0, daily_cap - coalesce(daily_used, 0)) end;
    monthly_remaining := greatest(0, monthly_cap - coalesce(monthly_used, 0));
    return pg_catalog.jsonb_build_object('ok', false,
      'reason', case when prior_status = 'reserved' and prior_expiry > utc_now then 'duplicate_request' else 'request_closed' end,
      'duplicate', true, 'request_id', p_request_id, 'status', prior_status,
      'today_used', coalesce(daily_used, 0), 'daily_limit', daily_cap, 'today_remaining', daily_remaining,
      'daily_unlimited', daily_cap is null, 'is_admin', is_admin, 'is_shelly_user', is_shelly,
      'month_used', coalesce(monthly_used, 0), 'monthly_limit', monthly_cap,
      'month_remaining', monthly_remaining,
      'remaining', case when daily_remaining is null then monthly_remaining else least(daily_remaining, monthly_remaining) end,
      'daily_resets_at', ((utc_date + 1)::timestamp) at time zone 'UTC',
      'monthly_resets_at', ((utc_month + interval '1 month')::timestamp) at time zone 'UTC');
  end if;

  select usage.request_count into daily_used from public.search_daily_usage as usage
   where usage.owner_id = current_user_id and usage.usage_date = utc_date;
  select usage.request_count into monthly_used from public.search_monthly_usage as usage
   where usage.usage_month = utc_month;
  if (daily_cap is not null and daily_used >= daily_cap) or monthly_used >= monthly_cap then
    daily_remaining := case when daily_cap is null then null else greatest(0, daily_cap - daily_used) end;
    monthly_remaining := greatest(0, monthly_cap - monthly_used);
    return pg_catalog.jsonb_build_object('ok', false,
      'reason', case when daily_cap is not null and daily_used >= daily_cap then 'daily' else 'monthly' end,
      'duplicate', false, 'today_used', daily_used, 'daily_limit', daily_cap, 'today_remaining', daily_remaining,
      'daily_unlimited', daily_cap is null, 'is_admin', is_admin, 'is_shelly_user', is_shelly,
      'month_used', monthly_used, 'monthly_limit', monthly_cap, 'month_remaining', monthly_remaining,
      'remaining', case when daily_remaining is null then monthly_remaining else least(daily_remaining, monthly_remaining) end,
      'daily_resets_at', ((utc_date + 1)::timestamp) at time zone 'UTC',
      'monthly_resets_at', ((utc_month + interval '1 month')::timestamp) at time zone 'UTC');
  end if;

  -- Claim the globally unique request before touching either counter.
  insert into public.search_quota_reservations
    (owner_id, request_id, attempt_id, usage_date, usage_month, status, created_at, expires_at)
  values (current_user_id, p_request_id, p_attempt_id, utc_date, utc_month, 'reserved',
          utc_now, utc_now + interval '5 minutes')
  on conflict (request_id) do nothing;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'request_closed', 'duplicate', true);
  end if;
  update public.search_daily_usage as usage set request_count = usage.request_count + 1
   where usage.owner_id = current_user_id and usage.usage_date = utc_date;
  update public.search_monthly_usage as usage set request_count = usage.request_count + 1
   where usage.usage_month = utc_month;

  daily_remaining := case when daily_cap is null then null else greatest(0, daily_cap - daily_used - 1) end;
  monthly_remaining := greatest(0, monthly_cap - monthly_used - 1);
  return pg_catalog.jsonb_build_object('ok', true, 'reason', null, 'duplicate', false,
    'request_id', p_request_id, 'status', 'reserved',
    'today_used', daily_used + 1, 'daily_limit', daily_cap, 'today_remaining', daily_remaining,
    'daily_unlimited', daily_cap is null, 'is_admin', is_admin, 'is_shelly_user', is_shelly,
    'month_used', monthly_used + 1, 'monthly_limit', monthly_cap, 'month_remaining', monthly_remaining,
    'remaining', case when daily_remaining is null then monthly_remaining else least(daily_remaining, monthly_remaining) end,
    'daily_resets_at', ((utc_date + 1)::timestamp) at time zone 'UTC',
    'monthly_resets_at', ((utc_month + interval '1 month')::timestamp) at time zone 'UTC');
end;
$$;

create or replace function public.admin_set_search_quota_limits_server(
  p_admin_user_id uuid,
  p_monthly_limit integer
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_admin_user_id is null or not exists (
    select 1 from auth.users as actor
     where actor.id = p_admin_user_id
       and actor.raw_app_meta_data ->> 'role' = 'admin'
  ) then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if p_monthly_limit is null or p_monthly_limit not between 1 and 1000 then
    raise exception 'monthly_quota_out_of_range' using errcode = '22023';
  end if;
  update public.search_quota_settings as settings
     set monthly_limit = p_monthly_limit, updated_at = pg_catalog.clock_timestamp()
   where settings.singleton = true;
  if not found then raise exception 'quota_settings_missing' using errcode = '55000'; end if;
  return pg_catalog.jsonb_build_object('monthly_limit', p_monthly_limit);
end;
$$;

create or replace function public.search_quota_authorize_special_user(
  p_user_id uuid, p_reason text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_user_id uuid := auth.uid();
  previous_user_id uuid;
  already_authorized boolean := false;
  changed_at timestamptz := pg_catalog.clock_timestamp();
begin
  if actor_user_id is null or not exists (
    select 1 from auth.users as actor
     where actor.id = actor_user_id
       and actor.raw_app_meta_data ->> 'role' = 'admin'
       and actor.raw_app_meta_data ->> 'quota_authorization_owner' = 'true'
  ) then raise exception 'quota_owner_required' using errcode = '42501'; end if;
  if p_user_id is null then raise exception 'special_user_id_required' using errcode = '22023'; end if;
  if p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 12 and 500 then
    raise exception 'special_authorization_audit_required' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users as users where users.id = p_user_id) then
    raise exception 'special_auth_user_not_found' using errcode = '22023';
  end if;
  -- Serialize this one-slot binding so concurrent owners cannot leave audit
  -- history and the active mapping out of sync.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('search_quota_special_users:shelly', 0));
  select special.user_id into previous_user_id
    from public.search_quota_special_users as special
   where special.slot = 'shelly' for update;
  if previous_user_id = p_user_id then
    select authorized.revoked_at is null into already_authorized
      from public.search_quota_authorized_users as authorized
     where authorized.user_id = p_user_id for update;
    if coalesce(already_authorized, false) then
      return pg_catalog.jsonb_build_object('authorized', true, 'configured', true, 'changed', false);
    end if;
  end if;
  if previous_user_id is not null and previous_user_id <> p_user_id then
    update public.search_quota_authorized_users
       set revoked_at = changed_at
     where user_id = previous_user_id and revoked_at is null;
    if found then
      insert into public.search_quota_authorization_events(user_id, actor_user_id, action, reason, occurred_at)
      values (previous_user_id, actor_user_id, 'revoke', pg_catalog.btrim(p_reason), changed_at);
    end if;
  end if;
  insert into public.search_quota_authorized_users(user_id, authorized_at, revoked_at)
  values (p_user_id, changed_at, null)
  on conflict (user_id) do update set authorized_at = excluded.authorized_at, revoked_at = null;
  insert into public.search_quota_special_users(slot, user_id, created_by, created_at)
  values ('shelly', p_user_id, actor_user_id, changed_at)
  on conflict (slot) do update set user_id = excluded.user_id,
    created_by = excluded.created_by, created_at = excluded.created_at;
  insert into public.search_quota_authorization_events(user_id, actor_user_id, action, reason, occurred_at)
  values (p_user_id, actor_user_id, 'authorize', pg_catalog.btrim(p_reason), changed_at);
  return pg_catalog.jsonb_build_object('authorized', true, 'configured', true, 'changed', true);
end;
$$;

create or replace function public.search_quota_revoke_special_user_authorization(
  p_user_id uuid, p_reason text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_user_id uuid := auth.uid();
  changed_at timestamptz := pg_catalog.clock_timestamp();
  registry_changed boolean := false;
  binding_changed boolean := false;
begin
  if actor_user_id is null or not exists (
    select 1 from auth.users as actor
     where actor.id = actor_user_id
       and actor.raw_app_meta_data ->> 'role' = 'admin'
       and actor.raw_app_meta_data ->> 'quota_authorization_owner' = 'true'
  ) then raise exception 'quota_owner_required' using errcode = '42501'; end if;
  if p_user_id is null then raise exception 'special_user_id_required' using errcode = '22023'; end if;
  if p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 12 and 500 then
    raise exception 'special_authorization_audit_required' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('search_quota_special_users:shelly', 0));
  delete from public.search_quota_special_users as special
   where special.slot = 'shelly' and special.user_id = p_user_id;
  binding_changed := found;
  update public.search_quota_authorized_users
     set revoked_at = changed_at
   where user_id = p_user_id and revoked_at is null;
  registry_changed := found;
  if registry_changed or binding_changed then
    insert into public.search_quota_authorization_events(user_id, actor_user_id, action, reason, occurred_at)
    values (p_user_id, actor_user_id, 'revoke', pg_catalog.btrim(p_reason), changed_at);
  end if;
  return pg_catalog.jsonb_build_object('authorized', false, 'configured', not binding_changed,
    'changed', registry_changed or binding_changed);
end;
$$;

revoke all on function public.search_quota_authorize_special_user(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.search_quota_revoke_special_user_authorization(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.search_quota_authorize_special_user(uuid, text) to authenticated;
grant execute on function public.search_quota_revoke_special_user_authorization(uuid, text) to authenticated;
create or replace function public.admin_set_shelly_user_server(
  p_admin_user_id uuid,
  p_user_id uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_admin_user_id is null or not exists (
    select 1 from auth.users as actor
     where actor.id = p_admin_user_id
       and actor.raw_app_meta_data ->> 'role' = 'admin'
       and actor.raw_app_meta_data ->> 'quota_authorization_owner' = 'true'
  ) then
    raise exception 'quota_owner_required' using errcode = '42501';
  end if;
  if p_user_id is null then
    delete from public.search_quota_special_users as special where special.slot = 'shelly';
    return pg_catalog.jsonb_build_object('configured', false);
  end if;
  perform 1 from public.search_quota_authorized_users as authorized
   where authorized.user_id = p_user_id and authorized.revoked_at is null for share;
  if not found then
    raise exception 'special_user_not_authorized' using errcode = '42501';
  end if;
  insert into public.search_quota_special_users(slot, user_id, created_by, created_at)
  values ('shelly', p_user_id, p_admin_user_id, pg_catalog.clock_timestamp())
  on conflict (slot) do update set user_id = excluded.user_id,
    created_by = excluded.created_by, created_at = excluded.created_at;
  return pg_catalog.jsonb_build_object('configured', true);
end;
$$;
revoke all on function public.admin_set_search_quota_limits(integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_search_quota_limits(integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_shelly_user(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_search_quota_limits_server(uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_shelly_user_server(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_set_search_quota_limits_server(uuid, integer) to service_role;

drop function if exists public.consume_search_daily_limit();
drop function if exists public.consume_search_daily_limit(integer);
commit;
