# Blog Comment Backlink Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Chrome/Edge Manifest V3 extension that captures backlink JSON from logged-in Ahrefs/Semrush pages, manages its shared work queue in Google Sheets, and generates and publishes relevant blog comments in reviewed or allowlisted automatic mode.

**Architecture:** A WXT extension uses a React Side Panel, a Service Worker for orchestration, isolated Content Scripts for page operations, and MAIN-world scripts for narrowly scoped `fetch`/XHR capture. Google Sheets is the sole business-data store; local Chrome storage contains only project settings, cursors, a bounded write buffer, and redacted diagnostics.

**Tech Stack:** TypeScript, WXT, React, Zod, Chrome Extension Manifest V3 APIs, Google Sheets API v4, Vitest, Testing Library, Playwright Chromium

## Global Constraints

- Target Chrome and Edge with one Manifest V3 codebase; Firefox is out of scope.
- Do not add a backend, SaaS user system, independent business database, CSV/Excel import, or manual URL import.
- Capture only registered Ahrefs/Semrush request shapes from the user's existing logged-in page session.
- Google Sheets OAuth must use `chrome.identity`; never embed or accept a Service Account private key.
- Business rows live only in `backlink_queue`, `published_log`, and `discovered_domains`.
- Semi-automatic mode must stop before submit; automatic submission is allowed only for domains in the active project's allowlist.
- Login, CAPTCHA, consent, missing website field, closed comments, and unsupported forms are terminal skip outcomes.
- Never automate login, CAPTCHA, consent, anti-detection, or repeated submission after an uncertain result.
- Keep source files focused; no production TypeScript file should exceed 300 lines without an explicit split.
- Use TDD for domain logic, adapters, repositories, orchestration, and publishing rules.

---

## File Structure

```text
.
├── package.json
├── package-lock.json
├── tsconfig.json
├── vitest.config.ts
├── playwright.config.ts
├── wxt.config.ts
├── entrypoints/
│   ├── background.ts
│   ├── capture-bridge.content.ts
│   ├── capture-main.content.ts
│   ├── candidate.content.ts
│   └── sidepanel/
│       ├── index.html
│       └── main.tsx
├── src/
│   ├── ai/
│   │   ├── client.ts
│   │   ├── prompt.ts
│   │   └── quality.ts
│   ├── candidate/
│   │   ├── analyze.ts
│   │   ├── contracts.ts
│   │   └── forms/
│   │       ├── generic.ts
│   │       └── wordpress.ts
│   ├── capture/
│   │   ├── adapters/
│   │   │   ├── ahrefs.ts
│   │   │   └── semrush.ts
│   │   ├── contracts.ts
│   │   └── patch-network.ts
│   ├── core/
│   │   ├── ids.ts
│   │   ├── messages.ts
│   │   ├── models.ts
│   │   ├── normalize.ts
│   │   └── result.ts
│   ├── discovery/
│   │   ├── collector.ts
│   │   └── provider-tab.ts
│   ├── platform/
│   │   ├── chrome.ts
│   │   ├── diagnostics.ts
│   │   └── settings.ts
│   ├── publish/
│   │   ├── publisher.ts
│   │   ├── rate-limit.ts
│   │   └── verify.ts
│   ├── sheets/
│   │   ├── client.ts
│   │   ├── repositories.ts
│   │   └── schema.ts
│   ├── ui/
│   │   ├── App.tsx
│   │   ├── components/
│   │   │   ├── ProjectForm.tsx
│   │   │   └── StatusCard.tsx
│   │   └── pages/
│   │       ├── AuditPage.tsx
│   │       ├── ProjectsPage.tsx
│   │       ├── RunPage.tsx
│   │       └── SettingsPage.tsx
│   └── workflow/
│       ├── runner.ts
│       └── transitions.ts
├── tests/
│   ├── e2e/
│   │   ├── extension.spec.ts
│   │   └── fixtures/
│   │       ├── provider.html
│   │       └── wordpress.html
│   ├── fixtures/
│   │   ├── ahrefs-backlinks.json
│   │   ├── semrush-backlinks.json
│   │   └── wordpress-comment.html
│   ├── integration/
│   │   ├── capture-bridge.test.ts
│   │   └── workflow.test.ts
│   └── unit/
│       ├── ai.test.ts
│       ├── candidate.test.ts
│       ├── capture-adapters.test.ts
│       ├── core.test.ts
│       ├── publisher.test.ts
│       └── sheets.test.ts
└── README.md
```

## Shared Interfaces

Create these contracts in Task 2 and keep their names unchanged:

```ts
export type QueueStatus =
  | 'pending' | 'claimed' | 'processing' | 'filled'
  | 'published' | 'skipped' | 'failed';

export type SkipReason =
  | 'login_required' | 'captcha' | 'consent_required'
  | 'comments_closed' | 'no_comment_form' | 'no_website_field'
  | 'unsupported_form' | 'page_error';

export interface BacklinkQueueRow {
  id: string;
  projectId: string;
  url: string;
  sourceDomain: string;
  sourceType: 'ahrefs' | 'semrush' | 'recursive';
  referrerUrl: string;
  pageType: 'unknown' | 'blog_comment' | 'profile' | 'unsupported';
  status: QueueStatus;
  skipReason: SkipReason | '';
  claimedBy: string;
  leaseUntil: string;
  createdAt: string;
  updatedAt: string;
}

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
  aiProvider: 'gemini' | 'openai-compatible';
  model: string;
  apiBaseUrl: string;
  publishMode: 'manual' | 'automatic';
  allowlistedDomains: string[];
  discoveryProvider: 'ahrefs' | 'semrush';
  perDomainDelayMs: number;
  globalDelayMs: number;
}
```

---

### Task 1: Scaffold the Manifest V3 Extension and Test Harness

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `wxt.config.ts`
- Create: `tests/setup.ts`
- Create: `entrypoints/background.ts`
- Create: `entrypoints/sidepanel/index.html`
- Create: `entrypoints/sidepanel/main.tsx`
- Create: `src/ui/App.tsx`
- Test: `tests/unit/scaffold.test.tsx`

**Interfaces:**
- Consumes: None.
- Produces: WXT build scripts, a loadable side panel, and Vitest configuration used by every later task.

