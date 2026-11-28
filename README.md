# 正麦海外客户开发助手

零依赖中文静态网站，支持 Windows 11 免安装运行和 GitHub Pages 发布。网站与本地版共用同一套页面和业务模块。

国家/地区使用 `backend/supabase/functions/_shared/markets.json` 中的统一列表（ISO 3166-1 两位代码及中英文名称）。页面支持按名称搜索、单选、全部市场全球搜索和马来西亚、阿联酋、澳大利亚、越南、沙特阿拉伯快捷选择。

## 本机使用

解压后双击 `start-windows.bat`。浏览器打开 `http://127.0.0.1:4173/`，关闭启动窗口即可停止。此公开分支的 `public-config.js` 将 Staging publishable key 留空，云登录入口尚不可用。搜索默认使用演示样本；真实搜索还需完成数据库权限/迁移、Edge Functions 与免费供应商配置，并通过真实 Staging 验收。当前收藏和跟进保存在浏览器本地，不保证跨设备同步。`deliverables` 下的空 key 预览包同样只支持演示搜索和本机记录。

## 在线发布

Staging 发布使用单独生成的目录，公开文件由 `site-files.json` 列出。预览目录的 Staging 公开 key 留空。获批后为目标站点配置 Staging 公开 key，并将站点来源加入 Auth 回跳和函数允许列表。打包方式见 [Staging 发布准备](./backend/deployment/staging-site/README.md)，日常操作见 [使用说明](./implementation.html)。

**当前公开站点状态（2026-11-28 核查）：** `https://gechenggugugu.github.io/zhengmai-overseas-customer-assistant/` 返回 HTTP 200，但部署文件与当前源码不一致；其静态公开配置指向非 Staging 项目。不要用该地址进行 Staging 登录、搜索或其他验收。核查只读取了 GitHub 静态文件，没有请求 Supabase API。GitHub 仓库默认分支是 `main`，仓库 README 声称 Pages 从 `main` 根目录发布；只读比对发现 `main` 上的页面、应用、同步、样式、使用说明与市场数据文件都与当前本地源码不同。直接修改该公开分支可能触发线上发布。更换线上配置或发布更新属于正式网站发布，须先完成后端验收、核对 Pages 来源并取得明确批准。

## 云端登录与跨设备同步

前端代码包含邮箱认证和云同步接口，但此公开分支故意将 `public-config.js` 中的 Staging publishable key 留空；登录和同步尚不可用或未验收。即使本机另有 Staging 配置，也不能证明远端数据库权限和函数已部署。令牌采用 PKCE + 标签页会话存储。访客数据须登录后主动点“导入本机记录”。详细步骤见 [backend/README.md](./backend/README.md)。

本分支 `public-config.js` 不含 Staging publishable key，也不含搜索供应商密钥或 service-role key。搜索 API key 只应配置为 Edge Function Secret；线上 Secrets 状态和真实搜索均未验收。零付费搜索仅接受 Tavily Free 配置，不会切换到收费供应商或演示数据。联系人挖掘复用登录保护接口及搜索额度。演示公司的名称、联系方式和 `.example` 链接都是虚构样本。

## 验证

安装 Node.js 后运行 `node --test tests/*.test.mjs`。应用与 Windows 启动不依赖 Node.js；Node 仅运行开发测试。

