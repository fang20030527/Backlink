# 侧边栏一体化评论发布工作台：Codex 独立验收

日期：2026-08-02
隔离工作树：`/Users/cathug/Documents/博客评论外链插件-semi-auto-v2`
候选分支：`codex/semi-automatic-publishing-v2`
源码基线：`main@0d2012f73634b337361da11e9e0d469e46492221`

## 1. 外部高级工程师协作

ChatGPT Pro 工程对话：

<https://chatgpt.com/c/6a6f05c3-c288-83ea-a496-a363da9a1996>

真实页面内容研究对话：

<https://chatgpt.com/c/6a6f50f3-f234-83ea-98c1-678018cd6996>

发送给 ChatGPT Pro 的已批准源码快照：

- 文件：`backlink-publishing-workbench-approved-source.zip`
- 基线：`0d2012f73634b337361da11e9e0d469e46492221`
- 字节数：`508474`
- 成员数：`195`
- SHA-256：
  `3683c12bff923db533c18ab661738c4acc72c9ea48e81baaadb210c288cfe6bb`
- 上传前检查：ZIP 完整性、路径、重复项、符号链接、排除目录和高置信凭据
  扫描通过；未包含 `.git`、`node_modules`、构建产物、缓存、数据库、浏览器
  状态、`.env`、Cookie、Token、API Key 或私钥。

工程任务书保存在主工作区：

`artifacts/chatgpt-pro-2026-08-02-publishing/publishing-workbench-task-brief.md`

ChatGPT Pro 的首次长任务在工作台核心接通后中断；第二次续跑只返回不完整报告，
明确承认没有 patch、源码 ZIP、工程报告附件或 SHA-256。Codex 随后只要求机械
生成附件，并明确禁止重做设计、安装依赖或扩大范围。第三次长任务在旧标签中
持续显示运行，刷新同一对话的备用标签后确认服务器端已经结束；最终回复再次
明确承认没有生成上述附件。

第三次回复声称其临时工作树已纳入“旧 `allowBodyLinkFallback: false` 采集兼容”
和“两个可独立映射评论表单的发布歧义阻止”两项修正，但未提供可验证补丁，且
承认未执行正式 TypeScript、Vitest、WXT、Playwright 或 Radio Ink 门禁。因此
ChatGPT Pro 的代码结论没有被直接采信，也没有移植其未归档工作树。连续三次
同类附件生成失败视为外部执行窗口阻塞；对话链接、其自述和 Codex 的独立证据
保留在本报告中，不再无限重复同一任务。

## 2. 已实现行为

- 发布侧边栏改为单页一体化工作台，支持“采集队列”和“当前标签页”两种入口；
- 页面标题、语言、完整 URL、表单数、警告和最多 4,000 字符正文集中展示；
- 页面正文可人工编辑，AI 只使用编辑后的正文；
- 每次从现有完整项目中单选一个项目，不在发布页创建、修改或删除项目；
- AI 结构化返回目标页面原语言评论、只读中文译文和语言代码；
- 原语言评论可人工编辑；中文译文没有进入填表参数的代码路径；
- CAPTCHA/Cloudflare Turnstile、0 条评论和评论日期不明只在发布策略中成为
  警告；采集默认策略仍严格阻止；
- 评论关闭、真实登录墙、无公开表单、缺 Comment/Name/Email、跨域或不支持
  的表单仍阻止发布；
- 有 Website 字段时项目 URL 写入 Website，评论正文保持无链接；
- 无 Website 的 WordPress 表单显示默认关闭的正文锚链接开关；
- 工作台会话绑定项目 revision、原存储、精确标签页、完整 URL、Origin、
  页面实例、文章指纹、表单指纹和字段实例；
- 填表前重新执行发布策略分析和全部身份检查，随后原子预检、写入、读回；
- 任一字段失败时回滚全部已写字段；
- 工作台没有提交按钮，不点击 `Post Comment`，不调用评论表单
  `requestSubmit()`/`submit()`，不发送评论 POST；
- 旧自动批量生成退出主发布路径；历史 `submitting` 只做安全恢复，不重试；
- 历史待审核记录仍可在工作台底部的折叠区恢复，不会静默丢失；
- 当前标签页模式不读取或写入发布队列、采集库或外链库。

## 3. 自动化门禁

执行环境：

- Node.js：`v22.22.2`
- npm：`10.9.7`
- WXT：`0.20.27`
- Playwright：`1.62.0`
- macOS arm64

### `npm run check`

使用无效测试 OAuth Client ID 和
`ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true` 执行。

结果：**PASS，exit 0**。

- `tsc --noEmit`：通过；
- Vitest：57 个测试文件通过；
- Vitest：382 项通过；
- Chrome MV3 生产构建：通过；
- 唯一提示为既有 Excel 导出 chunk 超过 500 kB。

### `npm run test:e2e`

结果：**PASS，exit 0**。

- 打包扩展 Playwright：16/16 通过，真实站点用例按保护开关跳过；
- 覆盖采集、人工入队、编辑真实提取正文、双语生成、人工审阅和一键填表；
- 覆盖当前标签页模式；
- 覆盖 Turnstile + 0 评论警告不阻塞；
- 覆盖 Website 和显式正文锚链接两种放置方式；
- 覆盖旧 `publishMode=automatic` 仍只进入人工审核；
- 覆盖页面重载、query/path/Origin、文章、表单、字段实例和标签页关闭；
- 每个受控页面的评论 POST 计数严格为 0。

