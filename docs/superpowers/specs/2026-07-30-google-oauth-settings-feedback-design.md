# Google OAuth 与设置反馈修复设计

日期：2026-07-30

状态：已确认，待实施计划

## 1. 背景

插件设置页的“保存设置”和“连接 Google”按钮都会触发异步操作，但当前实现用
`void` 丢弃 Promise，没有显示执行中、成功或失败状态。操作即使成功也看不到
反馈，失败时也不会显示错误。

当前加载的 Chrome 扩展 ID 为：

`bhkcegagbikjaghcgloembmkkehammil`

当前构建产物的 OAuth Client ID 是测试占位值
`test.apps.googleusercontent.com`，无法完成真实 Google OAuth。目标 Spreadsheet
为：

`1eRr9OvZP2N3JJQo2FMS-84Z0L9f66R7oXsdFLCoAxwY`

## 2. 目标

1. 保存设置时显示执行中、成功和失败反馈。
2. 连接 Google 时显示执行中、成功和失败反馈。
3. 异步操作期间禁用对应按钮，防止重复请求。
4. 使用专用 Google Cloud 项目「Backlink Comment Workflow」。
5. 启用 Google Sheets API，并创建绑定当前扩展 ID 的 Chrome Extension OAuth
   客户端。
6. 使用真实 OAuth Client ID 重新构建并重载扩展。
7. 通过真实授权和目标 Spreadsheet 初始化完成端到端验收。

## 3. 范围

### 3.1 包含

- 设置页异步操作状态与可读错误反馈。
- Google OAuth 错误归一化。
- 生产构建对测试 OAuth Client ID 的保护。
- Google Cloud 项目、Sheets API 和 Chrome Extension OAuth 客户端配置。
- 使用真实 OAuth Client ID 重新构建。
- Chrome 中重载未打包扩展并完成真实授权。
- 保存现有 Spreadsheet、EvoLink 提供方、模型、Base URL 和 API Key 设置。
- 验证三个 Sheets 工作表被创建。

### 3.2 不包含

- 改用 `launchWebAuthFlow`。
- Token 自建存储或刷新机制。
- Service Account。
- 发布到 Chrome Web Store。
- 修改 Spreadsheet 分享范围。
- 复用或修改现有 DanceGen Google Cloud 项目。

## 4. 架构

### 4.1 异步操作状态

新增一个只负责单次异步操作状态的 React Hook。公开接口包含：

- `status`：`idle | pending | success | error`
- `message`：当前成功或失败消息
- `run(action)`：执行异步动作
- `reset()`：清除旧反馈

`run` 在调用前进入 `pending`，完成后进入 `success`，捕获异常后进入 `error`。
当状态为 `pending` 时拒绝再次启动同一动作。

设置页为保存和连接分别创建状态实例，避免一个操作覆盖另一个操作的反馈。

### 4.2 保存设置

表单提交改为等待 `api.saveSettings(settings)`：

- 等待期间按钮禁用并显示“保存中…”。
- 成功后显示“设置已保存”。
- 失败后显示脱敏错误。
- 表单内容不因失败而清空。
- API Key 成功保存后清空输入值，并保留“已保存；留空则不修改”提示。

### 4.3 连接 Google

连接按钮改为等待 `api.connectGoogle()`：

- 等待期间按钮禁用并显示“连接中…”。
- 成功后更新本地页面状态为“已连接”并显示“Google 已连接”。
- 失败后显示 OAuth 或 Sheets 初始化错误。
- 已连接时按钮仍可执行重新授权。

连接操作继续使用 `chrome.identity.getAuthToken({ interactive: true })`。授权成功后，
后台把 `googleConnected` 置为 `true`；如果已有 Spreadsheet ID，则立即创建或校验
业务工作表。

### 4.4 OAuth 构建配置

WXT 继续从 `GOOGLE_OAUTH_CLIENT_ID` 读取公开 Client ID。构建配置增加保护：

- 未提供 Client ID 时失败。
- Client ID 等于 `test.apps.googleusercontent.com` 时，只允许测试流程显式开启
  测试构建开关；普通生产构建直接失败。
- 真实 Client ID 写入 Manifest 的 `oauth2.client_id`。

