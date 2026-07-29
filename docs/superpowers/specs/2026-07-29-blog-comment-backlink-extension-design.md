# 博客评论外链自动发现与发布扩展设计

日期：2026-07-29  
状态：已确认，待实施计划  
参考思路：https://new.web.cafe/topic/6wzfxt0dfm

## 1. 目标

构建一个兼容 Chrome 和 Edge 的 Manifest V3 浏览器扩展。扩展复用用户已经登录的 Ahrefs 或 Semrush 会话，从其外链列表页面发出的 `fetch`/XHR 请求中捕获结构化 JSON，持续发现可发布博客评论的页面，并使用 AI 生成相关评论。

扩展支持两种发布模式：

- 半自动模式：生成并填好评论表单，停在提交按钮前等待用户审核。
- 自动模式：仅对白名单域名执行提交，按配置限速，并记录验证结果。

Google Sheets 是候选队列、发布日志和递归发现域名的唯一业务数据源。扩展不包含自建后端、SaaS 用户系统或独立业务数据库。

## 2. 成功标准

首版成功需要满足以下条件：

1. 用户打开受支持的 Ahrefs/Semrush 外链列表页面后，扩展能自动捕获当前页面请求返回的外链 JSON，无需导入文件或粘贴 URL。
2. 连续采集模式能操作站点已有翻页控件，在无新数据、达到上限或用户停止时结束，并将规范化后的候选项幂等写入 Google Sheets。
3. 扩展能从 Sheet 领取任务，识别常见博客评论页面与字段；遇到登录、验证码、评论关闭、缺少网站字段或未知表单时，记录原因并直接跳过。
4. 扩展能根据文章内容和项目配置调用 Gemini 或 OpenAI 兼容接口生成评论，并执行质量校验。
5. 半自动模式能正确填表且不自动点击提交；自动模式只对白名单域名提交。
6. 发布结果能写入日志；成功页面中的评论者网站域名能去重后回流到发现池，并由扩展继续送入已登录的 Ahrefs/Semrush 查询链路。
7. 浏览器或 Service Worker 重启后，任务能根据 Sheet 状态和租约继续运行，不重复发布。

## 3. 范围

### 3.1 首版包含

- Chrome 与 Edge，共用 Manifest V3 代码。
- Side Panel 作为主要界面。
- Ahrefs 和 Semrush 站点适配器。
- MAIN world `fetch`/XHR 捕获器。
- Google OAuth 与 Google Sheets 读写。
- Gemini 原生接口与 OpenAI 兼容接口。
- 多推广项目的本地配置与数据隔离。
- 常见 WordPress 评论表单和通用博客表单识别。
- 半自动发布、白名单自动发布、递归域名发现。
- 从发现域名池领取域名，驱动 Ahrefs/Semrush 工作标签页查询并捕获新外链。
- 限速、跳过原因、租约恢复、诊断日志与导出。

### 3.2 首版不包含

- CSV、Excel 或手工 URL 导入。
- 自建后端、数据库、账号系统、团队权限或管理后台。
- Ahrefs/Semrush 官方 API 授权。
- Service Account 私钥认证。
- 登录自动化、验证码处理、隐私授权代点或反检测绕过。
- Firefox 兼容。
- 购买外链、邮件联系或其他外链渠道。

## 4. 总体架构

扩展由五类边界清晰的组件组成：

### 4.1 Side Panel

负责用户操作和状态展示，不直接执行网页自动化。页面分为：

- **运行**：项目选择、运行状态、队列统计、当前任务、暂停和打开当前页。
- **审核**：待审核评论、质量检查结果、编辑、重新生成、跳过、打开页面和填入页面。
- **项目**：目标网站、简介、关键词、语言、昵称、邮箱、评论风格、模型、模式和白名单。
- **设置**：Google 登录、Spreadsheet、AI 接口、采集上限、并发、限速和诊断日志。

采用 Side Panel 而不是 Popup，避免用户切换标签页后界面关闭和审核状态丢失。

### 4.2 Service Worker

负责跨页面编排：

- 任务租约领取、状态推进和断点恢复。
- Google OAuth、Sheets 批量读写和短期写入缓冲。
- Gemini/OpenAI 兼容接口调用。
- 域名级与全局限速。
- 标签页生命周期管理。
- 通过 `chrome.alarms` 恢复被浏览器休眠的任务。

