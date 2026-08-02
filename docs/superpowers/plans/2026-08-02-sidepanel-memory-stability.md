# Side Panel Memory Stability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the Tabbit side panel responsive with bounded renderer memory by polling only a lightweight overview and loading large datasets through page-specific, paginated APIs.

**Architecture:** A single-flight visibility-aware polling hook refreshes `UiOverviewSnapshot`. Library, publishing, and audit rows move behind validated page queries and are loaded only by their active page. IndexedDB summary counts use `count()` so overview refreshes never materialize all local stores.

**Tech Stack:** TypeScript 5.8, React 19, Chrome Manifest V3 runtime messaging, IndexedDB, Vitest 3, Testing Library, WXT 0.20.

## Global Constraints

- Do not change collection scoring, probing, publishing, permissions, or the storage schema.
- Do not delete or migrate existing local data.
- Default page size is 100; runtime input must reject page sizes below 1 or above 100.
- No automatic queueing, reprobe, publishing, form filling, or submission.
- Preserve unrelated `artifacts/` and `docs/audits/` working-tree contents.
- Production UI code must not poll legacy `getSnapshot`.

---

## File map

- Create `src/ui/hooks/useOverviewPolling.ts`: own the single-flight, visibility-aware polling lifecycle.
- Create `src/ui/paging.ts`: shared validated paging contracts and pure pagination helper.
- Modify `src/ui/api.ts`: replace monolithic UI snapshot reads with overview and detail-page contracts.
- Modify `src/platform/ui-controller.ts`: dispatch overview/detail actions and stop returning large rows in the overview.
- Modify `src/platform/collection-controller.ts`: filter and page library records before returning them to the UI.
- Modify `src/platform/publishing-controller.ts`: calculate overview metrics separately from paged queue rows.
- Modify `src/local/database.ts`: compute summaries with IndexedDB `count()`.
- Modify `src/ui/App.tsx`: consume the overview polling hook and pass only overview data to pages.
- Modify `src/ui/pages/LibraryPage.tsx`: load and paginate library records locally to the page.
- Modify `src/ui/pages/PublishingPage.tsx`: load queue or audit detail only for the selected publishing subview.
- Modify `src/ui/pages/AuditPage.tsx`: consume a paged audit result rather than the global snapshot.
- Modify `src/ui/styles.css`: add compact pager and page-local error states.
- Test in `tests/unit/local-database.test.ts`, `tests/unit/ui-controller.test.ts`, `tests/unit/collection-controller.test.ts`, `tests/unit/ui-api.test.ts`, and `tests/unit/ui.test.tsx`.

---

### Task 1: Count local records without materializing stores

**Files:**
- Create: `tests/unit/local-database.test.ts`
- Modify: `src/local/database.ts:205-214`

**Interfaces:**
- Consumes: `LocalDatabase.open(): Promise<IDBDatabase>`
- Produces: `LocalDatabase.summary(): Promise<LocalDataSummary>` backed only by `IDBObjectStore.count()`

- [ ] **Step 1: Write the failing behavior test**

```ts
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import {
  LOCAL_STORE_NAMES,
  LocalDatabase,
  transactionComplete,
} from '../../src/local/database';

describe('LocalDatabase summary', () => {
  it('counts every store without loading its rows', async () => {
    const database = new LocalDatabase(new IDBFactory());
    const connection = await database.open();
    const transaction = connection.transaction(
      Object.values(LOCAL_STORE_NAMES),
      'readwrite',
    );
    for (const name of Object.values(LOCAL_STORE_NAMES)) {
      transaction.objectStore(name).put({ id: `${name}-1` });
    }
    await transactionComplete(transaction);
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');

    await expect(database.summary()).resolves.toEqual({
      queue: 1,
      published: 1,
      domains: 1,
      collectionTasks: 1,
      library: 1,
    });
    expect(getAll).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run the test and verify RED**

Run: `npx vitest run tests/unit/local-database.test.ts`

Expected: FAIL because `summary()` calls `snapshot()` and invokes `getAll()`.

- [ ] **Step 3: Implement count-only summary**

```ts
async summary(): Promise<LocalDataSummary> {
  const database = await this.open();
  const transaction = database.transaction(
    Object.values(LOCAL_STORE_NAMES),
    'readonly',
  );
  const done = transactionComplete(transaction);
  const counts = Object.fromEntries(await Promise.all(
    Object.entries(LOCAL_STORE_NAMES).map(async ([key, storeName]) => [
      key,
      await requestResult(transaction.objectStore(storeName).count()),
    ]),
  )) as unknown as LocalDataSummary;
  await done;
  return counts;
}
```

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npx vitest run tests/unit/local-database.test.ts tests/unit/local-repositories.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/local/database.ts tests/unit/local-database.test.ts
git commit -m "perf: count local records without loading rows"
```

