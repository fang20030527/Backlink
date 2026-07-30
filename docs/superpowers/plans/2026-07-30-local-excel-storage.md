# Local Excel Storage Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a selectable local storage mode that runs without Google APIs, persists workflow data in IndexedDB, and exports a three-sheet Chinese `.xlsx` workbook.

**Architecture:** Extract business-level workflow store interfaces from the Google Sheets repositories, implement those interfaces with transactional IndexedDB repositories, and route each operation through a settings-aware store provider. Keep `.xlsx` generation as a read-only export of the local database, while the existing Google Sheets implementation remains available as an independent mode.

**Tech Stack:** TypeScript 5.8, React 19, WXT 0.20, Chrome Manifest V3, IndexedDB, ExcelJS 4.4, fake-indexeddb 6, Vitest 3, Testing Library, Playwright.

## Global Constraints

- `storageMode` is exactly `'google' | 'local'`.
- New installations default to `local`.
- Existing settings without `storageMode` migrate to `google` when `spreadsheetId` is non-empty or `googleConnected` is true; otherwise they migrate to `local`.
- Local mode must not invoke Google OAuth, Spreadsheet schema validation, or `sheets.googleapis.com`.
- Google and local datasets remain independent; switching does not copy, merge, or delete records.
- Changing storage mode sets `running` to `false`; the user must restart the workflow.
- Runtime local persistence uses IndexedDB, not the exported `.xlsx` file.
- The exported workbook contains exactly `外链任务`, `发布记录`, and `发现域名`, with the Chinese headers specified in the design.
- Empty local data still exports all three worksheets and their header rows.
- The filename is exactly `博客评论外链数据-YYYY-MM-DD-HHmm.xlsx` using local time.
- Version one does not import Excel, synchronize modes, migrate data between modes, continuously overwrite a selected file, or expose a clear-local-data action.
- Local claim and transition operations are atomic IndexedDB read/write transactions.
- Errors and diagnostics must not contain Google tokens, AI API keys, full authorization responses, or user email addresses.
- Follow TDD for every task and stage only the files named by that task; the worktree already contains unrelated user changes.

---

## File Structure

### New files

- `src/storage/contracts.ts` — business-level queue, log, domain, and store-provider interfaces.
- `src/local/database.ts` — IndexedDB name/version, opening, transaction helpers, verification, and consistent snapshot/summary reads.
- `src/local/repositories.ts` — local implementations of the three workflow repositories.
- `src/platform/workflow-store-provider.ts` — chooses Google or local repositories from one settings snapshot.
- `src/local/excel-export.ts` — Chinese worksheet definitions, workbook generation, filename formatting, and browser download.
- `tests/unit/local-repositories.test.ts` — transactional local persistence tests.
- `tests/unit/workflow-store-provider.test.ts` — mode routing and Google-isolation tests.
- `tests/unit/excel-export.test.ts` — generated workbook structure/content tests.

### Modified files

- `package.json`, `package-lock.json` — add `exceljs` and `fake-indexeddb`.
- `src/platform/settings.ts` — add `StorageMode`, migration, validation, and stop-on-mode-change behavior.
- `src/sheets/repositories.ts` — implement the extracted business interfaces without changing Sheets behavior.
- `src/platform/workflow-service.ts` — consume `WorkflowStoreProvider`, including logs, instead of constructing Google repositories.
- `src/platform/ui-controller.ts` — mode-aware snapshot, start validation, skip transition, and Google schema checks.
- `entrypoints/background.ts` — construct one `LocalDatabase` and one store provider and inject them.
- `src/ui/api.ts` — expose storage mode/local summary and run local Excel download in the side panel.
- `src/ui/pages/SettingsPage.tsx` — mode selector, conditional Google controls, local summary, backup warning, and export feedback.
- `src/ui/App.tsx` — label connection warnings by the active mode.
- `src/ui/styles.css` — local storage card and warning styles using existing visual tokens.
- `tests/unit/settings.test.ts` — default/migration/mode-switch tests.
- `tests/unit/sheets.test.ts` — compile-time/behavior regression for extracted interfaces.
- `tests/integration/workflow.test.ts` — provider-backed local workflow test.
- `tests/unit/ui-controller.test.ts` — local start, snapshot, skip, and no-Google tests.
- `tests/unit/ui-api.test.ts` — local export invocation test.
- `tests/unit/ui.test.tsx` — conditional settings UI and export feedback tests.
- `tests/e2e/extension.spec.ts` — local mode smoke test and network assertion.
- `README.md` — document both storage modes, local persistence limitations, and export.

---

### Task 1: Persist and migrate the storage mode

**Files:**
- Modify: `src/platform/settings.ts:5-58`
- Test: `tests/unit/settings.test.ts`

**Interfaces:**
- Produces: `export type StorageMode = 'google' | 'local'`
- Produces: `AppSettings.storageMode: StorageMode`
- Produces: `SettingsStore.saveAppSettings(patch)` that forces `running: false` only when the stored mode actually changes.
- Consumes: existing `StorageAreaLike`, `DEFAULT_APP_SETTINGS`, and Zod settings parsing.

- [ ] **Step 1: Write failing default and migration tests**

Add these complete cases inside the existing `describe('project settings', ...)` block:

```ts
it('defaults a new installation to local storage', async () => {
  const store = new SettingsStore(new MemoryStorageArea());

  await expect(store.getAppSettings()).resolves.toMatchObject({
    storageMode: 'local',
    running: false,
  });
});

it.each([
  [{ spreadsheetId: 'sheet-1', googleConnected: false }, 'google'],
  [{ spreadsheetId: '', googleConnected: true }, 'google'],
  [{ spreadsheetId: '', googleConnected: false }, 'local'],
] as const)(
  'migrates legacy settings %j to %s mode',
  async (legacy, expectedMode) => {
    const area = new MemoryStorageArea();
    area.values.appSettings = {
      ...DEFAULT_APP_SETTINGS,
      ...legacy,
    };
    delete (area.values.appSettings as Partial<typeof DEFAULT_APP_SETTINGS>)
      .storageMode;
    const store = new SettingsStore(area);

    expect((await store.getAppSettings()).storageMode).toBe(expectedMode);
  },
);
```

- [ ] **Step 2: Run the tests and verify the missing field failure**

Run:

```bash
npx vitest run tests/unit/settings.test.ts
```

Expected: FAIL because `storageMode` does not exist and legacy parsing always inherits one fixed default.

- [ ] **Step 3: Add the setting type and explicit legacy migration**

Add the type and field:

```ts
export type StorageMode = 'google' | 'local';

export interface AppSettings {
  storageMode: StorageMode;
  spreadsheetId: string;
  activeProjectId: string;
  running: boolean;
  aiProvider: ProjectConfig['aiProvider'];
  aiModel: string;
  aiBaseUrl: string;
  aiApiKey: string;
  maxRows: number;
  maxPages: number;
  googleConnected: boolean;
}
```

Set `storageMode: 'local'` in `DEFAULT_APP_SETTINGS` and add
`storageMode: z.enum(['google', 'local'])` to `appSettingsSchema`.

Replace `getAppSettings()` with an explicit raw-record migration:

```ts
async getAppSettings(): Promise<AppSettings> {
  const result = await this.area.get(APP_SETTINGS_KEY);
  const stored = result[APP_SETTINGS_KEY];
  const record = stored && typeof stored === 'object'
    ? stored as Record<string, unknown>
    : {};
  const storageMode = record.storageMode === 'google'
    || record.storageMode === 'local'
    ? record.storageMode
    : (
        record.googleConnected === true
        || (typeof record.spreadsheetId === 'string'
          && record.spreadsheetId.trim().length > 0)
      )
      ? 'google'
      : 'local';
  return appSettingsSchema.parse({
    ...DEFAULT_APP_SETTINGS,
    ...record,
    storageMode,
  });
}
```

- [ ] **Step 4: Write the failing stop-on-switch test**