Service Worker 不持有业务数据库。Chrome Storage 只保存设置、当前任务游标、短期写入缓冲和有容量上限的诊断日志。

### 4.3 Content Script

负责候选页面的只读分析和受控操作：

- 解析文章标题、正文、语言和已有评论。
- 识别登录、验证码、评论状态和表单字段。
- 抓取评论者个人网站域名。
- 填写昵称、邮箱、网站和评论内容。
- 在自动模式下提交表单并检测结果。

### 4.4 MAIN world 捕获器

Content Script 位于隔离环境，不能直接取得页面自身 `fetch`/XHR 的响应体。因此扩展在 Ahrefs/Semrush 页面 `document_start` 阶段注入 MAIN world 脚本：

- 保存并透明包装原生 `fetch` 和 `XMLHttpRequest`。
- 只匹配站点适配器登记的 URL、方法和响应类型。
- 使用 `Response.clone()` 或 XHR 完成事件读取副本，不消费页面原响应。
- 对 JSON 执行结构、字段、条目数和响应大小校验。
- 通过带随机会话标识、来源检查和数据结构校验的消息桥交给 Content Script。
- 捕获器不访问扩展 API，不接触 Google 或 AI 凭据。

### 4.5 站点适配器

每个适配器只负责一个站点或表单族：

- `AhrefsCaptureAdapter`
- `SemrushCaptureAdapter`
- `WordPressCommentAdapter`
- `GenericCommentFormAdapter`

适配器公开统一接口，包含匹配、解析、字段映射、状态检测和可选翻页行为。接口或 DOM 改版只需要更新对应适配器及夹具，不影响任务编排。

## 5. 数据流

### 5.1 外链采集

1. 用户正常打开 Ahrefs/Semrush 域名外链列表。
2. MAIN world 捕获器复制匹配请求的 JSON 响应。
3. 站点适配器解析外链 URL、来源域名和必要元数据。
4. Content Script 将结构化批次发送给 Service Worker。
5. Service Worker 规范化 URL，生成确定性 ID，批量幂等写入 `backlink_queue`。
6. 连续采集模式操作页面已有翻页控件；无新数据、达到配置上限或用户停止时结束。
7. 递归模式从 `discovered_domains` 领取 `new` 域名，在用户选择的 Ahrefs 或 Semrush 工作标签页中使用站点适配器打开该域名的外链列表。
8. 页面自身发出请求后复用同一捕获流程；捕获完成则将域名置为 `processed`，登录失效、页面不支持或达到项目预算则记录原因并置为 `skipped`。

### 5.2 候选处理

1. Service Worker 从 `backlink_queue` 领取 `pending` 或租约过期的任务。
2. 执行器写入 `claimed_by` 和 `lease_until`，回读确认后再继续。
3. 在后台标签页打开候选 URL。
4. Content Script 按固定顺序检查：
   - 页面可访问；
   - 不需要登录；
   - 无验证码；
   - 评论仍开放；
   - 存在网站字段；
   - 表单结构受支持。
5. 任一步不满足，写入 `skipped` 和明确原因，关闭标签页并领取下一条。
6. 通过检查后，提取文章上下文并生成评论。

### 5.3 生成与发布

评论生成输入包括项目资料、文章标题、正文摘要、页面语言和已有评论样本。输出必须：

- 与文章内容相关；
- 避免空泛赞美、关键词堆砌和硬广告；
- 满足项目语言与长度要求；
- 不与已有评论或历史发布内容高度重复；
- 通过敏感内容和链接规则检查。

半自动模式填写字段后将任务置为 `filled`，切换到该标签页等待用户审核。只有用户确认提交后才进入结果验证。

自动模式同时满足以下条件才允许提交：

- 域名位于当前项目白名单；
- 表单适配器明确受支持；
- 字段映射与页面状态置信度达到阈值；
- 域名级和全局限速允许执行。

### 5.4 结果与递归发现

提交后使用成功提示、页面跳转或新评论出现作为验证信号：

- 成功：任务置为 `published`，追加 `published_log`，抓取现有评论者网站域名并写入 `discovered_domains`。
- 结果不确定：任务置为 `failed`，不自动重复提交。
- 站点障碍：任务置为 `skipped`，不重试。
- 临时网络或 Google API 故障：有限指数退避后重试。

