import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";

const root = resolve(import.meta.dirname, "..");
const read = path => readFileSync(resolve(root, path), "utf8");

test("Edge Function environment variable names and CORS requirements are documented", () => {
  const functions = [
    read("backend/supabase/functions/leads-search/index.ts"),
    read("backend/supabase/functions/quota-admin/index.ts")
  ].join("\n");
  const docs = read("backend/README.md");
  const names = [...new Set([...functions.matchAll(/Deno\.env\.get\([\"']([A-Z0-9_]+)[\"']\)/g)].map(match => match[1]))];
  for (const name of names) assert.match(docs, new RegExp("`" + name + "`"));
  assert.match(docs, /APP_ORIGINS.*逗号分隔/);
  assert.match(docs, /ZHENGMAI_PORT[\s\S]*APP_ORIGINS/);
  assert.ok(functions.includes('url.hostname !== "api.cloudflare.com"'));
  assert.ok(functions.includes("[a-f0-9]{32}"));
  assert.ok(functions.includes("url.pathname"));
  assert.match(docs, /AI_FREE_PLAN_CONFIRMED=true[\s\S]*不发送 AI 请求或 key/);
  assert.match(docs, /2026-11-29 核对官方资料[\s\S]*Workers Free 每日有 10,000 Neurons 免费额度/);
  assert.match(docs, /Workers Paid[\s\S]*套餐起价为每月 5 美元/);
  assert.match(docs, /撤销 `AI_FREE_PLAN_CONFIRMED`[\s\S]*保持 AI 不请求/);
  assert.doesNotMatch(docs, /(?:SUPABASE_SERVICE_ROLE_KEY|SEARCH_API_KEY|AI_API_KEY)\s*=\s*[^`\s]/);
});
