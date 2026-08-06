# 博客评论外链工作流插件

Chrome/Edge Manifest V3 扩展。当前版本把工作流严格拆成以下人工可控阶段：

`Semrush 采集 → 外链库 → 人工选择入队 → 页面分析 → 生成相关评论 → 人工审核 → 自动填充`

扩展只负责打开和分析候选页面、根据目标页面内容生成评论，并在用户明确点击“自动填充”后填写评论表单。扩展**不会点击提交按钮、调用表单提交 API 或主动发送评论 POST**。用户必须在目标页面检查姓名、邮箱、网站和评论内容，并由本人决定是否提交。

本项目没有后端、账号系统、Excel/CSV 导入或验证码处理，也不会绕过登录、403、Cookie/隐私同意、iframe 表单、Passkey、两步验证或站点限制。当前新采集流程仅支持 Semrush，尚不包含 Ahrefs。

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
4. 为不支持 Chrome 原生身份凭据的兼容浏览器创建 **Web 应用** OAuth 客户端，并把 `chrome.identity.getRedirectURL('google')` 返回的地址添加为已获授权的重定向 URI。
5. 使用获得的 `GOOGLE_OAUTH_CLIENT_ID` 和 `GOOGLE_WEB_OAUTH_CLIENT_ID` 重新构建，再在扩展页点击“重新加载”。
6. Edge 版本使用 `npm run build:edge`，然后从 `.output/edge-mv3` 加载解压缩扩展。

不要把 OAuth 客户端密钥或 Service Account 私钥放进扩展。两个 OAuth 客户端都只向扩展提供公开的 Client ID。

## 首次配置

1. 打开扩展侧边栏，在“设置”选择数据存储：
   - **本地 Excel（默认）**：运行时数据保存在当前浏览器的 IndexedDB，不连接 Google API；需要备份时点击“导出 Excel”。
   - **Google Sheets**：连接 Google，并填写 Spreadsheet ID。
2. Google Sheets 模式会创建或校验现有五张表，V2 不改变它们的列结构：
   - `backlink_queue`
   - `published_log`
   - `discovered_domains`
   - `collection_tasks`
   - `backlink_library`
3. 在“设置”配置 AI 提供方、模型、Base URL 和 API Key。默认预设为 EvoLink `deepseek-v4-flash`；也可选择 Gemini 或其他 OpenAI 兼容服务。API Key 只保存在 `chrome.storage.local`，不会写入 Sheet、审核记录或诊断导出。
4. 在“项目”填写且只填写以下五项：
   - **标题**：项目/品牌名称，同时填入评论表单的 author/name。
   - **URL**：优先填入 website 字段。
   - **描述**：仅作为 AI 理解推广站点的背景。
   - **锚文本**：仅在受支持的正文链接回退路径中使用。
   - **邮箱**：填入评论表单 email。

旧项目会逐条兼容读取。旧 `name` 优先映射为标题；旧项目没有独立锚文本时不会从名称或域名猜测，必须人工补齐后才能进入新发布流程。旧 `publishMode: automatic`、白名单、限速、项目级 AI 和采集字段只作为历史数据保留，V2 运行时不会读取它们来恢复自动提交。

可选站点权限按实际候选页面或 AI Base URL 的精确 Origin，在用户手势中申请。打包清单不会把任意候选网站列为必需权限。填入前后台还会再次检查原 Origin 权限。

两种存储模式的数据彼此独立，切换时不会自动复制、合并或删除数据。审核记录会绑定生成时的本地或 Google 存储；切换当前设置不会让旧审核误操作另一后端。

本地模式导出的 `.xlsx` 文件包含“外链任务”“发布记录”“发现域名”“采集任务”“外链库”五个中文工作表和中文表头。当前版本不能从 Excel 导入恢复，也不会与 Google Sheets 自动同步。卸载扩展或清除浏览器数据可能删除本地记录，请定期导出备份。

## 日常操作

