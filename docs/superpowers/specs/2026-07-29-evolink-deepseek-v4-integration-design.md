# EvoLink DeepSeek V4 接入设计

日期：2026-07-29

状态：已确认，待实施计划

参考文档：https://evolink.ai/docs/cn/api-manual/language-series/deepseek-v4/deepseek-v4-chat

## 1. 目标

为浏览器扩展新增独立的「EvoLink / DeepSeek V4」AI 提供方，用
`deepseek-v4-flash` 生成博客评论。接入遵循 EvoLink 的 OpenAI Chat
Completions 兼容协议，同时保留现有 Gemini 和通用 OpenAI 兼容提供方。

用户选择 EvoLink 后，插件自动使用：

- 模型：`deepseek-v4-flash`
- Base URL：`https://direct.evolink.ai/v1`
- 接口：`POST /chat/completions`
- 认证：`Authorization: Bearer <API Key>`

API Key 只保存在浏览器本机，不进入源码、设计文档、版本控制、界面快照或诊断日志。

## 2. 成功标准

1. 项目设置和系统设置均可选择独立的「EvoLink / DeepSeek V4」提供方。
2. 选择 EvoLink 后，界面自动填入官方推荐的 Base URL 和
   `deepseek-v4-flash` 模型名。
3. 评论生成请求发送到
   `https://direct.evolink.ai/v1/chat/completions`，使用 Bearer Token 认证，
   并能读取 `choices[0].message.content`。
4. EvoLink 的输出继续经过现有评论质量校验、审核和发布流程。
5. 常见 API 错误向用户显示明确、脱敏的提示，不泄露 API Key 或完整请求。
6. 单元测试、TypeScript 检查和扩展构建通过。
7. 使用用户提供的 API Key 完成一次最小真实请求，确认账号和端点可用；验证过程
   不输出或持久化密钥。

## 3. 范围

### 3.1 包含

- 新增 EvoLink 提供方类型。
- EvoLink 的预设模型和 Base URL。
- OpenAI 兼容请求与响应解析。
- 设置界面的自动填充行为。
- 浏览器可选站点权限申请。
- 脱敏错误解析和诊断。
- 单元测试、界面测试及一次真实连通性验证。

### 3.2 不包含

- `deepseek-v4-pro`。
- 流式输出、思考模式、工具调用或 JSON 模式。
- 自动切换或回退到其他 AI 提供方。
- 多个 EvoLink API Key、服务端密钥托管或账号管理。
- 重构所有 AI 提供方为通用注册表。

## 4. 架构

### 4.1 提供方类型

在 `ProjectConfig.aiProvider` 和对应校验 schema 中加入
`evolink-deepseek-v4`。该值明确表达产品层提供方；不把它保存成语义含糊的
`openai-compatible`。

### 4.2 EvoLink 预设

新增一个只负责 EvoLink 默认配置的模块，导出提供方标识、显示名称、模型名和
Base URL。项目表单、系统设置和请求客户端使用同一组常量，避免三处默认值漂移。

选择 EvoLink 时：

- 项目表单将 `model` 更新为 `deepseek-v4-flash`；
- 项目表单和系统设置将 Base URL 更新为
  `https://direct.evolink.ai/v1`；
- 用户仍可看到最终配置，但 EvoLink 首版不提供其他模型选择。

切换到 Gemini 或通用 OpenAI 兼容提供方时，不强制覆盖用户随后输入的自定义模型
和 Base URL。

### 4.3 AI 客户端

`AiClient.generate` 只负责选择协议、检查 HTTP 结果、解析文本和拒绝空输出。
EvoLink 使用独立的请求构造函数，以便测试其固定协议，但复用 OpenAI 兼容响应
schema。

请求为非流式单轮对话：

```json
{
  "model": "deepseek-v4-flash",
  "messages": [
    {
      "role": "user",
      "content": "<现有评论生成提示词>"
    }
  ],
  "temperature": 0.7
}
```

客户端使用最终配置中的模型和 Base URL 发请求。EvoLink 预设负责产生正确配置，
客户端不静默改写已经保存的项目。

## 5. 数据流

1. 用户在项目页或设置页选择 EvoLink。
2. UI 从统一预设写入提供方、模型和 Base URL。
3. 保存前，扩展为 `https://direct.evolink.ai/*` 请求可选站点权限。
4. 项目配置保存提供方、模型和 Base URL；全局设置保存 API Key。
5. 生成评论时，工作流读取活动项目和全局 API Key，构造 `GenerateRequest`。
6. `AiClient` 发送 EvoLink 请求并返回标准化文本。
7. 文本进入现有质量校验、人工审核或白名单自动发布流程。

API Key 输入框为密码类型。读取设置快照时只返回 `hasAiApiKey`，密钥值为空，
避免 Side Panel 渲染或消息传输时回显已保存密钥。用户留空保存时保留旧值。

## 6. 错误处理与安全

失败响应按 HTTP 状态归类：

- `400`：请求配置无效；
- `401`：API Key 无效或过期；
- `402`：EvoLink 余额或配额不足；
- `429`：请求过于频繁；
- `5xx`：EvoLink 服务暂时不可用；
- 其他状态：通用 AI 请求失败。

如果响应体符合 EvoLink 的 `error.message` 结构，可以附加经过限制和脱敏的服务
消息。错误消息不得包含 Authorization 头、API Key、完整提示词或完整响应体。
无法解析的响应使用状态码对应的安全提示。

诊断日志只记录提供方、模型、主机名、状态码和错误类别。插件不自动回退到其他
服务，避免不可预期的费用和输出变化。

## 7. 测试与验收

### 7.1 单元测试

- EvoLink 请求发送到 `/v1/chat/completions`。
- 请求使用 `Authorization: Bearer ...`，模型为
  `deepseek-v4-flash`，请求体为非流式 Chat Completions 格式。
- 成功响应提取并去除 `choices[0].message.content` 两端空白。
- 空响应和异常响应结构被拒绝。
- `401`、`402`、`429` 和 `5xx` 产生明确且不含密钥的错误。
- 新提供方通过项目配置 schema 校验。
- API Key 留空保存时保留旧值，设置快照不回显已保存密钥。

### 7.2 UI 测试

- 项目表单和系统设置展示 EvoLink 选项。
- 选择 EvoLink 自动填入模型和 Base URL。
- 保存时为 EvoLink 主机申请正确的可选权限。

### 7.3 真实连通性验证

在不写入仓库的临时进程环境中使用用户提供的 API Key，向推荐端点发送一个最小
非流式请求。只检查 HTTP 状态和返回内容是否符合 schema，不打印请求头或密钥。

### 7.4 完整验证

依次运行：

1. TypeScript 类型检查；
2. 全部 Vitest 测试；
3. 扩展生产构建。

## 8. 兼容与迁移

现有 `gemini` 和 `openai-compatible` 项目配置保持有效，不需要数据迁移。新增
提供方只扩展枚举和界面选项。现有项目不会自动改成 EvoLink；用户显式选择并保存
后才使用新服务。
