# Google OAuth and Settings Feedback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make settings actions visibly succeed or fail, prevent test OAuth credentials from entering a deliverable build, and configure a dedicated Google Cloud project so the loaded extension can initialize the target Spreadsheet.

**Architecture:** A focused React hook owns one asynchronous action's pending, success, and error state. The settings page creates independent save and Google-connect instances and updates its local snapshot only after successful calls. A pure build helper validates OAuth environment values before WXT writes the Client ID into the Manifest.

**Tech Stack:** TypeScript 5.8, React 19, WXT 0.20, Chrome Manifest V3, Chrome Identity API, Google Sheets API, Vitest 3, Testing Library, Computer Use.

## Global Constraints

- Keep Google OAuth on `chrome.identity.getAuthToken({ interactive: true })`.
- The dedicated Google Cloud project display name is exactly `Backlink Comment Workflow`.
- Bind the Chrome Extension OAuth client to extension ID `bhkcegagbikjaghcgloembmkkehammil`.
- Initialize Spreadsheet ID `1eRr9OvZP2N3JJQo2FMS-84Z0L9f66R7oXsdFLCoAxwY`.
- Preserve the current EvoLink provider, `deepseek-v4-flash`, `https://direct.evolink.ai/v1`, and saved API-key state.
- Never write Google tokens, the EvoLink API key, or user email addresses to source, tests, logs, or documentation.
- Keep the real OAuth Client ID out of tracked source; pass it through the local build environment.
- Do not modify Spreadsheet sharing, ownership, or the existing DanceGen Google Cloud project.
- Before Computer Use creates a Cloud project, creates an OAuth credential, or approves the Sheets OAuth grant, obtain the required action-time confirmation.
- Preserve the unrelated untracked `.DS_Store`.

---

## File Structure

- Create `src/ui/hooks/useAsyncAction.ts`: one asynchronous action's state machine and duplicate-call guard.
- Modify `src/ui/pages/SettingsPage.tsx`: await save/connect calls, render feedback, and update local connection/key state.
- Modify `src/ui/styles.css`: accessible success and error feedback styling.
- Modify `src/platform/chrome.ts`: normalize Chrome Identity failures into safe Chinese messages.
- Modify `src/platform/ui-controller.ts`: persist `googleConnected` only after Spreadsheet initialization succeeds.
- Create `src/platform/oauth-build.ts`: validate build-time Google OAuth environment values.
- Modify `wxt.config.ts`: consume the validated Client ID.
- Modify `package.json`: explicitly opt test-only commands into the test Client ID.
- Modify `README.md`: document production and test build commands.
- Create `tests/unit/async-action.test.tsx`: exercise the hook through its public interface.
- Modify `tests/unit/ui.test.tsx`: cover save/connect pending, success, error, and duplicate-click behavior.
- Modify `tests/unit/google-auth.test.ts`: cover missing tokens, cancellation, and invalid OAuth clients.
- Modify `tests/unit/ui-controller.test.ts`: keep connection state false when Spreadsheet initialization fails.
- Create `tests/unit/oauth-build.test.ts`: cover OAuth build validation.

---

### Task 1: Async Action State Machine

**Files:**

- Create: `src/ui/hooks/useAsyncAction.ts`
- Create: `tests/unit/async-action.test.tsx`

**Interfaces:**

- Produces: `useAsyncAction(successMessage: string): AsyncAction`.
- `AsyncAction.run(action: () => Promise<void>): Promise<boolean>` returns `true` only on success.
- `AsyncAction.status` is `idle | pending | success | error`.
- `AsyncAction.message` is safe text for the UI.
- A synchronous ref prevents a second call before React renders `pending`.

- [ ] **Step 1: Write the failing hook behavior test**

Create `tests/unit/async-action.test.tsx`:

