import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";

const app = readFileSync(resolve(import.meta.dirname, "../app.mjs"), "utf8");
const coordinator = readFileSync(resolve(import.meta.dirname, "../auth-session-coordinator.mjs"), "utf8");
const browserMock = readFileSync(resolve(import.meta.dirname, "../tests/browser-test-mock.js"), "utf8");
const browserTestServer = readFileSync(resolve(import.meta.dirname, "../tests/browser-test-server.mjs"), "utf8");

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

test("auth password autocomplete reflects sign-in versus account creation", () => {
  const signInStart = app.indexOf('$("cloud-auth-form").onsubmit');
  const signUpStart = app.indexOf('$("cloud-signup").onclick');
  const signOutStart = app.indexOf('$("cloud-signout").onclick');
  assert.ok(signInStart !== -1 && signUpStart > signInStart && signOutStart > signUpStart);
  const signIn = app.slice(signInStart, signUpStart);
  const signUp = app.slice(signUpStart, signOutStart);
  assert.ok(signIn.indexOf('autocomplete = "current-password"') < signIn.indexOf("new FormData"));
  assert.ok(signUp.indexOf('autocomplete = "new-password"') < signUp.indexOf("new FormData"));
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

test("browser search fixtures are labeled synthetic and cannot launch real contact discovery", () => {
  assert.match(browserTestServer,/browserTestMode:true/);
  assert.match(app,/config\.browserTestMode \? "浏览器模拟搜索（仅测试）"/);
  assert.match(app,/浏览器合成测试/);
  assert.match(app,/结果由本地合成接口生成，不代表真实搜索或 Staging 验收/);
  assert.match(app,/contactSearchAvailable = lead\.sourceType === "live" && !config\.browserTestMode/);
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

test("special quota identity controls are owner-only and submit no identity to ordinary admin endpoints", () => {
  const html = readFileSync(resolve(import.meta.dirname, "../index.html"), "utf8");
  assert.match(html,/id="special-quota-form" hidden/);
  assert.match(html,/name="userId" autocomplete="off"/);
  assert.match(app,/ownerForm\.hidden = quota\?\.is_quota_owner !== true/);
  const handlerStart = app.indexOf('$("special-quota-form").onsubmit');
  const handlerEnd = app.indexOf("function showDetail",handlerStart);
  const handler = app.slice(handlerStart,handlerEnd);
  assert.match(handler,/state\.quota\?\.is_quota_owner !== true/);
  assert.match(handler,/cloud\.authorizeSpecialQuotaUser\(userId, reason\)/);
  assert.match(handler,/cloud\.revokeSpecialQuotaUser\(userId, reason\)/);
  assert.match(handler,/notify\("操作未完成：请确认所有者权限、数据库迁移状态和目标账号后重试。"\)/);
  assert.doesNotMatch(handler,/console\.(?:log|error|warn)|notify\([^\n]*userId/);
});

test("contact discovery stays evidence-linked, unverified by default, and persists manual verification", () => {
  const detailStart = app.indexOf('const contactBlock =');
  const searchStart = app.indexOf('$("find-contacts").onclick');
  const verifyStart = app.indexOf('$("detail-body").querySelectorAll("[data-contact-verify]")');
  const draftStart = app.indexOf('$("draft").onclick', verifyStart);
  assert.ok(detailStart !== -1 && searchStart > detailStart && verifyStart > searchStart && draftStart > verifyStart);
  const display = app.slice(detailStart,searchStart);
  const search = app.slice(searchStart,verifyStart);
  const verify = app.slice(verifyStart,draftStart);
  assert.match(display,/contactSearchAvailable \? "" : "disabled"/);
  assert.match(display,/证据来源：.*contact\.evidenceSource/);
  assert.match(display,/contact\.verificationStatus \|\| "待核实"/);
  assert.match(display,/人工核实后标记已核实/);
  assert.match(search,/searchCompanyContacts\(lead, request\.signal\)/);
  assert.match(search,/prior\?\.verificationStatus === "已核实"/);
  assert.match(search,/contactsSearchedAt:result\.searchedAt/);
  assert.match(search,/contactSearchStatus:contacts\.length \? "待核实" : "未找到"/);
  assert.match(search,/updateRecord\(lead, \{contactSearchError:error\.message\}\)/);
  assert.match(verify,/verificationStatus:button\.dataset\.status/);
  assert.match(verify,/verifiedAt:button\.dataset\.status === "已核实" \? new Date\(\)\.toISOString\(\) : ""/);
  assert.match(verify,/updateRecord\(lead, \{contacts\}\)/);
});