```ts
it('stops a running workflow when the storage mode changes', async () => {
  const area = new MemoryStorageArea();
  const store = new SettingsStore(area);
  await store.saveAppSettings({ running: true, storageMode: 'local' });

  const switched = await store.saveAppSettings({ storageMode: 'google' });

  expect(switched.storageMode).toBe('google');
  expect(switched.running).toBe(false);
});
```

- [ ] **Step 5: Implement stop-on-switch without stopping ordinary saves**

In `saveAppSettings`, calculate whether the explicit patch changes the mode:

```ts
const changesStorageMode = patch.storageMode !== undefined
  && patch.storageMode !== current.storageMode;
const next = appSettingsSchema.parse({
  ...current,
  ...patch,
  running: changesStorageMode ? false : (patch.running ?? current.running),
  aiApiKey: patch.aiApiKey?.trim() ? patch.aiApiKey : current.aiApiKey,
});
```

- [ ] **Step 6: Run settings tests and commit**

Run:

```bash
npx vitest run tests/unit/settings.test.ts
npx tsc --noEmit
```

Expected: both commands PASS.

Commit:

```bash
git add src/platform/settings.ts tests/unit/settings.test.ts
git commit -m "feat: add selectable storage mode setting"
```

---

### Task 2: Extract business store contracts from Google Sheets

**Files:**
- Create: `src/storage/contracts.ts`
- Modify: `src/sheets/repositories.ts:1-270`
- Modify: `src/workflow/runner.ts:1-25`
- Modify: `src/discovery/collector.ts:1-30`
- Modify: `tests/unit/sheets.test.ts`

**Interfaces:**
- Produces: `QueueStore`, `PublishedLogStore`, `DiscoveredDomainStore`, `WorkflowStores`, `ResolvedWorkflowStores`, and `WorkflowStoreProvider`.
- Consumes: `BacklinkQueueRow`, `DiscoveredDomainRow`, `PublishedLogRow`, `QueueStatus`, and `AppSettings`.
- Later tasks consume the exact interfaces defined here.

- [ ] **Step 1: Add a compile-time regression test for the Google repositories**

Import `WorkflowStores` in `tests/unit/sheets.test.ts` and add:

```ts
it('satisfies the backend-neutral workflow store contracts', () => {
  const api = new MemorySheetsApi([
    'backlink_queue',
    'published_log',
    'discovered_domains',
  ]);
  const stores: WorkflowStores = {
    queue: new QueueRepository(api, 'sheet-1'),
    logs: new PublishedLogRepository(api, 'sheet-1'),
    domains: new DiscoveredDomainRepository(api, 'sheet-1'),
  };

  expect(stores.queue).toBeInstanceOf(QueueRepository);
  expect(stores.logs).toBeInstanceOf(PublishedLogRepository);
  expect(stores.domains).toBeInstanceOf(DiscoveredDomainRepository);
});
```

- [ ] **Step 2: Run type checking and verify the missing module failure**

Run:

```bash
npx tsc --noEmit
```

Expected: FAIL because `src/storage/contracts.ts` does not exist.

- [ ] **Step 3: Create the complete business contract file**

Create `src/storage/contracts.ts`:

```ts
import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
  QueueStatus,
} from '../core/models';
import type { AppSettings } from '../platform/settings';

export interface QueueStore {
  upsert(rows: BacklinkQueueRow[]): Promise<void>;
  list(): Promise<BacklinkQueueRow[]>;
  claimNext(
    instanceId: string,
    now: Date,
  ): Promise<BacklinkQueueRow | null>;
  transition(
    id: string,
    from: QueueStatus,
    to: QueueStatus,
    patch: Partial<Pick<
      BacklinkQueueRow,
      'skipReason' | 'claimedBy' | 'leaseUntil'
    >>,
    now?: Date,
  ): Promise<BacklinkQueueRow>;
}

export interface PublishedLogStore {
  append(row: PublishedLogRow): Promise<void>;
}

export interface DiscoveredDomainStore {
  upsert(rows: DiscoveredDomainRow[]): Promise<void>;
  claimNext(
    instanceId: string,
    now: Date,
  ): Promise<DiscoveredDomainRow | null>;
  complete(
    id: string,
    status: 'processed' | 'skipped',
    skipReason?: string,
    now?: Date,
  ): Promise<DiscoveredDomainRow>;
}

export interface WorkflowStores {
  queue: QueueStore;
  logs: PublishedLogStore;
  domains: DiscoveredDomainStore;
}

export interface ResolvedWorkflowStores {
  key: string;
  stores: WorkflowStores;
}

export interface WorkflowStoreProvider {
  forSettings(settings: AppSettings): Promise<ResolvedWorkflowStores>;
}
```

- [ ] **Step 4: Make workflow consumers use the shared contracts**

In `src/workflow/runner.ts`, delete the private `WorkflowQueue` interface,
import `QueueStore`, and declare the dependency as:

```ts
queue: Pick<QueueStore, 'claimNext' | 'transition'>;
```

In `src/discovery/collector.ts`, replace the private `QueueSink` and
`DiscoveredDomainQueue` declarations with:

```ts
queue: Pick<QueueStore, 'upsert'>;
domains: Pick<
  DiscoveredDomainStore,
  'claimNext' | 'complete'
> | null;
```

This keeps each consumer dependent on only the methods it uses while ensuring
method names and parameter types cannot drift from the backend contracts.

- [ ] **Step 5: Declare the Google classes against the new interfaces**

In `src/sheets/repositories.ts`, import the three interfaces and change only
the class declarations:

```ts
export class QueueRepository implements QueueStore {
```

```ts
export class PublishedLogRepository implements PublishedLogStore {
```

```ts
export class DiscoveredDomainRepository implements DiscoveredDomainStore {
```

Do not change ranges, codecs, lease duration, or current Google behavior.

- [ ] **Step 6: Run focused and full repository tests**

Run:

```bash
npx vitest run tests/unit/sheets.test.ts tests/integration/workflow.test.ts
npx tsc --noEmit
```

Expected: all tests PASS and TypeScript accepts every Google repository as its interface.

- [ ] **Step 7: Commit the contract extraction**

```bash
git add src/storage/contracts.ts src/sheets/repositories.ts src/workflow/runner.ts src/discovery/collector.ts tests/unit/sheets.test.ts
git commit -m "refactor: extract workflow storage contracts"
```

---

### Task 3: Implement the transactional IndexedDB repositories

**Files:**
- Create: `src/local/database.ts`
- Create: `src/local/repositories.ts`
- Create: `tests/unit/local-repositories.test.ts`
- Modify: `package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: `QueueStore`, `PublishedLogStore`, `DiscoveredDomainStore`, and the three domain row types.
- Produces: `LocalDatabase.open()`, `LocalDatabase.verify()`, `LocalDatabase.snapshot()`, `LocalDatabase.summary()`, and `createLocalWorkflowStores(database)`.
- Produces: `LocalDataSnapshot` and `LocalDataSummary` for export and UI tasks.

- [ ] **Step 1: Install only the test IndexedDB dependency**

Run:

```bash
npm install --save-dev fake-indexeddb@^6.2.4
```

Expected: `package.json` and `package-lock.json` add `fake-indexeddb`; no runtime dependency is added yet.

- [ ] **Step 2: Write failing database creation and persistence tests**

Create `tests/unit/local-repositories.test.ts` with isolated factories:

```ts
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
} from '../../src/core/models';
import { LocalDatabase } from '../../src/local/database';
import { createLocalWorkflowStores } from '../../src/local/repositories';

const pending: BacklinkQueueRow = {
  id: 'queue-1',
  projectId: 'project-1',
  url: 'https://blog.example/article/',
  sourceDomain: 'blog.example',
  sourceType: 'ahrefs',
  referrerUrl: 'https://app.ahrefs.com/backlinks',
  pageType: 'unknown',
  status: 'pending',
  skipReason: '',
  claimedBy: '',
  leaseUntil: '',
  createdAt: '2026-07-30T00:00:00.000Z',
  updatedAt: '2026-07-30T00:00:00.000Z',
};

const published: PublishedLogRow = {
  id: 'log-1',
  queueId: 'queue-1',
  projectId: 'project-1',
  url: pending.url,
  mode: 'manual',
  comment: 'A relevant comment.',
  submittedAt: '2026-07-30T01:00:00.000Z',
  result: 'pending_moderation',
  resultUrl: '',
};

