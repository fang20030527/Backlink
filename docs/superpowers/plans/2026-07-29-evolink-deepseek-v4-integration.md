# EvoLink DeepSeek V4 Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add EvoLink DeepSeek V4 as a first-class AI provider that defaults to `deepseek-v4-flash` at `https://direct.evolink.ai/v1`, stores its API key locally, and generates comments through the OpenAI Chat Completions protocol.

**Architecture:** A focused provider-presets module owns EvoLink's identifier, label, model, and Base URL. The existing AI client keeps protocol selection and response parsing, with a dedicated EvoLink request branch and sanitized HTTP errors. Project and global settings consume the same preset so UI defaults and persisted project configuration cannot drift.

**Tech Stack:** TypeScript 5.8, React 19, WXT 0.20, Chrome Manifest V3, Zod 3, Vitest 3, Testing Library.

## Global Constraints

- The provider identifier is exactly `evolink-deepseek-v4`.
- The only EvoLink model in scope is exactly `deepseek-v4-flash`.
- The recommended Base URL is exactly `https://direct.evolink.ai/v1`.
- Requests use `POST /chat/completions`, Bearer authentication, and non-streaming Chat Completions JSON.
- Gemini and generic OpenAI-compatible project configurations remain valid without migration.
- Do not add streaming, thinking mode, tools, JSON mode, fallback providers, or a general provider registry.
- Keep API-key persistence in the existing `chrome.storage.local` app settings; do not introduce another secret store.
- Never write the user API key to source, tests, documentation, commits, snapshots, or diagnostics.
- Preserve unrelated workspace changes, including the existing untracked `.DS_Store`.

---

## File Structure

- Create `src/ai/providers.ts`: provider type and EvoLink's single source of truth for UI defaults.
- Create `src/ai/errors.ts`: safe AI HTTP error messages and structured diagnostic metadata.
- Modify `src/core/models.ts`: use the shared `AiProvider` type in `ProjectConfig`.
- Modify `src/platform/settings.ts`: accept the new provider in project validation.
- Modify `src/ai/client.ts`: route EvoLink requests and produce sanitized HTTP errors.
- Modify `src/ui/api.ts`: carry the active model through the settings snapshot.
- Modify `src/platform/ui-controller.ts`: expose and persist the active project's model without exposing the API key.
- Modify `src/platform/workflow-service.ts`: log structured EvoLink failures without prompts, keys, URLs, or upstream response bodies.
- Modify `src/ui/components/ProjectForm.tsx`: show EvoLink and apply its preset.
- Modify `src/ui/pages/SettingsPage.tsx`: show EvoLink, expose the model field, and apply its preset.
- Modify `tests/unit/ai.test.ts`: cover the EvoLink wire protocol, response parsing, and safe errors.
- Modify `tests/unit/settings.test.ts`: cover new-provider schema acceptance.
- Modify `tests/unit/ui.test.tsx`: cover automatic preset population and saved settings.
- Modify `tests/unit/scaffold.test.tsx`: add the new required `aiModel` fixture field.
- Create `tests/unit/ui-controller.test.ts`: cover active-model persistence and API-key redaction at the runtime boundary.

---

### Task 1: Provider Identity and Preset

**Files:**

- Create: `src/ai/providers.ts`
- Modify: `src/core/models.ts:39-57`
- Modify: `src/platform/settings.ts:42-60`
- Test: `tests/unit/settings.test.ts`

**Interfaces:**

- Produces: `AiProvider`, `EVOLINK_DEEPSEEK_V4_PRESET`, and `getAiProviderPreset(provider)`.
- `AiProvider` is consumed by `ProjectConfig` and `GenerateRequest`.
- `getAiProviderPreset` is consumed by both React settings forms.

- [x] **Step 1: Write the failing schema and preset tests**

Add these imports and tests to `tests/unit/settings.test.ts`:

```ts
import {
  EVOLINK_DEEPSEEK_V4_PRESET,
  getAiProviderPreset,
} from '../../src/ai/providers';
import { projectConfigSchema } from '../../src/platform/settings';

it('defines and accepts the EvoLink DeepSeek V4 preset', () => {
  expect(EVOLINK_DEEPSEEK_V4_PRESET).toEqual({
    provider: 'evolink-deepseek-v4',
    label: 'EvoLink / DeepSeek V4',
    model: 'deepseek-v4-flash',
    baseUrl: 'https://direct.evolink.ai/v1',
  });
  expect(getAiProviderPreset('evolink-deepseek-v4'))
    .toBe(EVOLINK_DEEPSEEK_V4_PRESET);
  expect(getAiProviderPreset('gemini')).toBeNull();
  expect(projectConfigSchema.parse({
    ...project,
    aiProvider: 'evolink-deepseek-v4',
    model: 'deepseek-v4-flash',
    apiBaseUrl: 'https://direct.evolink.ai/v1',
  })).toMatchObject({
    aiProvider: 'evolink-deepseek-v4',
    model: 'deepseek-v4-flash',
  });
});
```

- [x] **Step 2: Run the focused test and verify it fails**

Run:

```bash
npx vitest run tests/unit/settings.test.ts
```

Expected: FAIL because `src/ai/providers.ts` does not exist and the provider schema rejects `evolink-deepseek-v4`.

- [x] **Step 3: Add the provider preset module**

Create `src/ai/providers.ts`:

```ts
export type AiProvider =
  | 'gemini'
  | 'openai-compatible'
  | 'evolink-deepseek-v4';

export interface AiProviderPreset {
  provider: AiProvider;
  label: string;
  model: string;
  baseUrl: string;
}

export const EVOLINK_DEEPSEEK_V4_PRESET: AiProviderPreset = {
  provider: 'evolink-deepseek-v4',
  label: 'EvoLink / DeepSeek V4',
  model: 'deepseek-v4-flash',
  baseUrl: 'https://direct.evolink.ai/v1',
};

export function getAiProviderPreset(
  provider: AiProvider,
): AiProviderPreset | null {
  return provider === EVOLINK_DEEPSEEK_V4_PRESET.provider
    ? EVOLINK_DEEPSEEK_V4_PRESET
    : null;
}
```

In `src/core/models.ts`, import and use the shared type:

```ts
import type { AiProvider } from '../ai/providers';
```

```ts
export interface ProjectConfig {
  id: string;
  name: string;
  siteUrl: string;
  siteDescription: string;
  keywords: string[];
  language: string;
  authorName: string;
  authorEmail: string;
  commentStyle: string;
  aiProvider: AiProvider;
  model: string;
  apiBaseUrl: string;
  publishMode: 'manual' | 'automatic';
  allowlistedDomains: string[];
  discoveryProvider: DiscoveryProvider;
  perDomainDelayMs: number;
  globalDelayMs: number;
}
```

In `src/platform/settings.ts`, extend only the provider enum:

```ts
aiProvider: z.enum([
  'gemini',
  'openai-compatible',
  'evolink-deepseek-v4',
]),
```

- [x] **Step 4: Run the focused test and type check**

Run:

```bash
npx vitest run tests/unit/settings.test.ts
npx tsc --noEmit
```

Expected: both commands PASS.

- [x] **Step 5: Commit the provider identity**

```bash
git add src/ai/providers.ts src/core/models.ts src/platform/settings.ts tests/unit/settings.test.ts
git commit -m "feat: add EvoLink provider preset"
```

---

### Task 2: EvoLink Chat Completion Client and Safe Errors

**Files:**

- Create: `src/ai/errors.ts`
- Modify: `src/ai/client.ts:1-79`
- Test: `tests/unit/ai.test.ts:1-51`

**Interfaces:**

- Consumes: `AiProvider` from Task 1.
- Produces: `AiClient.generate(request): Promise<string>` with EvoLink routing and `AiRequestError` failures containing safe diagnostic fields.
- Existing Gemini and generic OpenAI-compatible request behavior remains unchanged.

- [x] **Step 1: Write failing EvoLink request and error tests**

Import `AiRequestError`, then add the following cases inside
`describe('AI providers', ...)` in `tests/unit/ai.test.ts`:

```ts
import { AiRequestError } from '../../src/ai/errors';
```