- [ ] **Step 1: Write the failing Side Panel smoke test**

```tsx
// tests/unit/scaffold.test.tsx
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';

describe('Side Panel shell', () => {
  it('shows the four primary destinations', () => {
    render(<App />);
    for (const label of ['运行', '审核', '项目', '设置']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
  });
});
```

- [ ] **Step 2: Add the package and build configuration, then verify the test fails**

```json
{
  "name": "blog-comment-backlink-extension",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "wxt",
    "build": "wxt build",
    "build:edge": "wxt build -b edge",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:e2e": "playwright test",
    "check": "tsc --noEmit && vitest run && wxt build"
  },
  "dependencies": {
    "@wxt-dev/module-react": "^1.1.3",
    "react": "^19.1.0",
    "react-dom": "^19.1.0",
    "zod": "^3.25.64"
  },
  "devDependencies": {
    "@playwright/test": "^1.52.0",
    "@testing-library/jest-dom": "^6.6.3",
    "@testing-library/react": "^16.3.0",
    "@types/chrome": "^0.0.326",
    "@types/node": "^22.15.29",
    "@types/react": "^19.1.6",
    "@types/react-dom": "^19.1.5",
    "jsdom": "^26.1.0",
    "typescript": "^5.8.3",
    "vitest": "^3.2.4",
    "wxt": "^0.20.6"
  }
}
```

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
```

```json
// tsconfig.json
{
  "extends": "./.wxt/tsconfig.json",
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "jsx": "react-jsx"
  }
}
```

```ts
// tests/setup.ts
import '@testing-library/jest-dom/vitest';
```

Run: `npm install && npm test -- tests/unit/scaffold.test.tsx`

Expected: FAIL because `src/ui/App.tsx` does not exist.

- [ ] **Step 3: Implement the minimum extension shell**

```ts
// wxt.config.ts
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Backlink Comment Workflow',
    permissions: ['sidePanel', 'scripting', 'tabs', 'storage', 'identity', 'alarms'],
    host_permissions: [
      'https://app.ahrefs.com/*',
      'https://*.semrush.com/*',
      'https://sheets.googleapis.com/*',
    ],
    optional_host_permissions: ['http://*/*', 'https://*/*'],
  },
});
```

```tsx
// src/ui/App.tsx
const destinations = ['运行', '审核', '项目', '设置'] as const;

export function App() {
  return (
    <main>
      <h1>外链流水线</h1>
      <nav aria-label="主导航">
        {destinations.map((label) => <button key={label}>{label}</button>)}
      </nav>
    </main>
  );
}
```

```tsx
// entrypoints/sidepanel/main.tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from '../../src/ui/App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>,
);
```

```html
<!-- entrypoints/sidepanel/index.html -->
<!doctype html>
<html lang="zh-CN">
  <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body><div id="root"></div><script type="module" src="./main.tsx"></script></body>
</html>
```

```ts
// entrypoints/background.ts
export default defineBackground(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});
```

- [ ] **Step 4: Run checks**

Run: `npm test -- tests/unit/scaffold.test.tsx && npm run build`

Expected: test PASS and WXT writes a Chrome MV3 build under `.output/chrome-mv3`.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json tsconfig.json vitest.config.ts wxt.config.ts entrypoints src/ui tests/setup.ts tests/unit/scaffold.test.tsx
git commit -m "chore: scaffold manifest v3 extension"
```

---

### Task 2: Define Domain Models, Normalization, IDs, and Transitions

**Files:**
- Create: `src/core/models.ts`
- Create: `src/core/normalize.ts`
- Create: `src/core/ids.ts`
- Create: `src/workflow/transitions.ts`
- Test: `tests/unit/core.test.ts`

**Interfaces:**
- Consumes: Web Crypto API.
- Produces: `normalizeUrl(input)`, `normalizeDomain(input)`, `stableId(parts)`, `assertTransition(from, to)`, and the shared interfaces above.

- [ ] **Step 1: Write failing normalization and transition tests**

```ts
// tests/unit/core.test.ts
import { describe, expect, it } from 'vitest';
import { stableId } from '../../src/core/ids';
import { normalizeDomain, normalizeUrl } from '../../src/core/normalize';
import { assertTransition } from '../../src/workflow/transitions';

it('normalizes URLs without fragments and tracking parameters', () => {
  expect(normalizeUrl('HTTPS://Example.com:443/post/?utm_source=x#comments'))
    .toBe('https://example.com/post/');
});

it('normalizes a domain to lowercase ASCII hostname', () => {
  expect(normalizeDomain('https://WWW.Example.com/a')).toBe('www.example.com');
});

it('creates deterministic SHA-256 IDs', async () => {
  expect(await stableId(['p1', 'https://example.com/']))
    .toBe(await stableId(['p1', 'https://example.com/']));
});

it('rejects a direct pending to published transition', () => {
  expect(() => assertTransition('pending', 'published')).toThrow();
});
```

- [ ] **Step 2: Run the tests to verify failure**

Run: `npm test -- tests/unit/core.test.ts`

Expected: FAIL with unresolved core modules.

- [ ] **Step 3: Implement the shared models and pure functions**