const domain: DiscoveredDomainRow = {
  id: 'domain-1',
  projectId: 'project-1',
  domain: 'next.example',
  sourceUrl: pending.url,
  sourceProvider: 'ahrefs',
  status: 'new',
  skipReason: '',
  claimedBy: '',
  leaseUntil: '',
  discoveredAt: '2026-07-30T01:00:00.000Z',
  updatedAt: '2026-07-30T01:00:00.000Z',
};

function localStores() {
  const database = new LocalDatabase(new IDBFactory());
  return { database, stores: createLocalWorkflowStores(database) };
}

describe('local IndexedDB repositories', () => {
  it('creates the three stores and verifies read/write access', async () => {
    const { database } = localStores();

    await expect(database.verify()).resolves.toBeUndefined();
    const db = await database.open();

    expect([...db.objectStoreNames]).toEqual([
      'backlink_queue',
      'discovered_domains',
      'published_log',
    ]);
  });

  it('persists unique queue, log, and domain rows', async () => {
    const { database, stores } = localStores();

    await stores.queue.upsert([pending, pending]);
    await stores.logs.append(published);
    await stores.domains.upsert([domain, domain]);

    await expect(database.snapshot()).resolves.toEqual({
      queue: [pending],
      published: [published],
      domains: [domain],
    });
  });
});
```

- [ ] **Step 3: Run the tests and verify missing implementation failures**

Run:

```bash
npx vitest run tests/unit/local-repositories.test.ts
```

Expected: FAIL because the local database and repositories do not exist.

- [ ] **Step 4: Implement the IndexedDB database boundary**

Create `src/local/database.ts` with:

```ts
import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
} from '../core/models';

export const LOCAL_DATABASE_NAME = 'blog-comment-backlink-workflow';
export const LOCAL_DATABASE_VERSION = 1;
export const LOCAL_STORE_NAMES = {
  queue: 'backlink_queue',
  published: 'published_log',
  domains: 'discovered_domains',
} as const;

export interface LocalDataSnapshot {
  queue: BacklinkQueueRow[];
  published: PublishedLogRow[];
  domains: DiscoveredDomainRow[];
}

export interface LocalDataSummary {
  queue: number;
  published: number;
  domains: number;
}

function localStorageError(
  error: DOMException | null,
  fallback: string,
): Error {
  return error?.name === 'QuotaExceededError'
    ? new Error('本地存储空间不足，请导出备份后清理浏览器空间')
    : new Error(fallback);
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(localStorageError(
      request.error,
      '本地数据请求失败',
    ));
  });
}

export function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(localStorageError(
      transaction.error,
      '本地数据事务已回滚',
    ));
    transaction.onerror = () => reject(localStorageError(
      transaction.error,
      '本地数据事务失败',
    ));
  });
}

export function validateRows<T extends { id: string }>(
  storeName: string,
  rows: unknown[],
): T[] {
  for (const row of rows) {
    if (
      !row
      || typeof row !== 'object'
      || !('id' in row)
      || typeof row.id !== 'string'
      || row.id.length === 0
    ) {
      throw new Error(`本地数据包含无法识别的记录：${storeName}`);
    }
  }
  return rows as T[];
}

export class LocalDatabase {
  private databasePromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly factory: IDBFactory = indexedDB) {}

  open(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise;
    this.databasePromise = new Promise((resolve, reject) => {
      const request = this.factory.open(
        LOCAL_DATABASE_NAME,
        LOCAL_DATABASE_VERSION,
      );
      request.onupgradeneeded = () => {
        const database = request.result;
        for (const name of Object.values(LOCAL_STORE_NAMES)) {
          if (!database.objectStoreNames.contains(name)) {
            database.createObjectStore(name, { keyPath: 'id' });
          }
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        this.databasePromise = null;
        reject(request.error ?? new Error('本地数据存储不可用'));
      };
      request.onblocked = () => {
        this.databasePromise = null;
        reject(new Error('本地数据库升级被其他插件页面阻止，请关闭后重试'));
      };
    });
    return this.databasePromise;
  }

  async verify(): Promise<void> {
    const database = await this.open();
    const transaction = database.transaction(
      LOCAL_STORE_NAMES.queue,
      'readwrite',
    );
    const store = transaction.objectStore(LOCAL_STORE_NAMES.queue);
    store.put({ id: '__storage_probe__' });
    store.delete('__storage_probe__');
    await transactionComplete(transaction);
  }

  async snapshot(): Promise<LocalDataSnapshot> {
    const database = await this.open();
    const transaction = database.transaction(
      Object.values(LOCAL_STORE_NAMES),
      'readonly',
    );
    const queue = requestResult<BacklinkQueueRow[]>(
      transaction.objectStore(LOCAL_STORE_NAMES.queue).getAll(),
    );
    const published = requestResult<PublishedLogRow[]>(
      transaction.objectStore(LOCAL_STORE_NAMES.published).getAll(),
    );
    const domains = requestResult<DiscoveredDomainRow[]>(
      transaction.objectStore(LOCAL_STORE_NAMES.domains).getAll(),
    );
    const snapshot = {
      queue: validateRows<BacklinkQueueRow>(
        LOCAL_STORE_NAMES.queue,
        await queue,
      ),
      published: validateRows<PublishedLogRow>(
        LOCAL_STORE_NAMES.published,
        await published,
      ),
      domains: validateRows<DiscoveredDomainRow>(
        LOCAL_STORE_NAMES.domains,
        await domains,
      ),
    };
    await transactionComplete(transaction);
    return snapshot;
  }

  async summary(): Promise<LocalDataSummary> {
    const snapshot = await this.snapshot();
    return {
      queue: snapshot.queue.length,
      published: snapshot.published.length,
      domains: snapshot.domains.length,
    };
  }
}
```

- [ ] **Step 5: Implement repository methods with one transaction per mutation**

Create `src/local/repositories.ts` with these transactional implementations:

```ts
import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
  QueueStatus,
} from '../core/models';
import type {
  DiscoveredDomainStore,
  PublishedLogStore,
  QueueStore,
  WorkflowStores,
} from '../storage/contracts';
import { assertTransition } from '../workflow/transitions';
import {
  LOCAL_STORE_NAMES,
  LocalDatabase,
  requestResult,
  transactionComplete,
  validateRows,
} from './database';

function queueClaimable(row: BacklinkQueueRow, now: Date): boolean {
  if (row.status === 'pending') return true;
  if (row.status !== 'claimed' && row.status !== 'processing') return false;
  const lease = Date.parse(row.leaseUntil);
  return !row.leaseUntil || Number.isNaN(lease) || lease <= now.getTime();
}

export class LocalQueueRepository implements QueueStore {
  constructor(
    private readonly database: LocalDatabase,
    private readonly leaseMs = 5 * 60 * 1_000,
  ) {}

  async upsert(rows: BacklinkQueueRow[]): Promise<void> {
    const database = await this.database.open();
    const transaction = database.transaction(
      LOCAL_STORE_NAMES.queue,
      'readwrite',
    );
    const store = transaction.objectStore(LOCAL_STORE_NAMES.queue);
    const unique = new Map(rows.map((row) => [row.id, row]));
    for (const row of unique.values()) {
      const existing = await requestResult<unknown>(store.get(row.id));
      if (existing === undefined) store.add(row);
    }
    await transactionComplete(transaction);
  }

  async list(): Promise<BacklinkQueueRow[]> {
    const database = await this.database.open();
    const transaction = database.transaction(
      LOCAL_STORE_NAMES.queue,
      'readonly',
    );
    const rows = validateRows<BacklinkQueueRow>(
      LOCAL_STORE_NAMES.queue,
      await requestResult<unknown[]>(
        transaction.objectStore(LOCAL_STORE_NAMES.queue).getAll(),
      ),
    );
    await transactionComplete(transaction);
    return rows;
  }