```ts
it('calls EvoLink DeepSeek V4 with its OpenAI-compatible protocol', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    choices: [{ message: { content: '  Specific useful observation.  ' } }],
  }), { status: 200 }));
  const client = new AiClient(fetcher);

  await expect(client.generate({
    provider: 'evolink-deepseek-v4',
    model: 'deepseek-v4-flash',
    baseUrl: 'https://direct.evolink.ai/v1',
    apiKey: 'test-secret',
    prompt: 'Write one comment.',
  })).resolves.toBe('Specific useful observation.');

  expect(fetcher).toHaveBeenCalledWith(
    'https://direct.evolink.ai/v1/chat/completions',
    expect.objectContaining({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-secret',
      },
      body: JSON.stringify({
        model: 'deepseek-v4-flash',
        messages: [{ role: 'user', content: 'Write one comment.' }],
        temperature: 0.7,
      }),
    }),
  );
});

it.each([
  [400, 'EvoLink 请求配置无效'],
  [401, 'EvoLink API Key 无效或已过期'],
  [402, 'EvoLink 余额或配额不足'],
  [429, 'EvoLink 请求过于频繁，请稍后重试'],
  [503, 'EvoLink 服务暂时不可用，请稍后重试'],
])('returns a sanitized EvoLink error for HTTP %s', async (status, message) => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    error: { message: 'upstream detail containing test-secret' },
  }), { status }));
  const client = new AiClient(fetcher);

  const result = client.generate({
    provider: 'evolink-deepseek-v4',
    model: 'deepseek-v4-flash',
    baseUrl: 'https://direct.evolink.ai/v1',
    apiKey: 'test-secret',
    prompt: 'Write one comment.',
  });

  const error = await result.catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(AiRequestError);
  expect(error).toMatchObject({
    message,
    provider: 'evolink-deepseek-v4',
    model: 'deepseek-v4-flash',
    host: 'direct.evolink.ai',
    status,
  });
  expect(String(error)).not.toContain('test-secret');
});
```

- [x] **Step 2: Run the focused test and verify it fails**

Run:

```bash
npx vitest run tests/unit/ai.test.ts
```

Expected: FAIL because `src/ai/errors.ts` does not exist,
`GenerateRequest.provider` does not accept EvoLink, and failures still return
`AI request failed: <status>`.

- [x] **Step 3: Implement dedicated EvoLink routing and error mapping**

Create `src/ai/errors.ts`:

```ts
import type { AiProvider } from './providers';

export type AiErrorCategory =
  | 'invalid_request'
  | 'authentication'
  | 'quota'
  | 'rate_limit'
  | 'service_unavailable'
  | 'http_error';

interface AiRequestMetadata {
  provider: AiProvider;
  model: string;
  baseUrl: string;
}

function errorDetails(status: number): {
  category: AiErrorCategory;
  message: string;
} {
  if (status === 400) {
    return { category: 'invalid_request', message: 'EvoLink 请求配置无效' };
  }
  if (status === 401) {
    return {
      category: 'authentication',
      message: 'EvoLink API Key 无效或已过期',
    };
  }
  if (status === 402) {
    return { category: 'quota', message: 'EvoLink 余额或配额不足' };
  }
  if (status === 429) {
    return {
      category: 'rate_limit',
      message: 'EvoLink 请求过于频繁，请稍后重试',
    };
  }
  if (status >= 500) {
    return {
      category: 'service_unavailable',
      message: 'EvoLink 服务暂时不可用，请稍后重试',
    };
  }
  return {
    category: 'http_error',
    message: `EvoLink 请求失败：HTTP ${status}`,
  };
}

export class AiRequestError extends Error {
  readonly host: string;
  readonly category: AiErrorCategory;

  constructor(
    readonly provider: AiProvider,
    readonly model: string,
    baseUrl: string,
    readonly status: number,
  ) {
    const details = errorDetails(status);
    super(details.message);
    this.name = 'AiRequestError';
    this.host = new URL(baseUrl).host;
    this.category = details.category;
  }
}

export function createAiHttpError(
  request: AiRequestMetadata,
  status: number,
): Error {
  if (request.provider !== 'evolink-deepseek-v4') {
    return new Error(`AI request failed: ${status}`);
  }
  return new AiRequestError(
    request.provider,
    request.model,
    request.baseUrl,
    status,
  );
}
```

Replace the provider union in `src/ai/client.ts` with the shared type:

```ts
import type { AiProvider } from './providers';
import { createAiHttpError } from './errors';

export interface GenerateRequest {
  provider: AiProvider;
  model: string;
  baseUrl: string;
  apiKey: string;
  prompt: string;
}
```

Make `generate` select a protocol explicitly and avoid reading error bodies:

```ts
async generate(request: GenerateRequest): Promise<string> {
  const response = request.provider === 'gemini'
    ? await this.callGemini(request)
    : request.provider === 'evolink-deepseek-v4'
      ? await this.callEvoLink(request)
      : await this.callOpenAiCompatible(request);
  if (!response.ok) throw createAiHttpError(request, response.status);

  const json: unknown = await response.json();
  const text = request.provider === 'gemini'
    ? geminiResponseSchema.parse(json).candidates[0]!.content.parts
      .map((part) => part.text).join('')
    : openAiResponseSchema.parse(json).choices[0]!.message.content;
  const normalized = text.trim();
  if (!normalized) throw new Error('AI returned an empty comment');
  return normalized;
}
```

Add the dedicated method and a shared OpenAI-compatible request builder:

```ts
private callEvoLink(request: GenerateRequest): Promise<Response> {
  return this.callChatCompletions(request);
}

private callOpenAiCompatible(request: GenerateRequest): Promise<Response> {
  return this.callChatCompletions(request);
}

private callChatCompletions(request: GenerateRequest): Promise<Response> {
  return this.fetcher(joinUrl(request.baseUrl, 'chat/completions'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${request.apiKey}`,
    },
    body: JSON.stringify({
      model: request.model,
      messages: [{ role: 'user', content: request.prompt }],
      temperature: 0.7,
    }),
  });
}
```

- [x] **Step 4: Run AI and workflow tests**

Run:

```bash
npx vitest run tests/unit/ai.test.ts tests/integration/workflow.test.ts
```

Expected: both test files PASS and existing Gemini/OpenAI-compatible behavior remains green.

- [x] **Step 5: Commit the client integration**

```bash
git add src/ai/client.ts src/ai/errors.ts tests/unit/ai.test.ts
git commit -m "feat: call EvoLink DeepSeek V4"
```

---

### Task 3: Project and Global Settings Presets

**Files:**

- Modify: `src/ui/api.ts:13-29`
- Modify: `src/platform/ui-controller.ts:49-99,173-194`
- Modify: `src/ui/components/ProjectForm.tsx:1-48`
- Modify: `src/ui/pages/SettingsPage.tsx:1-42`
- Modify: `tests/unit/ui.test.tsx`
- Modify: `tests/unit/scaffold.test.tsx`
- Create: `tests/unit/ui-controller.test.ts`

**Interfaces:**

- Consumes: `EVOLINK_DEEPSEEK_V4_PRESET` and `getAiProviderPreset` from Task 1.
- Extends: `UiSnapshot.settings` with `aiModel: string`.
- Produces: selecting EvoLink updates provider, model, and Base URL in one state transition.
- `UiController.saveSettings` persists `aiProvider`, `model`, and `apiBaseUrl` to the active project.

- [x] **Step 1: Add failing project-form and settings-form tests**

Add `aiModel: 'gemini-test'` to both settings fixtures in
`tests/unit/ui.test.tsx` and `tests/unit/scaffold.test.tsx`.

Add these cases to `tests/unit/ui.test.tsx`:

```ts
it('applies the EvoLink preset in the project form', async () => {
  const api = fakeApi();
  render(<App api={api} />);
  await screen.findByText('1,284');
  fireEvent.click(screen.getByRole('button', { name: '项目' }));

  fireEvent.change(screen.getByLabelText('AI 提供方'), {
    target: { value: 'evolink-deepseek-v4' },
  });

  expect(screen.getByLabelText('AI 模型')).toHaveValue('deepseek-v4-flash');
  expect(screen.getByLabelText('AI Base URL')).toHaveValue(
    'https://direct.evolink.ai/v1',
  );
});

it('applies and saves the EvoLink preset in system settings', async () => {
  const api = fakeApi();
  render(<App api={api} />);
  await screen.findByText('1,284');
  fireEvent.click(screen.getByRole('button', { name: '设置' }));

  fireEvent.change(screen.getByLabelText('AI 提供方'), {
    target: { value: 'evolink-deepseek-v4' },
  });
  expect(screen.getByLabelText('AI 模型')).toHaveValue('deepseek-v4-flash');
  expect(screen.getByLabelText('AI Base URL')).toHaveValue(
    'https://direct.evolink.ai/v1',
  );

  fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith(
    expect.objectContaining({
      aiProvider: 'evolink-deepseek-v4',
      aiModel: 'deepseek-v4-flash',
      aiBaseUrl: 'https://direct.evolink.ai/v1',
    }),
  ));
});
```

Create `tests/unit/ui-controller.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import type { ProjectConfig } from '../../src/core/models';
import { SettingsStore, type StorageAreaLike } from '../../src/platform/settings';
import { UiController } from '../../src/platform/ui-controller';

