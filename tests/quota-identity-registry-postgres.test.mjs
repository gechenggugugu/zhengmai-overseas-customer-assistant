import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import test from "node:test";

const engine = process.env.QUOTA_TEST_PGLITE_PATH;
const migrations = new URL("../backend/supabase/migrations/", import.meta.url);
const candidate = new URL("../backend/deployment/staging-quota/candidate-migrations/20261128190000_special_quota_authorization_registry.sql", import.meta.url);

test("candidate identity registry preserves approved synthetic binding and supports owner-only authorization/revocation", {skip: !engine}, async () => {
  const {PGlite} = await import(pathToFileURL(engine).href);
  const db = new PGlite();
  try {
    await db.exec(`
      set time zone 'UTC';
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key, email text, raw_app_meta_data jsonb not null default '{}');
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as
        $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    `);
    for (const name of ["20261126000100_lead_records.sql", "20261126000200_search_quota_limits.sql", "20261126000250_search_quota_access_hardening.sql", "20261126000300_search_quota_management.sql"]) {
      await db.exec(await readFile(new URL(name, migrations), "utf8"));
    }
    const normal = randomUUID(), admin = randomUUID(), quotaOwner = randomUUID(), special = randomUUID(), approvedLater = randomUUID(), unlisted = randomUUID();
    await db.query(`
      insert into auth.users(id,raw_app_meta_data) values
        ($1,'{}'),($2,'{"role":"admin"}'),
        ($3,'{"role":"admin","quota_authorization_owner":"true"}'),
        ($4,'{}'),($5,'{}'),($6,'{}')
    `, [normal, admin, quotaOwner, special, approvedLater, unlisted]);
    for (const name of ["20261127000100_search_quota_policy_cache.sql", "20261127000200_search_quota_server_access.sql"]) {
      await db.exec(await readFile(new URL(name, migrations), "utf8"));
    }
    await db.query(`insert into public.search_quota_special_users(slot,user_id,created_by,created_at)
                    values ('shelly',$1,$2,clock_timestamp())`, [special, admin]);
    await db.exec(await readFile(candidate, "utf8"));

    // Explicitly exercise the authorization boundary: table access stays private;
    // authenticated users may call the RPC but only the trusted owner claim succeeds.
    for (const role of ["anon", "authenticated", "service_role"]) {
      await db.exec(`set role ${role}`);
      try {
        await assert.rejects(
          db.query("select count(*) from public.search_quota_authorization_events"),
          /permission denied/i
        );
        if (role === "authenticated") {
          await db.query("select set_config('request.jwt.claim.sub',$1,false)", [normal]);
          await assert.rejects(db.query("select public.search_quota_authorize_special_user($1,$2)",
            [special,"Unauthorized API role test"]), {code:"42501"});
          await assert.rejects(db.query("select public.search_quota_revoke_special_user_authorization($1,$2)",
            [special,"Unauthorized API role test"]), {code:"42501"});
        } else {
          await assert.rejects(
            db.query("select public.search_quota_authorize_special_user($1,$2)", [special,"Unauthorized API role test"]),
            /permission denied/i
          );
          await assert.rejects(
            db.query("select public.search_quota_revoke_special_user_authorization($1,$2)", [special,"Unauthorized API role test"]),
            /permission denied/i
          );
        }
      } finally { await db.exec("reset role"); }
    }

    const status = async userId => {
      await db.exec("set role authenticated");
      try {
        await db.query("select set_config('request.jwt.claim.sub',$1,false)", [userId]);
        const {rows:[row]} = await db.query("select public.get_search_quota_status() as status");
        return row.status;
      } finally { await db.exec("reset role"); }
    };
    const callServiceIdentitySetter = async (userId, actorId = quotaOwner) => {
      await db.exec("set role service_role");
      try {
        return db.query("select public.admin_set_shelly_user_server($1,$2) as result", [actorId,userId]);
      } finally { await db.exec("reset role"); }
    };

    assert.deepEqual((await db.query(`
      select count(*)::int as n from public.search_quota_authorized_users where user_id=$1
    `,[special])).rows[0], {n:0});
    // A pre-existing active binding is not silently promoted to an authorization.
    assert.equal((await status(special)).daily_limit, 5);
    assert.equal((await status(normal)).daily_limit, 5);
    await db.exec("set role authenticated");
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [quotaOwner]);
      const configured = await db.query("select public.search_quota_authorize_special_user($1,$2) as result",
        [special,"Owner approved synthetic fixture"]);
      assert.deepEqual(configured.rows[0].result,{authorized:true,configured:true,changed:true});
    } finally { await db.exec("reset role"); }
    assert.deepEqual((await db.query("select user_id from public.search_quota_special_users where slot='shelly'")).rows,
      [{user_id:special}], "owner authorization must atomically create the active binding");
    await assert.rejects(callServiceIdentitySetter(special), /permission denied/i,
      "service_role must not impersonate the owner through a caller-supplied UUID");
    assert.equal((await status(special)).daily_limit, null);
    await assert.rejects(callServiceIdentitySetter(unlisted), /permission denied/i);

    await db.exec("set role authenticated");
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [quotaOwner]);
      const configuredLater = await db.query("select public.search_quota_authorize_special_user($1,$2) as result",
        [approvedLater,"Owner approved synthetic fixture"]);
      assert.deepEqual(configuredLater.rows[0].result,{authorized:true,configured:true,changed:true});
    } finally { await db.exec("reset role"); }
    assert.deepEqual((await db.query("select user_id from public.search_quota_authorized_users where revoked_at is null")).rows,
      [{user_id:approvedLater}], "reassignment must revoke the previous special authorization atomically");
    const specialStatus = await status(approvedLater);
    assert.equal(specialStatus.daily_limit, null);
    assert.equal(specialStatus.monthly_limit, 1000);
    assert.equal("shelly_user_id" in specialStatus, false);

    await db.exec("set role service_role");
    let reservation;
    try {
      const {rows:[row]} = await db.query(
        "select public.reserve_search_quota($1,$2,$3) as result", [randomUUID(),approvedLater,randomUUID()]);
      reservation = row.result;
    } finally { await db.exec("reset role"); }
    assert.equal(reservation.ok, true);
    assert.equal(reservation.daily_unlimited, true);

    await db.exec("set role authenticated");
    let revoked;
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [quotaOwner]);
      revoked = await db.query("select public.search_quota_revoke_special_user_authorization($1,$2) as result",
        [approvedLater,"Owner revoked synthetic fixture"]);
    } finally { await db.exec("reset role"); }
    assert.equal(revoked.rows[0].result.authorized, false);
    assert.equal(revoked.rows[0].result.configured, false);
    assert.deepEqual((await db.query("select count(*)::int as n from public.search_quota_special_users where user_id=$1",[approvedLater])).rows[0],
      {n:0}, "revocation must clear the active binding in the same transaction");
    assert.equal((await status(approvedLater)).daily_limit, 5);
    await db.exec("set role authenticated");
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [quotaOwner]);
      await db.query("select public.search_quota_authorize_special_user($1,$2)", [approvedLater,"Owner restored synthetic fixture"]);
    } finally { await db.exec("reset role"); }
    assert.equal((await status(approvedLater)).daily_limit, null);
    const {rows:[audit]} = await db.query(`
       select count(*)::int as count,
               count(*) filter (where actor_user_id=$2)::int as owner_actor_count,
               count(*) filter (where reason <> '' and database_role = session_user)::int as role_count,
             count(*) filter (where reason <> '' and database_role = session_user)::int as reason_role_count
        from public.search_quota_authorization_events where user_id=$1
    `, [approvedLater,quotaOwner]);
    assert.deepEqual(audit, {count:3,owner_actor_count:3,role_count:3,reason_role_count:3});

    const {rows:[acl]} = await db.query(`
      select has_table_privilege('anon','public.search_quota_authorized_users','select') as anon_read,
             has_table_privilege('authenticated','public.search_quota_authorized_users','select') as user_read,
             has_table_privilege('service_role','public.search_quota_authorized_users','insert') as service_insert,
             has_table_privilege('anon','public.search_quota_authorization_events','select') as anon_audit_read,
             has_table_privilege('authenticated','public.search_quota_authorization_events','select') as user_audit_read,
             has_table_privilege('service_role','public.search_quota_authorization_events','select') as service_audit_read,
              has_function_privilege('service_role','public.search_quota_authorize_special_user(uuid,text)','execute') as service_can_authorize,
              has_function_privilege('service_role','public.admin_set_shelly_user_server(uuid,uuid)','execute') as service_can_set_identity,
              has_function_privilege('authenticated','public.search_quota_authorize_special_user(uuid,text)','execute') as owner_gate_callable,
              has_function_privilege('authenticated','public.search_quota_revoke_special_user_authorization(uuid,text)','execute') as user_can_revoke
    `);
    assert.deepEqual(acl, {anon_read:false,user_read:false,service_insert:false,anon_audit_read:false,user_audit_read:false,
      service_audit_read:false,service_can_authorize:false,service_can_set_identity:false,owner_gate_callable:true,user_can_revoke:true});
  } finally { await db.close(); }
});
