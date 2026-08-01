# 同域 Top 3 候选顺序探测设计

日期：2026-08-01
状态：已获用户批准，待实施
适用分支：`agent/semrush-collection-split`
基线提交：`2d5fca56d84b9be3ba715f52225d80fe43f1f334`

## 1. 背景与问题

真实 `openfront.io` 任务已经证明：

- Semrush 镜像真实响应可被捕获，任务在 1,000 条入库上限处完成；
- 候选网站权限可由用户明确授权，真实候选标签页会依次创建和关闭；
- 候选分析可以产生具体的 `no_comment_form`，不再统一误报 `page_error`；
- 任务最终仍为 `eligibleCount = 0`，发布待处理保持 0。

当前主要设计缺陷位于采集结束后的域名择优：

1. `finishTargetCollection` 调用 `selectDomainWinners`；
2. 每个来源域名只保留一个 `awaiting_probe` winner；
3. 同域其他 URL 在任何页面探测发生前即被永久标记为
   `filtered_out / domain_deduplicated`；
4. `probeBatch` 只读取 `awaiting_probe`。

当 winner 是搜索页、目录页、分类页，或只是没有评论表单的文章时，
同域其他真实文章永远没有探测机会。这会系统性降低可发布候选召回率。

## 2. 目标与非目标

### 2.1 目标

1. 每个来源域名最多保留排名最高的 3 个候选进入页面探测。
2. 同一域名按排名顺序探测，一次只探测一个 URL。
3. 第一候选不符合时，下一次恢复必须继续第二候选。
4. 找到第一个 `eligible` 后，才将该域名剩余待探测候选标记为
   `domain_deduplicated`。
5. 每次探测结果立即持久化，MV3 Service Worker 被回收后可以从本地库恢复。
6. 每域最多探测 3 条，每个任务最多探测 100 条，每批最多探测 5 条，
   避免 1,000 条采集结果全部打开页面。
7. 收紧高置信 URL 预筛规则，但不把不确定 URL 过早永久删除。

### 2.2 非目标

- 不改变 Semrush 捕获、权限申请或镜像翻页流程。
- 不改变 AI 评论生成。
- 不自动加入发布队列。
- 不填写或提交第三方评论表单。
- 不迁移数据库，不新增后端，不修改线上配置。
- 不自动重置历史任务的 `page_error` 或 `domain_deduplicated` 记录。

## 3. 方案比较

### 方案 A：继续每域只保留一个 URL，只改进评分

改动最小，但任何启发式评分都不能保证首选 URL 有评论表单。即使过滤掉
搜索页和分类页，也仍可能选到评论关闭或没有表单的文章，漏召回问题仍然存在。

### 方案 B：每域 Top 3，持久化顺序探测（采用）

每域保留最多 3 个候选。调度器每次从持久状态中选择尚未探测的最高排名 URL；
不符合则下一次继续同域下一条，符合后再淘汰剩余候选。

优点：

- 直接修复首选 URL 失败后没有回退路径的问题；
- 最多增加到每域 3 次只读页面探测，成本有界；
- 可以复用当前记录状态和逐条持久化机制；
- 不需要发布侧改动。

缺点：

- 页面探测数量可能增加；
- 需要明确区分“超过探测预算”和“找到 winner 后重复”。

### 方案 C：探测全部同域 URL，直到找到 eligible

召回率最高，但真实任务可能打开数百至上千页面，带来性能、权限和站点访问风险，
不适合首个可用版本。

## 4. 数据与状态设计

继续使用现有记录状态：

- `awaiting_probe`：已进入本域 Top 3，尚未探测；
- `ineligible`：已经真实探测，不符合；
- `eligible`：已经真实探测，符合；
- `filtered_out`：不进入或不再需要探测。

新增过滤原因：

- `domain_probe_limit`：同域排名在 Top 3 之外，因有界探测预算被排除；
- `global_probe_limit`：任务已达到 100 条全局探测上限，候选被暂缓；
- `domain_deduplicated`：同域已经找到一个 `eligible` winner，剩余候选不再探测。

`dedupeWinnerId` 只在 `domain_deduplicated` 时填写，必须指向真实
`eligible` 记录。`domain_probe_limit` 和 `global_probe_limit` 不应伪造
winner，也不表示页面已经被真实探测或因质量失败。

不新增内存游标。下一个候选由持久化记录确定：