```tsx
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useAsyncAction } from '../../src/ui/hooks/useAsyncAction';

describe('useAsyncAction', () => {
  it('tracks pending and success while rejecting duplicate runs', async () => {
    let finish!: () => void;
    const action = vi.fn(() => new Promise<void>((resolve) => {
      finish = resolve;
    }));
    const { result } = renderHook(() => useAsyncAction('操作成功'));

    let first!: Promise<boolean>;
    let duplicate!: Promise<boolean>;
    act(() => {
      first = result.current.run(action);
      duplicate = result.current.run(action);
    });

    expect(result.current.status).toBe('pending');
    expect(action).toHaveBeenCalledOnce();
    await expect(duplicate).resolves.toBe(false);

    await act(async () => finish());
    await expect(first).resolves.toBe(true);
    expect(result.current).toMatchObject({
      status: 'success',
      message: '操作成功',
    });
  });

  it('turns an Error into visible failure state', async () => {
    const { result } = renderHook(() => useAsyncAction('操作成功'));

    await act(async () => {
      await result.current.run(async () => {
        throw new Error('授权失败');
      });
    });

    expect(result.current).toMatchObject({
      status: 'error',
      message: '授权失败',
    });
  });
});
```

- [ ] **Step 2: Run the hook test and verify it fails**

Run:

```bash
npx vitest run tests/unit/async-action.test.tsx
```

Expected: FAIL because `src/ui/hooks/useAsyncAction.ts` does not exist.

- [ ] **Step 3: Implement the hook**

Create `src/ui/hooks/useAsyncAction.ts`:

```ts
import { useCallback, useRef, useState } from 'react';

export type AsyncActionStatus = 'idle' | 'pending' | 'success' | 'error';

export interface AsyncAction {
  status: AsyncActionStatus;
  message: string;
  run(action: () => Promise<void>): Promise<boolean>;
  reset(): void;
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export function useAsyncAction(successMessage: string): AsyncAction {
  const running = useRef(false);
  const [state, setState] = useState<{
    status: AsyncActionStatus;
    message: string;
  }>({ status: 'idle', message: '' });

  const run = useCallback(async (
    action: () => Promise<void>,
  ): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setState({ status: 'pending', message: '' });
    try {
      await action();
      setState({ status: 'success', message: successMessage });
      return true;
    } catch (reason) {
      setState({ status: 'error', message: errorMessage(reason) });
      return false;
    } finally {
      running.current = false;
    }
  }, [successMessage]);

  const reset = useCallback(() => {
    if (!running.current) setState({ status: 'idle', message: '' });
  }, []);

  return { ...state, run, reset };
}
```

- [ ] **Step 4: Run the hook test**

Run:

```bash
npx vitest run tests/unit/async-action.test.tsx
```

Expected: 2 tests PASS.

- [ ] **Step 5: Commit the state machine**

```bash
git add src/ui/hooks/useAsyncAction.ts tests/unit/async-action.test.tsx
git commit -m "feat: track asynchronous settings actions"
```

---

### Task 2: Visible Save and Google Connection Results

**Files:**

- Modify: `src/ui/pages/SettingsPage.tsx`
- Modify: `src/ui/styles.css`
- Modify: `src/platform/chrome.ts`
- Modify: `src/platform/ui-controller.ts`
- Modify: `tests/unit/ui.test.tsx`
- Modify: `tests/unit/google-auth.test.ts`
- Modify: `tests/unit/ui-controller.test.ts`

**Interfaces:**

- Consumes: `useAsyncAction` from Task 1.
- Produces: visible pending/success/error UI for `UiApi.saveSettings` and `UiApi.connectGoogle`.
- On successful save, the API-key field clears while `hasAiApiKey` becomes or remains `true`.
- On successful Google connection, local `googleConnected` becomes `true`.

- [ ] **Step 1: Write the failing settings interaction tests**

Add these tests to `tests/unit/ui.test.tsx`:

```tsx
it('shows save progress, blocks duplicates, and reports success', async () => {
  const api = fakeApi();
  let finishSave!: () => void;
  api.saveSettings = vi.fn(() => new Promise<void>((resolve) => {
    finishSave = resolve;
  }));
  render(<App api={api} />);
  await screen.findByText('1,284');
  fireEvent.click(screen.getByRole('button', { name: '设置' }));

  fireEvent.change(screen.getByLabelText('AI API Key'), {
    target: { value: 'local-test-secret' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

  const pending = screen.getByRole('button', { name: '保存中…' });
  expect(pending).toBeDisabled();
  fireEvent.click(pending);
  expect(api.saveSettings).toHaveBeenCalledOnce();

  finishSave();
  expect(await screen.findByRole('status')).toHaveTextContent('设置已保存');
  expect(screen.getByLabelText('AI API Key')).toHaveValue('');
  expect(screen.getByLabelText('AI API Key'))
    .toHaveAttribute('placeholder', '已保存；留空则不修改');
});

it('shows a save error and preserves form input', async () => {
  const api = fakeApi();
  api.saveSettings = vi.fn().mockRejectedValue(new Error('保存请求失败'));
  render(<App api={api} />);
  await screen.findByText('1,284');
  fireEvent.click(screen.getByRole('button', { name: '设置' }));

  fireEvent.change(screen.getByLabelText('Spreadsheet ID'), {
    target: { value: 'sheet-kept-for-retry' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('保存请求失败');
  expect(screen.getByLabelText('Spreadsheet ID'))
    .toHaveValue('sheet-kept-for-retry');
});

it('shows Google connection progress and success', async () => {
  const api = fakeApi();
  let finishConnect!: () => void;
  api.connectGoogle = vi.fn(() => new Promise<void>((resolve) => {
    finishConnect = resolve;
  }));
  render(<App api={api} />);
  await screen.findByText('1,284');
  fireEvent.click(screen.getByRole('button', { name: '设置' }));

  fireEvent.click(screen.getByRole('button', { name: '连接 Google' }));
  expect(screen.getByRole('button', { name: '连接中…' })).toBeDisabled();
  finishConnect();

  expect(await screen.findByRole('status')).toHaveTextContent('Google 已连接');
  expect(screen.getByText('已连接')).toBeVisible();
  expect(screen.getByRole('button', { name: '重新授权' })).toBeVisible();
});

it('shows a Google connection failure', async () => {
  const api = fakeApi();
  api.connectGoogle = vi.fn().mockRejectedValue(
    new Error('OAuth Client ID 无效或未绑定当前扩展'),
  );
  render(<App api={api} />);
  await screen.findByText('1,284');
  fireEvent.click(screen.getByRole('button', { name: '设置' }));
  fireEvent.click(screen.getByRole('button', { name: '连接 Google' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'OAuth Client ID 无效或未绑定当前扩展',
  );
});
```

Add these cases inside `describe('Google OAuth', ...)` in
`tests/unit/google-auth.test.ts`:

```ts
it('reports a missing Chrome Identity token safely', async () => {
  const identity: IdentityApi = {
    getAuthToken: vi.fn().mockResolvedValue({}),
    removeCachedAuthToken: vi.fn(),
  };

  await expect(new GoogleAuth(identity).getToken(true))
    .rejects.toThrow('Google 授权未返回访问令牌');
});

it.each([
  ['The user did not approve access.', 'Google 授权已取消'],
  [
    'Invalid OAuth2 Client ID',
    'OAuth Client ID 无效或未绑定当前扩展',
  ],
  [
    'Unexpected identity failure containing user@example.com',
    'Google 授权失败，请检查 OAuth 配置后重试',
  ],
])('normalizes Chrome Identity error %s', async (message, expected) => {
  const identity: IdentityApi = {
    getAuthToken: vi.fn().mockRejectedValue(new Error(message)),
    removeCachedAuthToken: vi.fn(),
  };

  const result = new GoogleAuth(identity).getToken(true);
  await expect(result).rejects.toThrow(expected);
  await expect(result).rejects.not.toThrow('user@example.com');
});
```