真实 Client ID 不需要当作密码保存，但不提交到源码。实施时通过当前终端会话的
环境变量传入。

## 5. Google Cloud 配置

使用用户当前登录的 Google 账号，通过 Chrome 完成：

1. 新建项目「Backlink Comment Workflow」。
2. 在该项目启用 Google Sheets API。
3. 创建 OAuth 客户端，应用类型选择 Chrome Extension。
4. 填写扩展 ID `bhkcegagbikjaghcgloembmkkehammil`。
5. 取得 OAuth Client ID。
6. 用该 Client ID 重新构建 `.output/chrome-mv3`。
7. 在 `chrome://extensions` 重新加载现有未打包扩展，不移除再添加，保持扩展 ID
   不变。

创建 Google Cloud 项目和 OAuth 客户端会产生持久项目与凭据。Computer Use 在
点击最终创建按钮前必须取得用户当时确认。账号选择、验证码或其他安全挑战由用户
接管。

## 6. 数据流

### 6.1 保存

1. 用户提交设置。
2. UI 进入 `pending`。
3. Runtime API 为 EvoLink Base URL 请求可选站点权限。
4. 后台保存活动项目 AI 配置和 App Settings。
5. 如果 Google 已连接且 Spreadsheet ID 非空，后台校验 Sheet schema。
6. UI 显示成功或错误。

### 6.2 Google 连接

1. 用户点击“连接 Google”。
2. UI 进入 `pending`。
3. Chrome 显示 Google OAuth 授权界面。
4. `chrome.identity` 返回访问 Token。
5. 后台保存连接状态。
6. 后台初始化目标 Spreadsheet。
7. UI 更新为“已连接”并显示成功消息。

## 7. 错误处理

界面显示以下类别的可读错误：

- OAuth Client ID 无效或未绑定当前扩展。
- 用户取消 Google 授权。
- Google Sheets API 未启用。
- Spreadsheet ID 无效。
- 当前 Google 账号无权访问 Spreadsheet。
- 可选站点权限被拒绝。
- 后台消息或网络请求失败。

错误消息不得包含 Google Token、EvoLink API Key、完整响应体或用户邮箱。错误反馈
使用 `role="alert"`；成功反馈使用 `role="status"`，确保屏幕阅读器可感知。

## 8. 测试

### 8.1 UI 测试

- 保存期间显示“保存中…”并禁用按钮。
- 保存成功显示“设置已保存”。
- 保存失败显示错误且保留表单值。
- 连接期间显示“连接中…”并禁用按钮。
- 连接成功显示“已连接”和“Google 已连接”。
- 连接失败显示错误。
- pending 状态下重复点击不会发起第二个请求。

### 8.2 OAuth 与构建测试

- `GoogleAuth` 没有收到 Token 时抛出安全错误。
- Chrome OAuth 异常传递到 UI。
- 未提供 OAuth Client ID 时构建失败。
- 普通构建拒绝测试 Client ID。
- 测试构建可显式使用测试 Client ID。
- 生产 Manifest 包含真实 Client ID 和 Sheets scope。

### 8.3 完整验证

- TypeScript 类型检查通过。
- 全部 Vitest 测试通过。
- WXT Chrome MV3 生产构建通过。
- 扩展重新加载后 ID 仍为
  `bhkcegagbikjaghcgloembmkkehammil`。
- Google 授权成功。
- 设置页显示“已连接”。
- 保存设置显示成功。
- 目标 Spreadsheet 存在：
  - `backlink_queue`
  - `published_log`
  - `discovered_domains`
- EvoLink 提供方、`deepseek-v4-flash`、Base URL 和已保存 API Key 状态保持不变。

## 9. 安全与回滚

- 不修改 Spreadsheet 的分享设置或所有权。
- 不在源码、日志或设计文档中记录 Google Token、EvoLink API Key。
- OAuth Client ID 是公开标识，只进入本地构建环境和生成的 Manifest。
- 如果真实授权失败，保留当前扩展目录和本地设置，修正 Cloud 配置后重新加载。
- Google Cloud 项目和 OAuth 客户端可在 Cloud Console 中删除；删除会立即停止该
  扩展的 Google 授权能力。
