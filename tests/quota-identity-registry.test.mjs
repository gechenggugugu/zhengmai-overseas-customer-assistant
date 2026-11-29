import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("identity registry migration is identity-free, private and server gated", async () => {
  const sql = await read("../backend/deployment/staging-quota/candidate-migrations/20261128190000_special_quota_authorization_registry.sql");
  assert.match(sql, /begin;[\s\S]*create table if not exists public\.search_quota_authorized_users/);
  assert.match(sql, /revoked_at timestamptz/);
  assert.match(sql, /do \$registry_shape_preflight\$[\s\S]*search_quota_authorized_users[\s\S]*search_quota_authorization_events[\s\S]*special_user_authorization_registry_shape_mismatch[\s\S]*\$registry_shape_preflight\$;/);
  assert.ok(sql.indexOf("do $registry_shape_preflight$") < sql.indexOf("create table if not exists public.search_quota_authorized_users"),
    "registry shape drift must be rejected before CREATE TABLE IF NOT EXISTS or function replacement");
  assert.match(sql, /pg_catalog\.strpos\(pg_catalog\.lower\(pg_catalog\.pg_get_constraintdef\(constraint_row\.oid\)\), 'authorize'\)/);
  assert.match(sql, /create table if not exists public\.search_quota_authorization_events[\s\S]*reason text not null[\s\S]*database_role name not null/);
  assert.match(sql, /actor_user_id uuid references auth\.users\(id\) on delete set null/);
  assert.doesNotMatch(sql, /p_actor_user_id|authorized_by/);
  assert.match(sql, /revoke all on public\.search_quota_authorization_events from public, anon, authenticated, service_role/);
  assert.doesNotMatch(sql, /'shelly_user_id'\s*,/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on public\.search_quota_authorized_users from public, anon, authenticated, service_role/);
  assert.match(sql, /deliberately do not authorize an existing active binding implicitly/i);
  assert.doesNotMatch(sql, /insert into public\.search_quota_authorized_users\s*\(user_id,\s*authorized_at,\s*authorized_by\)\s*select\s+special\.user_id[\s\S]*?from public\.search_quota_special_users/i);
  assert.equal((sql.match(/join public\.search_quota_authorized_users as authorized/g) || []).length, 2);
  assert.match(sql, /perform 1 from public\.search_quota_authorized_users as authorized[\s\S]*for share;[\s\S]*if not found then[\s\S]*special_user_not_authorized/);
  assert.match(sql, /create or replace function public\.search_quota_authorize_special_user\([\s\S]*?p_reason text[\s\S]*?security definer set search_path = '' as \$\$/);
  assert.match(sql, /create or replace function public\.search_quota_revoke_special_user_authorization\([\s\S]*?p_reason text[\s\S]*?security definer set search_path = '' as \$\$/);
  const authorize = sql.slice(sql.indexOf("create or replace function public.search_quota_authorize_special_user"),
    sql.indexOf("create or replace function public.search_quota_revoke_special_user_authorization"));
  const revoke = sql.slice(sql.indexOf("create or replace function public.search_quota_revoke_special_user_authorization"),
    sql.indexOf("revoke all on function public.search_quota_authorize_special_user"));
  assert.match(authorize, /pg_advisory_xact_lock[\s\S]*?insert into public\.search_quota_authorized_users[\s\S]*?insert into public\.search_quota_special_users[\s\S]*?insert into public\.search_quota_authorization_events/);
  const reserve = sql.slice(sql.indexOf("create or replace function public.reserve_search_quota"),
    sql.indexOf("create or replace function public.admin_set_search_quota_limits_server"));
  assert.match(reserve,/pg_advisory_xact_lock_shared[\s\S]*?select special\.user_id/,
    "parallel reservations must coordinate with owner reassignment without serializing each other");
  assert.match(authorize, /previous_user_id[\s\S]*?action, reason, occurred_at[\s\S]*?'revoke'/,
    "reassigning the single special slot must revoke and audit the previous identity in the same transaction");
  assert.match(revoke, /pg_advisory_xact_lock[\s\S]*?delete from public\.search_quota_special_users[\s\S]*?update public\.search_quota_authorized_users[\s\S]*?insert into public\.search_quota_authorization_events/,
    "revocation must atomically remove the active binding, authorization and record the change");
  assert.match(authorize, /return pg_catalog\.jsonb_build_object\('authorized', true, 'configured', true/);
  assert.doesNotMatch(authorize + revoke, /jsonb_build_object\([^;]*user_id/);
  assert.equal((sql.match(/raw_app_meta_data ->> 'quota_authorization_owner' = 'true'/g) || []).length, 4);
  assert.match(sql, /create or replace function public\.admin_set_search_quota_limits_server\([\s\S]*?actor\.raw_app_meta_data ->> 'role' = 'admin'[\s\S]*?raise exception 'admin_required'/);
  assert.doesNotMatch(sql.slice(sql.indexOf("create or replace function public.admin_set_search_quota_limits_server"), sql.indexOf("create or replace function public.search_quota_authorize_special_user")), /quota_authorization_owner/);
  assert.match(sql, /create or replace function public\.admin_set_shelly_user_server\([\s\S]*?actor\.raw_app_meta_data ->> 'quota_authorization_owner' = 'true'[\s\S]*?quota_owner_required/);
  assert.match(sql, /create or replace function public\.admin_set_search_quota_limits_server\([\s\S]*?security definer set search_path = '' as \$\$/);
  for (const name of ["search_quota_authorize_special_user", "search_quota_revoke_special_user_authorization"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${name}\\(uuid, text\\) from public, anon, authenticated, service_role`));
    assert.match(sql, new RegExp(`grant execute on function public\\.${name}\\(uuid, text\\) to authenticated`));
  }
  assert.match(sql, /revoke all on function public\.admin_set_shelly_user\(uuid\) from public, anon, authenticated, service_role/);
  assert.match(sql, /grant execute on function public\.admin_set_search_quota_limits_server\(uuid, integer\) to service_role/);
  assert.match(sql, /revoke all on function public\.admin_set_shelly_user_server\(uuid, uuid\) from public, anon, authenticated, service_role/);
  assert.doesNotMatch(sql,/grant execute on function public\.admin_set_shelly_user_server\(uuid, uuid\) to service_role/);
  assert.match(sql, /drop function if exists public\.consume_search_daily_limit\(\);/);
  assert.match(sql, /drop function if exists public\.consume_search_daily_limit\(integer\);/);
  assert.doesNotMatch(sql, /drop function[^;]*cascade/i);
  assert.doesNotMatch(sql, /\b(drop|truncate)\s+table\b|delete\s+from\s+public\.(?:lead_records|search_daily_usage|search_monthly_usage|search_quota_reservations)/i);
  assert.doesNotMatch(sql, /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i);
  assert.doesNotMatch(sql, /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
});
