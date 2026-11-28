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
  assert.doesNotMatch(docs, /(?:SUPABASE_SERVICE_ROLE_KEY|SEARCH_API_KEY|AI_API_KEY)\s*=\s*[^`\s]/);
});