---

### Task 2: Add bounded paging contracts and controller queries

**Files:**
- Create: `src/ui/paging.ts`
- Modify: `src/ui/api.ts`
- Modify: `src/platform/collection-controller.ts`
- Modify: `src/platform/publishing-controller.ts`
- Modify: `src/platform/ui-controller.ts`
- Test: `tests/unit/collection-controller.test.ts`
- Test: `tests/unit/ui-controller.test.ts`

**Interfaces:**
- Produces: `PageQuery`, `PagedResult<T>`, `LibraryPageQuery`, `LibraryPageResult`
- Produces: `CollectionController.libraryPage(projectId, query)`
- Produces: `PublishingController.page(projectId, query)`
- Produces: `UiController.dispatch('getLibraryPage' | 'getPublishingPage' | 'getAuditPage', payload)`

- [ ] **Step 1: Add a failing filtered-library-page test**

```ts
it('returns a bounded filtered library page with total metadata', async () => {
  const records = Array.from({ length: 130 }, (_, index) => ({
    id: `row-${index}`,
    projectId: 'project-1',
    collectionTaskId: index < 120 ? 'task-a' : 'task-b',
    targetDomain: 'target.example',
    state: index % 2 === 0 ? 'eligible' : 'ineligible',
    filterReason: index % 2 === 0 ? '' : 'not_blog',
    sourceUrl: `https://source.example/${index}`,
  }));
  const controller = new CollectionController({
    collection: {
      libraryRecords: vi.fn().mockResolvedValue(records),
    } as never,
    mirror: {} as never,
  });

  const result = await controller.libraryPage('project-1', {
    page: 0,
    pageSize: 100,
    taskId: 'task-a',
    state: 'eligible',
    targetDomain: '',
    filterReason: '',
  });

  expect(result.total).toBe(60);
  expect(result.rows).toHaveLength(60);
  expect(result.rows.every(({ state }) => state === 'eligible')).toBe(true);
});
```

- [ ] **Step 2: Run and verify RED**

Run: `npx vitest run tests/unit/collection-controller.test.ts`

Expected: FAIL because `libraryPage` does not exist.

- [ ] **Step 3: Implement validated pure paging**

```ts
export interface PageQuery {
  page: number;
  pageSize: number;
}

export interface PagedResult<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface LibraryPageQuery extends PageQuery {
  taskId: string;
  state: string;
  targetDomain: string;
  filterReason: string;
}

export interface LibraryPageResult
extends PagedResult<BacklinkLibraryRecord> {
  targetDomains: string[];
  filterReasons: string[];
}

export type PublishingPageResult = PagedResult<BacklinkQueueRow>;
export type AuditPageResult = PagedResult<AuditItem>;

export function validatePageQuery(query: PageQuery): PageQuery {
  if (!Number.isInteger(query.page) || query.page < 0) {
    throw new Error('页码必须是非负整数');
  }
  if (
    !Number.isInteger(query.pageSize)
    || query.pageSize < 1
    || query.pageSize > 100
  ) {
    throw new Error('每页数量必须在 1 到 100 之间');
  }
  return query;
}

