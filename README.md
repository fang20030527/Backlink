# 博客评论外链工作流插件

Chrome/Edge Manifest V3 扩展。当前版本把 Semrush 外链采集、外链库筛选和博客评论发布拆成三个独立阶段。用户手动登录 Semrush 官方站或第三方镜像后，插件只控制用户明确选择并授权的标签页，捕获页面已经收到的 `backlinks/webapi2` JSON；采集结束不会自动启动发布。

本项目没有后端、账号系统、Excel/CSV 导入或验证码处理，也不会绕过登录、403、隐私同意、iframe 表单或站点限制。当前新采集流程仅支持 Semrush，尚不包含 Ahrefs。

## 安装

要求 Node.js 20+。

```bash
npm install
GOOGLE_OAUTH_CLIENT_ID=你的Chrome扩展客户端ID \
  GOOGLE_WEB_OAUTH_CLIENT_ID=你的Web客户端ID \
  npm run build
```

普通构建会拒绝测试 OAuth Client ID。只有自动化测试命令可以同时设置
`ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true`。测试构建会写入
`.output-test/`，不会覆盖 `.output/` 中供浏览器加载的正式构建。

Google OAuth 配置步骤：

1. 在 Google Cloud 中启用 Google Sheets API。
2. 第一次可使用临时客户端 ID 构建，并在 `chrome://extensions` 开启开发者模式后加载 `.output/chrome-mv3`，由此取得稳定的扩展 ID。
3. 创建应用类型为 **Chrome Extension** 的 OAuth 客户端，并填写该扩展 ID。
4. 为不支持 Chrome 原生身份凭据的兼容浏览器创建 **Web 应用** OAuth
   客户端，并把 `chrome.identity.getRedirectURL('google')` 返回的地址添加为
   已获授权的重定向 URI。
5. 使用获得的 `GOOGLE_OAUTH_CLIENT_ID` 和
   `GOOGLE_WEB_OAUTH_CLIENT_ID` 重新构建，再在扩展页点击“重新加载”。
6. Edge 版本使用 `npm run build:edge`，然后从 `.output/edge-mv3` 加载解压缩扩展。

不要把 OAuth 客户端密钥或 Service Account 私钥放进扩展。两个 OAuth
客户端都只向扩展提供公开的 Client ID。

## 首次配置

1. 打开扩展侧边栏，在“设置”选择数据存储：
   - **本地 Excel（默认）**：运行时数据保存在当前浏览器的 IndexedDB，不连接 Google API；需要备份时点击“导出 Excel”。
   - **Google Sheets**：连接 Google，并填写 Spreadsheet ID。
2. Google Sheets 模式会创建或校验：
   - `backlink_queue`
   - `published_log`
   - `discovered_domains`
   - `collection_tasks`
   - `backlink_library`
3. 默认使用 EvoLink `deepseek-v4-flash` 生成博客评论；填写 EvoLink API Key
   后即可使用。也可切换到 Gemini 或其他 OpenAI 兼容服务。API Key 只保存在
   `chrome.storage.local`，不会写入 Sheet、日志或 Side Panel 快照。
4. 在“项目”创建推广项目，设置昵称、邮箱、网站、语言、AI 模型、评论风格、默认采集行数/页数和正文链接兜底策略。首版采集源固定为 Semrush。

可选站点权限会在保存 AI 地址、启动工作流或填入审核内容的用户手势中申请。打包清单不会把所有网站列为必需权限。

两种存储模式的数据彼此独立，切换时不会自动复制、合并或删除数据。切换模式会暂停当前工作流，需要重新点击启动。

本地模式导出的 `.xlsx` 文件包含“外链任务”“发布记录”“发现域名”“采集任务”“外链库”五个中文工作表和中文表头。当前版本不能从 Excel 导入恢复，也不会与 Google Sheets 自动同步。卸载扩展或清除浏览器数据可能删除本地记录，请定期导出备份。

## 日常操作

1. 配置存储、AI 和一个项目。
2. 手动打开并登录 Semrush 官方站或镜像站。
3. 在“采集”输入一个或多个目标域名，然后点击“选择当前标签页”。
4. 如果自动定位失败，按提示分别点击搜索框、查询按钮或下一页控件一次；定位器按站点 Origin 保存在本机。
5. 等待任务完成；出现“需要处理”时，恢复登录、重新选择标签页或重新定位后继续。
6. 在“外链库”查看筛选与页面检测结果，只选择“符合条件”的记录并加入发布队列。
7. 在“发布”单独启动发布。半自动审核会先生成待审核内容；点击“打开并填入”只写入表单，不会提交。用户在站点页面明确点击提交后，再回到侧边栏点击“验证提交结果”。自动模式只支持通过复检的 WordPress 评论表单，并要求精确域名白名单、表单置信度至少 0.95，以及全局/同域限速。

状态说明：

- “需要处理”表示镜像标签页、登录或元素定位需要人工恢复。
- “符合条件”只表示页面通过采集期检测；发布前仍会复检。
- “评论已提交，外链未生效”表示站点清除了正文链接，不会自动重发。
- “提交结果未知”表示等待导航或异步页面信号超时、重定向缺少最终评论证据，或 Service Worker 在提交过程中中断；此状态不会自动重发，必须人工核对。
- 纯 URL 变化或通用成功提示不能单独证明外链发布成功；必须在提交后的页面中找到本次新增评论和最终保留的目标链接。

采集时只保留 text 类型、active/new 状态的记录，并过滤明显垃圾域名和明确不是文章的 URL。每个来源 hostname 最多按顺序探测排名最高的 3 个候选，每个任务最多真实探测 100 个页面；首个候选不符合时会继续同 hostname 的下一候选，只有找到符合条件的页面后才去重其余候选。Authority Score 与 Follow/Nofollow 只用于展示和导出，不参与筛选。页面必须已有评论，且可可靠解析的最新评论不能早于两个日历年。

有网站字段时优先使用网站字段。没有网站字段且项目允许正文链接兜底时，评论正文最多插入一个链接；站点仍可能删除该链接。字符串规则只能降低垃圾站和恶意站点风险，不能保证网站安全。

- 跳过行是大规模候选过滤的正常结果，不应反复重试。
- 已发布页面中发现的评论者网站只记录到发现域名，不会自动触发新采集。
- 如果 Semrush 或镜像页面改版导致适配器不再匹配，从设置页导出脱敏诊断；诊断最多保留 500 条，并遮蔽令牌、API Key 和邮箱。
- 不要在无授权的网站发布评论，不要尝试绕过登录、验证码、隐私同意或站点限制。

## 验证与打包

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
  GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
  ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
  npm run check
npm run test:e2e
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
  GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
  ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
  npm run build:edge
```

E2E 使用本地假 Semrush 镜像、虚构域名和受控本地 HTTP 服务器，不调用真实 Sheets、AI 或 Semrush 服务，也不会向第三方网站提交评论。自动发布用例会让本地测试服务器真实接收一次表单 POST，并检查最终渲染页面中的评论和链接；这仍然只是受控 fixture，不代表真实 Semrush 或生产 WordPress 验证。不要从 `.output-test/` 加载日常使用的扩展；其中的 OAuth Client ID 是无效占位值。发布前仍应在你有权测试的 Semrush 会话、真实 Google 测试账户（如使用 Google 模式）和自有/明确授权博客站点上完成生产前冒烟验证。
