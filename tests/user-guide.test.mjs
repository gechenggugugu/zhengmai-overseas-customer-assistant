import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";

const guide = readFileSync(resolve(import.meta.dirname, "../implementation.html"), "utf8");
const readme = readFileSync(resolve(import.meta.dirname, "../README.md"), "utf8");
const backend = readFileSync(resolve(import.meta.dirname, "../backend/README.md"), "utf8");
const ciWorkflow = readFileSync(resolve(import.meta.dirname, "../.github/workflows/ci.yml"), "utf8");

test("user guide distinguishes quota policy from pending Staging acceptance", () => {
  assert.match(guide, /普通账号默认每日最多搜索 5 次/);
  assert.match(guide, /管理员每日最多 60 次/);
  assert.match(guide, /每月最多 1000 次/);
  assert.match(guide, /Staging 后端部署和真实搜索验收尚未完成/);
});

test("user guide explains contact verification and the free provider credit boundary", () => {
  assert.match(guide,/系统不会验证邮箱或电话是否可用/);
  assert.match(guide,/这个标记只记录你的核实操作/);
  assert.match(guide,/Tavily Researcher Free/);
  assert.match(guide,/免费月额度用完后搜索会停止，不会自动切换为付费服务/);
  assert.match(guide,/应用内的 1000 次月上限不代表供应商账户的实时剩余额度/);
});

test("user guide documents owner-only quota identity controls and the pending deployment gate", () => {
  assert.match(guide,/专属额度管理（仅账号所有者）/);
  assert.match(guide,/普通管理员不会看到此入口/);
  assert.match(guide,/在同一数据库事务中撤销/);
  assert.match(guide,/Staging 尚未完成备份、迁移和部署/);
});

test("user guide documents the local alternate port and loopback limit", () => {
  assert.match(guide, /ZHENGMAI_PORT/);
  assert.match(guide, /加入 Staging 函数允许列表/);
  assert.match(guide, /127\.0\.0\.1.*只代表当前这台电脑/s);
});

test("user guide documents the real Excel workbook export", () => {
  assert.match(guide, /导出 Excel/);
  assert.match(guide, /\.xlsx 工作簿/);
  assert.doesNotMatch(guide, /导出 CSV/);
});

test("user guide accurately describes the five email draft types and AI/local-template boundary", () => {
  assert.match(guide, /首次开发、二次跟进、产品推荐、OEM\/ODM 合作或报价跟进/);
  assert.match(guide, /其他类型目前由本地规则模板生成，不调用 AI 服务/);
  assert.match(guide, /不会默认声称双方已经联系或已经报价/);
  assert.match(guide, /不会代发邮件/);
});

test("README does not promise Staging sync before backend acceptance", () => {
  assert.match(readme, /数据库迁移、Edge Functions 部署和真实登录\/同步\/搜索验收尚未完成/);
  assert.match(readme, /不要依赖跨设备同步/);
  assert.match(readme, /Supabase Free 项目在低活跃时可能于 7 天后暂停/);
  assert.match(readme, /Free 不含自动备份/);
  assert.doesNotMatch(readme, /登录后修改会同步到 Staging/);
  assert.match(backend, /Free 项目在低活跃时可能于 7 天后暂停/);
  assert.match(backend, /没有自动数据库备份/);
  assert.match(backend, /不升级 Pro 或购买 PITR/);
});

test("README warns that the existing public Pages deployment is stale and not Staging evidence", () => {
  assert.match(readme, /当前公开站点状态（2026-11-29 复核）/);
  assert.match(readme, /旧静态配置指向非 Staging 项目/);
  assert.match(readme, /仍显示“真实搜索”、既有结果及 CSV 导出/);
  assert.match(readme, /不要用该地址登录、搜索或验收/);
});

test("backend local test instructions match the CI Node version", () => {
  assert.match(ciWorkflow, /node-version:\s*22/);
  assert.match(backend, /Node\\.js 22（与 CI 保持一致）或更高版本/);
});