```ts
// src/core/normalize.ts
const TRACKING = /^(utm_.+|fbclid|gclid)$/i;

export function normalizeUrl(input: string): string {
  const url = new URL(input);
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING.test(key)) url.searchParams.delete(key);
  }
  [...url.searchParams.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .forEach(([key, value]) => {
      url.searchParams.delete(key);
      url.searchParams.append(key, value);
    });
  return url.toString();
}

export function normalizeDomain(input: string): string {
  const value = input.includes('://') ? input : `https://${input}`;
  return new URL(value).hostname.toLowerCase();
}
```

```ts
// src/core/ids.ts
export async function stableId(parts: string[]): Promise<string> {
  const bytes = new TextEncoder().encode(parts.join('\u001f'));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
```

```ts
// src/workflow/transitions.ts
import type { QueueStatus } from '../core/models';

const transitions: Record<QueueStatus, QueueStatus[]> = {
  pending: ['claimed'],
  claimed: ['processing', 'pending'],
  processing: ['filled', 'published', 'skipped', 'failed'],
  filled: ['published', 'skipped', 'failed'],
  published: [],
  skipped: [],
  failed: [],
};

export function assertTransition(from: QueueStatus, to: QueueStatus): void {
  if (!transitions[from].includes(to)) {
    throw new Error(`Invalid queue transition: ${from} -> ${to}`);
  }
}
```

```ts
// append to src/core/models.ts after the Shared Interfaces definitions
export interface PublishedLogRow {
  id: string;
  queueId: string;
  projectId: string;
  url: string;
  mode: 'manual' | 'automatic';
  comment: string;
  submittedAt: string;
  result: 'published' | 'pending_moderation' | 'unknown';
  resultUrl: string;
}

export interface DiscoveredDomainRow {
  id: string;
  projectId: string;
  domain: string;
  sourceUrl: string;
  sourceProvider: 'ahrefs' | 'semrush';
  status: 'new' | 'claimed' | 'processed' | 'skipped';
  skipReason: string;
  claimedBy: string;
  leaseUntil: string;
  discoveredAt: string;
  updatedAt: string;
}

export interface DiagnosticEvent {
  at: string;
  level: 'info' | 'warning' | 'error';
  code: string;
  details: Record<string, string | number | boolean | null>;
}
```

- [ ] **Step 4: Run tests and type checking**

Run: `npm test -- tests/unit/core.test.ts && npx tsc --noEmit`

Expected: PASS with no TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add src/core src/workflow/transitions.ts tests/unit/core.test.ts
git commit -m "feat: add backlink workflow domain model"
```

---

### Task 3: Add Project Settings, Permissions, and Google OAuth

**Files:**
- Create: `src/platform/chrome.ts`
- Create: `src/platform/settings.ts`
- Create: `src/sheets/client.ts`
- Modify: `wxt.config.ts`
- Test: `tests/unit/settings.test.ts`
- Test: `tests/unit/google-auth.test.ts`

**Interfaces:**
- Consumes: `ProjectConfig`.
- Produces: `SettingsStore.getProjects()`, `SettingsStore.saveProject(project)`, `GoogleAuth.getToken(interactive)`, and `GoogleSheetsClient.request(path, init)`.

- [ ] **Step 1: Write failing storage and token tests**

```ts
it('stores projects locally and never in sync storage', async () => {
  const area = new FakeStorageArea();
  const store = new SettingsStore(area);
  await store.saveProject(project);
  expect(await store.getProjects()).toEqual([project]);
  expect(area.key).toBe('local');
});

it('removes a rejected Google token before retrying once', async () => {
  const auth = new FakeGoogleAuth('token-1', 'token-2');
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response('', { status: 401 }))
    .mockResolvedValueOnce(new Response('{}', { status: 200 }));
  const client = new GoogleSheetsClient(auth, fetcher);
  await client.request('/v4/spreadsheets/x');
  expect(auth.removed).toEqual(['token-1']);
});
```

- [ ] **Step 2: Run focused tests and confirm failure**

Run: `npm test -- tests/unit/settings.test.ts tests/unit/google-auth.test.ts`

Expected: FAIL because the platform classes do not exist.

- [ ] **Step 3: Implement adapters around Chrome APIs**

```ts
// src/platform/settings.ts
import { z } from 'zod';
import type { ProjectConfig } from '../core/models';

const projectsKey = 'projects';
export class SettingsStore {
  constructor(private readonly area: Pick<typeof chrome.storage.local, 'get' | 'set'>) {}

  async getProjects(): Promise<ProjectConfig[]> {
    const value = await this.area.get(projectsKey);
    return z.array(z.custom<ProjectConfig>()).parse(value[projectsKey] ?? []);
  }

  async saveProject(project: ProjectConfig): Promise<void> {
    const projects = await this.getProjects();
    const next = [...projects.filter((item) => item.id !== project.id), project];
    await this.area.set({ [projectsKey]: next });
  }
}
```

```ts
// src/sheets/client.ts
export interface GoogleTokenProvider {
  getToken(interactive: boolean): Promise<string>;
  removeToken(token: string): Promise<void>;
}

export class GoogleSheetsClient {
  constructor(
    private readonly auth: GoogleTokenProvider,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    let token = await this.auth.getToken(false);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await this.fetcher(`https://sheets.googleapis.com${path}`, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${token}` },
      });
      if (response.status !== 401 || attempt === 1) return response;
      await this.auth.removeToken(token);
      token = await this.auth.getToken(true);
    }
    throw new Error('unreachable');
  }
}
```

```ts
// src/platform/chrome.ts
import type { GoogleTokenProvider } from '../sheets/client';

export class GoogleAuth implements GoogleTokenProvider {
  async getToken(interactive: boolean): Promise<string> {
    const result = await chrome.identity.getAuthToken({ interactive });
    if (!result.token) throw new Error('Google OAuth did not return a token');
    return result.token;
  }

  async removeToken(token: string): Promise<void> {
    await chrome.identity.removeCachedAuthToken({ token });
  }
}
```

```ts
// replace wxt.config.ts configuration with an environment-checked factory
import { defineConfig } from 'wxt';

const googleOAuthClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
if (!googleOAuthClientId) {
  throw new Error('GOOGLE_OAUTH_CLIENT_ID is required to build the extension');
}

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Backlink Comment Workflow',
    permissions: ['sidePanel', 'scripting', 'tabs', 'storage', 'identity', 'alarms'],
    host_permissions: [
      'https://app.ahrefs.com/*',
      'https://*.semrush.com/*',
      'https://sheets.googleapis.com/*',
    ],
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    oauth2: {
      client_id: googleOAuthClientId,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    },
  },
});
```

- [ ] **Step 4: Run tests and a build with a test OAuth ID**

Run: `GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com npm test -- tests/unit/settings.test.ts tests/unit/google-auth.test.ts && GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com npm run build`

Expected: focused tests PASS and the generated manifest contains the Sheets scope.

- [ ] **Step 5: Commit**

```bash
git add src/platform src/sheets/client.ts wxt.config.ts tests/unit/settings.test.ts tests/unit/google-auth.test.ts
git commit -m "feat: add local projects and google oauth"
```

---

### Task 4: Bootstrap the Three-Sheet Schema and Implement Queue Leases

**Files:**
- Create: `src/sheets/schema.ts`
- Create: `src/sheets/repositories.ts`
- Test: `tests/unit/sheets.test.ts`

**Interfaces:**
- Consumes: `GoogleSheetsClient`, core row types, `stableId`, and `assertTransition`.
- Produces: `ensureSchema(spreadsheetId)`, `QueueRepository.upsert(rows)`, `claimNext(instanceId, now)`, `transition(id, from, to, patch)`, `appendPublished(row)`, `upsertDiscovered(rows)`, and `claimNextDomain(instanceId, now)`.

- [ ] **Step 1: Write failing schema and lease tests**

```ts
it('creates exactly the three approved sheets and headers', async () => {
  const api = new FakeSheetsApi([]);
  await ensureSchema(api, 'sheet-1');
  expect(api.createdTitles).toEqual([
    'backlink_queue', 'published_log', 'discovered_domains',
  ]);
});

