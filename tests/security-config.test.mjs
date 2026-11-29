import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url),"utf8");
test("daily quota is fixed server-side and cannot be set by request payload", async () => {
  const sql=await read("../backend/supabase/migrations/20261126000100_lead_records.sql");
  const fn=await read("../backend/supabase/functions/leads-search/index.ts");
  assert.match(sql,/consume_search_daily_limit\(\)/);
  assert.match(sql,/request_count < 5/);
  assert.match(sql,/request_count < 150/);
  assert.doesNotMatch(sql,/p_daily_limit/);
  assert.match(fn,/reserve_search_quota/);
  assert.match(fn,/confirm_search_quota/);
  assert.doesNotMatch(fn,/SEARCH_DAILY_LIMIT/);
});

test("login email is normalized case-insensitively", async () => {
  const cloud = await read("../cloud-storage.mjs");
  assert.match(cloud,/signInWithPassword\(\{email:String\(email\)\.trim\(\)\.toLowerCase\(\), password\}\)/);
});

test("migration explicitly revokes lead table privileges before granting authenticated CRUD", async () => {
  const sql=await read("../backend/supabase/migrations/20261126000100_lead_records.sql");
  assert.match(sql,/alter table public\.lead_records enable row level security/i);
  assert.match(sql,/revoke all on table public\.lead_records from public, anon/i);
  assert.match(sql,/grant select, insert, update, delete on public\.lead_records to authenticated/i);
});

test("usage tables have RLS enabled, no client grants, and are accessed by the definer function", async () => {
  const sql=await read("../backend/supabase/migrations/20261126000100_lead_records.sql");
  for (const table of ["search_daily_usage","search_monthly_usage"]) {
    assert.match(sql,new RegExp(`revoke all on public\\.${table} from public, anon, authenticated`));
    assert.match(sql,new RegExp(`alter table public\\.${table} enable row level security`));
  }
  assert.doesNotMatch(sql,/create policy[^;]*on public\.search_(daily|monthly)_usage/i);
  const quotaFn=sql.slice(sql.indexOf("create or replace function public.consume_search_daily_limit()"));
  assert.match(quotaFn,/security definer[\s\S]*?set search_path = ''/);
});

test("identity-neutral candidate removes legacy quota RPCs and keeps administrator mutations server-only", async () => {
  const sql=await read("../backend/deployment/staging-quota/candidate-migrations/20261128190000_special_quota_authorization_registry.sql");
  assert.match(sql,/drop function if exists public\.consume_search_daily_limit\(\)/i);
  assert.match(sql,/revoke all on function public\.admin_set_search_quota_limits\(integer\) from public, anon, authenticated, service_role/i);
  assert.match(sql,/grant execute on function public\.admin_set_search_quota_limits_server\(uuid, integer\) to service_role/i);
});

test("migration uses repeatable create/drop patterns for tables, policies, trigger and function", async () => {
  const sql=await read("../backend/supabase/migrations/20261126000100_lead_records.sql");
  assert.equal((sql.match(/create table if not exists/gi)||[]).length,3);
  assert.match(sql,/create or replace function public\.touch_lead_record_updated_at/);
  assert.match(sql,/drop trigger if exists lead_records_touch_updated_at/);
  assert.match(sql,/drop policy if exists "Users read their own lead records"/);
  assert.match(sql,/drop function if exists public\.consume_search_daily_limit\(integer\)/);
});

test("Edge Function verifies the caller JWT and uses only server credentials for quota mutations", async () => {
  const fn=await read("../backend/supabase/functions/leads-search/index.ts");
  assert.match(fn,/const bearer = authorization\.match/);
  const authBlock=fn.slice(fn.indexOf("const identity = await fetch"),fn.indexOf("const providerUrl"));
  assert.match(authBlock,/headers:\{apikey:publicKey, Authorization:"Bearer " \+ bearer\}/);
  assert.match(authBlock,/const userId = verifiedUser\?\.id/);
  const rpcBlock=fn.slice(fn.indexOf("async function quotaRpc"),fn.indexOf("async function readBodyWithinLimit"));
  assert.match(rpcBlock,/apikey:config\.key, Authorization:"Bearer " \+ config\.key/);
  assert.doesNotMatch(rpcBlock,/publicKey|bearer/);
  assert.match(fn,/p_user_id:userId, p_attempt_id:crypto\.randomUUID\(\)/);
});

test("user records have RLS and all policies bind rows to auth.uid", async () => {
  const sql=await read("../backend/supabase/migrations/20261126000100_lead_records.sql");
  assert.match(sql,/alter table public\.lead_records enable row level security/i);
  assert.ok((sql.match(/auth\.uid\(\)/g)||[]).length >= 5);
  assert.match(sql,/with check \(\(select auth\.uid\(\)\) = owner_id\)/);
});

test("function validates bearer sessions, restricts CORS and keeps secrets server-side", async () => {
  const fn=await read("../backend/supabase/functions/leads-search/index.ts");
  const config=await read("../public-config.js");
  assert.match(fn,/auth\/v1\/user/);
  assert.match(fn,/allowedOrigins\.includes\(origin\)/);
  assert.match(fn,/Deno\.env\.get\("SEARCH_API_KEY"\)/);
  assert.ok(!/SEARCH_API_KEY|service.role|secret/i.test(config),
    "Public configuration must contain only browser-safe settings");
});