1. 查询当前任务和当前目标域名的全部记录；
2. 按 `sourceDomain` 分组；
3. 若组内已有 `eligible`，将仍为 `awaiting_probe` 的记录归并到该 winner；
4. 若没有 `eligible`，从 `awaiting_probe` 中选择排名最高的一条；
5. 从持久化记录重算本任务已经实际探测的数量；
6. 达到 100 条任务上限后，将剩余 `awaiting_probe` 标记为
   `filtered_out / global_probe_limit`；
7. 未达上限时，每批最多选择 5 个不同来源域名，每域只选择一条。

这样 Service Worker 无论在何时恢复，都能从库中重新推导下一步。

## 5. 排名与预筛

### 5.1 排名

保持确定性排序：

1. URL 文章信号分；
2. active 优先；
3. new 优先；
4. Semrush 原始顺序；
5. URL 字典序作为最终稳定排序。

`selectDomainWinners` 应改为返回每域的有序候选列表，或新增职责明确的
`rankDomainCandidates`。调用者选取前 3 条，不再让排名函数决定永久状态迁移。

首次结束采集时必须把计算出的 `urlScore` 保存到记录。恢复时只能按持久化的
`urlScore`、activity/new、`sourceIndex` 和 URL 确定顺序，不能重新运行可能已经
升级的评分算法来改变同一任务的候选顺序。

### 5.2 高置信永久过滤

只对明确不可能是文章正文的 URL 永久过滤：

- 首页；
- 协议不是 HTTP/HTTPS；
- 已知静态或文档资源，如 PDF、图片、音视频、压缩包、脚本和样式；
- 明确的搜索路径或搜索查询；
- 明确的标签、作者、分类和分页列表路径。

列表段需要检查整个路径，不只检查第一段。例如：

- `/category/news/`
- `/moontide/category/play/page/11/`
- `/tag/seo/`
- `/author/name/`
- `/search/query/`
- `/?s=query`

### 5.3 不应永久过滤

以下低置信情况只降低排名，不能仅凭 URL 在探测前永久删除：

- 没有 `blog/post/article/news` 片段；
- 没有日期路径；
- 数字型或短 slug；
- 未知后缀样式。

当前 `extension()` 将最终路径段的任意 `.xxx` 当成文件扩展名，可能误杀合法 slug。
应改为“已知非 HTML 资源拒绝表”，而不是“未知扩展名全部拒绝”。

## 6. 调度与恢复流程

### 6.1 结束采集

对每个来源域名：

1. 对候选进行确定性排序；
2. 前 3 条保持 `awaiting_probe` 并保存 `urlScore`；
3. 第 4 条及以后标记为 `filtered_out / domain_probe_limit`；
4. 任务进入 `probing`。

此时不得使用 `domain_deduplicated`，因为尚未找到真实 winner。

### 6.2 探测批次

每次 `probeBatch`：

1. 从本地库重新读取任务记录；
2. 先执行幂等归并：已有 `eligible` 的域名，清理其残留
   `awaiting_probe`；
3. 从持久化终态记录重算本任务实际探测数；
4. 若已达到 100 条，将剩余待探测记录标记为 `global_probe_limit`；
5. 否则从最多 5 个不同域名各选一个最高排名 `awaiting_probe`；
6. 逐个只读探测，且不得突破剩余全局预算；
7. 每个结果立即单独 `upsert`；
8. 若结果为 `eligible`，立即将同域剩余 `awaiting_probe` 更新为
   `domain_deduplicated`；
9. 批次结束后从库重算任务计数。

### 6.3 MV3 回收

- 若第一候选已经持久化为 `ineligible` 后回收：恢复时第一候选不再满足
  `awaiting_probe`，调度器自然选择第二候选。
- 若 winner 已持久化为 `eligible`，但清理剩余候选前回收：恢复时的幂等归并
  会发现 winner 并清理剩余候选，不能再次打开它们。
- 若只读探测完成前回收：该记录仍为 `awaiting_probe`，恢复后允许重新探测。
  该阶段不填写、不提交表单，因此重复只读探测不会造成发布副作用。
- 若出现 `candidate_permission_missing`：任务保持
  `needs_attention / resumeStatus=probing`，当前记录保持 `awaiting_probe`。

## 7. 计数与 UI

- `eligibleCount` 仍只统计真实 `eligible`。
- `filteredCount` 继续统计 `filtered_out + ineligible`。
- 外链库原因筛选中应能区分：
  - `domain_probe_limit`
  - `global_probe_limit`
  - `domain_deduplicated`
  - `no_comment_form`