扩展继续从 `discovered_domains` 领取新域名，通过已登录的 Ahrefs/Semrush 工作标签页查询其外链；捕获到的新候选项回写 `backlink_queue`，从而在扩展内部形成递归发现闭环。外部本地或服务器脚本未来也可以遵循同一租约协议参与处理，但不是闭环成立的前提。

## 6. Google Sheets 数据设计

Spreadsheet 固定包含三个工作表。Schema 版本存放在 Spreadsheet 级 Developer Metadata 中，不增加第四张业务表。

### 6.1 `backlink_queue`

| 字段 | 含义 |
| --- | --- |
| `id` | `SHA-256(project_id + normalized_url)` 的稳定 ID |
| `project_id` | 本地推广项目 ID |
| `url` | 规范化候选 URL |
| `source_domain` | 外链数据中的来源域名 |
| `source_type` | `ahrefs`、`semrush` 或 `recursive` |
| `referrer_url` | 发现该候选项的页面或任务 |
| `page_type` | `unknown`、`blog_comment`、`profile` 或 `unsupported` |
| `status` | 队列状态 |
| `skip_reason` | 跳过原因 |
| `claimed_by` | 执行器实例 ID |
| `lease_until` | 租约到期时间 |
| `created_at` | 首次发现时间 |
| `updated_at` | 最后更新时间 |

状态限定为：

`pending → claimed → processing → filled | published | skipped | failed`

租约过期的 `claimed` 或 `processing` 任务可重新领取。写入后必须回读确认租约仍属于当前执行器。

跳过原因至少包含：

- `login_required`
- `captcha`
- `consent_required`
- `comments_closed`
- `no_comment_form`
- `no_website_field`
- `unsupported_form`
- `page_error`

### 6.2 `published_log`

| 字段 | 含义 |
| --- | --- |
| `id` | 发布尝试 ID |
| `queue_id` | 对应队列任务 |
| `project_id` | 推广项目 |
| `url` | 发布页面 |
| `mode` | `manual` 或 `automatic` |
| `comment` | 实际提交的评论 |
| `submitted_at` | 提交时间 |
| `result` | `published`、`pending_moderation` 或 `unknown` |
| `result_url` | 可识别时保存结果 URL |

日志采用追加写，不覆盖历史尝试。

### 6.3 `discovered_domains`

| 字段 | 含义 |
| --- | --- |
| `id` | `SHA-256(project_id + normalized_domain)` |
| `project_id` | 推广项目 |
| `domain` | 规范化域名 |
| `source_url` | 发现该域名的评论页面 |
| `source_provider` | 处理该域名时使用的 `ahrefs` 或 `semrush` |
| `status` | `new`、`claimed`、`processed` 或 `skipped` |
| `skip_reason` | 登录失效、预算耗尽或页面不支持等原因 |
| `claimed_by` | 执行器实例 ID |
| `lease_until` | 域名处理租约到期时间 |
| `discovered_at` | 发现时间 |
| `updated_at` | 最后更新时间 |

### 6.4 幂等与并发

Google Sheets 不提供数据库式唯一约束和事务。扩展采用以下规则降低并发冲突：

- 以稳定 ID 作为逻辑主键，读取时合并重复行。
- 批量写入前缓存当前 ID 索引。
- 任务领取采用短租约和写后回读确认。
- 每次状态更新同时校验 `id`、当前状态和 `claimed_by`。
- 重复日志不会触发重复提交；是否提交以队列终态和页面验证记录共同判断。

## 7. 认证与配置

Google Sheets 使用用户 OAuth 和 `chrome.identity`。首版不支持 Service Account，因为浏览器扩展无法安全保管 Service Account 私钥。

推广项目保存在 `chrome.storage.local`，每个项目包含：

- 名称和稳定 `project_id`
- 目标网站 URL、简介和关键词
- 评论语言、昵称、邮箱和评论风格
- 默认 AI 提供方、模型和生成参数
- 递归发现使用的 Ahrefs 或 Semrush 数据源
- 默认发布模式
- 自动发布域名白名单
- 域名级与全局限速

Gemini 与 OpenAI 兼容接口的 Key 只保存在本机 `chrome.storage.local`，不使用 Chrome Sync，所有诊断日志均脱敏。

## 8. 权限模型

必需扩展权限：

- `sidePanel`
- `scripting`
- `tabs`
- `storage`
- `identity`
- `alarms`

必需 Host Permissions 仅覆盖：

- Ahrefs
- Semrush
- Google APIs

