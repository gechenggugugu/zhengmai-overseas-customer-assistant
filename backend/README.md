# 云端搜索与客户同步后端

前端仍由同一套 `index.html`、`app.mjs` 和 `services.mjs` 驱动。Windows 启动器与静态网站均加载这些文件；只有填写 Supabase 项目配置后，登录、跨设备同步和真实搜索接口才会启用。

## Supabase Free 运行边界

Free 项目在低活跃时可能于 7 天后暂停，且没有自动数据库备份。暂停会使 Auth、云端记录同步和 Edge Functions 暂时不可用；项目所有者需要在 Dashboard 手动恢复并核验服务健康。本项目通过定期手动逻辑备份控制数据恢复风险，接受免费套餐可能暂停的可用性限制，不升级 Pro 或购买 PITR。依据：[Supabase Free Plan](https://supabase.com/docs/guides/deployment/going-into-prod#free-plan)、[数据库备份](https://supabase.com/docs/guides/platform/backups)。

## 组件

- Supabase Auth：邮箱与密码登录；用户记录按 Auth 用户 ID 隔离。
- Supabase Postgres：`lead_records` 存储收藏、跟进状态、备注、历史和线索内容；SQL 启用 RLS，只允许用户访问自己的行。
- Supabase Postgres：本地配额策略为普通账号每日 5 次、管理员每日 60 次、经独立授权的专属账号每日不限，全项目月度共享上限 1000 次。迁移 00250 先移除 `lead_records` 的危险表级权限和旧额度 RPC 客户端执行权；数据库历史以 Staging 实际核验为准。所有变更均须保留客户资料、收藏、跟进和额度历史。
- 额度按 UTC 统计，按“预扣、成功确认、失败退款”三阶段处理；请求 UUID 在数据库流水中唯一，同一预留不能重复扣款或退款。月度项目计数行加锁后才预扣，防止并发超过上限。搜索失败、超时、供应商 HTTP 错误、JSON/结果无效和用户取消会退款；进程中断时预留 5 分钟后释放。取消发生在供应商已收到请求之后，应用额度会退回，但供应商是否计费由其规则决定。
- 配额界面显示今日已用/剩余、本月全项目已用/剩余、UTC 重置时间、专属账号授权状态及供应商返回的 API Credits。管理入口只有可信管理员身份才显示；数据库写 RPC 从 Auth 的 `raw_app_meta_data.role` 再校验管理员，浏览器不能直接调用管理写 RPC。管理员每日固定 60 次；可将月度上限设为 1–1000 次。
- 搜索结果缓存 6 小时，按规范化查询和供应商的 SHA-256 键复用；缓存仅对 Edge Function 的服务端角色开放，不缓存联系人挖掘结果。缓存命中仍消耗应用搜索额度，但不会新发起供应商搜索。供应商结果另按公司标题及网站主机名去重。缓存不可用时退回正常搜索，不影响结果。
- Supabase Edge Function：`leads-search` 验证登录用户，生成/校验每次搜索的 UUID 请求编号，使用同一编号调用预留、确认、退款 RPC，再请求搜索 API 适配器。重复提交相同编号不会再次调用供应商；页面每次新的搜索动作生成新编号。密钥以函数环境变量保存。
- 搜索失败时返回稳定诊断码与不含内部细节的提示；函数日志按请求 ID 记录认证、额度、provider 阶段及错误分类，不记录令牌、密钥、请求内容、用户 ID、供应商 URL 或异常文本。provider 错误码包括 `search_provider_timeout`、`search_provider_http_error`、`search_provider_invalid_json`、`search_provider_not_configured`、`search_provider_not_allowed` 和 `search_internal_error`。
- 搜索供应商适配器：需选择并获准使用的搜索 API，提供兼容的 POST 接口，接收前端查询并返回 `{ "leads": [...] }`。若供应商响应格式不同，在函数中实现对应适配。结果必须保留可核验来源 URL；缺少来源的记录会被丢弃。
- 国家/地区在 `supabase/functions/_shared/markets.json` 统一配置，包含 249 个 ISO 3166-1 两位代码及中英文名称。前端传代码，函数可兼容旧的中文或英文名称输入。Tavily 收到其支持地区的英文国家名；其他地区仍通过关键词搜索，未选市场则不指定国家。
- Tavily 请求使用 `search_depth:"basic"` 和 `include_usage:true`，每次搜索/联系人操作只发一条 Basic 查询；界面只显示供应商响应中可验证的 `usage.credits`，未返回时显示“未提供”。本项目按零付费策略只建议使用 Tavily Researcher Free：官方当前列出每月 1,000 Credits、无需信用卡，Basic Search 每次 1 Credit；额度用完后请求暂停到下月重置，除非账户主动升级或启用 PAYG。应用月共享额度目标为 1,000 次；只有供应商 key 未被应用外的其他调用共用时才与免费额度名义匹配，不能据此保证供应商账户剩余额度。不得添加付款方式、启用 PAYG/自动充值或购买套餐。可选 AI 增强的 `AI_API_*` 也保持未配置，除非另有已验证的零付费来源。详见 [Tavily 定价](https://www.tavily.com/pricing)、[计费与额度](https://help.tavily.com/articles/8298987937-billing-credits-usage-limits) 和[客户应用许可](https://help.tavily.com/articles/5880393096-permitted-use-customer-applications)。

`leads-search` 也支持 `{ "action":"contacts", "company":{"name":"...","website":"...","market":"MY"} }` 联系人搜索请求。它使用相同的预留、成功确认、失败退款流程，然后只发一条 Tavily Basic 查询。相同请求编号重复提交会返回冲突，不会再次请求供应商。采购职位优先，同时覆盖 Owner、Founder、Managing Director、CEO。仅当公开搜索结果文本同时包含目标公司、支持职位和可识别姓名时返回候选；社交链接必须来自 LinkedIn/Facebook 结果页，邮箱必须出现在结果摘要中，电话仅从带 phone/tel/call 标签的摘要提取。结果均为待核实候选，需人工打开证据来源确认。

真实搜索目前不会使用示例客户。未配置后端、未登录或未配置搜索供应商时，真实搜索明确失败；演示样本继续标为模拟数据。供应商已接收请求但响应超时的情况下，应用额度仍会退回；供应商自身是否已计费由供应商规则决定。

## 数据隔离和同步

迁移文件 `supabase/migrations/20261126000100_lead_records.sql` 创建逐用户表和四项 RLS 策略。目标部署后，浏览器用用户 JWT 读取自己的额度状态和客户记录；`leads-search` 与 `quota-admin` Edge Function 验证用户 JWT 后，由服务端密钥调用预扣/确认/退款和管理员写 RPC。数据库从 Auth 的可信 `raw_app_meta_data.role` 再核验管理员。service-role 密钥不得加入 `public-config.js`。

登录设备在本机保存自己的会话与缓存，登录时拉取云端记录并按数据库时间合并，修改后立即上传；页面保持打开时每 60 秒和窗口重新变为活动状态时检查一次云端变化。退出登录不删除云端记录。本机访客数据留在访客存储区，不自动上传给某个账户。

同步请求绑定发起时的账号。同一条记录连续编辑时按顺序提交，迟到的响应不会覆盖本机较新的编辑。切换账号后，旧账号的同步和额度响应会被丢弃。本地回归覆盖延迟响应与账号切换，跨电脑同步仍需在 Staging 发布后实测。

云端读取按账号内的记录键分批取回。达到 API 单次返回上限时会继续读取剩余记录。若后续批次失败，同步会显示错误，不会把读取到的部分数据当成一次完整同步。

已同步过的线索按数据库的原始更新时间戳做条件保存。另一台电脑已写入新版本时，详情显示云端现有内容，并在本机保留被拦截的跟进修改供核对。这个行为使用现有表和 RLS，无需添加迁移。

## Staging 部署准备（当前未执行）

唯一允许的远端目标是 Supabase Staging `tcpwezjcuzuawvijqukl`。本地报告记录的旧只读结果不是当前状态证明；真实数据库目录、额度历史、迁移账本、函数版本及 Secrets 状态都必须在后续获批核查中重新确认。当前 PostgreSQL Session Pooler TLS/备份问题未解决，真实备份与独立恢复验证未完成，因此数据库升级门关闭。身份无关授权注册表迁移仅为本地候选，尚未部署。

**不要使用**历史目录 [`backend/deployment/quota-rollout/README.md`](deployment/quota-rollout/README.md) 或 Staging 目录中的旧 SQL 生成器：前者保留历史远端命令及私有身份材料，后者拼接旧身份绑定迁移和旧额度假设，均已封存，仅可作为本地历史回归测试输入。不得复制其 SQL 输出到 Staging。当前状态和备份门见 [`backend/deployment/staging-quota/README.md`](deployment/staging-quota/README.md)。

后续顺序：先解决 Staging 数据库安全连接；按只读清单复核 catalog/额度；创建最小快照并通过独立 PostgreSQL 恢复验证；然后依据已核实的远端结构与迁移历史，编写并审查一份精确的最小变更方案。不得直接重放旧身份绑定迁移，也不得把新环境候选顺序当作 Staging 实际迁移顺序。用户已对既定 Staging 范围内的数据库变更、Edge Functions 部署、Secrets 修改和网站发布持续预授权，技术门通过后无需逐项询问；预授权不豁免备份/恢复门、不允许扩大范围或访问 Production。付费支出必须另获明确授权。不得运行 `supabase db push`，不得把私有部署包、数据库密码、Secret 或 service-role key 放入公开网站文件。

Staging 部署前只核对所需 Secrets 名称/存在状态，不读取或记录值；函数源码来自 `backend/supabase/functions/`。此前的 OPTIONS/HTTP 状态不能证明部署源码、身份验证、Secrets 或真实搜索正常。

添加 `SEARCH_API_KEY` 前，owner 必须在 Tavily Dashboard 确认账户仍是 Researcher Free、未启用 PAYG/自动充值，且此 key 专用于本应用；否则保持搜索 key 未配置并让真实搜索维持关闭。不得为避免额度耗尽而切换至付费供应商，也不得因应用月限额为 1,000 就假设共用的 Tavily key 不会产生费用。

### Edge Functions 配置依赖（仅变量名）

以下清单按当前函数源码整理，不代表 Staging 已配置这些项，也不包含任何值：

| 变量 | 用途 | 要求 |
| --- | --- | --- |
| `SUPABASE_URL` | 两个函数连接目标项目并校验登录会话 | 必需；运行时固定校验为 `https://tcpwezjcuzuawvijqukl.supabase.co`；其他目标在发送 Auth、RPC 或数据库请求前被拒绝 |
| `SUPABASE_ANON_KEY` | 两个函数调用 Auth `/user` 验证来访会话 | 必需；只能用于服务端会话验证 |
| `SUPABASE_SERVICE_ROLE_KEY` | 搜索函数进行配额结算/缓存读写；管理函数调用管理 RPC | 必需；仅存 Supabase 函数 Secrets，不得进入网站文件 |
| `SEARCH_API_KEY` | 搜索供应商认证 | `leads-search` 真实搜索必需 |
| `SEARCH_PROVIDER` | 搜索供应商选择；省略时使用 `tavily` | 当前零付费部署只允许 Tavily；任何其他值都在配额预扣及搜索供应商请求前拒绝 |
| `AI_API_URL`、`AI_API_KEY`、`AI_MODEL`、`AI_FREE_PLAN_CONFIRMED` | 可选的线索匹配与邮件草稿增强 | 零付费 Staging 保持未配置；只接受 Cloudflare 官方 Chat Completions URL 与当前已核实的 Free 可用模型；账户所有者未在 Dashboard 确认仍为 Workers Free 并显式设 `AI_FREE_PLAN_CONFIRMED=true` 时，服务端不发送 AI 请求或 key |
| `APP_ORIGINS` | 两个函数允许的额外浏览器来源，逗号分隔 | 正式站点来源必需加入；本机默认仅含 `http://127.0.0.1:4173` |

两函数在 `config.toml` 中关闭平台自动 JWT 门控，但各自在处理器内验证 Bearer 会话；不能据此省略验证或把 CORS 来源设为任意站点。CORS 响应允许当前 SDK 常用头以及重试/可选 trace-context 头；浏览器当前没有启用 trace propagation。Windows 本地启动默认端口被占用时可设 `ZHENGMAI_PORT`；若需从备用端口调用真实搜索，须先在获批的 Staging 函数 `APP_ORIGINS` 中精确加入对应 `http://127.0.0.1:<端口>`。这只是后端配置准备说明，本地变更不代表已修改 Staging Secrets。

确认 `public-config.js` 的 `supabaseUrl` 和 publishable key 指向目标项目。公开配置可提交，但不能放 secret key、service-role key、搜索 API key 或数据库密码。`liveSearchEnabled` 必须保持 `false`，直到 Staging 数据库、Edge Functions、服务端配置及真实来源验收均完成；仅凭项目 URL 拼出函数地址不能表示服务可用。管理员身份仅用 Auth `app_metadata.role=admin`，数据库从 `raw_app_meta_data.role` 再核验。

浏览器会通过 Supabase JS SDK 使用 PKCE，令牌只存于 `sessionStorage`，关闭标签页后需要重新登录。此设置缩短会话持久性，但前端令牌仍可能被同源 XSS 读取；请继续保持依赖最少、对所有动态文本做转义，并配置严格 CSP。访客本地记录在用户登录后会显示显式导入按钮，只有点击后才合并到该账号。

只有在 Staging 函数和数据库均经批准部署后，才验证管理员配置与跨设备同步。管理员经 `quota-admin` Edge Function 操作，数据库再验证 `auth.users.raw_app_meta_data.role`；浏览器只能读取当前用户额度，不能直接预扣、确认、退款或调用管理员写 RPC。最终验收须用测试账号在两台设备登录，验证收藏和跟进同步。

## 最终部署核对清单

### 部署前

- [ ] 核对 Staging 项目 ID 与 `public-config.js` 一致，并确认当前迁移历史；不假设迁移账本或任何迁移已执行。
- [ ] 只读检查额度表 RLS、`consume_search_daily_limit()` 是否仍存在，并按文件内容核对历史上被统称为 004–006 的迁移组。该组的旧管理员收口文件含身份绑定逻辑且保持私有排除；公开源中的身份中性授权候选是另一独立文件，不能用旧简称推断它的执行状态或顺序。一次性身份绑定数据变更不属于结构迁移，不得进入公开迁移清单。
- [ ] 若单独批准专属额度授权，使用独立 owner 控制的授权注册表；账号身份值不得进入报告、公开仓库或网站文件。
- [ ] 候选 owner 标记只能由可信服务端通过 Auth Admin API 写入受保护的 `app_metadata`；不得使用用户可编辑的 `user_metadata` 或浏览器端 key。Dashboard 是否支持编辑此字段尚未核实，设置操作须先有不输出账号 metadata/凭据的可审查流程。操作顺序和备份门见 [`staging-quota/README.md`](deployment/staging-quota/README.md)。
- [ ] 确认管理员来自 Auth `app_metadata.role=admin` / 数据库 `raw_app_meta_data.role=admin`。普通账号不得有预扣、确认、退款或管理员写 RPC 权限。
- [ ] 确认 Staging 迁移基线，不重放已有迁移；客户资料、收藏、跟进及额度历史不得被删除或重置；先完成经验证备份和恢复。私有部署文件须从公开网站上传集和公开仓库排除。
- [ ] 先通过 Staging 真实备份与独立恢复门；按持续预授权执行门槛通过后的 Staging 数据库迁移、Edge Function 部署、Secrets 修改和网站发布，无需重复询问。专属额度目标身份须从受信任 Auth 上下文独立核实；任何付费服务仍须新的明确授权。

### 发布后验证

- [ ] 普通账号每日上限为 5，管理员为 60，已获 owner 授权的专属账号为每日不限；三者均受共享月度 1000 次上限约束。
- [ ] 两个 Edge Function 可验证用户会话；前端不能直接执行预扣、确认、退款或管理员写 RPC，浏览器配置和响应中不含 service-role 密钥。
- [ ] 在低风险测试窗口验证并发不会突破月上限；成功确认只记一次，失败/超时/取消退款仅一次，重复 `request_id` 不重复搜索或重复退款。
- [ ] 检查原客户资料、收藏、跟进记录仍可读取，RLS 仍将每个账号限制为自己的记录。
- [ ] 如专属账号核验或迁移失败，停止发布，不改 Auth 邮箱、密码或角色来绕过核验；先核对 Auth 记录和数据库迁移状态。

## 回滚预案

- 不要把旧文档里的“006/007”当作可执行文件名：它们混合指代管理员权限收口和一次性身份绑定数据。公开/自动迁移只保留身份中性的结构候选；一次性身份配置继续隔离，不得盲目重放。若 Edge Function 或页面发布失败，先回退静态前端/函数版本，保持数据库中旧管理 RPC 仍被撤销；此时管理员界面可能暂不可用，搜索额度流程不应退回旧 `consume_search_daily_limit()`。
- 若 006 因依赖、权限或 schema 状态不符而失败，PostgreSQL 事务会阻止该迁移落地。不要用 `CASCADE` 或手工删除对象；先核对依赖，再准备新的向前修复迁移。
- 迁移成功后不要重放 `20261127000100_search_quota_policy_cache.sql`、`20261127000200_search_quota_server_access.sql` 或旧的身份相关管理员收口迁移，也不要把月度限制重置到旧的 150。不要删除/重建业务表作为回滚方式。项目已有既定 Staging 工作范围的持续预授权，但只有真实备份与独立恢复、远端只读对账、精确 SQL 审查及安全预检全部通过后，才可继续执行；门槛通过后无需重复询问。Production、超出既定 Staging 范围或任何付费操作不在此授权内。
- 若专属账号授权需要撤销，应通过已部署的 owner-only 授权撤销流程；不要手改 Auth 用户或删除额度历史。该入口只有数据库确认的 owner 可用，并原子清除活动绑定、撤销授权及留审计。当前候选尚未部署，不能把本地 UI/迁移当作线上可用。

## 本地验证

从项目根目录用 Node.js 22（与 CI 保持一致）或更高版本 运行 `node --test tests/*.test.mjs`。若要运行实际 SQL 测试，将 `QUOTA_TEST_PGLITE_PATH` 指向本机 PGlite 0.3.14 的 `dist/index.js`，然后运行同一命令。测试使用内存数据库和模拟的 Auth、搜索供应商，不连接 Supabase。

发布前也应使用 Deno 检查两个函数的类型并运行本机 HTTP 测试：

```powershell
deno check --no-config --no-remote backend/supabase/functions/leads-search/index.ts backend/supabase/functions/quota-admin/index.ts
deno test --no-config --allow-net=127.0.0.1 tests/edge-deno-smoke.mjs
```

HTTP 测试使用本机 Deno 服务器及模拟上游，检查会话、来源链接、成功确认、错误退款、零付费供应商白名单和管理员权限。Tavily 按发布时间窗口过滤。真实上线仍需 Staging 端到端验收。[Tavily Search API](https://docs.tavily.com/documentation/api-reference/endpoint/search)

可选 AI 仅补充评分、匹配理由和英文草稿。返回项必须对应实际发给模型的来源。AI 请求不另传联系字段，搜索摘要仍作为输入证据。模型不可用时保留搜索供应商结果和规则初筛，不修改原始来源或联系方式。真实搜索界面会分别标明 AI 分析已完成、未配置、暂不可用、未匹配，旧缓存中没有状态标记时显示“未知”；未完成 AI 分析时不得将规则初筛表述为 AI 评分。`AI_API_*` 只可配置为已经确认不产生费用的服务；否则保持未配置。

零付费 AI 候选：Cloudflare Workers AI 的 OpenAI 兼容 Chat Completions。当前 Edge Function 仅接受 `https://api.cloudflare.com/client/v4/accounts/<32位账户ID>/ai/v1/chat/completions` 和 `@cf/zai-org/glm-4.7-flash`；其他主机、路径或模型不会收到 key。还必须在服务端设置 `AI_FREE_PLAN_CONFIRMED=true`，否则即使 API URL/key/model 已配置，也不会请求 AI。该开关只是账户所有者确认标记，不会自动读取/证明 Cloudflare 套餐或账单设置；设为 true 前须由账户所有者在 Dashboard 确认账户处于 Workers Free，未启用 Workers Paid/预付额度。**2026-11-29 核对官方资料：**Workers Free 每日有 10,000 Neurons 免费额度，超限请求会失败；Workers Paid 虽含同样每日额度，但套餐起价为每月 5 美元，超额还会按模型计费。因此本项目不得升级 Paid 或购买预付额度；只要套餐状态不能确认或改成付费状态，就应撤销 `AI_FREE_PLAN_CONFIRMED`，保持 AI 不请求。`@cf/zai-org/glm-4.7-flash` 当前仍在官方列出的 Free 可用模型中，模型页标注 Zero Data Retention。当前项目未创建 Cloudflare 账户、未配置或测试令牌。官方依据：[Workers AI Free额度及 Paid 超额计费](https://developers.cloudflare.com/workers-ai/platform/pricing/)、[Paid 套餐起价与 Free 可用模型](https://developers.cloudflare.com/changelog/post/2026-07-28-models-require-workers-paid/)、[OpenAI兼容接口及JSON输出](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/)、[GLM-4.7-Flash模型与数据留存说明](https://developers.cloudflare.com/workers-ai/models/glm-4.7-flash/)、[API令牌权限](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)。

真实搜索和联系人挖掘失败时会在页面显示请求编号，便于管理员关联函数诊断日志。只有后端确认退款时才显示额度已退回。结算不明或网络断开时，可先刷新额度再决定是否重试。

## Tavily 免费方案

项目策略是零付费：仅使用 Tavily Researcher Free，不绑定付款方式、不打开 Pay-as-you-go (PAYG) 或自动充值、不购买套餐。**2026-11-29 核对官方页面：**免费计划每月提供 1,000 Credits、无需信用卡；Basic Search 消耗 1 Credit；免费额度用尽后请求停止，只有账户所有者主动启用 PAYG 才会继续产生按量费用。官方允许 Free Researcher 用于客户应用及商业用途，但免费服务按现状提供、无支持/担保，额度或功能可能变化。启用搜索前必须由账户所有者再次确认计划与 PAYG 状态；代码中的每月应用限额不能控制该供应商账号在其他应用中的用量。

应用每次搜索/联系人操作只发一条 Tavily Basic 查询。应用侧每月共享上限目标为 1,000 次，因此在 key 专用于本应用且没有其他调用时，名义上与免费 Credits 对齐；其他系统、测试或共用 key 的请求会消耗同一供应商额度，应用侧配额不等于 Tavily 账户余额。额度耗尽的供应商错误会走既有失败退款流程，不会切换到付费供应商或演示数据。可选 AI 增强 API 也不得配置为收费来源。官方依据：[定价](https://www.tavily.com/pricing)、[额度与计费](https://help.tavily.com/articles/8298987937-billing-credits-usage-limits)、[客户应用许可](https://help.tavily.com/articles/5880393096-permitted-use-customer-applications)。

这些云服务设置需要所有者登录并操作。本次未创建 Supabase 项目、执行线上迁移、部署函数、启用收费功能或填入任何密钥。

更多安全背景：[Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)、[API keys](https://supabase.com/docs/guides/getting-started/api-keys)、[Edge Function 部署](https://supabase.com/docs/guides/functions/deploy)。