  async claimNext(
    instanceId: string,
    now: Date,
  ): Promise<BacklinkQueueRow | null> {
    const database = await this.database.open();
    const transaction = database.transaction(
      LOCAL_STORE_NAMES.queue,
      'readwrite',
    );
    const store = transaction.objectStore(LOCAL_STORE_NAMES.queue);
    const rows = validateRows<BacklinkQueueRow>(
      LOCAL_STORE_NAMES.queue,
      await requestResult<unknown[]>(store.getAll()),
    );
    const candidate = rows.find((row) => queueClaimable(row, now));
    if (!candidate) {
      await transactionComplete(transaction);
      return null;
    }
    const claimed: BacklinkQueueRow = {
      ...candidate,
      status: 'claimed',
      claimedBy: instanceId,
      leaseUntil: new Date(now.getTime() + this.leaseMs).toISOString(),
      updatedAt: now.toISOString(),
    };
    store.put(claimed);
    await transactionComplete(transaction);
    return claimed;
  }

  async transition(
    id: string,
    from: QueueStatus,
    to: QueueStatus,
    patch: Partial<Pick<
      BacklinkQueueRow,
      'skipReason' | 'claimedBy' | 'leaseUntil'
    >>,
    now = new Date(),
  ): Promise<BacklinkQueueRow> {
    assertTransition(from, to);
    const database = await this.database.open();
    const transaction = database.transaction(
      LOCAL_STORE_NAMES.queue,
      'readwrite',
    );
    const store = transaction.objectStore(LOCAL_STORE_NAMES.queue);
    const raw = await requestResult<unknown>(store.get(id));
    if (raw === undefined) throw new Error(`Queue row ${id} was not found`);
    const current = validateRows<BacklinkQueueRow>(
      LOCAL_STORE_NAMES.queue,
      [raw],
    )[0]!;
    if (current.status !== from) {
      transaction.abort();
      throw new Error(`Queue row ${id} is not in expected state ${from}`);
    }
    const next: BacklinkQueueRow = {
      ...current,
      ...patch,
      status: to,
      updatedAt: now.toISOString(),
    };
    store.put(next);
    await transactionComplete(transaction);
    return next;
  }
}

export class LocalPublishedLogRepository implements PublishedLogStore {
  constructor(private readonly database: LocalDatabase) {}

  async append(row: PublishedLogRow): Promise<void> {
    const database = await this.database.open();
    const transaction = database.transaction(
      LOCAL_STORE_NAMES.published,
      'readwrite',
    );
    transaction.objectStore(LOCAL_STORE_NAMES.published).add(row);
    await transactionComplete(transaction);
  }
}

export class LocalDiscoveredDomainRepository
implements DiscoveredDomainStore {
  constructor(
    private readonly database: LocalDatabase,
    private readonly leaseMs = 5 * 60 * 1_000,
  ) {}

  async upsert(rows: DiscoveredDomainRow[]): Promise<void> {
    const database = await this.database.open();
    const transaction = database.transaction(
      LOCAL_STORE_NAMES.domains,
      'readwrite',
    );
    const store = transaction.objectStore(LOCAL_STORE_NAMES.domains);
    const unique = new Map(rows.map((row) => [row.id, row]));
    for (const row of unique.values()) {
      const existing = await requestResult<unknown>(store.get(row.id));
      if (existing === undefined) store.add(row);
    }
    await transactionComplete(transaction);
  }

  async claimNext(
    instanceId: string,
    now: Date,
  ): Promise<DiscoveredDomainRow | null> {
    const database = await this.database.open();
    const transaction = database.transaction(
      LOCAL_STORE_NAMES.domains,
      'readwrite',
    );
    const store = transaction.objectStore(LOCAL_STORE_NAMES.domains);
    const rows = validateRows<DiscoveredDomainRow>(
      LOCAL_STORE_NAMES.domains,
      await requestResult<unknown[]>(store.getAll()),
    );
    const candidate = rows.find((row) => {
      if (row.status === 'new') return true;
      if (row.status !== 'claimed') return false;
      const lease = Date.parse(row.leaseUntil);
      return !row.leaseUntil || Number.isNaN(lease) || lease <= now.getTime();
    });
    if (!candidate) {
      await transactionComplete(transaction);
      return null;
    }
    const claimed: DiscoveredDomainRow = {
      ...candidate,
      status: 'claimed',
      claimedBy: instanceId,
      leaseUntil: new Date(now.getTime() + this.leaseMs).toISOString(),
      updatedAt: now.toISOString(),
    };
    store.put(claimed);
    await transactionComplete(transaction);
    return claimed;
  }

  async complete(
    id: string,
    status: 'processed' | 'skipped',
    skipReason = '',
    now = new Date(),
  ): Promise<DiscoveredDomainRow> {
    const database = await this.database.open();
    const transaction = database.transaction(
      LOCAL_STORE_NAMES.domains,
      'readwrite',
    );
    const store = transaction.objectStore(LOCAL_STORE_NAMES.domains);
    const raw = await requestResult<unknown>(store.get(id));
    if (raw === undefined) {
      throw new Error(`Discovered domain ${id} was not found`);
    }
    const current = validateRows<DiscoveredDomainRow>(
      LOCAL_STORE_NAMES.domains,
      [raw],
    )[0]!;
    if (current.status !== 'claimed') {
      transaction.abort();
      throw new Error(`Discovered domain ${id} is not claimed`);
    }
    const next: DiscoveredDomainRow = {
      ...current,
      status,
      skipReason,
      updatedAt: now.toISOString(),
    };
    store.put(next);
    await transactionComplete(transaction);
    return next;
  }
}

export function createLocalWorkflowStores(
  database: LocalDatabase,
): WorkflowStores {
  return {
    queue: new LocalQueueRepository(database),
    logs: new LocalPublishedLogRepository(database),
    domains: new LocalDiscoveredDomainRepository(database),
  };
}
```

Implement each method by awaiting `database.open()`, starting one transaction,
performing all reads and writes through that transaction, and awaiting
`transactionComplete`.

Use the existing `assertTransition(from, to)` before queue mutation. A queue row
is claimable when it is `pending`, or when it is `claimed`/`processing` and
`leaseUntil` is empty, invalid, or at/before `now`. Domain claim rules must match
the current Google repository. `upsert` must preserve an existing terminal row:
use `get(id)` and call `add(row)` only when no value exists.

When a repository reads an existing value, apply the same non-empty string ID
validation before using or overwriting it. Never include the serialized row in
an error. Map an IndexedDB `QuotaExceededError` to
`本地存储空间不足，请导出备份后清理浏览器空间`; all other request/transaction
errors use the safe messages defined in `database.ts`.

- [ ] **Step 6: Add atomic lease, transition, and rollback tests**

Append these cases:

```ts
it('claims once and preserves the lease against a second worker', async () => {
  const { stores } = localStores();
  await stores.queue.upsert([pending]);
  const now = new Date('2026-07-30T02:00:00.000Z');

  const first = await stores.queue.claimNext('worker-a', now);
  const second = await stores.queue.claimNext('worker-b', now);

  expect(first).toMatchObject({
    status: 'claimed',
    claimedBy: 'worker-a',
    leaseUntil: '2026-07-30T02:05:00.000Z',
  });
  expect(second).toBeNull();
});

it('rolls back an invalid queue transition', async () => {
  const { stores } = localStores();
  await stores.queue.upsert([pending]);

  await expect(
    stores.queue.transition('queue-1', 'processing', 'published', {}),
  ).rejects.toThrow('expected state processing');
  await expect(stores.queue.list()).resolves.toEqual([pending]);
});

it('leases and completes a discovered domain', async () => {
  const { database, stores } = localStores();
  await stores.domains.upsert([domain]);
  await stores.domains.claimNext(
    'worker-a',
    new Date('2026-07-30T03:00:00.000Z'),
  );
  await stores.domains.complete(
    'domain-1',
    'processed',
    '',
    new Date('2026-07-30T03:01:00.000Z'),
  );

  expect((await database.snapshot()).domains[0]).toMatchObject({
    status: 'processed',
    updatedAt: '2026-07-30T03:01:00.000Z',
  });
});