it('claims a pending row and confirms ownership by rereading it', async () => {
  const api = FakeSheetsApi.withQueue([pendingRow]);
  const repo = new QueueRepository(api, 'sheet-1');
  const claimed = await repo.claimNext('worker-a', new Date('2026-07-29T00:00:00Z'));
  expect(claimed?.status).toBe('claimed');
  expect(claimed?.claimedBy).toBe('worker-a');
  expect(api.readCount).toBeGreaterThanOrEqual(2);
});

it('does not return a row when another worker wins the lease', async () => {
  const api = FakeSheetsApi.withLeaseRace(pendingRow, 'worker-b');
  const repo = new QueueRepository(api, 'sheet-1');
  expect(await repo.claimNext('worker-a', new Date())).toBeNull();
});
```

- [ ] **Step 2: Run tests to establish the red state**

Run: `npm test -- tests/unit/sheets.test.ts`

Expected: FAIL because schema and repositories are missing.

- [ ] **Step 3: Implement schema constants and repository behavior**

```ts
// src/sheets/schema.ts
export const SHEET_HEADERS = {
  backlink_queue: [
    'id', 'project_id', 'url', 'source_domain', 'source_type', 'referrer_url',
    'page_type', 'status', 'skip_reason', 'claimed_by', 'lease_until',
    'created_at', 'updated_at',
  ],
  published_log: [
    'id', 'queue_id', 'project_id', 'url', 'mode', 'comment',
    'submitted_at', 'result', 'result_url',
  ],
  discovered_domains: [
    'id', 'project_id', 'domain', 'source_url', 'source_provider', 'status',
    'skip_reason', 'claimed_by', 'lease_until', 'discovered_at', 'updated_at',
  ],
} as const;

export async function ensureSchema(api: SheetsApi, spreadsheetId: string) {
  const metadata = await api.getSpreadsheet(spreadsheetId);
  const existing = new Set(metadata.sheets.map((sheet) => sheet.title));
  for (const [title, headers] of Object.entries(SHEET_HEADERS)) {
    if (!existing.has(title)) await api.addSheet(spreadsheetId, title);
    await api.writeValues(spreadsheetId, `${title}!A1`, [headers]);
  }
  await api.setDeveloperMetadata(spreadsheetId, 'schema_version', '1');
}
```

Implement row codecs next to the repository, not in UI code. `claimNext` must: read rows; select the first `pending` or expired `claimed/processing` row; write `claimed`, `claimed_by`, and a five-minute `lease_until`; reread the exact row; return it only when ownership still matches. `upsert` must collapse input duplicates by stable ID and update existing rows before appending new rows.

- [ ] **Step 4: Run repository tests**

Run: `npm test -- tests/unit/sheets.test.ts`

Expected: PASS for schema creation, idempotent upsert, lease success, lease race, transitions, published-log append, and discovered-domain upsert.

- [ ] **Step 5: Commit**

```bash
git add src/sheets tests/unit/sheets.test.ts
git commit -m "feat: add sheets schema and leased queues"
```

---

### Task 5: Capture and Parse Ahrefs/Semrush Backlink Responses

**Files:**
- Create: `src/capture/contracts.ts`
- Create: `src/capture/adapters/ahrefs.ts`
- Create: `src/capture/adapters/semrush.ts`
- Create: `src/capture/patch-network.ts`
- Create: `entrypoints/capture-main.content.ts`
- Create: `entrypoints/capture-bridge.content.ts`
- Create: `tests/fixtures/ahrefs-backlinks.json`
- Create: `tests/fixtures/semrush-backlinks.json`
- Test: `tests/unit/capture-adapters.test.ts`
- Test: `tests/integration/capture-bridge.test.ts`

**Interfaces:**
- Consumes: `normalizeUrl`, runtime messaging.
- Produces: `CaptureAdapter.matches(request)`, `CaptureAdapter.parse(json)`, `installNetworkCapture(options)`, and a validated `CAPTURE_BATCH` runtime message.

- [ ] **Step 1: Add sanitized fixtures and failing parser tests**

```ts
it('parses only valid Ahrefs backlink URLs', () => {
  const result = ahrefsAdapter.parse(ahrefsFixture);
  expect(result).toEqual([
    {
      url: 'https://blog.example.com/article/',
      sourceDomain: 'blog.example.com',
      sourceType: 'ahrefs',
    },
  ]);
});

it('rejects a Semrush payload that lacks the registered result shape', () => {
  expect(() => semrushAdapter.parse({ user: { email: 'private@example.com' } }))
    .toThrow('Unsupported Semrush response');
});
```

Fixtures must contain invented domains and no account identifiers, cookies, request headers, or tokens.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `npm test -- tests/unit/capture-adapters.test.ts tests/integration/capture-bridge.test.ts`

Expected: FAIL because capture modules do not exist.

- [ ] **Step 3: Implement strict adapter and network contracts**

```ts
// src/capture/contracts.ts
import { z } from 'zod';

export const capturedBacklinkSchema = z.object({
  url: z.string().url(),
  sourceDomain: z.string().min(1),
  sourceType: z.enum(['ahrefs', 'semrush']),
});
export type CapturedBacklink = z.infer<typeof capturedBacklinkSchema>;