export function pageRows<T>(
  rows: T[],
  query: PageQuery,
): PagedResult<T> {
  const { page, pageSize } = validatePageQuery(query);
  const offset = page * pageSize;
  return {
    rows: rows.slice(offset, offset + pageSize),
    total: rows.length,
    page,
    pageSize,
  };
}
```

- [ ] **Step 4: Implement page-specific controller methods**

```ts
async libraryPage(
  projectId: string,
  query: LibraryPageQuery,
): Promise<LibraryPageResult> {
  const all = projectId
    ? await this.options.collection.libraryRecords(projectId)
    : [];
  const filtered = all.filter((record) => (
    (!query.taskId || record.collectionTaskId === query.taskId)
    && (!query.state || record.state === query.state)
    && (!query.targetDomain || record.targetDomain === query.targetDomain)
    && (!query.filterReason || record.filterReason === query.filterReason)
  ));
  return {
    ...pageRows(filtered, query),
    targetDomains: [...new Set(all.map(({ targetDomain }) => targetDomain))]
      .sort(),
    filterReasons: [...new Set(all.map(({ filterReason }) => filterReason)
      .filter(Boolean))].sort(),
  };
}
```

Add `getLibraryPage`, `getPublishingPage`, and `getAuditPage` dispatcher cases.
Each dispatcher resolves the active project from settings, validates the query,
filters by project ID, and returns only the requested page. Audit items are
mapped through the existing redacted `AuditItem` shape before pagination.

- [ ] **Step 5: Add runtime-boundary validation tests**

```ts
await expect(controller.dispatch('getLibraryPage', {
  page: 0,
  pageSize: 101,
  taskId: '',
  state: '',
  targetDomain: '',
  filterReason: '',
})).rejects.toThrow('每页数量必须在 1 到 100 之间');
```

- [ ] **Step 6: Run focused controller tests**

Run: `npx vitest run tests/unit/collection-controller.test.ts tests/unit/ui-controller.test.ts`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/ui/paging.ts src/ui/api.ts src/platform/collection-controller.ts src/platform/publishing-controller.ts src/platform/ui-controller.ts tests/unit/collection-controller.test.ts tests/unit/ui-controller.test.ts
git commit -m "feat: add bounded side-panel detail pages"
```

---

### Task 3: Make the overview response lightweight

**Files:**
- Modify: `src/ui/api.ts`
- Modify: `src/platform/ui-controller.ts`
- Modify: `src/platform/publishing-controller.ts`
- Modify: `tests/unit/ui-controller.test.ts`
- Modify: `tests/unit/ui-api.test.ts`

**Interfaces:**
- Produces: `UiOverviewSnapshot`
- Produces: `UiApi.getOverview(): Promise<UiOverviewSnapshot>`
- Produces: runtime action `getOverview`
- Removes production polling dependency on `getSnapshot`

- [ ] **Step 1: Write the failing overview-boundary test**

```ts
it('returns overview metrics without detail rows or audit contents', async () => {
  const result = await controller.dispatch('getOverview');

  expect(result).not.toHaveProperty('library');
  expect(result).not.toHaveProperty('audits');
  expect(result).not.toHaveProperty('publishing.rows');
  expect(result).toMatchObject({
    publishing: {
      metrics: expect.objectContaining({ pending: 1 }),
      auditCount: 0,
    },
  });
});
```

- [ ] **Step 2: Run and verify RED**

Run: `npx vitest run tests/unit/ui-controller.test.ts tests/unit/ui-api.test.ts`

Expected: FAIL because only monolithic `getSnapshot` exists.

- [ ] **Step 3: Define the bounded overview contract**

```ts
export interface UiOverviewSnapshot {
  buildId: string;
  activeProjectId: string;
  storageModeSupported: boolean;
  connectionError?: string;
  localData: LocalDataSummary;
  collection: CollectionSnapshot;
  publishing: Omit<PublishingSnapshot, 'rows'> & { auditCount: number };
  projects: ProjectConfig[];
  settings: UiSettingsSnapshot;
}
```