test("browser hardening declares a restrictive CSP and does not persist auth token in localStorage", async () => {
  const html=await read("../index.html");
  const auth=await read("../cloud-storage.mjs");
  assert.match(html,/Content-Security-Policy/);
  assert.match(html,/script-src 'self' https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js\@2\.119\.2\/dist\/umd\/supabase\.js/);
  assert.doesNotMatch(html,/script-src[^"']*https:\/\/cdn\.jsdelivr\.net(?:\s|;)/);
  assert.match(html,/supabase-js@2\.119\.2\/dist\/umd\/supabase\.js/);
  assert.match(html,/integrity="sha384-A97u3Qnt9GZHURO9YJZRe7VQgGUeFzcv6I1oIGnUTxQrCxnpQMwR0\/G8F2zt9abZ" crossorigin="anonymous"/);
  assert.match(auth,/flowType:"pkce"/);
  assert.match(auth,/globalThis\.sessionStorage/);
  assert.doesNotMatch(auth,/localStorage/);
});

test("Staging URL does not imply live-search readiness; public gate stays off until acceptance", async () => {
  const [config, app, service] = await Promise.all([
    read("../public-config.js"), read("../app.mjs"), read("../services.mjs")
  ]);
  assert.match(config,/liveSearchEnabled:\s*false/);
  assert.match(app,/\$\("live-option"\)\.disabled = !config\.liveSearchEnabled/);
  assert.match(app,/query\.mode === "live" && !config\.liveSearchEnabled/);
  assert.match(service,/liveSearchEnabled: publicSettings\.liveSearchEnabled === true/);
  assert.match(service,/if \(!config\.liveSearchEnabled\) throw new Error\("真实搜索尚未通过 Staging 后端验收/);
});

test("saved-record ARIA state serializes only a strict boolean", async () => {
  const app=await read("../app.mjs");
  assert.match(app,/const isSaved = record => record\?\.saved === true/);
  assert.match(app,/aria-pressed="' \+ isSaved\(record\) \+ '/);
  assert.doesNotMatch(app,/aria-pressed="' \+ record\.saved/);
});

test("search function enforces the Tavily-only zero-cost provider and never fabricates contacts", async () => {
  const fn=await read("../backend/supabase/functions/leads-search/index.ts");
  const env=await read("../backend/supabase/functions/.env.example");
  const reviewEnv=await read("../review/source/backend/supabase/functions/.env.example");
  assert.match(fn,/if \(provider !== "tavily"\)/);
  assert.match(fn,/fetch\("https:\/\/api\.tavily\.com\/search"/);
  assert.doesNotMatch(env,/^SEARCH_API_URL=/m);
  assert.doesNotMatch(reviewEnv,/^SEARCH_API_URL=/m);
  assert.doesNotMatch(fn,/api\.search\.brave\.com|X-Subscription-Token/);
  // One Tavily basic request per action avoids silently multiplying provider
  // calls; actual Credits remain the value reported by the provider response.
  assert.match(fn,/const languages = \["en"\]/);
  assert.ok(fn.includes("content.match(/[A-Z0-9._%+-]+@"));
  assert.match(fn,/contact:emails\[0\] \|\| ""/);
  assert.match(fn,/source:url/);
  assert.match(fn,/matchScore:score/);
});

test("historical review packages are marked stale and legacy search fails closed", async () => {
  const legacyFn=await read("../review/source/backend/supabase/functions/leads-search/index.ts");
  const sourceReadme=await read("../review/source/README.md");
  const backendReadme=await read("../review/source/backend/README.md");
  const portableReadme=await read("../review/portable/README.md");
  const guard=legacyFn.indexOf('legacy_review_snapshot_not_deployable');
  assert.ok(guard >= 0);
  assert.ok(guard < legacyFn.indexOf('fetch('), "legacy handler must stop before any upstream request");
  assert.match(sourceReadme,/历史审查快照：禁止部署或发布/);
  assert.match(backendReadme,/历史审查快照：禁止部署或发布/);
  assert.match(portableReadme,/不是当前发布包/);
});

test("search provider guidance uses a no-charge Tavily plan and does not recommend PAYG", async () => {
  const docs=await read("../backend/README.md");
  const fn=await read("../backend/supabase/functions/leads-search/index.ts");
  assert.match(docs,/Tavily Researcher Free/);
  assert.match(docs,/1,000 Credits/);
  assert.match(docs,/无需信用卡/);
  assert.match(docs,/不得添加付款方式、启用 PAYG\/自动充值或购买套餐/);
  assert.match(docs,/SEARCH_PROVIDER.*任何其他值都在配额预扣及搜索供应商请求前拒绝/);
  assert.doesNotMatch(docs,/SEARCH_API_URL/);
  assert.doesNotMatch(docs,/为 Pay-as-you-go 设置每月消费上限/);
  assert.match(fn,/search_depth:"basic"/);
  assert.match(fn,/include_usage:true/);
  assert.match(fn,/const languages = \["en"\]/);
});

test("contact discovery reuses the authenticated quota path and searches both targets", async () => {
  const fn=await read("../backend/supabase/functions/leads-search/index.ts");
  const app=await read("../app.mjs");
  const service=await read("../services.mjs");
  assert.match(fn,/const contactSearch = query\?\.action === "contacts"/);
  assert.match(fn,/reserve_search_quota/);
  assert.match(fn,/Purchasing Manager OR Procurement Manager OR Import Manager OR Sourcing Manager OR Owner OR Founder OR Managing Director OR CEO/);
  assert.match(fn,/verificationStatus:"待核实"/);
  assert.match(fn,/linkedin\\\.com\$\|\(\^\|\\\.\)facebook\\\.com\$/);
  assert.match(service,/action:"contacts", company:\{name:lead\.name,website:lead\.website,market:lead\.market\}/);
  assert.match(service,/const payload = await postLiveSearch\(\{[\s\S]*?action:"contacts"/);
  assert.match(app,/record\.contacts/);
  assert.match(app,/联系人证据来源/);
  assert.doesNotMatch(fn,/SEARCH_DAILY_LIMIT/);
});