it('reports a corrupt record without deleting or echoing it', async () => {
  const { database } = localStores();
  const db = await database.open();
  const transaction = db.transaction('backlink_queue', 'readwrite');
  transaction.objectStore('backlink_queue').put({
    id: '',
    secret: 'must-not-appear',
  });
  await new Promise<void>((resolve) => {
    transaction.oncomplete = () => resolve();
  });

  await expect(database.snapshot()).rejects.toThrow(
    '本地数据包含无法识别的记录：backlink_queue',
  );
  await expect(database.snapshot()).rejects.not.toThrow('must-not-appear');
});
```

- [ ] **Step 7: Run local tests and commit**

Run:

```bash
npx vitest run tests/unit/local-repositories.test.ts
npx tsc --noEmit
```

Expected: all tests PASS.

Commit:

```bash
git add package.json package-lock.json src/local/database.ts src/local/repositories.ts tests/unit/local-repositories.test.ts
git commit -m "feat: persist workflow data in IndexedDB"
```

---

### Task 4: Route the workflow through the selected store provider

**Files:**
- Create: `src/platform/workflow-store-provider.ts`
- Create: `tests/unit/workflow-store-provider.test.ts`
- Modify: `src/platform/workflow-service.ts:1-196`
- Modify: `entrypoints/background.ts:1-58`
- Test: `tests/integration/workflow.test.ts`

**Interfaces:**
- Consumes: `WorkflowStoreProvider.forSettings(settings)`.
- Produces: `RuntimeWorkflowStoreProvider` with Google and local routing.
- Changes: `WorkflowServiceOptions.api` becomes `WorkflowServiceOptions.stores`.
- Changes: configured context contains `storageKey` and the complete `WorkflowStores`.

- [ ] **Step 1: Write failing provider routing tests**

Create `tests/unit/workflow-store-provider.test.ts`:

```ts
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { LocalDatabase } from '../../src/local/database';
import {
  RuntimeWorkflowStoreProvider,
} from '../../src/platform/workflow-store-provider';
import { DEFAULT_APP_SETTINGS } from '../../src/platform/settings';

describe('workflow store provider', () => {
  it('opens local stores without touching Google', async () => {
    const googleApi = {
      getSpreadsheet: vi.fn(),
      addSheet: vi.fn(),
      readValues: vi.fn(),
      writeValues: vi.fn(),
      appendValues: vi.fn(),
      setDeveloperMetadata: vi.fn(),
    };
    const provider = new RuntimeWorkflowStoreProvider(
      googleApi,
      new LocalDatabase(new IDBFactory()),
    );

    const resolved = await provider.forSettings({
      ...DEFAULT_APP_SETTINGS,
      storageMode: 'local',
    });

    expect(resolved.key).toBe('local');
    expect(googleApi.getSpreadsheet).not.toHaveBeenCalled();
    await expect(resolved.stores.queue.list()).resolves.toEqual([]);
  });

  it('requires Google configuration only in Google mode', async () => {
    const provider = new RuntimeWorkflowStoreProvider(
      {
        getSpreadsheet: vi.fn(),
        addSheet: vi.fn(),
        readValues: vi.fn(),
        writeValues: vi.fn(),
        appendValues: vi.fn(),
        setDeveloperMetadata: vi.fn(),
      },
      new LocalDatabase(new IDBFactory()),
    );

    await expect(provider.forSettings({
      ...DEFAULT_APP_SETTINGS,
      storageMode: 'google',
      googleConnected: false,
      spreadsheetId: '',
    })).rejects.toThrow('请先连接 Google 并设置 Spreadsheet ID');
  });
});
```

- [ ] **Step 2: Verify failure, then implement the provider**

Run:

```bash
npx vitest run tests/unit/workflow-store-provider.test.ts
```

Expected: FAIL because `RuntimeWorkflowStoreProvider` does not exist.

Create `src/platform/workflow-store-provider.ts`:

```ts
import { createLocalWorkflowStores } from '../local/repositories';
import type { LocalDatabase } from '../local/database';
import type { SheetsApi } from '../sheets/schema';
import {
  DiscoveredDomainRepository,
  PublishedLogRepository,
  QueueRepository,
} from '../sheets/repositories';
import type {
  ResolvedWorkflowStores,
  WorkflowStoreProvider,
} from '../storage/contracts';
import type { AppSettings } from './settings';

export class RuntimeWorkflowStoreProvider implements WorkflowStoreProvider {
  constructor(
    private readonly googleApi: SheetsApi,
    private readonly localDatabase: LocalDatabase,
  ) {}

  async forSettings(
    settings: AppSettings,
  ): Promise<ResolvedWorkflowStores> {
    if (settings.storageMode === 'local') {
      await this.localDatabase.verify();
      return {
        key: 'local',
        stores: createLocalWorkflowStores(this.localDatabase),
      };
    }
    if (!settings.googleConnected || !settings.spreadsheetId.trim()) {
      throw new Error('请先连接 Google 并设置 Spreadsheet ID');
    }
    const spreadsheetId = settings.spreadsheetId.trim();
    return {
      key: `google:${spreadsheetId}`,
      stores: {
        queue: new QueueRepository(this.googleApi, spreadsheetId),
        logs: new PublishedLogRepository(this.googleApi, spreadsheetId),
        domains: new DiscoveredDomainRepository(this.googleApi, spreadsheetId),
      },
    };
  }
}
```

- [ ] **Step 3: Refactor `WorkflowService` around the provider**

Change `WorkflowServiceOptions` to accept:

```ts
stores: WorkflowStoreProvider;
```

Change `ConfiguredContext` to:

```ts
interface ConfiguredContext {
  storageKey: string;
  project: ProjectConfig;
  maxRows: number;
  maxPages: number;
  stores: WorkflowStores;
}
```

In `configured()`, require only `activeProjectId`, resolve the project, then
call `this.options.stores.forSettings(app)`. Return the provider key and stores.

Use:

```ts
configured.stores.queue
configured.stores.logs
configured.stores.domains
```

for `queueRows`, `Collector`, and `WorkflowRunner`. Remove imports and direct
construction of all three Google repositories and remove `spreadsheetId` from
the context. Build the collector cache key from
`context.storageKey`, project ID, `maxRows`, and `maxPages`.

- [ ] **Step 4: Wire one local database and provider in the background**

In `entrypoints/background.ts`, construct:

```ts
const localDatabase = new LocalDatabase();
const stores = new RuntimeWorkflowStoreProvider(api, localDatabase);
```

Pass `stores` to `WorkflowService` instead of `api`. Keep `api` available for
`UiController` because Google connect/schema operations still need it. Pass
`localDatabase` to `UiController` for the next task.

- [ ] **Step 5: Add a local workflow integration assertion**

In `tests/integration/workflow.test.ts`, construct a `LocalDatabase` with a new
`IDBFactory`, seed its queue through `createLocalWorkflowStores`, run one
`WorkflowRunner` using those stores, and assert the row ends in `filled` while
Google fakes are never constructed or called:

```ts
expect((await stores.queue.list())[0]).toMatchObject({
  id: 'queue-local',
  status: 'filled',
});
expect(audits.save).toHaveBeenCalledWith(expect.objectContaining({
  id: 'queue-local',
}));
```

- [ ] **Step 6: Run provider, workflow, and type checks**

Run:

```bash
npx vitest run tests/unit/workflow-store-provider.test.ts tests/integration/workflow.test.ts tests/unit/sheets.test.ts
npx tsc --noEmit
```

Expected: all tests PASS.

- [ ] **Step 7: Commit runtime routing**

```bash
git add src/platform/workflow-store-provider.ts src/platform/workflow-service.ts entrypoints/background.ts tests/unit/workflow-store-provider.test.ts tests/integration/workflow.test.ts
git commit -m "feat: route workflows by storage mode"
```

---

### Task 5: Make the UI controller mode-aware

**Files:**
- Modify: `src/platform/ui-controller.ts:1-232`
- Modify: `src/ui/api.ts:14-48`
- Modify: `tests/unit/ui-controller.test.ts`
- Modify: existing controller construction in `entrypoints/background.ts`

**Interfaces:**
- Consumes: `LocalDatabase.verify()`, `LocalDatabase.summary()`, and `WorkflowService.queueRows()`.
- Produces: `UiSnapshot.settings.storageMode`.
- Produces: `UiSnapshot.localData: { queue: number; published: number; domains: number }`.
- Changes: skip transitions call `WorkflowService.skipFilled(id)` so the controller never directly constructs a Google repository.

- [ ] **Step 1: Write failing local snapshot and start tests**

Add to `tests/unit/ui-controller.test.ts`:

```ts
it('reads local queue metrics without Google configuration', async () => {
  await settings.saveAppSettings({
    storageMode: 'local',
    activeProjectId: 'project-1',
    googleConnected: false,
    spreadsheetId: '',
  });
  const workflow = {
    queueRows: vi.fn().mockResolvedValue([
      { ...pendingRow, status: 'pending' },
    ]),
    wake: vi.fn(),
  };
  const localDatabase = {
    verify: vi.fn().mockResolvedValue(undefined),
    summary: vi.fn().mockResolvedValue({
      queue: 1,
      published: 2,
      domains: 3,
    }),
  };
  const controller = createController({ workflow, localDatabase });

  const snapshot = await controller.snapshot();

  expect(snapshot.settings.storageMode).toBe('local');
  expect(snapshot.metrics.pending).toBe(1);
  expect(snapshot.localData).toEqual({
    queue: 1,
    published: 2,
    domains: 3,
  });
  expect(auth.getToken).not.toHaveBeenCalled();
  expect(api.getSpreadsheet).not.toHaveBeenCalled();
});