Add this case inside `describe('UI settings boundary', ...)` in
`tests/unit/ui-controller.test.ts`:

```ts
it('does not mark Google connected when Spreadsheet setup fails', async () => {
  const settings = new SettingsStore(new MemoryStorageArea());
  await settings.saveAppSettings({ spreadsheetId: 'sheet-1' });
  const controller = new UiController({
    auth: { getToken: vi.fn().mockResolvedValue('token-1') } as never,
    api: {
      getSpreadsheet: vi.fn().mockRejectedValue(
        new Error('Spreadsheet 无法访问'),
      ),
    } as never,
    settings,
    audits: {} as never,
    candidate: {} as never,
    workflow: {} as never,
    diagnostics: {} as never,
  });

  await expect(controller.dispatch('connectGoogle'))
    .rejects.toThrow('Spreadsheet 无法访问');
  expect((await settings.getAppSettings()).googleConnected).toBe(false);
});
```

- [ ] **Step 2: Run the settings tests and verify they fail**

Run:

```bash
npx vitest run tests/unit/ui.test.tsx
```

Expected: FAIL because buttons never enter pending state, no feedback roles are
rendered, missing tokens use the old English message, and raw Chrome Identity
errors are not normalized.

- [ ] **Step 3: Implement settings actions and feedback**

In `src/ui/pages/SettingsPage.tsx`, import the hook:

```ts
import { useAsyncAction } from '../hooks/useAsyncAction';
```

After local settings state, add:

```ts
const saveAction = useAsyncAction('设置已保存');
const googleAction = useAsyncAction('Google 已连接');

const saveSettings = async () => {
  const saved = await saveAction.run(() => api.saveSettings(settings));
  if (!saved) return;
  setSettings((current) => ({
    ...current,
    aiApiKey: '',
    hasAiApiKey: current.hasAiApiKey || Boolean(current.aiApiKey.trim()),
  }));
};

const connectGoogle = async () => {
  const connected = await googleAction.run(() => api.connectGoogle());
  if (!connected) return;
  setSettings((current) => ({ ...current, googleConnected: true }));
};
```

Replace the Google button:

```tsx
<button
  className="text-button"
  type="button"
  disabled={googleAction.status === 'pending'}
  onClick={() => void connectGoogle()}
>
  {googleAction.status === 'pending'
    ? '连接中…'
    : settings.googleConnected ? '重新授权' : '连接 Google'}
</button>
{googleAction.message && (
  <p
    className={`action-feedback action-feedback--${googleAction.status}`}
    role={googleAction.status === 'error' ? 'alert' : 'status'}
  >
    {googleAction.message}
  </p>
)}
```

Replace the form submit handler:

```tsx
<form className="stack-form" onSubmit={(event) => {
  event.preventDefault();
  void saveSettings();
}}>
```

Replace the save button and add feedback immediately after it:

```tsx
<button
  className="button button--primary"
  type="submit"
  disabled={saveAction.status === 'pending'}
>
  {saveAction.status === 'pending' ? '保存中…' : '保存设置'}
</button>
{saveAction.message && (
  <p
    className={`action-feedback action-feedback--${saveAction.status}`}
    role={saveAction.status === 'error' ? 'alert' : 'status'}
  >
    {saveAction.message}
  </p>
)}
```

Append these rules to `src/ui/styles.css`:

```css
.action-feedback {
  margin: 0;
  font-weight: 700;
  line-height: 1.4;
}

.action-feedback--success { color: #315d00; }
.action-feedback--error { color: #a32112; }

button:disabled {
  cursor: wait;
  opacity: 0.65;
}
```

In `src/platform/chrome.ts`, add a focused error mapper:

```ts
function googleAuthError(reason: unknown): Error {
  const message = reason instanceof Error ? reason.message : String(reason);
  if (/not approve|not granted|cancelled|canceled/i.test(message)) {
    return new Error('Google 授权已取消');
  }
  if (/invalid.*client|bad client id|oauth.*client/i.test(message)) {
    return new Error('OAuth Client ID 无效或未绑定当前扩展');
  }
  return new Error('Google 授权失败，请检查 OAuth 配置后重试');
}
```

