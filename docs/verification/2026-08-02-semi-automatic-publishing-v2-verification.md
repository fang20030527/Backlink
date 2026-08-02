# 半自动博客评论发布 V2 验证记录

日期：2026-08-02
源码基线：`main@0d2012f73634b337361da11e9e0d469e46492221`

## 1. 验证范围

本记录对应实施计划任务 1–9 的候选实现。目标流程为：

`采集 → 外链库 → 人工选择入队 → 页面分析 → 生成相关评论 → 人工审核 → 一键填入`

扩展只分析页面、生成无链接审核草稿并在用户明确点击后填入表单；生产运行时不包含评论自动提交接口、消息或 DOM 点击路径。本文记录的是静态审阅、临时语义检查和受控本地断言，不是生产环境或真实第三方网站验证。

## 2. 实现摘要

- 项目资料使用版本化兼容仓储，UI 恰好暴露标题、URL、描述、锚文本、邮箱五项。
- 旧项目逐条读取；旧 `name` 优先映射标题，缺少独立锚文本时保持待补全，不从名称或域名推断。
- 保存项目时保留未知旧字段、旧发布策略和损坏的相邻记录；重复 ID 只更新首个匹配记录，不静默删除后续副本。
- AI 运行配置只来自 `AppSettings`。提示词使用目标页面语言、标题、有界正文、最多五条已有评论和项目描述，并把页面文本标记为不受信任数据。
- 生成草稿和人工最终草稿均拒绝 URL、邮箱、HTML、Markdown 链接、推广措辞、通用夸赞、关键词堆砌、虚构经历和高重复内容。
- Audit V2 绑定原存储、项目 revision/digest、精确 tab、完整 URL、Origin、页面实例 token、文章指纹、表单及映射字段实例指纹。
- 填入时才确定性渲染链接：有 website 字段时正文零链接；只有 WordPress 无 website 字段时使用独立锚文本合成恰好一个 HTML 链接。
- Content Script 在同一写入操作内重新分析页面；全字段预检完成后才写入，使用目标文档 realm 的原生 setter 和 `input/change` 事件，逐字段及最终统一校验，失败时回滚。
- 原标签页、URL、Origin、页面 token、文章、表单、映射字段或权限变化时失败关闭，不扫描相似标签页，也不自动新建替代页面。
- `SUBMIT_COMMENT`、`clickCommentSubmit`、`PublishingPage.submit`、Publisher、RateLimiter 及新任务进入 `submitting` 的转换已移除。历史 `submitting` 只允许恢复为 `submission_unknown` 或 `failed`，不会重试提交。
- E2E 已改用 `getOverview`、`getPublishingPage`、`getLibraryPage`、`getAuditPage` 和 `getAuditItem`，没有恢复 `getSnapshot`。
- IndexedDB 和 Google Sheets 的队列、日志列结构未改变；发布日志写入改为按现有 ID 幂等，不新增表或列。

## 3. 实际执行环境

- Node.js：`v22.16.0`
- npm：`10.9.2`
- 全局 TypeScript：`5.8.3`
- Python Playwright：可用
- Chromium：`/usr/bin/chromium`

## 4. 依赖恢复与仓库原生门禁

### `npm ci`

实际结果：**未完成**。在线安装在执行窗口内无进展并被终止；随后离线检查明确返回：

```text
npm error code ENOTCACHED
npm error request to https://registry.npmmirror.com/zod/-/zod-3.25.76.tgz failed:
cache mode is 'only-if-cached' but no cached response is available.
```

对官方 `https://registry.npmjs.org` 的 `npm ping` 也在 20 秒内无响应并由 `timeout` 终止（exit 124）。未保留不完整 `node_modules`，`package-lock.json` 与基线逐字节一致。

### `npm run check`

实际结果：**失败，exit 2，未进入 Vitest 或 WXT build**。缺少依赖安装生成的 `.wxt/tsconfig.json`、Node/Chrome/React/Zod 类型和本地 CLI；全局 `tsc` 因此不能按仓库正式配置执行。

### `npm run test:e2e`

实际结果：**失败，exit 127**：`wxt: not found`。未构建打包扩展，也未启动仓库 Playwright E2E。

### `npm run build:edge`

实际结果：**失败，exit 127**：`wxt: not found`。

上述门禁没有通过，不得把下面的补充检查替代为正式门禁。Codex 需要在依赖完整的隔离工作树中独立执行计划规定的三个命令。

## 5. 补充静态与受控检查

### TypeScript 转译级语法检查

使用全局 TypeScript `5.8.3` 对仓库中全部非声明 `.ts/.tsx` 文件逐个执行 `transpileModule`：

```text
TRANSPILE_FILES=151
TRANSPILE_ERROR_FILES=0
TRANSPILE_ERRORS=0
```