class MemoryStorageArea implements StorageAreaLike {
  readonly values: Record<string, unknown> = {};

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }
}

const project: ProjectConfig = {
  id: 'project-1',
  name: 'Arcade Games',
  siteUrl: 'https://games.example/',
  siteDescription: 'Browser puzzle games',
  keywords: ['puzzle'],
  language: 'en',
  authorName: 'Alex',
  authorEmail: 'alex@example.com',
  commentStyle: 'Helpful',
  aiProvider: 'gemini',
  model: 'gemini-test',
  apiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  publishMode: 'manual',
  allowlistedDomains: [],
  discoveryProvider: 'ahrefs',
  perDomainDelayMs: 60_000,
  globalDelayMs: 10_000,
};

describe('UI settings boundary', () => {
  it('redacts the stored key and persists the selected AI model', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({
      activeProjectId: project.id,
      aiApiKey: 'stored-test-secret',
    });
    const controller = new UiController({
      auth: {} as never,
      api: {} as never,
      settings,
      audits: { list: vi.fn().mockResolvedValue([]) } as never,
      candidate: {} as never,
      workflow: { queueRows: vi.fn().mockResolvedValue([]) } as never,
      diagnostics: {} as never,
    });

    const before = await controller.snapshot();
    expect(before.settings).toMatchObject({
      aiApiKey: '',
      hasAiApiKey: true,
      aiModel: 'gemini-test',
    });

    await controller.dispatch('saveSettings', {
      ...before.settings,
      aiProvider: 'evolink-deepseek-v4',
      aiModel: 'deepseek-v4-flash',
      aiBaseUrl: 'https://direct.evolink.ai/v1',
    });

    expect(await settings.getProject(project.id)).toMatchObject({
      aiProvider: 'evolink-deepseek-v4',
      model: 'deepseek-v4-flash',
      apiBaseUrl: 'https://direct.evolink.ai/v1',
    });
    expect((await settings.getAppSettings()).aiApiKey)
      .toBe('stored-test-secret');
  });
});
```

- [x] **Step 2: Run the UI test and verify it fails**

Run:

```bash
npx vitest run tests/unit/ui.test.tsx tests/unit/scaffold.test.tsx tests/unit/ui-controller.test.ts
```

Expected: FAIL because EvoLink is not an option and `UiSnapshot.settings` has no `aiModel`.

- [x] **Step 3: Carry the model through the UI snapshot and controller**

Add the field in `src/ui/api.ts`:

```ts
settings: {
  googleConnected: boolean;
  spreadsheetId: string;
  aiProvider: ProjectConfig['aiProvider'];
  aiModel: string;
  aiBaseUrl: string;
  aiApiKey: string;
  hasAiApiKey: boolean;
  maxRows: number;
  maxPages: number;
};
```

In `UiController.snapshot`, return the active model without returning the key:

```ts
settings: {
  googleConnected: app.googleConnected,
  spreadsheetId: app.spreadsheetId,
  aiProvider: activeProject?.aiProvider ?? 'gemini',
  aiModel: activeProject?.model ?? 'gemini-2.5-flash',
  aiBaseUrl: activeProject?.apiBaseUrl
    ?? 'https://generativelanguage.googleapis.com/v1beta',
  aiApiKey: '',
  hasAiApiKey: Boolean(app.aiApiKey),
  maxRows: app.maxRows,
  maxPages: app.maxPages,
},
```

In `UiController.saveSettings`, persist all three project AI fields:

```ts
await this.options.settings.saveProject({
  ...project,
  aiProvider: settings.aiProvider,
  model: settings.aiModel,
  apiBaseUrl: settings.aiBaseUrl,
});
```

- [x] **Step 4: Apply the preset in the project form**

Import the preset helper in `src/ui/components/ProjectForm.tsx`:

```ts
import { getAiProviderPreset } from '../../ai/providers';
```

Add a single-purpose provider updater:

```ts
const updateProvider = (provider: ProjectConfig['aiProvider']) => {
  const preset = getAiProviderPreset(provider);
  setDraft((current) => ({
    ...current,
    aiProvider: provider,
    ...(preset
      ? { model: preset.model, apiBaseUrl: preset.baseUrl }
      : {}),
  }));
};
```

Replace the provider select handler and add the option:

```tsx
<select
  value={draft.aiProvider}
  onChange={(event) => updateProvider(
    event.target.value as ProjectConfig['aiProvider'],
  )}