Replace `GoogleAuth.getToken`:

```ts
async getToken(interactive: boolean): Promise<string> {
  let result: { token?: string };
  try {
    result = await this.identity.getAuthToken({ interactive });
  } catch (reason) {
    throw googleAuthError(reason);
  }
  if (!result.token) {
    throw new Error('Google 授权未返回访问令牌');
  }
  return result.token;
}
```

In `src/platform/ui-controller.ts`, replace `connectGoogle` so the connected
flag is the final successful step:

```ts
private async connectGoogle(): Promise<void> {
  await this.options.auth.getToken(true);
  const app = await this.options.settings.getAppSettings();
  if (app.spreadsheetId) {
    await ensureSchema(this.options.api, app.spreadsheetId);
  }
  await this.options.settings.saveAppSettings({ googleConnected: true });
}
```

- [ ] **Step 4: Run UI and scaffold tests**

Run:

```bash
npx vitest run tests/unit/async-action.test.tsx tests/unit/ui.test.tsx tests/unit/scaffold.test.tsx tests/unit/google-auth.test.ts tests/unit/ui-controller.test.ts
```

Expected: all tests PASS.

- [ ] **Step 5: Commit visible settings results**

```bash
git add src/ui/pages/SettingsPage.tsx src/ui/styles.css src/platform/chrome.ts src/platform/ui-controller.ts tests/unit/ui.test.tsx tests/unit/google-auth.test.ts tests/unit/ui-controller.test.ts
git commit -m "fix: show settings and Google connection results"
```

---

### Task 3: OAuth Build Guard

**Files:**

- Create: `src/platform/oauth-build.ts`
- Modify: `wxt.config.ts`
- Modify: `package.json`
- Modify: `README.md`
- Create: `tests/unit/oauth-build.test.ts`

**Interfaces:**

- Produces: `requireGoogleOAuthClientId(env): string`.
- Missing Client ID always throws.
- `test.apps.googleusercontent.com` throws unless
  `ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID` is exactly `true`.
- WXT receives only the validated value.

- [ ] **Step 1: Write the failing build validation test**

Create `tests/unit/oauth-build.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { requireGoogleOAuthClientId } from '../../src/platform/oauth-build';

describe('Google OAuth build configuration', () => {
  it('requires a Client ID', () => {
    expect(() => requireGoogleOAuthClientId({}))
      .toThrow('GOOGLE_OAUTH_CLIENT_ID is required to build the extension');
  });

  it('rejects the test Client ID in a deliverable build', () => {
    expect(() => requireGoogleOAuthClientId({
      GOOGLE_OAUTH_CLIENT_ID: 'test.apps.googleusercontent.com',
    })).toThrow('Test Google OAuth Client ID is not allowed');
  });

  it('allows the test Client ID only with an explicit test flag', () => {
    expect(requireGoogleOAuthClientId({
      GOOGLE_OAUTH_CLIENT_ID: 'test.apps.googleusercontent.com',
      ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID: 'true',
    })).toBe('test.apps.googleusercontent.com');
  });

  it('returns a real Chrome Extension OAuth Client ID', () => {
    expect(requireGoogleOAuthClientId({
      GOOGLE_OAUTH_CLIENT_ID: '123-example.apps.googleusercontent.com',
    })).toBe('123-example.apps.googleusercontent.com');
  });
});
```

- [ ] **Step 2: Run the build validation test and verify it fails**

Run:

```bash
npx vitest run tests/unit/oauth-build.test.ts
```

Expected: FAIL because `src/platform/oauth-build.ts` does not exist.

- [ ] **Step 3: Implement OAuth validation**

Create `src/platform/oauth-build.ts`:

```ts
const TEST_CLIENT_ID = 'test.apps.googleusercontent.com';

interface OAuthBuildEnvironment {
  GOOGLE_OAUTH_CLIENT_ID?: string;
  ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID?: string;
}

export function requireGoogleOAuthClientId(
  env: OAuthBuildEnvironment,
): string {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  if (!clientId) {
    throw new Error(
      'GOOGLE_OAUTH_CLIENT_ID is required to build the extension',
    );
  }
  if (
    clientId === TEST_CLIENT_ID
    && env.ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID !== 'true'
  ) {
    throw new Error(
      'Test Google OAuth Client ID is not allowed in a deliverable build',
    );
  }
  return clientId;
}
```

Replace the top of `wxt.config.ts`:

```ts
import { defineConfig } from 'wxt';
import { requireGoogleOAuthClientId } from './src/platform/oauth-build';

const googleOAuthClientId = requireGoogleOAuthClientId(process.env);
```

Update test-only scripts in `package.json`:

```json
{
  "scripts": {
    "test:e2e": "GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true wxt build && playwright test"
  }
}
```

Keep the existing scripts not shown above unchanged.

Update README validation commands:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
  ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
  npm run check
npm run test:e2e
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
  ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
  npm run build:edge
```

Add a production warning after the installation build command:

```markdown
普通构建会拒绝测试 OAuth Client ID。只有自动化测试命令可以同时设置
`ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true`。
```

- [ ] **Step 4: Run build validation and complete quality gate**

Run:

```bash
npx vitest run tests/unit/oauth-build.test.ts
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
  ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
  npm run check
```

Expected: OAuth validation tests PASS, all Vitest tests PASS, TypeScript passes,
and the explicit test build succeeds.

- [ ] **Step 5: Verify a normal test-ID build is rejected**

Run:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com npm run build
```

Expected: command fails with
`Test Google OAuth Client ID is not allowed in a deliverable build`.

- [ ] **Step 6: Commit the build guard**

```bash
git add src/platform/oauth-build.ts wxt.config.ts package.json README.md tests/unit/oauth-build.test.ts
git commit -m "fix: reject test OAuth credentials in production builds"
```

---

### Task 4: Dedicated Google Cloud and Chrome Configuration

**Files:**

- Build output: `.output/chrome-mv3/manifest.json`
- Read-only verification target: Google Spreadsheet
- No tracked source file receives generated credentials.

**Interfaces:**

- Consumes: extension ID `bhkcegagbikjaghcgloembmkkehammil`.
- Consumes: Spreadsheet ID `1eRr9OvZP2N3JJQo2FMS-84Z0L9f66R7oXsdFLCoAxwY`.
- Produces: a dedicated Cloud project, enabled Sheets API, Chrome Extension OAuth Client ID, production extension build, OAuth grant, and initialized Sheet schema.

- [ ] **Step 1: Inspect current Chrome and Cloud state**

Using Computer Use, confirm:

- Chrome is signed into the intended Google account.
- `chrome://extensions` still shows extension ID
  `bhkcegagbikjaghcgloembmkkehammil`.
- The current Cloud project selector still shows DanceGen before creating the
  dedicated project.

Expected: all three facts are visible without changing external state.

- [ ] **Step 2: Request action-time confirmation**

Immediately before the first Create action, ask one batched confirmation:

> This will create a persistent Google Cloud project, create a Chrome Extension
> OAuth credential bound to your extension ID, and later grant that extension
> access to Google Sheets. These changes remain in your Google account until
> revoked or deleted. Shall I proceed?

Expected: do not click any Create or OAuth Allow button until the user confirms.

- [ ] **Step 3: Create the dedicated Cloud project**

After confirmation, use Computer Use:

1. Open a new Chrome tab.
2. Navigate to `console.cloud.google.com/projectcreate`.
3. Set Project name to `Backlink Comment Workflow`.
4. Leave Organization and Location at their current account defaults.
5. Click Create.
6. Wait for project creation and select the new project.

Expected: the Cloud header/project selector displays
`Backlink Comment Workflow`. Record the generated project ID only in the active
session, not in tracked source.