Keep reusable settings and metric types named independently so detail-page
contracts do not import the legacy snapshot.

- [ ] **Step 4: Split `UiController.overview()` from detail reads**

`overview()` reads settings, projects, local counts, task summaries, publishing
metrics/current task, and `audits.list()` only long enough to compute the active
project's `auditCount`. It never includes audit objects or library rows in its
return value. Publishing metrics may scan queue rows inside the background
process, but queue rows do not cross the runtime boundary.

- [ ] **Step 5: Route the UI API to `getOverview`**

```ts
return {
  getOverview: () => send('getOverview'),
  getLibraryPage: (query) => send('getLibraryPage', query),
  getPublishingPage: (query) => send('getPublishingPage', query),
  getAuditPage: (query) => send('getAuditPage', query),
  // existing mutation methods remain unchanged
};
```

- [ ] **Step 6: Run focused tests**

Run: `npx vitest run tests/unit/ui-controller.test.ts tests/unit/ui-api.test.ts`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/ui/api.ts src/platform/ui-controller.ts src/platform/publishing-controller.ts tests/unit/ui-controller.test.ts tests/unit/ui-api.test.ts
git commit -m "refactor: separate overview from side-panel details"
```

---

### Task 4: Add single-flight visibility-aware polling

**Files:**
- Create: `src/ui/hooks/useOverviewPolling.ts`
- Modify: `src/ui/App.tsx`
- Modify: `tests/unit/ui.test.tsx`

**Interfaces:**
- Consumes: `load(): Promise<UiOverviewSnapshot>`
- Produces: `useOverviewPolling(load)` returning `{ snapshot, error, refresh }`

- [ ] **Step 1: Write the pending-request regression test**

```ts
it('never overlaps overview refresh requests', async () => {
  vi.useFakeTimers();
  let resolveFirst!: (value: UiOverviewSnapshot) => void;
  const api = fakeApi();
  api.getOverview = vi.fn()
    .mockImplementationOnce(() => new Promise((resolve) => {
      resolveFirst = resolve;
    }))
    .mockResolvedValue(overview);

  render(<App api={api} />);
  await act(async () => vi.advanceTimersByTime(10_000));
  expect(api.getOverview).toHaveBeenCalledOnce();

  resolveFirst(overview);
  await act(async () => {
    await Promise.resolve();
    vi.advanceTimersByTime(1_999);
  });
  expect(api.getOverview).toHaveBeenCalledOnce();
  await act(async () => vi.advanceTimersByTime(1));
  expect(api.getOverview).toHaveBeenCalledTimes(2);
});
```

- [ ] **Step 2: Run and verify RED**

Run: `npx vitest run tests/unit/ui.test.tsx -t "never overlaps"`

Expected: FAIL because the current `setInterval` starts overlapping requests.

- [ ] **Step 3: Implement the focused polling hook**

```ts
export function useOverviewPolling(
  load: () => Promise<UiOverviewSnapshot>,
): OverviewPollingState {
  const [snapshot, setSnapshot] = useState<UiOverviewSnapshot | null>(null);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const timer = useRef<number>();

  const refresh = useCallback(async (): Promise<boolean> => {
    const requestGeneration = generation.current;
    try {
      const value = await load();
      if (requestGeneration !== generation.current) return false;
      setSnapshot(normalizeOverview(value));
      setError('');
      return true;
    } catch (reason) {
      if (requestGeneration === generation.current) {
        setError(reason instanceof Error ? reason.message : '无法读取扩展状态');
      }
      return false;
    }
  }, [load]);

  useEffect(() => {
    let stopped = false;
    const poll = async () => {
      if (stopped || document.hidden) return;
      await refresh();
      if (!stopped && !document.hidden) {
        timer.current = window.setTimeout(poll, 2_000);
      }
    };
    const visibility = () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current);
      if (!document.hidden) void poll();
    };
    void poll();
    document.addEventListener('visibilitychange', visibility);
    return () => {
      stopped = true;
      generation.current += 1;
      if (timer.current !== undefined) window.clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [refresh]);

  return { snapshot, error, refresh };
}
```

- [ ] **Step 4: Add hidden/visible behavior test**

Set `document.hidden` through a configurable property, dispatch
`visibilitychange`, and assert no timer request occurs while hidden and one
immediate request occurs after becoming visible.

- [ ] **Step 5: Run UI polling tests**

Run: `npx vitest run tests/unit/ui.test.tsx -t "overview|poll|hidden|visible"`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/ui/hooks/useOverviewPolling.ts src/ui/App.tsx tests/unit/ui.test.tsx
git commit -m "fix: serialize side-panel overview polling"
```

