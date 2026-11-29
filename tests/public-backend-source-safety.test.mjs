import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
const read = path => readFile(resolve(root,path), "utf8");

test("public backend allowlist excludes identity-bearing migrations and scans every included file", async () => {
  const manifest = JSON.parse(await read("backend/deployment/public-backend-source-manifest.json"));
  const candidateReadme = await read("backend/deployment/public-backend-source-candidate-README.md");
  const ignore = await read(".gitignore");
  const siteFiles = JSON.parse(await read("site-files.json"));
  assert.equal(manifest.status, "local review candidate; not published or deployed");
  assert.match(candidateReadme,/授权 RPC 会在同一事务中设置唯一活动绑定/);
  assert.match(candidateReadme,/旧专属账号 setter 没有执行权限/);
  assert.match(candidateReadme,/既定持续预授权范围内继续 Staging 操作/);
  assert.ok(manifest.files.length >= 10);
  assert.ok(manifest.excluded.includes("backend/supabase/migrations/20261127000300_search_quota_admin_edge_only.sql"));
  assert.ok(manifest.excluded.includes("backend/supabase/migrations/20261127000400_configure_shelly_quota_uuid.sql"));
  assert.ok(manifest.excluded.includes("backend/deployment/staging-quota/candidate-migrations/20261129120000_preserve_owned_records_on_auth_delete.sql"));
  assert.deepEqual(manifest.files.filter(path => path.startsWith("backend/deployment/staging-quota/candidate-migrations/")), ["backend/deployment/staging-quota/candidate-migrations/20261128190000_special_quota_authorization_registry.sql"]);
  assert.ok(!manifest.files.some(path => /20261127000300_search_quota_admin_edge_only|20261127000400_configure_shelly_quota_uuid|quota-rollout|\.env/i.test(path)));
  assert.match(ignore,/^\/backend\/supabase\/migrations\/20261127000300_search_quota_admin_edge_only\.sql$/m);
  assert.match(ignore,/^\/backend\/supabase\/migrations\/20261127000400_configure_shelly_quota_uuid\.sql$/m);
  assert.match(ignore,/^\/backend\/deployment\/staging-quota\/\*\*$/m);
  assert.match(ignore,/^!\/backend\/deployment\/staging-quota\/candidate-migrations\/$/m);
  assert.match(ignore,/^\/backend\/deployment\/staging-quota\/candidate-migrations\/\*$/m);
  assert.match(ignore,/^!\/backend\/deployment\/staging-quota\/candidate-migrations\/20261128190000_special_quota_authorization_registry\.sql$/m);
  assert.match(ignore,/^\/tests\/quota-owner-admin-script\.test\.mjs$/m);
  assert.match(ignore,/^\/tests\/staging-owner-admin-mock-selftest\.ps1$/m);
  assert.match(ignore,/^\/tests\/staging-deployment-safety-docs\.test\.mjs$/m);
  assert.match(ignore,/^\/tests\/staging-postgres-child-env-selftest\.ps1$/m);
  assert.match(ignore,/^\/tests\/staging-quota-postgres17-selftest\.ps1$/m);
  assert.match(ignore,/^\/tests\/auth-delete-retention-postgres17-selftest\.ps1$/m);
  assert.match(ignore,/^\/tests\/staging-identity-registry-postgres17-selftest\.ps1$/m);
  assert.ok(!manifest.files.some(path => path.startsWith("backend/deployment/staging-quota/") && !path.endsWith("20261128190000_special_quota_authorization_registry.sql")), "public backend source must exclude private Staging operations files");
  assert.match(ignore,/^\/tests\/audit-public-identity-history\.mjs$/m);
  assert.ok(!Object.keys(siteFiles).some(path => /\.sql$|migrations|quota-rollout|\.env/i.test(path)), "website release manifest must not include backend SQL or private rollout material");

  for (const path of Object.keys(siteFiles)) {
    const source = await read(path);
    assert.doesNotMatch(source, /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i, `${path} contains a UUID literal`);
    assert.doesNotMatch(source, /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i, `${path} contains an email address`);
    assert.doesNotMatch(source, /sb_secret_[A-Za-z0-9]{16,}|eyJ[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{24,}/, `${path} contains a likely credential value`);
  }

  for (const path of manifest.files) {
    const source = await read(path);
    assert.doesNotMatch(source, /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i, `${path} contains a UUID literal`);
    assert.doesNotMatch(source, /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i, `${path} contains an email address`);
    assert.doesNotMatch(source, /sb_secret_[A-Za-z0-9]{16,}|eyJ[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{24,}/, `${path} contains a likely credential value`);
  }
});