- [ ] **Step 4: Enable Google Sheets API**

Using the selected dedicated project:

1. Navigate to the API Library.
2. Search for `Google Sheets API`.
3. Open the official Google Sheets API result.
4. Click Enable.
5. Wait for the API overview page.

Expected: the page offers Manage rather than Enable.

- [ ] **Step 5: Configure Google Auth platform if required**

If Cloud requires initial Google Auth platform configuration:

1. Set app name to `Backlink Comment Workflow`.
2. Use the signed-in account's prefilled support email only if available.
3. Choose External audience unless the account is restricted to an organization.
4. Do not add unrelated scopes; retain only the Sheets scope from the extension
   Manifest.
5. If the console asks to type a developer contact email, stop and ask the user
   to provide or enter it because the email is sensitive personal data.

Expected: the Auth platform permits client creation without publishing the app.

- [ ] **Step 6: Create the Chrome Extension OAuth client**

Using Computer Use:

1. Open Google Auth platform → Clients.
2. Choose Create client.
3. Select application type Chrome Extension.
4. Name the client `Backlink Comment Workflow Chrome`.
5. Enter application ID `bhkcegagbikjaghcgloembmkkehammil`.
6. Click Create.
7. Copy the generated Client ID into the active session only.

Expected: the generated value ends in `.apps.googleusercontent.com`.

- [ ] **Step 7: Build with the real Client ID**

In an interactive terminal, read the copied value without writing it to a file:

```bash
read -r GOOGLE_OAUTH_CLIENT_ID
export GOOGLE_OAUTH_CLIENT_ID
npm run build
node -e "const m=require('./.output/chrome-mv3/manifest.json'); console.log(JSON.stringify({client_id:m.oauth2.client_id,scopes:m.oauth2.scopes},null,2))"
unset GOOGLE_OAUTH_CLIENT_ID
```

Expected: build succeeds, `client_id` ends in
`.apps.googleusercontent.com`, is not `test.apps.googleusercontent.com`, and
the scope is `https://www.googleapis.com/auth/spreadsheets`.

- [ ] **Step 8: Reload the existing extension**

Using Computer Use:

1. Return to `chrome://extensions`.
2. Click Reload on Backlink Comment Workflow.
3. Confirm the extension ID remains
   `bhkcegagbikjaghcgloembmkkehammil`.
4. Reopen or refresh the extension Side Panel.

Expected: the updated settings page renders visible action feedback.

- [ ] **Step 9: Connect Google and initialize the target Spreadsheet**

Using Computer Use:

1. Open Settings.
2. Confirm Spreadsheet ID is
   `1eRr9OvZP2N3JJQo2FMS-84Z0L9f66R7oXsdFLCoAxwY`.
3. Confirm EvoLink provider, model, Base URL, and saved-key placeholder remain.
4. Click Connect Google.
5. Complete the OAuth account and permission screens for the intended account.
6. Wait for the Side Panel to show `Google 已连接`.
7. Click Save Settings and wait for `设置已保存`.

Expected: no silent failure; OAuth and save both report success. If Google shows
a CAPTCHA, account security challenge, or credential entry, hand control to the
user.

- [ ] **Step 10: Verify Spreadsheet schema**

Using Computer Use, open the supplied Spreadsheet URL and confirm the visible
sheet tabs include:

- `backlink_queue`
- `published_log`
- `discovered_domains`

Expected: all three tabs exist. Do not modify sharing, ownership, or unrelated
sheet content.

- [ ] **Step 11: Run final local verification and secret scan**

Run:

```bash
git diff --check
if git grep -nE 'sk-[A-Za-z0-9]{20,}|ya29\\.' -- . ':!package-lock.json'; then
  exit 1
else
  echo 'tracked-secret-scan: clean'
fi
git status --short
```

Expected: diff check is silent, tracked-secret scan is clean, and only the
pre-existing untracked `.DS_Store` remains.