---

### Task 5: Load library details only on the Library page

**Files:**
- Modify: `src/ui/pages/LibraryPage.tsx`
- Modify: `src/ui/App.tsx`
- Modify: `src/ui/styles.css`
- Modify: `tests/unit/ui.test.tsx`

**Interfaces:**
- Consumes: `UiApi.getLibraryPage(query): Promise<LibraryPageResult>`
- Produces: a page-local library loader with page, filters, retained rows, retry

- [ ] **Step 1: Write the page-activation test**

```ts
it('loads library rows only after opening the Library page', async () => {
  const api = fakeApi();
  render(<App api={api} />);
  await screen.findByRole('heading', { name: '外链采集' });
  expect(api.getLibraryPage).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: '外链库' }));
  await waitFor(() => expect(api.getLibraryPage).toHaveBeenCalledWith({
    page: 0,
    pageSize: 100,
    taskId: expect.any(String),
    state: 'eligible',
    targetDomain: '',
    filterReason: '',
  }));
});
```

- [ ] **Step 2: Run and verify RED**

Run: `npx vitest run tests/unit/ui.test.tsx -t "loads library rows only"`

Expected: FAIL because library rows currently come from the global snapshot.

- [ ] **Step 3: Implement the page-local loader**

`LibraryPage` stores `LibraryPageResult | null`, `loading`, and `detailError`.
Its effect increments a request generation, calls `getLibraryPage`, retains
the previous successful result on error, and resets `page` to zero when a
filter changes. The existing selection logic only sees current-page rows.

- [ ] **Step 4: Add pager controls**

Render `上一页`, `下一页`, and `第 N / M 页`. Disable boundaries from
`total`, `page`, and `pageSize`. Do not add an unbounded “show all” option.

- [ ] **Step 5: Add the retained-data error test**

Resolve the first page, reject the next request, and assert the old row stays
visible beside a page-local error and `重试` button while primary navigation
remains enabled.

- [ ] **Step 6: Run Library UI tests**

Run: `npx vitest run tests/unit/ui.test.tsx -t "library|外链库"`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/ui/pages/LibraryPage.tsx src/ui/App.tsx src/ui/styles.css tests/unit/ui.test.tsx
git commit -m "feat: page side-panel library records"
```

---

### Task 6: Load publishing and audit details only on demand

**Files:**
- Modify: `src/ui/pages/PublishingPage.tsx`
- Modify: `src/ui/pages/AuditPage.tsx`
- Modify: `src/ui/App.tsx`
- Modify: `tests/unit/ui.test.tsx`

**Interfaces:**
- Consumes: `UiApi.getPublishingPage(query)`
- Consumes: `UiApi.getAuditPage(query)`
- Consumes: `UiApi.getAuditItem(id)`
- Produces: page-local queue/audit loaders that reuse the shared pager

- [ ] **Step 1: Write publishing subview activation tests**

```ts
it('loads only the active publishing subview', async () => {
  const api = fakeApi();
  render(<App api={api} />);
  await screen.findByRole('heading', { name: '外链采集' });
  fireEvent.click(screen.getByRole('button', { name: /^发布/ }));

  await waitFor(() => expect(api.getPublishingPage).toHaveBeenCalledWith({
    page: 0,
    pageSize: 100,
  }));
  expect(api.getAuditPage).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('tab', { name: /待审核/ }));
  await waitFor(() => expect(api.getAuditPage).toHaveBeenCalledWith({
    page: 0,
    pageSize: 100,
  }));
});
```

- [ ] **Step 2: Run and verify RED**

Run: `npx vitest run tests/unit/ui.test.tsx -t "active publishing subview"`

Expected: FAIL because publishing rows and audits currently come from the
global snapshot.

- [ ] **Step 3: Implement queue and audit page-local loaders**

The queue subview renders `PublishingPageResult.rows`. The audit subview passes
`AuditPageResult` to `AuditPage`. Mutating audit actions refresh the overview
and the active audit page; publishing toggle refreshes only the overview.

- [ ] **Step 4: Preserve permission-safe mutation behavior**

`fillAudit` and `verifyAudit` fetch one selected audit by ID through
`getAuditItem` before requesting its origin permission:

```ts
const auditItem = (id: string) => send<AuditItem>('getAuditItem', { id });