>
  <option value="gemini">Gemini</option>
  <option value="openai-compatible">OpenAI 兼容</option>
  <option value="evolink-deepseek-v4">EvoLink / DeepSeek V4</option>
</select>
```

- [x] **Step 5: Apply the preset in system settings**

Import the preset helper in `src/ui/pages/SettingsPage.tsx`:

```ts
import { getAiProviderPreset } from '../../ai/providers';
```

Add a focused provider-change function:

```ts
const updateProvider = (
  provider: UiSnapshot['settings']['aiProvider'],
) => {
  const preset = getAiProviderPreset(provider);
  setSettings((current) => ({
    ...current,
    aiProvider: provider,
    ...(preset
      ? { aiModel: preset.model, aiBaseUrl: preset.baseUrl }
      : {}),
  }));
};
```

Replace the provider select and insert the model field:

```tsx
<label>AI 提供方
  <select
    value={settings.aiProvider}
    onChange={(event) => updateProvider(
      event.target.value as UiSnapshot['settings']['aiProvider'],
    )}
  >
    <option value="gemini">Gemini</option>
    <option value="openai-compatible">OpenAI 兼容</option>
    <option value="evolink-deepseek-v4">EvoLink / DeepSeek V4</option>
  </select>
</label>
<label>AI 模型
  <input
    value={settings.aiModel}
    onChange={(event) => setSettings({
      ...settings,
      aiModel: event.target.value,
    })}
  />
</label>
```

Keep the existing Base URL and password fields after the new model field.

- [x] **Step 6: Run UI, settings, and type tests**

Run:

```bash
npx vitest run tests/unit/ui.test.tsx tests/unit/scaffold.test.tsx tests/unit/ui-controller.test.ts tests/unit/settings.test.ts
npx tsc --noEmit
```

Expected: all tests and the type check PASS.

- [x] **Step 7: Commit settings integration**

```bash
git add src/ui/api.ts src/platform/ui-controller.ts src/ui/components/ProjectForm.tsx src/ui/pages/SettingsPage.tsx tests/unit/ui.test.tsx tests/unit/scaffold.test.tsx tests/unit/ui-controller.test.ts
git commit -m "feat: configure EvoLink from extension settings"
```

---

### Task 4: Permission, Secret-Safety, and Full Verification

**Files:**

- Verify: `src/ui/api.ts`
- Verify: `src/platform/ui-controller.ts`
- Modify: `src/ai/errors.ts`
- Modify: `src/platform/workflow-service.ts`
- Test: `tests/integration/workflow.test.ts`
- Verify: `wxt.config.ts`
- Verify: `tests/e2e/extension.spec.ts`

**Interfaces:**

- Consumes: persisted EvoLink provider, model, Base URL, and local API key.
- Produces: structured, secret-safe AI diagnostics, a verified extension build, and one successful real EvoLink response.
- No source file receives the real API key.

- [x] **Step 1: Write the failing safe-diagnostics test**

Import `AiRequestError` and the not-yet-defined diagnostic mapper, then add this case to
`tests/integration/workflow.test.ts`:

```ts
import {
  AiRequestError,
  toAiDiagnosticDetails,
} from '../../src/ai/errors';