export interface CapturedRequest {
  url: string;
  method: string;
  json: unknown;
}

export interface CaptureAdapter {
  matches(request: Pick<CapturedRequest, 'url' | 'method'>): boolean;
  parse(json: unknown): z.infer<typeof capturedBacklinkSchema>[];
}
```

```ts
// src/capture/patch-network.ts
export function installNetworkCapture(
  emit: (request: CapturedRequest) => void,
  maxBytes = 5_000_000,
): () => void {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const response = await nativeFetch(...args);
    const url = typeof args[0] === 'string' ? args[0] : args[0].url;
    const method = args[1]?.method ?? 'GET';
    const clone = response.clone();
    if (clone.ok) {
      void clone.text().then((text) => {
        if (new TextEncoder().encode(text).byteLength > maxBytes) return;
        emit({ url, method, json: JSON.parse(text) });
      }).catch(() => undefined);
    }
    return response;
  };
  return () => { window.fetch = nativeFetch; };
}
```

Extend `installNetworkCapture` with an XHR wrapper that records `open(method, url)`, reads only JSON/JSON-text responses on `load`, and restores the original prototype methods on teardown. MAIN-world code emits only matching adapter results. The isolated bridge validates the message schema, checks the current origin is Ahrefs/Semrush, caps batches at 5,000 rows, and sends `CAPTURE_BATCH` to the Service Worker.

- [ ] **Step 4: Run parser, patch, and bridge tests**

Run: `npm test -- tests/unit/capture-adapters.test.ts tests/integration/capture-bridge.test.ts`

Expected: PASS, including fetch transparency, XHR transparency, malformed payload rejection, origin rejection, and batch-size rejection.

- [ ] **Step 5: Commit**

```bash
git add src/capture entrypoints/capture-main.content.ts entrypoints/capture-bridge.content.ts tests/fixtures tests/unit/capture-adapters.test.ts tests/integration/capture-bridge.test.ts
git commit -m "feat: capture backlink provider responses"
```

---

### Task 6: Implement Provider Pagination and Recursive Domain Collection

**Files:**
- Create: `src/discovery/provider-tab.ts`
- Create: `src/discovery/collector.ts`
- Create: `src/core/messages.ts`
- Modify: `entrypoints/background.ts`
- Test: `tests/unit/discovery.test.ts`

**Interfaces:**
- Consumes: `CaptureAdapter`, `QueueRepository`, `ProjectConfig`, `DiscoveredDomainRow`.
- Produces: `ProviderTab.openDomain(domain, provider)`, `Collector.acceptBatch(batch)`, `Collector.collectCurrentList(options)`, and `Collector.processNextDiscoveredDomain()`.

- [ ] **Step 1: Write failing collection-budget tests**

```ts
it('stops pagination after the configured row budget', async () => {
  const collector = createCollector({ maxRows: 200, maxPages: 10 });
  await collector.acceptBatch(makeBatch(120));
  await collector.acceptBatch(makeBatch(120, 120));
  expect(collector.stats.acceptedRows).toBe(200);
  expect(collector.shouldContinue()).toBe(false);
});

it('marks a recursive domain processed only after a capture batch', async () => {
  const collector = createCollectorWithDomain('example.com');
  await collector.processNextDiscoveredDomain();
  expect(collector.domainStatus()).toBe('claimed');
  await collector.acceptBatch(makeBatch(2));
  expect(collector.domainStatus()).toBe('processed');
});
```

- [ ] **Step 2: Run the tests and verify failure**

Run: `npm test -- tests/unit/discovery.test.ts`

Expected: FAIL because discovery modules are absent.

- [ ] **Step 3: Implement the collector state machine**

```ts
export interface CollectionBudget {
  maxRows: number;
  maxPages: number;
}

export class Collector {
  private rows = 0;
  private pages = 0;

  async acceptBatch(batch: CapturedBacklink[]): Promise<void> {
    const remaining = Math.max(0, this.budget.maxRows - this.rows);
    const accepted = batch.slice(0, remaining);
    await this.queue.upsert(await toQueueRows(accepted, this.context));
    this.rows += accepted.length;
    this.pages += 1;
  }

  shouldContinue(): boolean {
    return this.rows < this.budget.maxRows && this.pages < this.budget.maxPages;
  }
}
```

`ProviderTab` must reuse one dedicated Ahrefs/Semrush work tab, navigate through adapter-provided visible UI contracts, and never synthesize authenticated API requests. After each captured page, it clicks a uniquely identified existing next-page control only when the latest DOM contract says it is enabled. Stop on no new IDs, disabled next control, budget reached, logout page, or user pause.

- [ ] **Step 4: Run discovery tests**

Run: `npm test -- tests/unit/discovery.test.ts`

Expected: PASS for budgets, duplicate-page stop, pause, login-loss skip, recursive lease, and processed-after-capture semantics.

- [ ] **Step 5: Commit**

```bash
git add src/discovery src/core/messages.ts entrypoints/background.ts tests/unit/discovery.test.ts
git commit -m "feat: add paginated recursive backlink discovery"
```

---

### Task 7: Analyze Candidate Pages and Map Comment Forms

**Files:**
- Create: `src/candidate/contracts.ts`
- Create: `src/candidate/analyze.ts`
- Create: `src/candidate/forms/wordpress.ts`
- Create: `src/candidate/forms/generic.ts`
- Create: `entrypoints/candidate.content.ts`
- Create: `tests/fixtures/wordpress-comment.html`
- Test: `tests/unit/candidate.test.ts`

**Interfaces:**
- Consumes: DOM and `SkipReason`.
- Produces: `analyzeCandidate(document)`, `CommentFormAdapter.match(document)`, `mapFields(form)`, and runtime handlers `ANALYZE_CANDIDATE`, `FILL_COMMENT`, `SUBMIT_COMMENT`.

- [ ] **Step 1: Write failing analysis tests**

```ts
it.each([
  ['login form', loginHtml, 'login_required'],
  ['captcha', captchaHtml, 'captcha'],
  ['closed comments', closedHtml, 'comments_closed'],
  ['missing website field', noWebsiteHtml, 'no_website_field'],
])('skips %s without AI or submit work', (_name, html, reason) => {
  const document = parseHtml(html);
  expect(analyzeCandidate(document)).toMatchObject({ publishable: false, skipReason: reason });
});