fillAudit: async (id, comment) => {
  const audit = await auditItem(id);
  await requireOrigins([originPattern(audit.url)]);
  await send('fillAudit', { id, comment });
},
verifyAudit: async (id) => {
  const audit = await auditItem(id);
  await requireOrigins([originPattern(audit.url)]);
  await send('verifyAudit', { id });
},
```

The controller dispatcher resolves `getAuditItem` from the existing
`AuditStore.get(id)` method and maps it to `AuditItem`; a missing ID throws
`Audit not found: <id>`. No monolithic snapshot read is used for authorization.

- [ ] **Step 5: Run publishing and audit UI/API tests**

Run: `npx vitest run tests/unit/ui.test.tsx tests/unit/ui-api.test.ts -t "publishing|audit|审核|发布"`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/ui/pages/PublishingPage.tsx src/ui/pages/AuditPage.tsx src/ui/App.tsx src/ui/api.ts tests/unit/ui.test.tsx tests/unit/ui-api.test.ts
git commit -m "feat: load publishing details on demand"
```

---

### Task 7: Remove the legacy polling path and verify the production build

**Files:**
- Modify: `src/ui/api.ts`
- Modify: `src/platform/ui-controller.ts`
- Modify: tests that still construct `UiSnapshot`
- Verify: `.output/chrome-mv3/manifest.json`

**Interfaces:**
- Production UI exposes only `getOverview` and bounded detail reads.
- Existing mutation API names remain unchanged.

- [ ] **Step 1: Prove production code no longer polls the legacy action**

Run:

```bash
rg -n "getSnapshot" src/ui src/platform
```

Expected: no production polling call; any temporary compatibility dispatcher
is removed before commit.

- [ ] **Step 2: Run TypeScript and the complete test suite**

Run: `npx tsc --noEmit && npx vitest run`

Expected: TypeScript succeeds and all tests pass.

- [ ] **Step 3: Build the Chrome production extension**

Run: `npm run build`

Expected: WXT build succeeds and emits `.output/chrome-mv3`.

- [ ] **Step 4: Verify compiled build identity**

Run: `npm run verify:build-sync`

Expected: manifest, background, and side-panel build identifiers match.

- [ ] **Step 5: Commit the completed refactor**

```bash
git add src tests
git commit -m "fix: bound side-panel memory usage"
```

- [ ] **Step 6: Reload and observe in Tabbit**

Reload the unpacked extension from its existing path, open the side panel
without starting collection or publishing, and observe extension renderer RSS
and Crashpad for at least five minutes. Record:

- starting RSS;
- maximum RSS;
- ending RSS;
- Crashpad dump count before and after;
- visible build ID.

Expected: memory remains bounded, the side panel stays open, and no new crash
dump appears.

- [ ] **Step 7: Final repository check**

Run:

```bash
git status --short --branch
git log --oneline --decorate -8
```

Expected: implementation commits are on local `main`; only the pre-existing
untracked `artifacts/` and `docs/audits/` paths remain. Do not push
`origin/main` without a new explicit instruction.
