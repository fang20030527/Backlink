# EvoLink DeepSeek V4 Flash 验证记录

日期：2026-08-01

## 基线与审查材料

- 源码基线 commit：`2d5fca56d84b9be3ba715f52225d80fe43f1f334`
- ChatGPT Pro 审查对话：
  <https://chatgpt.com/c/6a6d44ec-a968-83ea-bfbe-3c3ec0ee319f>
- 审查 ZIP：`evolink-deepseek-v4-review.zip`
- ZIP 大小：126583 bytes
- ZIP SHA-256：
  `adc4ec7e830bbcabe5680f2ef7715ab224f49a3f9b7667f504fd00fb3a2c96dd`
- ZIP 文件数：26
- 上传前凭据特征扫描：0 命中
- ChatGPT Pro 补丁：`evolink-deepseek-v4-default.patch`
- 补丁大小：6032 bytes
- 补丁 SHA-256：
  `c202ada478cd6760f8259301629895a83105a0e60609b23ef1797b99c24623aa`

ZIP 只包含本任务相关源码、测试和设计文档，不包含 `.git`、依赖、构建产物、
缓存、浏览器状态、数据库、环境文件或 API Key。

## 官方接口合同

核对来源：
<https://evolink.ai/docs/cn/api-manual/language-series/deepseek-v4/deepseek-v4-chat>

- Base URL：`https://direct.evolink.ai/v1`
- Endpoint：`POST /chat/completions`
- 认证：`Authorization: Bearer <API Key>`
- 模型：`deepseek-v4-flash`
- 响应文本：`choices[0].message.content`
- 评论生成显式发送 `thinking.type=disabled`，避免 V4 默认思考模式产生额外
  推理输出和计费，也不需要在单轮评论生成流程中处理 `reasoning_content`。

## 本地修改

1. 新安装的全局 AI 默认配置改为统一的 EvoLink 预设。
2. 新建项目默认使用 `deepseek-v4-flash` 和推荐 Base URL。
3. EvoLink 请求显式关闭 thinking；通用 OpenAI-compatible 请求不携带该字段。
4. 单元测试覆盖两个默认入口和两种 Chat Completions 请求体边界。
5. README 的首次配置说明更新为 EvoLink 默认。

已保存项目不迁移、不覆盖；Gemini 和通用 OpenAI-compatible 仍可选。

## ChatGPT Pro 复核

ChatGPT Pro 的独立补丁与本地实现方向一致，并额外要求为两条兼容边界增加明确
回归覆盖：

- 已保存的 Gemini App Settings 不被新默认值覆盖；
- 已保存的 Gemini 项目不被新默认值改写。

两项测试均已加入。

ChatGPT Pro 的隔离环境无法访问锁文件中的 npm 镜像，因此它没有声称完成测试或
构建。Codex 在完整本地工作树中独立执行了全部门禁。ChatGPT Pro 还指出它收到的
最小 ZIP 不包含运行时 bootstrap 和诊断存储实现；Codex 随后在完整仓库确认：

- `entrypoints/background.ts` 用 `chrome.storage.local` 创建
  `SettingsStore`；
- `DiagnosticLog` 对 Authorization、API Key、Token、Secret 和邮箱进行脱敏；
- EvoLink 结构化错误诊断只记录 provider、model、host、status 和 category。

## 独立验证

- `npm run check`：通过
  - TypeScript：通过
  - Vitest：33 个测试文件、226 个测试全部通过
  - Chrome MV3 生产构建：通过
- `npm run test:e2e`：7/7 通过
  - 受控本地 Semrush fixture 完成采集
  - 半自动模式只填表、不提交
  - 自动模式向受控本地服务器真实发送一次表单 POST，并验证最终页面中的评论和
    外链
  - 非白名单 Origin 在填表和发布前被拒绝
- `npm run build:edge`：Edge MV3 生产构建通过
- EvoLink 最小真实请求：HTTP 200，实际返回模型为
  `deepseek-v4-flash`，且 `choices[0].message.content` 为非空字符串

API Key 只作为一次性进程环境变量使用，没有写入仓库、测试、文档、诊断或
ChatGPT Pro 对话。

## 尚未验证

- E2E 的采集和发布发生在受控本地 fixture，不代表真实 Semrush、真实第三方博客
  或生产 WordPress 验证。
- 尚未使用真实第三方博客进行评论发布；必须在自有或明确授权站点上完成。
- 构建仍有 Excel 导出 chunk 超过 500 kB 的非阻断警告。
