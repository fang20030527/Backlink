# 博客评论外链工作流插件

Chrome/Edge Manifest V3 扩展。它在用户已登录的 Ahrefs 或 Semrush 页面中读取前端已经返回的外链 JSON，将候选 URL 写入 Google Sheets，并以半自动审核或白名单自动模式处理博客评论。

本项目没有后端、账号系统、数据库、CSV 导入或验证码处理。遇到登录、验证码、隐私同意、关闭评论、缺少网站字段或未知表单时会直接跳过。

## 安装

要求 Node.js 20+。

```bash
npm install
GOOGLE_OAUTH_CLIENT_ID=你的客户端ID npm run build
```

普通构建会拒绝测试 OAuth Client ID。只有自动化测试命令可以同时设置
`ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true`。

Google OAuth 配置步骤：

1. 在 Google Cloud 中启用 Google Sheets API。
2. 第一次可使用临时客户端 ID 构建，并在 `chrome://extensions` 开启开发者模式后加载 `.output/chrome-mv3`，由此取得稳定的扩展 ID。
3. 创建应用类型为 **Chrome Extension** 的 OAuth 客户端，并填写该扩展 ID。
4. 使用获得的 `GOOGLE_OAUTH_CLIENT_ID` 重新构建，再在扩展页点击“重新加载”。
5. Edge 版本使用 `npm run build:edge`，然后从 `.output/edge-mv3` 加载解压缩扩展。

不要把 OAuth 客户端密钥或 Service Account 私钥放进扩展。Chrome Extension OAuth 客户端只需要公开的 Client ID。

## 首次配置

1. 新建一张 Google Spreadsheet，复制其 URL 中 `/d/` 与下一个 `/` 之间的 Spreadsheet ID。
2. 打开扩展侧边栏，在“设置”连接 Google，填写 Spreadsheet ID。扩展会创建或校验：
   - `backlink_queue`
   - `published_log`
   - `discovered_domains`
3. 填写 Gemini 或 OpenAI 兼容服务的 Base URL 与 API Key。API Key 只保存在 `chrome.storage.local`，不会写入 Sheet、日志或 Side Panel 快照。
4. 在“项目”创建推广项目，设置昵称、邮箱、网站、语言、AI 模型、评论风格和 Ahrefs/Semrush 数据源。
5. 在已登录的 Ahrefs/Semrush 外链列表页面正常浏览。插件会截获该页面自己的 `fetch`/XHR 返回结果，不会合成带登录态的 API 请求。
6. 先使用“半自动审核”：插件分析页面、生成并填入内容，停在提交按钮前，由你确认。
7. 只有在明确授予候选站点权限、切换为自动模式并把域名加入白名单后，才会自动提交。

可选站点权限会在保存 AI 地址、启动工作流或填入审核内容的用户手势中申请。打包清单不会把所有网站列为必需权限。

## 日常操作

- 跳过行是大规模候选过滤的正常结果，不应反复重试。
- 自动模式同时要求精确域名白名单、表单置信度至少 0.95，以及全局/同域限速。
- 已发布页面中发现的评论者网站会进入 `discovered_domains`，随后回到所选 Ahrefs/Semrush 页面继续采集。
- 如果 Ahrefs/Semrush 改版导致适配器不再匹配，从设置页导出脱敏诊断；诊断最多保留 500 条，并遮蔽令牌、API Key 和邮箱。
- 不要在无授权的网站发布评论，不要尝试绕过登录、验证码、隐私同意或站点限制。

## 验证与打包

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
  ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
  npm run check
npm run test:e2e
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
  ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
  npm run build:edge
```

E2E 只使用虚构域名和本地/路由夹具，不调用真实 Sheets、AI 服务，也不会向第三方网站提交评论。发布前仍应在你自己的测试站点上完成一次只读采集和半自动填表冒烟测试。