it('maps standard WordPress author, email, url, comment, and submit fields', () => {
  expect(wordpressAdapter.mapFields(parseHtml(wordpressFixture))).toMatchObject({
    confidence: 1,
    adapter: 'wordpress',
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm test -- tests/unit/candidate.test.ts`

Expected: FAIL because the analyzer and adapters are missing.

- [ ] **Step 3: Implement ordered detection and safe field mapping**

```ts
// src/candidate/contracts.ts
export interface CandidateAnalysis {
  publishable: boolean;
  skipReason: SkipReason | '';
  title: string;
  text: string;
  language: string;
  existingComments: string[];
  discoveredDomains: string[];
  form: CommentFormMap | null;
}

export interface CommentFormMap {
  adapter: 'wordpress' | 'generic';
  confidence: number;
  selectors: {
    author: string;
    email: string;
    website: string;
    comment: string;
    submit: string;
  };
}
```

`analyzeCandidate` must execute detectors in this exact order: page error, login requirement, CAPTCHA, consent gate, comments closed, no form, no website field, unsupported form. It then extracts a bounded article summary, `lang`, at most 20 existing comments, and at most 100 HTTP(S) author-site domains. Generic mapping must require unique, visible inputs and must never infer a website field from arbitrary text inputs.

- [ ] **Step 4: Run candidate tests**

Run: `npm test -- tests/unit/candidate.test.ts`

Expected: PASS for every skip reason, WordPress mapping, generic confidence threshold, bounded extraction, and domain filtering.

- [ ] **Step 5: Commit**

```bash
git add src/candidate entrypoints/candidate.content.ts tests/fixtures/wordpress-comment.html tests/unit/candidate.test.ts
git commit -m "feat: analyze comment pages and map forms"
```

---

### Task 8: Add Gemini/OpenAI-Compatible Generation and Quality Gates

**Files:**
- Create: `src/ai/client.ts`
- Create: `src/ai/prompt.ts`
- Create: `src/ai/quality.ts`
- Test: `tests/unit/ai.test.ts`

**Interfaces:**
- Consumes: `ProjectConfig`, `CandidateAnalysis`, prior published comments.
- Produces: `AiClient.generate(request)`, `buildCommentPrompt(input)`, and `validateComment(comment, context)`.

- [ ] **Step 1: Write failing provider and quality tests**

```ts
it('uses the configured Gemini model and returns plain comment text', async () => {
  const client = new AiClient(fakeFetch);
  expect(await client.generate(geminiRequest)).toBe('A relevant comment.');
  expect(fakeFetch).toHaveBeenCalledWith(
    expect.stringContaining('/models/gemini-test:generateContent'),
    expect.any(Object),
  );
});

it.each([
  ['', 'empty'],
  ['Great post! Thanks for sharing!', 'generic_praise'],
  ['keyword keyword keyword keyword', 'keyword_stuffing'],
])('rejects low-quality text', (comment, code) => {
  expect(validateComment(comment, context)).toMatchObject({ ok: false, code });
});
```

- [ ] **Step 2: Run the AI tests and confirm failure**

Run: `npm test -- tests/unit/ai.test.ts`

Expected: FAIL because AI modules are missing.

- [ ] **Step 3: Implement both HTTP providers and deterministic quality checks**

```ts
export class AiClient {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async generate(request: GenerateRequest): Promise<string> {
    const response = request.provider === 'gemini'
      ? await this.callGemini(request)
      : await this.callOpenAiCompatible(request);
    if (!response.ok) throw new Error(`AI request failed: ${response.status}`);
    return extractProviderText(request.provider, await response.json()).trim();
  }
}
```

The prompt must include project description, target language, style, article title, bounded summary, and up to five existing comments. It must explicitly request one comment, no Markdown, no fabricated personal experience, no sales claim, and no raw backlink URL in the comment body. `validateComment` must enforce configurable length, language presence, banned phrases, repeated-keyword ratio, generic-praise patterns, URL absence, and similarity against existing and previously published comments.

- [ ] **Step 4: Run AI tests**

Run: `npm test -- tests/unit/ai.test.ts`

Expected: PASS for Gemini, OpenAI-compatible JSON, non-2xx responses, malformed output, and every quality rejection code.

- [ ] **Step 5: Commit**

```bash
git add src/ai tests/unit/ai.test.ts
git commit -m "feat: generate and validate relevant comments"
```

---

### Task 9: Enforce Manual/Automatic Publishing, Rate Limits, and Verification

**Files:**
- Create: `src/publish/rate-limit.ts`
- Create: `src/publish/verify.ts`
- Create: `src/publish/publisher.ts`
- Modify: `entrypoints/candidate.content.ts`
- Test: `tests/unit/publisher.test.ts`

**Interfaces:**
- Consumes: `ProjectConfig`, `CandidateAnalysis`, `CommentFormMap`, generated comment.
- Produces: `RateLimiter.reserve(domain, now)`, `Publisher.fill(input)`, `Publisher.publish(input)`, and `verifySubmission(before, after)`.

- [ ] **Step 1: Write failing safety tests**

```ts
it('manual mode fills but never invokes submit', async () => {
  const publisher = createPublisher({ mode: 'manual' });
  await publisher.publish(validInput);
  expect(page.fill).toHaveBeenCalled();
  expect(page.submit).not.toHaveBeenCalled();
});

it('automatic mode refuses a domain outside the project allowlist', async () => {
  const publisher = createPublisher({ mode: 'automatic', allowlist: ['safe.example'] });
  await expect(publisher.publish(inputFor('other.example'))).rejects.toThrow('not allowlisted');
  expect(page.submit).not.toHaveBeenCalled();
});

it('does not retry an uncertain submission', async () => {
  page.submit.mockResolvedValue(undefined);
  page.verify.mockResolvedValue({ result: 'unknown' });
  await publisher.publish(validAutomaticInput);
  expect(page.submit).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Run tests to establish failure**

Run: `npm test -- tests/unit/publisher.test.ts`

Expected: FAIL because publisher modules do not exist.

- [ ] **Step 3: Implement the guarded publisher**

```ts
export class Publisher {
  async publish(input: PublishInput): Promise<PublishOutcome> {
    await this.page.fill(input.form, input.identity, input.comment);
    if (input.project.publishMode === 'manual') {
      return { result: 'filled' };
    }
    const domain = normalizeDomain(input.url);
    if (!input.project.allowlistedDomains.includes(domain)) {
      throw new Error(`Automatic publish domain is not allowlisted: ${domain}`);
    }
    if (input.form.confidence < 0.95) {
      throw new Error('Automatic publish form confidence is below 0.95');
    }
    await this.rateLimiter.reserve(domain, new Date());
    const before = await this.page.snapshotSubmissionSignals();
    await this.page.submit(input.form);
    const after = await this.page.snapshotSubmissionSignals();
    return verifySubmission(before, after);
  }
}
```

`verifySubmission` must return only `published`, `pending_moderation`, or `unknown` based on a new success notice, URL change with no error, or appearance of a normalized submitted comment. Add a tab-scoped submission mutex and persist last global/domain timestamps before clicking submit.

- [ ] **Step 4: Run publishing tests**

Run: `npm test -- tests/unit/publisher.test.ts`

Expected: PASS for manual no-submit, allowlist refusal, confidence refusal, global/domain delays, mutex, each verification signal, and unknown no-retry.

- [ ] **Step 5: Commit**

```bash
git add src/publish entrypoints/candidate.content.ts tests/unit/publisher.test.ts
git commit -m "feat: add guarded comment publishing"
```

---

### Task 10: Orchestrate the Recoverable End-to-End Workflow

**Files:**
- Create: `src/workflow/runner.ts`
- Create: `src/platform/diagnostics.ts`
- Modify: `entrypoints/background.ts`
- Test: `tests/integration/workflow.test.ts`

**Interfaces:**
- Consumes: repositories, collector, candidate content messages, AI client, publisher, settings.
- Produces: `WorkflowRunner.start(projectId)`, `pause()`, `resume()`, `runOne()`, `runBatch(maxTasks)`, and alarm-driven recovery.

- [ ] **Step 1: Write failing workflow scenarios**

```ts
it('skips an obstacle and immediately claims the next task', async () => {
  candidate.analyze
    .mockResolvedValueOnce({ publishable: false, skipReason: 'captcha' })
    .mockResolvedValueOnce(validAnalysis);
  await runner.runBatch(2);
  expect(queue.transition).toHaveBeenCalledWith(
    first.id, 'processing', 'skipped', expect.objectContaining({ skipReason: 'captcha' }),
  );
  expect(queue.claimNext).toHaveBeenCalledTimes(2);
});

it('recovers an expired processing lease after a worker restart', async () => {
  queue.claimNext.mockResolvedValue(expiredProcessingRow);
  await recoveredRunner.runOne();
  expect(candidate.analyze).toHaveBeenCalledWith(expiredProcessingRow.url);
});
```

- [ ] **Step 2: Run integration tests and confirm failure**

Run: `npm test -- tests/integration/workflow.test.ts`

Expected: FAIL because the runner is missing.

- [ ] **Step 3: Implement one-step orchestration**

```ts
export class WorkflowRunner {
  async runOne(): Promise<'idle' | 'skipped' | 'processed'> {
    if (await this.state.isPaused()) return 'idle';
    const task = await this.queue.claimNext(this.instanceId, new Date());
    if (!task) return 'idle';
    await this.queue.transition(task.id, 'claimed', 'processing', {});
    const analysis = await this.candidate.analyze(task.url);
    if (!analysis.publishable) {
      await this.queue.transition(task.id, 'processing', 'skipped', {
        skipReason: analysis.skipReason,
      });
      return 'skipped';
    }
    const comment = await this.comments.generate(task, analysis);
    const outcome = await this.publisher.publish({ task, analysis, comment });
    await this.persistOutcome(task, analysis, comment, outcome);
    return 'processed';
  }

  async runBatch(maxTasks = 10): Promise<void> {
    for (let index = 0; index < maxTasks; index += 1) {
      if (await this.runOne() === 'idle') break;
    }
  }
}
```

The background entrypoint must register message handlers once, create a stable installation instance ID, schedule a one-minute recovery alarm, restore buffered Sheet writes before claiming work, and call `runBatch(10)` once per wake. Diagnostics must redact Authorization headers, API keys, email addresses, and comment identity fields and keep at most 500 events.

- [ ] **Step 4: Run the workflow suite**

Run: `npm test -- tests/integration/workflow.test.ts`

Expected: PASS for publish success, manual filled state, every skip reason, AI failure, Sheet buffering, lease recovery, pause, and diagnostic redaction.

- [ ] **Step 5: Commit**

```bash
git add src/workflow src/platform/diagnostics.ts entrypoints/background.ts tests/integration/workflow.test.ts
git commit -m "feat: orchestrate recoverable backlink workflow"
```

---

### Task 11: Build the Four-Page Side Panel

**Files:**
- Modify: `src/ui/App.tsx`
- Create: `src/ui/pages/RunPage.tsx`
- Create: `src/ui/pages/AuditPage.tsx`
- Create: `src/ui/pages/ProjectsPage.tsx`
- Create: `src/ui/pages/SettingsPage.tsx`
- Create: `src/ui/components/ProjectForm.tsx`
- Create: `src/ui/components/StatusCard.tsx`
- Create: `src/ui/styles.css`
- Test: `tests/unit/ui.test.tsx`

**Interfaces:**
- Consumes: background runtime messages and `SettingsStore`.
- Produces: accessible run controls, review actions, project CRUD, Google/AI setup, permission prompts, and diagnostic export.

- [ ] **Step 1: Write failing user-flow tests**

```tsx
it('shows queue metrics and pauses a running workflow', async () => {
  render(<App api={fakeUiApi({ pending: 1284, skipped: 367, published: 92 })} />);
  expect(await screen.findByText('1,284')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: '暂停' }));
  expect(api.pause).toHaveBeenCalledOnce();
});

it('edits a generated comment and fills the active page without submitting', async () => {
  render(<App api={fakeUiApiWithAuditItem()} />);
  await userEvent.click(screen.getByRole('button', { name: '审核' }));
  await userEvent.clear(screen.getByRole('textbox', { name: '评论内容' }));
  await userEvent.type(screen.getByRole('textbox', { name: '评论内容' }), 'Edited comment');
  await userEvent.click(screen.getByRole('button', { name: '填入页面' }));
  expect(api.fill).toHaveBeenCalledWith(expect.objectContaining({ comment: 'Edited comment' }));
  expect(api.submit).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run UI tests and confirm failure**

Run: `npm test -- tests/unit/ui.test.tsx`

Expected: FAIL because the four pages are not implemented.

- [ ] **Step 3: Implement the approved Side Panel structure**

```tsx
const tabs = [
  { id: 'run', label: '运行', component: RunPage },
  { id: 'audit', label: '审核', component: AuditPage },
  { id: 'projects', label: '项目', component: ProjectsPage },
  { id: 'settings', label: '设置', component: SettingsPage },
] as const;

export function App({ api = createUiApi() }: AppProps) {
  const [active, setActive] = useState<(typeof tabs)[number]['id']>('run');
  const Current = tabs.find((tab) => tab.id === active)!.component;
  return (
    <main className="panel">
      <Current api={api} />
      <nav aria-label="主导航">
        {tabs.map((tab) => (
          <button aria-current={active === tab.id ? 'page' : undefined}
            key={tab.id} onClick={() => setActive(tab.id)}>
            {tab.label}
          </button>
        ))}
      </nav>
    </main>
  );
}
```

Implement the approved fields and actions exactly: Run shows project, counts, current task, pause/resume, and open page; Audit supports edit, regenerate, skip, open, and fill; Projects validates identity, provider, mode, allowlist, and delays; Settings handles Google sign-in, Spreadsheet ID/schema check, AI provider/Base URL/key test, collection budgets, optional host permission, and redacted log export.

- [ ] **Step 4: Run accessibility-focused UI tests and build**

Run: `npm test -- tests/unit/ui.test.tsx && GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com npm run build`

Expected: PASS; every form control has a label, keyboard navigation works, destructive reset actions require confirmation, and the build succeeds.

- [ ] **Step 5: Commit**

```bash
git add src/ui tests/unit/ui.test.tsx
git commit -m "feat: build backlink workflow side panel"
```

---

### Task 12: Add Extension E2E Coverage, Packaging Checks, and Operator Documentation

**Files:**
- Create: `playwright.config.ts`
- Create: `tests/e2e/extension.spec.ts`
- Create: `tests/e2e/fixtures/provider.html`
- Create: `tests/e2e/fixtures/wordpress.html`
- Create: `README.md`
- Modify: `package.json`

**Interfaces:**
- Consumes: the complete extension.
- Produces: release verification commands and operator setup instructions.

- [x] **Step 1: Write the failing E2E scenario**

```ts
test('captures, fills manually, and records without auto-submitting', async () => {
  const { sidePanel, provider, commentPage, fakeSheets } = await launchExtensionFixture();
  await provider.goto('/provider.html?domain=example.com');
  await expect.poll(() => fakeSheets.queueRows()).toHaveLength(1);
  await sidePanel.getByRole('button', { name: '开始' }).click();
  await expect(commentPage.getByLabel('Website')).toHaveValue('https://project.example/');
  await expect(commentPage.getByLabel('Comment')).not.toHaveValue('');
  await expect(commentPage.locator('form')).toHaveAttribute('data-submitted', 'false');
});
```

- [x] **Step 2: Build and run E2E to verify the red state**

Run: `GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com npm run build && npm run test:e2e`

Expected: FAIL because fixture servers and extension launcher are not implemented.

- [x] **Step 3: Implement fixtures, launch helper, and documentation**

The provider fixture must issue both `fetch` and XHR JSON requests and expose a visible next-page button. Comment fixtures must cover WordPress success, moderation pending, login, CAPTCHA, consent, no website field, closed comments, and unknown form. Fake Sheets and AI servers must run only on localhost and contain no live credentials.

Document these exact operator steps in `README.md`:

1. Create a Google Cloud OAuth client whose application type is Chrome Extension.
2. Build with `GOOGLE_OAUTH_CLIENT_ID`.
3. Load `.output/chrome-mv3` unpacked in Chrome or Edge.
4. Sign in to Google, select a Spreadsheet, and allow the extension to create/validate the three sheets.
5. Add a Gemini or OpenAI-compatible endpoint and test it.
6. Create a project and select Ahrefs or Semrush.
7. Open a logged-in backlink-list page and start capture.
8. Use manual mode first; enable automatic mode only after granting optional host access and adding explicit domains to the allowlist.
9. Treat skipped rows as expected filtering results.
10. Export redacted diagnostics when an adapter stops matching.

- [x] **Step 4: Run the full release gate**

Run: `GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com npm run check && npm run test:e2e && GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com npm run build:edge`

Expected: unit/integration/E2E tests PASS; Chrome and Edge MV3 builds succeed; fixtures confirm no submit in manual mode, allowlist enforcement in automatic mode, direct skips, recovery, and recursive domain capture.

- [x] **Step 5: Inspect packaged permissions and commit**

Run: `node -e "const m=require('./.output/chrome-mv3/manifest.json'); console.log(m.manifest_version,m.permissions,m.host_permissions,m.optional_host_permissions)"`

Expected: Manifest version `3`; only the permissions and hosts listed in Global Constraints appear.

```bash
git add playwright.config.ts tests/e2e README.md package.json package-lock.json
git commit -m "test: verify and document extension workflows"
```

---

## Final Verification

- [x] Run `git status --short` and confirm only intentionally untracked local environment files remain.
- [x] Run `GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com npm run check`.
- [x] Run `npm run test:e2e`.
- [x] Run `GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com npm run build:edge`.
- [ ] Load the Chrome build unpacked and perform a read-only smoke test on logged-in Ahrefs and Semrush pages.
- [ ] Confirm the extension captures only registered backlink payloads and diagnostic export contains no tokens, emails, or account identifiers.
- [x] Confirm no real third-party comment is submitted during verification.
