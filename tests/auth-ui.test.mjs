import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";

const app = readFileSync(resolve(import.meta.dirname, "../app.mjs"), "utf8");
const coordinator = readFileSync(resolve(import.meta.dirname, "../auth-session-coordinator.mjs"), "utf8");
const browserMock = readFileSync(resolve(import.meta.dirname, "../tests/browser-test-mock.js"), "utf8");

test("failed cloud sign-out keeps the current account session context", () => {
  const start = app.indexOf('$("cloud-signout").onclick');
  const end = app.indexOf('$("guest-import").onclick', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const handler = app.slice(start, end);
  assert.ok(handler.indexOf("await cloud.signOut()") < handler.indexOf("await applyCloudSession(null)"));
  assert.match(handler, /catch\s*\{[\s\S]*退出失败，当前登录状态可能仍有效/);
  assert.doesNotMatch(handler, /finally\s*\{[\s\S]*applyCloudSession\(null\)/);
});

test("Supabase auth changes switch account-scoped local records after bootstrap", () => {
  const subscribe = app.indexOf("cloud.onAuthStateChange(session => {");
  const restore = app.indexOf("cloud.restoreSession().then(session => {");
  assert.ok(subscribe !== -1 && restore > subscribe, "subscribe before restoring the initial session");
  const authBlock = app.slice(subscribe, restore);
  assert.match(authBlock, /authCoordinator\.observe\(session\)/);
  assert.match(coordinator, /if \(!ready \|\| isBusy\(\) \|\| !hasPendingSession\) return/);
  assert.match(coordinator, /scheduledGeneration !== generation/);
  assert.match(coordinator, /nextUserId === currentUserId\(\)/);
  assert.match(coordinator, /applySession\(session\)/);
  const bootstrap = app.slice(restore, app.indexOf("setInterval(() =>", restore));
  assert.match(bootstrap, /authCoordinator\.finishBootstrap\(session\)/);
  assert.match(bootstrap, /includeRestoredSession:false/);
});

test("changing accounts immediately resets active search controls and clears contact search", () => {
  const start = app.indexOf("async function applyCloudSession(session)");
  const end = app.indexOf("async function refreshQuota", start);
  const handler = app.slice(start, end);
  assert.match(handler, /if \(currentCloudUserId !== nextUserId\) \{\s*currentCloudUserId = nextUserId;\s*cancelActiveSearch\(\)/);
  assert.match(handler, /contactSearchController\?\.abort\(\);\s*contactSearchController = undefined/);
  const cancelStart = app.indexOf("function cancelActiveSearch()");
  const cancelEnd = app.indexOf('form.elements.namedItem("mode").onchange', cancelStart);
  const cancel = app.slice(cancelStart, cancelEnd);
  assert.match(cancel, /searchGeneration\+\+/);
  assert.match(cancel, /searchInFlight = false/);
  assert.match(cancel, /\$\("search-button"\)\.disabled = false/);
});

test("browser Supabase mock implements and can emit auth state changes", () => {
  assert.match(browserMock, /onAuthStateChange\(callback\)/);
  assert.match(browserMock, /emitAuth\(session,event="SIGNED_IN"\)/);
  assert.match(browserMock, /listener\(event,session\)/);
});

test("search mode changes and form reset discard stale AI and provider status", () => {
  const modeStart = app.indexOf('form.elements.namedItem("mode").onchange');
  const resetStart = app.indexOf("form.onreset");
  const submitStart = app.indexOf("form.onsubmit", resetStart);
  assert.ok(modeStart !== -1 && resetStart > modeStart && submitStart > resetStart);
  const modeHandler = app.slice(modeStart, resetStart);
  const resetHandler = app.slice(resetStart, submitStart);
  for (const handler of [modeHandler, resetHandler]) {
    assert.match(handler, /state\.providerUsage\s*=\s*null/);
    assert.match(handler, /state\.aiStatus\s*=\s*""/);
    assert.ok(handler.indexOf('state.aiStatus = ""') < handler.indexOf("render()"));
  }
});

test("AI policy guard status is visible and states that rule-based scoring is used", () => {
  assert.match(app, /disabled_by_policy:"AI 配置未通过免费套餐校验，分析已关闭；请确认账户仍为 Workers Free 且使用批准模型。匹配评分为规则初筛。"/);
});