it('starts local mode without Google and verifies IndexedDB', async () => {
  await settings.saveAppSettings({
    storageMode: 'local',
    activeProjectId: 'project-1',
    aiApiKey: 'secret',
    googleConnected: false,
    spreadsheetId: '',
  });
  const localDatabase = {
    verify: vi.fn().mockResolvedValue(undefined),
    summary: vi.fn().mockResolvedValue({
      queue: 0,
      published: 0,
      domains: 0,
    }),
  };
  const controller = createController({ localDatabase });

  await controller.dispatch('resume');

  expect(localDatabase.verify).toHaveBeenCalledOnce();
  expect((await settings.getAppSettings()).running).toBe(true);
  expect(workflow.wake).toHaveBeenCalledOnce();
  expect(auth.getToken).not.toHaveBeenCalled();
});
```

Adapt the existing local `createController` test helper to accept
`localDatabase` and the new workflow methods rather than duplicating setup.

- [ ] **Step 2: Run controller tests and verify type/behavior failures**

Run:

```bash
npx vitest run tests/unit/ui-controller.test.ts
```

Expected: FAIL because the snapshot and controller options lack local storage data.

- [ ] **Step 3: Add snapshot types and controller dependency**

In `src/ui/api.ts`, add:

```ts
storageMode: StorageMode;
```

inside `settings`, and:

```ts
localData: {
  queue: number;
  published: number;
  domains: number;
};
```

at the root of `UiSnapshot`.

Add `localDatabase: Pick<LocalDatabase, 'verify' | 'summary'>` to
`UiControllerOptions`.

In `snapshot()`, always return the stored `storageMode`. Call
`workflow.queueRows()` whenever there is an active project; the workflow/store
provider now decides whether configuration is valid. For local mode, call
`localDatabase.summary()` in the same guarded read block. If either read fails,
return zero or already obtained counts plus `connectionError` instead of
rejecting the entire snapshot. For Google mode, return zero local counts without
opening IndexedDB. Use the generic fallback message `当前数据存储暂时无法读取`.

The guarded block is:

```ts
let rows: BacklinkQueueRow[] = [];
let localData = { queue: 0, published: 0, domains: 0 };
let connectionError = '';
try {
  if (activeProject) rows = await this.options.workflow.queueRows();
  if (app.storageMode === 'local') {
    localData = await this.options.localDatabase.summary();
  }
} catch (reason) {
  connectionError = reason instanceof Error
    ? reason.message
    : '当前数据存储暂时无法读取';
}
```

- [ ] **Step 4: Make resume and settings save conditional**

Implement these exact branches in `resume()`:

```ts
if (app.storageMode === 'google') {
  if (!app.googleConnected || !app.spreadsheetId) {
    throw new Error('请先连接 Google 并设置 Spreadsheet ID');
  }
} else {
  await this.options.localDatabase.verify();
}
if (!app.activeProjectId) throw new Error('请先创建并选择项目');
if (!app.aiApiKey) throw new Error('请先保存 AI API Key');
```

Save `settings.storageMode` in `saveSettings()`. Call `ensureSchema` only when
the saved mode is `google`, Google is connected, and Spreadsheet ID is non-empty.

- [ ] **Step 5: Remove the last controller-to-Google repository coupling**

Add this method to `WorkflowService`:

```ts
async skipFilled(id: string): Promise<void> {
  const configured = await this.configured();
  if (!configured) throw new Error('当前数据存储未配置');
  await configured.stores.queue.transition(
    id,
    'filled',
    'skipped',
    { skipReason: 'user_skipped' },
  );
}
```

In `UiController.skipAudit`, replace the dynamic `QueueRepository` import and
construction with `await this.options.workflow.skipFilled(id)`.

- [ ] **Step 6: Add failure and mode-switch tests**

Add these cases using the controller test’s shared fakes:

```ts
it('does not start when local storage verification fails', async () => {
  await settings.saveAppSettings({
    storageMode: 'local',
    activeProjectId: 'project-1',
    aiApiKey: 'secret',
  });
  const localDatabase = {
    verify: vi.fn().mockRejectedValue(
      new Error('本地数据存储不可用'),
    ),
    summary: vi.fn(),
  };
  const controller = createController({ localDatabase });

  await expect(controller.dispatch('resume'))
    .rejects.toThrow('本地数据存储不可用');
  expect((await settings.getAppSettings()).running).toBe(false);
  expect(workflow.wake).not.toHaveBeenCalled();
  expect(auth.getToken).not.toHaveBeenCalled();
});

it('saves local mode without validating a Google spreadsheet', async () => {
  const controller = createController();
  const current = await controller.snapshot();

  await controller.dispatch('saveSettings', {
    ...current.settings,
    storageMode: 'local',
  });

  expect(api.getSpreadsheet).not.toHaveBeenCalled();
  expect(api.writeValues).not.toHaveBeenCalled();
  expect((await settings.getAppSettings()).storageMode).toBe('local');
});

it('delegates skipping a filled task to the selected workflow store', async () => {
  workflow.queueRows.mockResolvedValue([
    { ...pendingRow, status: 'filled' },
  ]);
  workflow.skipFilled = vi.fn().mockResolvedValue(undefined);
  const controller = createController();

  await controller.dispatch('skipAudit', { id: pendingRow.id });

  expect(workflow.skipFilled).toHaveBeenCalledWith(pendingRow.id);
});
```

Keep the existing Google-mode test that expects
`请先连接 Google 并设置 Spreadsheet ID`. The stop-on-mode-switch behavior is
already covered directly at the settings boundary in Task 1.

- [ ] **Step 7: Run controller and workflow regression tests**

Run:

```bash
npx vitest run tests/unit/ui-controller.test.ts tests/integration/workflow.test.ts
npx tsc --noEmit
```

Expected: all tests PASS.

- [ ] **Step 8: Commit mode-aware controller behavior**

```bash
git add src/platform/ui-controller.ts src/platform/workflow-service.ts src/ui/api.ts entrypoints/background.ts tests/unit/ui-controller.test.ts
git commit -m "feat: support local mode in workflow controls"
```

---

### Task 6: Generate and download the Chinese Excel workbook

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Create: `src/local/excel-export.ts`
- Create: `tests/unit/excel-export.test.ts`
- Modify: `src/ui/api.ts:35-114`
- Modify: `tests/unit/ui-api.test.ts`

**Interfaces:**
- Consumes: `LocalDatabase.snapshot()`.
- Produces: `buildLocalExcelExport(database, now): Promise<{ filename: string; bytes: Uint8Array }>`
- Produces: `downloadLocalExcel(database): Promise<void>`.
- Produces: `UiApi.exportLocalExcel(): Promise<void>`.

- [ ] **Step 1: Install the workbook dependency**

Run:

```bash
npm install exceljs@^4.4.0
```

Expected: `exceljs` appears in runtime dependencies and the lockfile resolves its browser-compatible package.

- [ ] **Step 2: Write failing filename, sheet, header, and content tests**

Create `tests/unit/excel-export.test.ts`. Seed a `LocalDatabase` through local
repositories, call the exporter with
`new Date(2026, 6, 30, 9, 5, 0)`, then load the bytes with a second
`ExcelJS.Workbook`.

Use these exact expectations:

```ts
expect(result.filename).toBe('博客评论外链数据-2026-07-30-0905.xlsx');
expect(workbook.worksheets.map(({ name }) => name)).toEqual([
  '外链任务',
  '发布记录',
  '发现域名',
]);
expect(workbook.getWorksheet('外链任务')?.getRow(1).values).toEqual([
  undefined,
  '任务ID',
  '项目ID',
  '目标网址',
  '来源域名',
  '来源类型',
  '引荐网址',
  '页面类型',
  '状态',
  '跳过原因',
  '认领实例',
  '认领到期时间',
  '创建时间',
  '更新时间',
]);
expect(workbook.getWorksheet('外链任务')?.getCell('A2').value).toBe('queue-1');
expect(workbook.getWorksheet('发布记录')?.getCell('F2').value)
  .toBe('A relevant comment.');