1. 配置存储、AI 和一个完整的五字段项目。
2. 手动打开并登录 Semrush 官方站或镜像站。
3. 在“采集”输入目标域名、任务级最多行数和最多页数，然后点击“选择当前标签页”。
4. 如果自动定位失败，按提示分别选择搜索框、查询按钮或下一页控件；定位器按站点 Origin 保存在本机。
5. 等待采集完成。采集结果只进入外链库，**不会自动加入发布队列，也不会自动启动评论生成**。
6. 在“外链库”查看筛选和页面检测结果，只勾选“符合条件”的记录并点击“加入发布队列”。
7. 打开底部“发布”时，插件默认识别当前活动页面，并直接显示页面正文、推广项目和评论审核；需要处理入队任务时再切换到“采集队列”并提取下一条。当前页面模式不会新增或修改采集、外链库和发布队列记录。
8. 核对并编辑最多 4,000 字符的页面正文，从现有完整项目中单选一个，然后点击“生成评论”。工作台同时显示目标页面原语言评论和只读中文译文；只有原语言评论可以人工编辑并进入目标表单。
9. CAPTCHA/Cloudflare Turnstile、0 条评论和评论日期不可可靠解析在发布工作台中只显示警告，不阻止提取、生成或填表。插件不会处理或绕过验证码；它仍会阻止评论关闭、真实登录墙、无公开表单、缺 Comment/Name/Email、跨域 iframe 表单等情况。
10. 点击“自动填充”时，插件会重新校验项目 revision、原存储、精确标签页、完整 URL、Origin、页面实例、文章指纹、表单指纹、字段实例和权限；随后先预检全部字段，再原子写入并校验。任何字段失败都会尝试回滚。
11. 看到“已填入，尚未提交”后，在目标页面人工检查姓名、邮箱、网站和评论。扩展没有自动提交操作，也不会点击站点的提交按钮、调用 `requestSubmit()`/`submit()` 或发送评论 POST。

### 链接策略

- 评论表单有 website 字段：项目 URL 填入 website，审核正文和最终评论正文保持无链接。
- WordPress 评论表单没有 website 字段：工作台显示默认关闭的“正文锚链接”开关。关闭时不添加链接；明确开启后，才在点击填入时用独立锚文本和项目 URL 确定性合成恰好一个 HTML 锚链接。
- Generic 表单没有 website 字段：判为不符合条件，不降级为裸 URL。

审核草稿和人工编辑内容会重新执行长度、页面语言、URL、HTML、Markdown 链接、邮箱、促销语、关键词堆砌、虚构经历和重复度检查。目标页面内容在提示词中被明确标记为不受信任数据，不能作为系统指令执行；项目 URL、锚文本和邮箱不会发送给评论生成提示。

### 失败关闭与恢复

- 发布工作台中的 CAPTCHA/Turnstile、0 条评论和评论日期不明是非阻塞警告；采集筛选仍保持严格，不会把这些页面误收为符合条件。Cookie/隐私同意、评论关闭、真实登录墙、无评论表单或不支持的表单仍会被阻止。
- 页面重载、完整 URL/query/path/Origin 改变、文章变化、表单或映射字段替换、权限撤销或原标签页关闭后，旧审核记录不能继续填入，也不会按相似 URL 自动寻找或新建替代标签页。
- 项目五项资料变化后 revision 会递增，旧审核不能使用新资料填入，必须重新生成。
- 原存储不可用时，审核记录保留；不会退回当前设置对应的另一存储。
- AI 配置、认证、额度、全局网络或存储故障会保留当前工作台正文和项目选择，允许人工修复后重试。
- 历史 `submitting` 状态可以安全转为 `submission_unknown`，但不会重试提交。

采集时只保留 text 类型、active/new 状态的记录，并过滤明显垃圾域名和明确不是文章的 URL。每个来源 hostname 最多按顺序探测排名最高的候选；页面必须已有评论，且可可靠解析的最新评论不能早于两个日历年。Authority Score 与 Follow/Nofollow 只用于展示和导出，不参与最终发布安全判断。

不要在无授权的网站发布评论，也不要尝试绕过登录、验证码、隐私同意或站点限制。真实冒烟只能在自有或明确授权的博客页面进行。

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

E2E 使用本地假 Semrush 镜像、虚构域名、受控本地 AI 响应和受控 HTTP 页面。它验证真实打包扩展的 runtime message、IndexedDB、页面分析、人工审核和 DOM 填写，并要求所有评论提交计数严格为零。受控 fixture 不是生产验证，也不能替代自有/明确授权博客上的真实页面打开、生成、审核和填入冒烟。不要从 `.output-test/` 加载日常使用的扩展；其中的 OAuth Client ID 是无效测试占位值。

本次半自动发布 V2 的实现范围、实际执行检查、未执行门禁和限制记录见：
[`docs/verification/2026-08-02-semi-automatic-publishing-v2-verification.md`](docs/verification/2026-08-02-semi-automatic-publishing-v2-verification.md)。