该检查验证语法和单文件转译，不等价于正式 `tsc --noEmit`。

### 跨文件临时语义检查

使用与仓库一致的 ES2022、Bundler 模块解析、strict、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`，并在仓库外提供最小第三方环境类型桩，对生产源码、入口和全部测试执行跨文件检查。

生产源码检查中，候选与基线各出现 3 条 `src/local/excel-export.ts` ExcelJS 临时桩兼容诊断；全部源码和测试检查中，候选为 3 条、基线为 4 条，基线多出的 1 条来自旧 E2E 对 `chrome.permissions.Permissions` 的依赖。两组比较中候选相对基线新增诊断均为 0。类型桩不会验证第三方包真实声明，因此该结果仍不能替代依赖完整的正式类型检查。

### 本地相对导入解析

所有源码和测试中的 420 个相对 import/export 逐一解析；结果：没有缺失本地模块。

### 受控 Node 断言

实际通过：

- 保守链接语法检测；
- 最终草稿链接拒绝；
- website 字段路径正文零链接；
- WordPress 正文回退恰好一个独立锚链接；
- 完整 URL/query、Origin、页面 token、文章和表单指纹比较；
- `processing/filled → submitting` 被拒绝，历史 `submitting → submission_unknown` 可读。

输出：`NODE_TARGETED_ASSERTIONS=PASS`。

### 受控 Chromium DOM 断言

实际通过：

- 全字段成功写入，评论 submit 事件计数为 0；
- 只读字段在预检阶段阻止全部写入；
- 后续字段验证失败时恢复全部原值；
- 页面脚本替换映射字段时返回 `rollback_failed`，不声称成功；
- iframe 中使用目标文档 realm 的 setter 和 Event。

输出：

```text
CHROMIUM_ATOMIC_FILL_ASSERTIONS=PASS
CHROMIUM_COMMENT_SUBMIT_EVENTS=0
```

限制：运行环境的 Chromium 企业策略将所有 HTTP(S) 导航列入 `URLBlocklist`。该补充 harness 使用编译后的实际 `atomic-fill` 代码，但仅把页面 URL 读取替换为固定受控 HTTP URL；它不是仓库 Playwright E2E，也不是完整打包扩展验证。

## 6. 静态安全检查

最终交付前执行以下搜索和范围检查：

- 生产候选/发布/工作流路径不存在 `SUBMIT_COMMENT`、`clickCommentSubmit`、`PublishingPage.submit`、评论 `.submit()` 或评论 `.click()`。
- 唯一 `requestSubmit()` 位于 Semrush 镜像搜索定位器，用于用户选择的搜索查询按钮，与评论页面、评论表单和发布工作流无调用关系。
- 生产代码没有 `Publisher` 或 `RateLimiter` 消费者。
- E2E、UI 和 controller 不包含 `getSnapshot` 或 `uiSnapshot`。
- `publishMode` 不被 V2 生产流程读取；保留的 `automatic` 仅存在于历史日志类型或测试种子。
- 新转换图不存在进入 `submitting` 的边；历史 `submitting` 只有安全终结路径。
- `package.json` 和 `package-lock.json` 相对基线无变化。
- 未修改 IndexedDB 版本、对象存储、Google Sheets 表名、表头或队列/日志 codec 列布局。

机械化静态安全审计最终输出 `STATIC_SAFETY_AUDIT=PASS`。`git diff --check`、补丁应用校验、逐字节比较、ZIP 成员和凭据扫描结果记录在阶段 B 外部交付报告中。

## 7. 未执行与待独立复验

以下项目未执行或未得到正式通过结果：

- 仓库正式 `tsc --noEmit`；
- 全量 Vitest；
- WXT Chrome MV3 build；
- 打包扩展 Playwright E2E；
- Edge MV3 build；
- 用户自有或明确授权博客页面的真实打开、生成、审核和填入 smoke test。

没有执行 Git commit、Git push、部署、数据库迁移、线上配置修改、真实 AI 服务调用、Google Sheets 真实写入或真实第三方评论操作。

## 8. 已知风险

- 正式依赖声明可能暴露临时类型桩无法发现的类型问题。
- WXT 打包、Chrome 扩展消息桥、IndexedDB/Sheets 适配和完整 E2E 仍需在依赖完整环境验证。
- 受控 Chromium harness 不是生产构建，且因企业 URL 策略使用了固定 URL 上下文替换。
- 真实页面 smoke 未执行；不得把本地 fixture、Node harness 或 DOM harness 描述为真实第三方验证。

本文件只记录候选实现的实际证据和限制。最终正确性以 Codex 在基线隔离工作树中的补丁审查、完整门禁和授权 smoke 结果为准。