expect(workbook.getWorksheet('发现域名')?.getCell('C2').value)
  .toBe('next.example');
```

Add a second test with an empty database that expects every worksheet
`rowCount` to be `1`.

- [ ] **Step 3: Run export tests and verify the missing module failure**

Run:

```bash
npx vitest run tests/unit/excel-export.test.ts
```

Expected: FAIL because the exporter does not exist.

- [ ] **Step 4: Implement fixed worksheet definitions and workbook generation**

Create `src/local/excel-export.ts` with frozen column maps. Use these labels and
keys in this order:

```ts
const WORKSHEETS = [
  {
    name: '外链任务',
    source: 'queue',
    columns: [
      ['id', '任务ID'],
      ['projectId', '项目ID'],
      ['url', '目标网址'],
      ['sourceDomain', '来源域名'],
      ['sourceType', '来源类型'],
      ['referrerUrl', '引荐网址'],
      ['pageType', '页面类型'],
      ['status', '状态'],
      ['skipReason', '跳过原因'],
      ['claimedBy', '认领实例'],
      ['leaseUntil', '认领到期时间'],
      ['createdAt', '创建时间'],
      ['updatedAt', '更新时间'],
    ],
  },
  {
    name: '发布记录',
    source: 'published',
    columns: [
      ['id', '记录ID'],
      ['queueId', '任务ID'],
      ['projectId', '项目ID'],
      ['url', '目标网址'],
      ['mode', '发布模式'],
      ['comment', '评论内容'],
      ['submittedAt', '提交时间'],
      ['result', '发布结果'],
      ['resultUrl', '结果网址'],
    ],
  },
  {
    name: '发现域名',
    source: 'domains',
    columns: [
      ['id', '记录ID'],
      ['projectId', '项目ID'],
      ['domain', '域名'],
      ['sourceUrl', '来源网址'],
      ['sourceProvider', '来源平台'],
      ['status', '状态'],
      ['skipReason', '跳过原因'],
      ['claimedBy', '认领实例'],
      ['leaseUntil', '认领到期时间'],
      ['discoveredAt', '发现时间'],
      ['updatedAt', '更新时间'],
    ],
  },
] as const;
```

Add these complete functions below the definitions:

```ts
type ExportRow = Record<string, string>;

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

export function localExcelFilename(now: Date): string {
  const date = [
    now.getFullYear(),
    twoDigits(now.getMonth() + 1),
    twoDigits(now.getDate()),
  ].join('-');
  const time = `${twoDigits(now.getHours())}${twoDigits(now.getMinutes())}`;
  return `博客评论外链数据-${date}-${time}.xlsx`;
}

export async function buildLocalExcelExport(
  database: LocalDatabase,
  now = new Date(),
): Promise<{ filename: string; bytes: Uint8Array }> {
  const snapshot = await database.snapshot();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '博客评论外链工作流插件';
  workbook.created = now;

  for (const definition of WORKSHEETS) {
    const worksheet = workbook.addWorksheet(definition.name);
    worksheet.columns = definition.columns.map(([key, header]) => ({
      key,
      header,
      width: key === 'comment' || key === 'url' || key.endsWith('Url')
        ? 42
        : 20,
    }));
    const rows = snapshot[definition.source] as unknown as ExportRow[];
    for (const row of rows) {
      worksheet.addRow(Object.fromEntries(
        definition.columns.map(([key]) => [key, row[key] ?? '']),
      ));
    }
    worksheet.views = [{ state: 'frozen', ySplit: 1 }];
    worksheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: definition.columns.length },
    };
    worksheet.getRow(1).font = { bold: true };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return {
    filename: localExcelFilename(now),
    bytes: new Uint8Array(buffer as ArrayBuffer),
  };
}

export async function downloadLocalExcel(
  database: LocalDatabase,
): Promise<void> {
  const result = await buildLocalExcelExport(database);
  const objectUrl = URL.createObjectURL(new Blob([result.bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }));
  const anchor = document.createElement('a');
  try {
    anchor.href = objectUrl;
    anchor.download = result.filename;
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  }
}
```

Import `ExcelJS` from `exceljs` and `LocalDatabase` from `./database`.
The exporter awaits exactly one snapshot and never opens a write transaction.

- [ ] **Step 5: Expose export from the UI API**

Add to `UiApi`:

```ts
exportLocalExcel(): Promise<void>;
```

In `createRuntimeUiApi`, construct or reuse a `LocalDatabase` in the side-panel
context and implement:

```ts
exportLocalExcel: () => downloadLocalExcel(localDatabase),
```

This method must not send a runtime message and must not instantiate
`GoogleAuth`.

- [ ] **Step 6: Test that UI export stays local**

Mock `downloadLocalExcel` in `tests/unit/ui-api.test.ts`, call
`createRuntimeUiApi().exportLocalExcel()`, and assert:

```ts
expect(downloadLocalExcel).toHaveBeenCalledOnce();
expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
expect(chrome.identity.getAuthToken).not.toHaveBeenCalled();
```

- [ ] **Step 7: Run export/API tests and build**

Run:

```bash
npx vitest run tests/unit/excel-export.test.ts tests/unit/ui-api.test.ts
npx tsc --noEmit
npm run build
```

Expected: tests PASS, TypeScript PASS, and WXT builds the extension with ExcelJS bundled.

- [ ] **Step 8: Commit Excel export**

```bash
git add package.json package-lock.json src/local/excel-export.ts src/ui/api.ts tests/unit/excel-export.test.ts tests/unit/ui-api.test.ts
git commit -m "feat: export local data to Chinese Excel"
```

---

### Task 7: Add the storage selector and local backup UI

**Files:**
- Modify: `src/ui/pages/SettingsPage.tsx:9-130`
- Modify: `src/ui/App.tsx:56-109`
- Modify: `src/ui/styles.css`
- Modify: `tests/unit/ui.test.tsx`

**Interfaces:**
- Consumes: `snapshot.settings.storageMode`, `snapshot.localData`, and `api.exportLocalExcel()`.
- Produces: accessible “数据存储” selector, conditional Google section, local summary, backup warning, and export feedback.

- [ ] **Step 1: Extend UI test fixtures**

Update every `UiSnapshot` fixture in `tests/unit/ui.test.tsx` and
`tests/unit/scaffold.test.tsx` with:

```ts
localData: { queue: 12, published: 4, domains: 3 },
```

and inside settings:

```ts
storageMode: 'local',
```

Update `fakeApi()` with:

```ts
exportLocalExcel: vi.fn().mockResolvedValue(undefined),
```

- [ ] **Step 2: Write failing local-mode UI tests**

Add:

```tsx
it('shows local storage controls and hides Google controls in local mode', async () => {
  const api = fakeApi();
  render(<App api={api} />);
  await screen.findByText('1,284');
  fireEvent.click(screen.getByRole('button', { name: '设置' }));

  expect(screen.getByLabelText('数据存储')).toHaveValue('local');
  expect(screen.getByText('本地模式不会连接 Google API')).toBeVisible();
  expect(screen.getByText('外链任务 12 条')).toBeVisible();
  expect(screen.getByText('发布记录 4 条')).toBeVisible();
  expect(screen.getByText('发现域名 3 条')).toBeVisible();
  expect(screen.queryByLabelText('Spreadsheet ID')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '连接 Google' }))
    .not.toBeInTheDocument();
});