it('exposes only structured metadata for EvoLink request diagnostics', () => {
  const error = new AiRequestError(
    'evolink-deepseek-v4',
    'deepseek-v4-flash',
    'https://direct.evolink.ai/v1',
    401,
  );

  expect(toAiDiagnosticDetails(error)).toEqual({
    provider: 'evolink-deepseek-v4',
    model: 'deepseek-v4-flash',
    host: 'direct.evolink.ai',
    status: 401,
    category: 'authentication',
  });
  expect(JSON.stringify(error)).not.toContain('API Key');
});
```

- [x] **Step 2: Route AI failures to structured diagnostics**

Add the exact diagnostic mapper to `src/ai/errors.ts`:

```ts
export function toAiDiagnosticDetails(error: AiRequestError): {
  provider: AiProvider;
  model: string;
  host: string;
  status: number;
  category: AiErrorCategory;
} {
  return {
    provider: error.provider,
    model: error.model,
    host: error.host,
    status: error.status,
    category: error.category,
  };
}
```

Import `AiRequestError` and `toAiDiagnosticDetails` in
`src/platform/workflow-service.ts`:

```ts
import {
  AiRequestError,
  toAiDiagnosticDetails,
} from '../ai/errors';
```

Replace the inline `errors.record` callback:

```ts
errors: {
  record: (error, task) => this.recordWorkflowError(error, task),
},
```

Add this focused method to `WorkflowService`:

```ts
private async recordWorkflowError(
  error: unknown,
  task: BacklinkQueueRow,
): Promise<void> {
  if (error instanceof AiRequestError) {
    await this.options.diagnostics.add(
      'error',
      'ai_request_failed',
      toAiDiagnosticDetails(error),
    );
    return;
  }
  await this.options.diagnostics.add('error', 'workflow_task_failed', {
    queueId: task.id,
    url: task.url,
    message: error instanceof Error ? error.message : String(error),
  });
}
```

- [x] **Step 3: Run the diagnostics test**

Run:

```bash
npx vitest run tests/integration/workflow.test.ts
```

Expected: PASS, and the structured EvoLink diagnostic contains no API key,
prompt, candidate URL, or upstream response body.

- [x] **Step 4: Verify optional origin permission behavior**

Run:

```bash
npm test -- --run tests/unit/ui.test.tsx
```

Expected: PASS. `createRuntimeUiApi.saveProject` and `saveSettings` continue to
derive `https://direct.evolink.ai/*` from the saved Base URL through
`originPattern`, so no new required host permission is added.

- [x] **Step 5: Run the complete local quality gate**

Run with the repository's required non-secret build-time OAuth test value:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com npm run check
```

Expected: TypeScript reports no errors, all Vitest suites pass, and WXT creates
the production extension build.

- [x] **Step 6: Inspect the built manifest**

Run:

```bash
node -e "const m=require('./.output/chrome-mv3/manifest.json'); console.log(JSON.stringify({host_permissions:m.host_permissions,optional_host_permissions:m.optional_host_permissions},null,2))"
```

Expected:

```json
{
  "host_permissions": [
    "https://app.ahrefs.com/*",
    "https://*.semrush.com/*",
    "https://sheets.googleapis.com/*"
  ],
  "optional_host_permissions": [
    "http://*/*",
    "https://*/*"
  ]
}
```

- [x] **Step 7: Run a minimal real API request without persisting the key**

Start a temporary interactive shell command that reads the key silently:

```bash
read -rs EVOLINK_API_KEY
export EVOLINK_API_KEY
node --input-type=module -e '
const response = await fetch("https://direct.evolink.ai/v1/chat/completions", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${process.env.EVOLINK_API_KEY}`,
  },
  body: JSON.stringify({
    model: "deepseek-v4-flash",
    messages: [{ role: "user", content: "Reply with exactly: connected" }],
    temperature: 0,
  }),
});
const body = await response.json();
const content = body?.choices?.[0]?.message?.content;
console.log(JSON.stringify({
  status: response.status,
  schemaValid: typeof content === "string" && content.length > 0,
}));
if (!response.ok || typeof content !== "string" || !content) process.exit(1);
'
unset EVOLINK_API_KEY
```

Enter the user-supplied key only at the silent prompt. Expected output:

```json
{"status":200,"schemaValid":true}
```

The command prints neither the key nor the response content and unsets the
environment variable before the shell exits.

- [x] **Step 8: Scan tracked changes for accidental secrets**

Run:

```bash
git diff --check
git grep -nE 'sk-[A-Za-z0-9]{20,}' -- . ':!package-lock.json'
git status --short
```

Expected: `git diff --check` is silent, `git grep` finds no API key, and status
contains only intentional source/test changes plus the pre-existing untracked
`.DS_Store`.

- [x] **Step 9: Commit diagnostics and verification changes**

```bash
git add src/ai/errors.ts src/platform/workflow-service.ts tests/integration/workflow.test.ts
git diff --cached --check
git commit -m "test: verify safe EvoLink diagnostics"
```