用户保存 Gemini 或 OpenAI 兼容接口配置时，扩展按所填 Base URL 请求对应的可选 Origin Permission。候选评论页面同样使用可选的 HTTP/HTTPS 全站权限：半自动模式可以按站点授权；启用批量自动模式时，用户必须明确授予全站访问权限。

扩展不读取浏览器密码、Cookie 内容或与任务无关的网络响应。它只复用页面自身已有的登录状态。

## 9. 跳过、重试与恢复

站点层障碍是正常过滤结果，不进入人工异常队列：

- 需要登录：跳过。
- 出现验证码：跳过。
- 出现隐私授权流程：跳过。
- 评论关闭：跳过。
- 找不到表单或网站字段：跳过。
- 表单不受支持：跳过。
- 页面无法稳定解析：跳过。

只对临时网络错误、AI 服务限流和 Google API 临时错误进行有限指数退避。达到上限后记录失败，不无限循环。

Service Worker 恢复时从 Sheet 重新构造工作状态。Chrome Storage 中的短期写入缓冲在 Google API 恢复后立即写入 Sheet；Sheet 是最终事实来源。

## 10. 安全边界

- 不处理或绕过登录、验证码、隐私授权和站点安全机制。
- 自动提交只对白名单域名生效。
- 页面不能直接发送发布指令；所有消息都必须通过来源、会话标识和结构校验。
- 捕获器只处理登记接口，设置响应大小和条目数量上限。
- 自动提交前再次读取当前 URL、项目、白名单和任务租约，防止标签页导航后误提交。
- 提交操作具有单次锁；结果不确定时不自动再次提交。
- 用户可随时暂停任务或关闭自动发布。

## 11. 测试策略

### 11.1 单元测试

- URL 与域名规范化、稳定 ID 和去重。
- Sheet 状态机、租约、幂等写入和恢复。
- 域名级与全局限速。
- 评论质量校验。
- Ahrefs/Semrush JSON 解析。
- WordPress 和通用表单字段映射。

### 11.2 夹具与契约测试

- 保存脱敏的 Ahrefs/Semrush 请求响应夹具。
- 保存常见 WordPress 和博客评论表单 HTML 夹具。
- 对接口字段、DOM 特征和解析输出建立契约测试。
- 当站点改版导致夹具失配时显式失败，不静默产出空数据。

### 11.3 集成测试

- 模拟 Google Sheets、Gemini 和 OpenAI 兼容接口。
- 验证 MAIN world `fetch`/XHR 捕获与消息桥。
- 验证批量写入、租约冲突、Service Worker 休眠和恢复。
- 验证半自动与自动模式的状态推进。

### 11.4 端到端测试

在 Chromium 中加载未打包扩展，使用本地模拟页面验证：

- Ahrefs/Semrush 数据捕获和连续翻页。
- 登录、验证码、缺字段和未知表单的直接跳过。
- 半自动生成、填表和停在提交前。
- 白名单自动提交和非白名单拒绝提交。
- 发布结果写入与递归域名发现。

真实第三方站点只执行只读冒烟测试。自动提交测试只在自有测试页面进行。

## 12. 主要风险与缓解

### 12.1 Ahrefs/Semrush 接口变更

风险：请求 URL、字段或分页方式可能变化。  
缓解：站点适配器隔离、脱敏夹具、严格结构检测和显式失效提示。

### 12.2 Manifest V3 后台休眠

风险：长任务中断。  
缓解：短步骤执行、Sheet 租约、`chrome.alarms` 唤醒和幂等恢复。

### 12.3 Google Sheets 并发限制

风险：多个执行器重复领取或重复写行。  
缓解：稳定 ID、批量操作、短租约、写后回读和读取时合并。

### 12.4 广泛站点权限

风险：自动化需要较宽的可选 Host Permissions，可能影响用户信任和商店审核。  
缓解：默认不授予；半自动按站点授权；启用自动模式时展示用途并由用户明确授权。

### 12.5 表单差异

风险：通用识别器误填或误提交。  
缓解：受支持适配器优先、严格字段校验、置信度阈值、自动模式白名单和提交前二次验证。

## 13. 实施边界

首版只实现本规格中的浏览器扩展，递归发现闭环必须由扩展自身完成。外部本地脚本和服务器脚本可以读写相同的 Google Sheet，但它们不属于本次实现范围。设计应保持 Sheet Schema 和任务租约协议稳定，使未来执行器能够接入而无需修改扩展核心流程。