- 不新增自动入队行为；发布待处理必须保持 0，直到用户明确选择 eligible 记录。

## 8. 文件级改动

预计修改：

- `src/collection/url-ranking.ts`
  - 输出每域有序候选；
  - 修复扩展名判断；
  - 增加高置信搜索/列表识别。
- `src/collection/runner.ts`
  - 结束采集时保留 Top 3；
  - 每域顺序探测；
  - 每任务最多实际探测 100 条；
  - eligible 后幂等清理剩余候选。
- `src/collection/semrush-filter.ts`
  - 新增 `domain_probe_limit` 和 `global_probe_limit`。
- `tests/unit/url-ranking.test.ts`
  - URL 规则和确定性排名回归。
- `tests/integration/collection-workflow.test.ts`
  - 同域顺序回退、winner 清理、MV3 恢复语义。

仅在 UI 映射没有通用显示过滤原因时，才修改：

- `src/ui/pages/LibraryPage.tsx`
- 对应 UI 测试。

## 9. 测试设计

### 9.1 单元测试

1. 同域候选按分数、active、new、sourceIndex 稳定排序。
2. 深层分类分页 URL 被拒绝。
3. 搜索路径和搜索查询被拒绝。
4. 已知静态资源被拒绝。
5. 带未知点号 slug 不因未知扩展名被永久拒绝。
6. 每域只选 Top 3，第 4 条原因是 `domain_probe_limit`。
7. 不同域候选总数超过 100 时，实际探测不超过 100，其余为
   `global_probe_limit`。

### 9.2 集成回归

核心验收场景：

1. 同域 A、B、C 三条记录；
2. A 排名第一，探测结果为 `no_comment_form`；
3. B 排名第二，探测结果有可发布评论表单；
4. 第一次 probing 后 A 为 `ineligible`，B/C 仍待探测；
5. 下一次 probing 必须探测 B；
6. B 变为 `eligible`；
7. C 随后变为 `filtered_out / domain_deduplicated`，
   `dedupeWinnerId = B.id`；
8. C 从未被打开；
9. 发布队列保持为空。

恢复回归：

- A 持久化为 `ineligible` 后重建服务实例，必须继续 B；
- B 持久化为 `eligible`、C 仍是 `awaiting_probe` 时重建服务实例，
  必须清理 C 且不打开 C；
- 缺少候选权限时保持当前记录和同域后续记录可恢复。

全局预算回归：

- 构造超过 100 个不同来源域名；
- 实际调用候选探测最多 100 次；
- 每批每域最多一条；
- 剩余未探测记录为 `global_probe_limit`；
- 这些记录没有 `probedAt`，且没有 `dedupeWinnerId`；
- 发布队列始终为空。

### 9.3 全量门禁

实施完成后必须执行：

- TypeScript/项目 `check`；
- 全量 Vitest；
- Chrome 生产构建；
- Edge 生产构建；
- 打包扩展 E2E。

夹具和 E2E 只能证明受控代码路径，不能称为真实 Semrush 或真实发布。

### 9.4 真实验收

1. 重新构建并同步到用户实际加载目录；
2. 重新加载扩展；
3. 对小规模真实任务或精选记录执行只读候选探测；
4. 验证同域首选不符合后确实打开下一候选；
5. 至少出现一条真实 `eligible` 才算“找到可发布候选”通过；
6. 发布待处理继续保持 0；
7. 在用户再次明确授权真实提交之前，不填写或提交评论表单。

## 10. 安全与权限边界

- 候选探测只做页面导航和结构分析。
- 浏览器自动化验收不读取 Cookie、浏览器 Profile、localStorage 或浏览器
  IndexedDB；扩展自身仍通过既有 repository 接口读取其业务记录。
- 不绕过验证码、登录、Cloudflare、同意流程或站点限制。
- 不填写或提交真实第三方表单。
- 不扩大现有权限申请范围。
- 不提交 Git、不推送、不创建 PR、不部署。

## 11. 验收标准

实现只有同时满足以下条件才可进入半自动发布准备：

1. 核心集成回归证明 A 不符合后会继续 B；
2. B eligible 后 C 才被标记为 `domain_deduplicated`；
3. 每域实际探测不超过 3 条；
4. 每任务实际探测不超过 100 条；
5. MV3 恢复不会跳过下一候选或重复探测已完成候选；
6. 全量自动化门禁通过；
7. 真实候选只读验证至少产生一条 `eligible`；
8. 发布队列仍为 0，未发生真实表单填写或提交。