it('exports local Excel with pending and success feedback', async () => {
  const api = fakeApi();
  let finish!: () => void;
  api.exportLocalExcel = vi.fn(() => new Promise<void>((resolve) => {
    finish = resolve;
  }));
  render(<App api={api} />);
  await screen.findByText('1,284');
  fireEvent.click(screen.getByRole('button', { name: '设置' }));

  fireEvent.click(screen.getByRole('button', { name: '导出 Excel' }));
  expect(screen.getByRole('button', { name: '导出中…' })).toBeDisabled();
  finish();

  expect(await screen.findByRole('status')).toHaveTextContent('Excel 已导出');
});
```

Add a Google-mode test whose snapshot sets `storageMode: 'google'` and expects
the current connection card and Spreadsheet ID while local export controls are
absent.

- [ ] **Step 3: Run UI tests and verify failure**

Run:

```bash
npx vitest run tests/unit/ui.test.tsx
```

Expected: FAIL because the selector and local card do not exist.

- [ ] **Step 4: Implement conditional settings UI**

At the top of the form, render:

```tsx
<label>数据存储
  <select
    value={settings.storageMode}
    onChange={(event) => setSettings({
      ...settings,
      storageMode: event.target.value as UiSnapshot['settings']['storageMode'],
    })}
  >
    <option value="local">本地 Excel</option>
    <option value="google">Google Sheets</option>
  </select>
</label>
```

Render the existing Google connection card and Spreadsheet ID only when
`storageMode === 'google'`.

When local, render one `connection-card local-storage-card` containing:

- `本地模式不会连接 Google API`
- `外链任务 {snapshot.localData.queue} 条`
- `发布记录 {snapshot.localData.published} 条`
- `发现域名 {snapshot.localData.domains} 条`
- `卸载扩展或清除浏览器数据可能删除本地记录，请定期导出备份。`
- a `导出 Excel` button using `useAsyncAction('Excel 已导出')`.

Do not add import, sync, migration, file picker, or clear-data controls.

- [ ] **Step 5: Make top-level warnings storage-neutral**

In `App.tsx`, keep Google rate-limit wording only when
`snapshot.settings.storageMode === 'google'`. For local errors show:

```text
本地数据存储暂时不可用
```

and route the action to settings. Do not show “重新连接 Google” for a local
IndexedDB failure.

- [ ] **Step 6: Style with existing tokens**

Add focused rules for `.storage-summary`, `.local-storage-card`, and
`.backup-warning`. Reuse the existing border, background, spacing, button, and
feedback variables/classes; do not introduce a second visual system.

- [ ] **Step 7: Run UI and type tests**

Run:

```bash
npx vitest run tests/unit/ui.test.tsx tests/unit/ui-controller.test.ts tests/unit/scaffold.test.tsx
npx tsc --noEmit
```

Expected: all tests PASS.

- [ ] **Step 8: Commit the settings UI**

```bash
git add src/ui/pages/SettingsPage.tsx src/ui/App.tsx src/ui/styles.css tests/unit/ui.test.tsx tests/unit/scaffold.test.tsx
git commit -m "feat: add local storage settings UI"
```

---

### Task 8: Document and verify the complete dual-mode extension

**Files:**
- Modify: `README.md`
- Modify: `tests/e2e/extension.spec.ts`
- Verify: all files changed by Tasks 1-7

**Interfaces:**
- Consumes: the complete user-visible feature.
- Produces: documented setup/backup behavior and a browser-level no-Google local-mode regression.

- [ ] **Step 1: Add the E2E local-mode smoke test**

Add this browser-level test:

```ts
test('runs local mode without a Google request', async () => {
  const { context, extensionId } = await launchExtension();
  let googleRequests = 0;
  context.on('request', (request) => {
    if (request.url().startsWith('https://sheets.googleapis.com/')) {
      googleRequests += 1;
    }
  });
  try {
    const worker = context.serviceWorkers()[0]!;
    await worker.evaluate(async () => {
      await chrome.storage.local.set({
        projects: [{
          id: 'project-local',
          name: 'Local project',
          siteUrl: 'https://project.example/',
          siteDescription: 'Test project',
          keywords: ['testing'],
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
        }],
        appSettings: {
          storageMode: 'local',
          spreadsheetId: '',
          activeProjectId: 'project-local',
          running: false,
          aiProvider: 'gemini',
          aiModel: 'gemini-test',
          aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          aiApiKey: 'e2e-local-key',
          maxRows: 1_000,
          maxPages: 20,
          googleConnected: false,
        },
      });
    });

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    const result = await panel.evaluate(async () => chrome.runtime.sendMessage({
      type: 'UI_ACTION',
      action: 'resume',
    })) as { ok: boolean; error?: string };

    expect(result).toEqual({ ok: true });
    await expect(panel.getByText('请先连接 Google')).toHaveCount(0);
    await panel.getByRole('button', { name: '设置' }).click();
    await expect(panel.getByText('本地模式不会连接 Google API'))
      .toBeVisible();
    expect(googleRequests).toBe(0);
  } finally {
    await context.close();
  }
});
```

The test bypasses the optional host-permission click because that prompt is
orthogonal to storage selection. It must not navigate to a candidate site,
submit a comment, or call a real AI endpoint.

- [ ] **Step 2: Run E2E and verify the new behavior**

Run:

```bash
npm run test:e2e
```

Expected: all Playwright tests PASS; the local-mode test records zero requests
to `https://sheets.googleapis.com/*`.

- [ ] **Step 3: Update README storage instructions**

Replace the Google-only product description and setup sequence with:

- a short explanation of the two independent modes;
- local mode as the default and no-Google path;
- Google mode’s existing OAuth and Spreadsheet setup;
- the three exported Chinese worksheet names;
- the exact backup warning that uninstalling the extension or clearing browser
  data may remove local records;
- an explicit statement that version one cannot import the exported file or
  synchronize it with Google.

Preserve the existing authorization, captcha, privacy, diagnostics, and safe
testing warnings.

- [ ] **Step 4: Run the complete verification suite**

Run:

```bash
npm run check
npm run test:e2e
git diff --check
```

Expected:

- TypeScript reports no errors.
- All Vitest tests pass.
- WXT production build succeeds.
- All Playwright tests pass.
- `git diff --check` reports no whitespace errors.

- [ ] **Step 5: Manually inspect the built extension**

Load the unpacked build and verify:

1. A new profile defaults to “本地 Excel”.
2. Starting local mode does not open OAuth.
3. Captured candidates survive closing and reopening the side panel.
4. Exported Excel opens in Microsoft Excel or LibreOffice.
5. The workbook has exactly the three Chinese worksheets and matching headers.
6. Switching to Google stops a running workflow and exposes Google controls.
7. Switching back preserves the original local rows.

Record only pass/fail observations; never record tokens, API keys, email
addresses, or full authorization responses.

- [ ] **Step 6: Commit documentation and E2E coverage**

```bash
git add README.md tests/e2e/extension.spec.ts
git commit -m "docs: explain local Excel storage mode"
```

- [ ] **Step 7: Review final history and working tree**

Run:

```bash
git log --oneline -10
git status --short
```

Expected: the feature is represented by focused commits, and any remaining
modified/untracked files are identified as pre-existing user work rather than
silently staged or discarded.