真实撤销 Chrome 可选 Origin 权限会触发浏览器原生权限 UI，当前自动化环境
无法稳定接管该原生弹窗。因此：

- 精确 Origin 请求和禁止通配权限由 `ui-api.test.ts` 覆盖；
- 后台权限缺失后的失败关闭由 `candidate-tab.test.ts` 覆盖；
- 没有把上述单元测试描述成真实浏览器权限撤销；
- 这项仍列为最终剩余风险。

### Edge 和静态门禁

- `npm run build:edge`：PASS；
- `git diff --check`：PASS；
- `package.json`、`package-lock.json`、`src/local/database.ts`、
  `src/sheets/schema.ts`、`src/sheets/codecs.ts`：无差异；
- 生产评论路径没有 `SUBMIT_COMMENT`、`clickCommentSubmit` 或评论提交原语；
- 唯一 `requestSubmit()` 位于 Semrush 采集搜索表单，与评论发布无调用关系；
- 新转换图没有进入 `submitting` 的边。

### Codex 独立复核发现并修正的问题

1. **旧项目的正文链接采集策略不能被发布默认值覆盖。**
   旧项目显式保存 `allowBodyLinkFallback: false` 时，采集探测必须继续使用
   `false`。现通过只读兼容字段保留旧值；发布工作台的正文锚链接开关仍默认
   关闭。新增集成测试先失败后通过。
2. **多个评论表单的歧义测试不能依赖选择器碰撞。**
   原测试中的两个表单复用了相同选择器，无法证明“两个分别可映射表单”会被
   阻止。现使用相互唯一的 WordPress 与 Generic 表单，并只在发布策略中启用
   `blockAmbiguousForms`；采集策略保持既有选择行为。测试先失败后通过。
3. **旧项目的采集行数/页数必须继续生效。**
   五字段项目编辑器移除采集配置后，旧项目保存的
   `collectionMaxRows`/`collectionMaxPages` 一度会被全局默认值覆盖。现将旧值
   作为隐藏兼容数据保留并继续作为采集页默认值；新项目仍只显示五个资料字段。
   两个回归测试先失败后通过。

## 4. Radio Ink 真实页面验收

授权 URL：

<https://radioink.com/2026/07/31/siriusxm-coo-exits-as-company-touts-q2-subscriber-success/>

真实页面标题：

`SiriusXM Seeks To Siphon Radio’s Local Ad Revenue Pipeline`

执行命令：

```bash
REAL_RADIOINK_SMOKE=1 npm run test:e2e -- --grep "Radio Ink real page"
```

结果：**PASS，1/1，最近一次 13.6 秒（总用时 14.0 秒）**。

真实完成：

1. 打开真实 Radio Ink 页面；
2. 人工选择“Reject non-essential”关闭 Cookie 同意层；
3. 使用当前标签页入口提取真实标题和正文；
4. 工作台显示 `CAPTCHA / Turnstile` 与 `当前页面显示 0 条评论`，两者不阻塞；
5. 单选一个完整五字段测试项目；
6. 生成英文评论和只读中文译文；
7. 人工编辑英文评论；
8. 一键填入真实 Comment、Name、Email、Website 字段；
9. 保持 `Post Comment` 按钮可见但未点击；
10. 监控 `radioink.com/wp-comments-post.php`，POST 计数为 `0`；
11. 未处理或绕过 Turnstile。

填入的评论：

> SiriusXM pairing record-low churn with a push into local advertising is a
> notable strategy shift. The Audacy partnership adds local inventory, while
> Pandora’s user decline shows why a broader ad mix matters.

测试使用虚构姓名、保留用途邮箱域和 `https://example.com/`，没有使用真实个人
凭据。中文译文没有进入目标页面任何字段。

该真实 smoke 有两个必须明确的限制：

- 为避免 Playwright 无法接管 Chrome 原生可选权限弹窗，测试在临时目录复制
  已构建扩展，并仅向临时 `manifest.json` 增加
  `https://radioink.com/*`；生产源码、正式构建目录和仓库 manifest 未修改。
  因此真实页面内容、分析、生成、审核、身份复检、原子填表和零 POST 均是真实
  执行，但“用户点击后授予可选 Origin”没有在这次真实 smoke 中验证。
- AI 传输使用本机受控 OpenAI-compatible 响应，评论内容依据真实文章编写；
  没有调用用户生产 AI 账号。它验证了插件的真实结构化生成路径，但不是生产
  AI 服务可用性验证。

首次最终复跑时，Radio Ink 的重资源页面在测试默认 5 秒断言窗口内尚未完成
提取，测试错误地报告“页面正文”元素不存在。Trace 显示提取按钮已经触发且仍
处于忙碌状态；将这项真实站点专用等待窗口调整为 30 秒后，用例在 15.2 秒内
通过，随后最近一次在 13.6 秒内再次通过。该修正只调整真实发布 smoke 的等待
上限，没有修改生产超时、采集逻辑或目标页面。

## 5. 当前状态

- 未部署；
- 未迁移数据库；
- 未修改线上配置；
- 未提交真实第三方评论。

ChatGPT Pro 的附件交付已按连续三次同类失败记录为外部阻塞；这不替代 Codex
独立门禁。完整门禁、真实安全 smoke、暂存区路径和凭据扫描通过后，用户额外
授权将最终变更快进到远程 `main`。为避免报告把自身提交 SHA 写入自身造成
自引用，最终 commit、push 和源码归档 SHA-256 由 Codex 最终交付信息记录。
