# 正麦海外客户开发助手

零依赖中文静态网站，支持 Windows 11 免安装运行和 GitHub Pages 发布。网站与本地版共用同一套页面和业务模块。

国家/地区使用 `backend/supabase/functions/_shared/markets.json` 中的统一列表（ISO 3166-1 两位代码及中英文名称）。页面支持按名称搜索、单选、全部市场全球搜索和马来西亚、阿联酋、澳大利亚、越南、沙特阿拉伯快捷选择。

## 本机使用

解压后双击 `start-windows.bat`。默认浏览器打开 `http://127.0.0.1:4173/`，关闭启动窗口即可停止。如果 4173 端口已被占用，可先在 PowerShell 设置 `$env:ZHENGMAI_PORT="4178"`，再运行 `start-windows.ps1`；服务仍只绑定本机回环地址。根目录版本会加载当前 `public-config.js`：它指向 Staging 并提供云登录入口；搜索默认仍是演示样本。Staging 数据库迁移、Edge Functions 部署和真实登录/同步/搜索验收尚未完成，因此登录入口显示不代表云端服务已可用。在这些检查通过前，请按本机演示模式使用，收藏和跟进以当前浏览器本地记录为准；不要依赖跨设备同步。若使用 `deliverables` 下生成的空 key 预览包，云端登录/同步不可用，只能使用演示搜索和本机记录。

## 在线发布

Staging 发布使用单独生成的目录，公开文件由 `site-files.json` 列出。预览目录的 Staging 公开 key 留空。获批后为目标站点配置 Staging 公开 key，并将站点来源加入 Auth 回跳和函数允许列表。打包方式见 [Staging 发布准备](./backend/deployment/staging-site/README.md)，日常操作见 [使用说明](./implementation.html)。

**当前公开站点状态（2026-11-29 复核）：** `https://gechenggugugu.github.io/zhengmai-overseas-customer-assistant/` 曾返回 HTTP 200，但部署文件与当前源码不一致，旧静态配置指向非 Staging 项目。今天在 Chrome 中观察到已打开的公开页面仍显示“真实搜索”、既有结果及 CSV 导出；当前本地源码则关闭真实搜索并使用 XLSX 导出，二者不一致。此次只观察已有页面，没有点击登录、搜索或触发操作；不把页面显示的旧结果当作 Staging 验收证据，也不要用该地址登录、搜索或验收。此前 GitHub 静态文件比对发现 `main` 上的页面、应用、同步、样式、使用说明与市场数据文件均与本地源码不同。直接修改该公开分支可能触发线上发布；只有完成后端验收、核对 Pages 来源和 Staging 配置后才考虑更新公开站点。

## 云端登录与跨设备同步

前端源码包含邮箱认证和云同步接口，`public-config.js` 配置了 Staging URL 与公开 publishable key；这只代表客户端接入已准备，不代表远端表结构、权限、函数或账号流程已验收。正式启用仍需完成 Staging 迁移、函数部署及登录、同步、真实搜索验证；这些操作已持续预授权，但必须先满足真实备份/恢复和逐项验收门槛。验收前不要依赖跨设备同步。令牌采用 PKCE + 标签页会话存储。搜索 API 密钥只存 Supabase Edge Function Secrets。访客数据须登录后主动点“导入本机记录”。详细步骤见 [backend/README.md](./backend/README.md)。

`public-config.js` 中已配置 Staging 项目 URL 和 Supabase publishable key。公开配置仍需配合数据库 RLS 使用。真实搜索开关 `liveSearchEnabled` 当前为关闭状态；只有 Staging 数据库、Edge Functions、服务端配置和真实来源验收完成后才可开启。仅有项目 URL 不代表搜索服务已部署，关闭时界面会阻止真实搜索与联系人请求，不会发起网络调用。真实搜索失败不会回退到演示数据。联系人挖掘仅对真实企业按需开放，并复用同一登录保护接口及搜索额度。演示公司的名称、联系方式和 `.example` 链接都是虚构样本。

**免费套餐可用性限制：**Supabase Free 项目在低活跃时可能于 7 天后暂停；若云端登录或同步不可用，项目所有者需先在 Supabase Dashboard 手动恢复项目。Free 不含自动备份，必须自行定期创建并验证逻辑备份。本项目接受免费套餐的暂停与手动恢复限制，不通过升级套餐解决；恢复后仍应确认 Auth、数据库和函数健康状态。详见 [Supabase Free 套餐说明](https://supabase.com/docs/guides/deployment/going-into-prod#free-plan).

## 验证

安装 Node.js 后运行 `node --test tests/*.test.mjs`。应用与 Windows 启动不依赖 Node.js；Node 仅运行开发测试。
