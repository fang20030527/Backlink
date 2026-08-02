# Collection Task Delete Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users delete one non-running collection task at a time without deleting linked library or publishing data, and show collection tasks newest first.

**Architecture:** Extend the backend-neutral collection task store with an ID-based remove operation, implement it for IndexedDB and Google Sheets, and expose it through the existing service/controller/runtime UI action chain. Enforce the running-state guard in `CollectionService`, sort copies of task arrays in `CollectionController.snapshot`, and keep confirmation plus visual feedback in `CollectionPage`.

**Tech Stack:** TypeScript, React 19, Chrome Extension MV3/WXT, IndexedDB, Google Sheets v4 API, Vitest, Testing Library.

## Global Constraints

- Delete only the selected `collection_tasks` record identified by its full task ID.
- Preserve all `backlink_library`, `backlink_queue`, published log, audit, project, and settings records.
- Reject deletion for `collecting` and `probing`; do not implicitly stop an active task.
- Permit deletion for `draft`, `paused`, `needs_attention`, `completed`, `stopped`, and `failed`.
- Sort tasks by `createdAt` descending and then full task ID descending.
- Keep behavior consistent between local IndexedDB and Google Sheets storage modes.
- Use one RED→GREEN test cycle at a time; do not batch all tests before implementation.

---

## File Structure

- `src/collection/contracts.ts`: backend-neutral task-store removal interface.
- `src/local/repositories.ts`: IndexedDB task deletion by primary key.
- `src/sheets/schema.ts`: Google Sheets value-range clearing contract.
- `src/sheets/client.ts`: Sheets v4 `:clear` HTTP request.
- `src/sheets/repositories.ts`: locate a collection task by full ID and clear exactly that row.
- `src/collection/service.ts`: deletion policy and orchestration.
- `src/platform/collection-controller.ts`: UI-facing delete delegation and newest-first task snapshot.
- `src/platform/ui-controller.ts`: runtime action dispatch.
- `src/ui/api.ts`: typed UI API and runtime message sender.
- `src/ui/pages/CollectionPage.tsx`: trash button, confirmation, busy/error flow.
- `src/ui/styles.css`: task header control grouping and trash-button styling.
- `tests/unit/local-repositories.test.ts`: local deletion without library cascade.
- `tests/unit/sheets.test.ts`: Sheets row clearing and HTTP endpoint behavior.
- `tests/integration/collection-workflow.test.ts`: service deletion guards and data boundary.
- `tests/unit/collection-controller.test.ts`: delete delegation and deterministic newest-first ordering.
- `tests/unit/ui-controller.test.ts`: runtime action routing.
- `tests/unit/ui-api.test.ts`: UI message payload.
- `tests/unit/ui.test.tsx`: user confirmation, cancellation, disabled active-task action, refresh, and errors.

---

### Task 1: Backend-neutral task removal for local and Sheets storage

**Files:**
- Modify: `src/collection/contracts.ts`
- Modify: `src/local/repositories.ts`
- Modify: `src/sheets/schema.ts`
- Modify: `src/sheets/client.ts`
- Modify: `src/sheets/repositories.ts`
- Test: `tests/unit/local-repositories.test.ts`
- Test: `tests/unit/sheets.test.ts`
- Modify: `tests/unit/workflow-store-provider.test.ts`

**Interfaces:**
- Consumes: existing `CollectionTaskStore.save/get/list` and `SheetsApi` value operations.
- Produces: `CollectionTaskStore.remove(id: string): Promise<void>` and `SheetsApi.clearValues(spreadsheetId: string, range: string): Promise<void>`.

- [ ] **Step 1: Write one failing local-storage behavior test**

Add a test that saves two tasks and one linked library record, calls the public store interface, and verifies only the selected task disappears:

```ts
it('removes one collection task without deleting linked library records', async () => {
  const { stores } = localStores();
  const otherTask = {
    ...collectionTask,
    id: 'collection-2',
    createdAt: '2026-07-30T00:02:00.000Z',
  };
  await stores.collectionTasks.save(collectionTask);
  await stores.collectionTasks.save(otherTask);
  await stores.library.upsert([libraryRow]);

  await stores.collectionTasks.remove(collectionTask.id);

  await expect(stores.collectionTasks.list()).resolves.toEqual([otherTask]);
  await expect(stores.library.get(libraryRow.id)).resolves.toEqual(libraryRow);
});
```

- [ ] **Step 2: Run the local test and verify RED**

Run:

```bash
npx vitest run tests/unit/local-repositories.test.ts -t "removes one collection task"
```

Expected: TypeScript or runtime failure because `CollectionTaskStore.remove` does not exist.

- [ ] **Step 3: Add the store contract and minimal IndexedDB implementation**

Extend the contract:

```ts
export interface CollectionTaskStore {
  save(task: CollectionTask): Promise<void>;
  get(id: string): Promise<CollectionTask | null>;
  list(projectId?: string): Promise<CollectionTask[]>;
  remove(id: string): Promise<void>;
}
```

Add to `LocalCollectionTaskRepository`:

```ts
async remove(id: string): Promise<void> {
  await transact(
    this.database,
    LOCAL_STORE_NAMES.collectionTasks,
    'readwrite',
    async (store) => {
      store.delete(id);
    },
  );
}
```

- [ ] **Step 4: Run the local test and verify GREEN**

Run:

```bash
npx vitest run tests/unit/local-repositories.test.ts -t "removes one collection task"
```

Expected: PASS.

- [ ] **Step 5: Write one failing Sheets repository behavior test**

Extend `MemorySheetsApi` with a recorded `clears` array and a `clearValues` method that blanks the addressed data row. Add:

```ts
it('clears only the matching collection task row', async () => {
  const api = new MemorySheetsApi(['collection_tasks']);
  const tasks = new CollectionTaskRepository(api, 'sheet-1');
  const otherTask = { ...collectionTask, id: 'collection-2' };
  await tasks.save(collectionTask);
  await tasks.save(otherTask);

  await tasks.remove(collectionTask.id);

  await expect(tasks.list()).resolves.toEqual([otherTask]);
  expect(api.clears).toEqual(['collection_tasks!A2:R2']);
});
```

- [ ] **Step 6: Run the Sheets repository test and verify RED**

Run:

```bash
npx vitest run tests/unit/sheets.test.ts -t "clears only the matching collection task row"
```

Expected: failure because `SheetsApi.clearValues` and `CollectionTaskRepository.remove` are not implemented.

- [ ] **Step 7: Implement exact Sheets row clearing**

Add to `SheetsApi`:

```ts
clearValues(spreadsheetId: string, range: string): Promise<void>;
```

Add to `CollectionTaskRepository`:

```ts
async remove(id: string): Promise<void> {
  const indexed = (await this.readIndexed())
    .find(({ value }) => value.id === id);
  if (!indexed) throw new Error(`Collection task not found: ${id}`);
  await this.api.clearValues(
    this.spreadsheetId,
    `collection_tasks!A${indexed.rowNumber}:R${indexed.rowNumber}`,
  );
}
```

Update `MemorySheetsApi` with the same public method. The fake must replace the selected table row with `[]`, not splice it, so row numbers remain stable. Add `clearValues: vi.fn()` to the `googleApi()` fake in `tests/unit/workflow-store-provider.test.ts` so it continues to satisfy the complete `SheetsApi` contract.

- [ ] **Step 8: Run the Sheets repository test and verify GREEN**

Run:

```bash
npx vitest run tests/unit/sheets.test.ts -t "clears only the matching collection task row"
```

Expected: PASS.

- [ ] **Step 9: Write one failing Sheets HTTP adapter test**

```ts
it('clears a value range through the Sheets v4 endpoint', async () => {
  const client = {
    request: vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ clearedRange: 'collection_tasks!A2:R2' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )),
  };
  const api = new GoogleSheetsApi(client);

  await api.clearValues('sheet-1', 'collection_tasks!A2:R2');

  expect(client.request).toHaveBeenCalledWith(
    '/v4/spreadsheets/sheet-1/values/collection_tasks!A2%3AR2:clear',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    },
  );
});
```

- [ ] **Step 10: Run the HTTP adapter test and verify RED**

Run:

```bash
npx vitest run tests/unit/sheets.test.ts -t "clears a value range"
```

Expected: failure because `GoogleSheetsApi.clearValues` does not exist.

- [ ] **Step 11: Implement the Sheets v4 clear call**

Add:

```ts
async clearValues(
  spreadsheetId: string,
  range: string,
): Promise<void> {
  await this.json(
    `/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}:clear`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    },
  );
}
```

- [ ] **Step 12: Run storage tests and commit**

Run:

```bash
npx vitest run tests/unit/local-repositories.test.ts tests/unit/sheets.test.ts tests/unit/workflow-store-provider.test.ts
```

Expected: all tests PASS.

Commit:

```bash
git add src/collection/contracts.ts src/local/repositories.ts src/sheets/schema.ts src/sheets/client.ts src/sheets/repositories.ts tests/unit/local-repositories.test.ts tests/unit/sheets.test.ts tests/unit/workflow-store-provider.test.ts
git commit -m "feat: remove individual collection task records"
```

---

### Task 2: Service deletion policy and newest-first controller snapshot

**Files:**
- Modify: `src/collection/service.ts`
- Modify: `src/platform/collection-controller.ts`
- Test: `tests/integration/collection-workflow.test.ts`
- Create: `tests/unit/collection-controller.test.ts`

**Interfaces:**
- Consumes: `CollectionTaskStore.remove(id)` from Task 1.
- Produces: `CollectionService.delete(taskId: string): Promise<void>` and `CollectionController.deleteCollection(taskId: string): Promise<void>`.

- [ ] **Step 1: Write one failing service deletion test**

Add a public-interface integration test using the existing `harness()` and `drainCollection()` helpers:

```ts
it('deletes a stopped task and preserves its library records', async () => {
  const { service, stores } = await harness();
  const task = await service.create({
    projectId: 'project-1',
    targetDomains: ['target.example'],
    maxRows: 100,
    maxPages: 5,
  });
  await service.start(task.id, 42);
  await drainCollection(service, task.id);
  const libraryBefore = await stores.library.list('project-1');
  expect(libraryBefore).toHaveLength(1);

  await service.delete(task.id);

  await expect(service.get(task.id)).rejects.toThrow('Collection task not found');
  await expect(stores.library.list('project-1')).resolves.toEqual(libraryBefore);
});
```

- [ ] **Step 2: Run the service test and verify RED**

Run:

```bash
npx vitest run tests/integration/collection-workflow.test.ts -t "deletes a stopped task"
```

Expected: failure because `CollectionService.delete` does not exist.

- [ ] **Step 3: Implement minimal service deletion**

Add:

```ts
async delete(taskId: string): Promise<void> {
  const { stores } = await this.resolveStores();
  const task = await this.requiredTask(stores, taskId);
  if (ACTIVE_STATUSES.includes(task.status)) {
    throw new Error('采集任务正在运行，请先停止后再删除');
  }
  await stores.collectionTasks.remove(taskId);
}
```

- [ ] **Step 4: Run the stopped-task test and verify GREEN**

Run:

```bash
npx vitest run tests/integration/collection-workflow.test.ts -t "deletes a stopped task"
```

Expected: PASS.

- [ ] **Step 5: Write then run one active-task guard test**

```ts
it.each(['collecting', 'probing'] as const)(
  'rejects deletion while a task is %s',
  async (status) => {
    const { service, stores } = await harness();
    const task = await service.create({
      projectId: 'project-1',
      targetDomains: ['target.example'],
      maxRows: 100,
      maxPages: 5,
    });
    await stores.collectionTasks.save({ ...task, status });

    await expect(service.delete(task.id)).rejects.toThrow(
      '采集任务正在运行，请先停止后再删除',
    );
    await expect(stores.collectionTasks.get(task.id)).resolves.not.toBeNull();
  },
);
```

Run:

```bash
npx vitest run tests/integration/collection-workflow.test.ts -t "rejects deletion while"
```

Expected: PASS with the minimal service guard already present. If fixture wiring exposes a missing behavior, add only the smallest service change required and rerun.

- [ ] **Step 6: Write one failing controller ordering/delegation test**

Create a focused controller test with a complete task fixture and `{} as never` for the unused mirror driver:

```ts
const baseTask: CollectionTask = {
  id: 'task-base',
  projectId: 'project-1',
  provider: 'semrush',
  targetDomains: ['target.example'],
  currentTargetIndex: 0,
  currentPage: 1,
  workOrigin: '',
  maxRows: 100,
  maxPages: 5,
  status: 'completed',
  resumeStatus: '',
  pauseReason: '',
  capturedCount: 0,
  filteredCount: 0,
  eligibleCount: 0,
  consecutiveEmptyPages: 0,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
};

it('returns newest tasks first with deterministic ID tie-breaking', async () => {
  const tasks = [
    { ...baseTask, id: 'task-a', createdAt: '2026-08-01T01:00:00.000Z' },
    { ...baseTask, id: 'task-c', createdAt: '2026-08-02T01:00:00.000Z' },
    { ...baseTask, id: 'task-b', createdAt: '2026-08-02T01:00:00.000Z' },
  ];
  const collection = {
    list: vi.fn().mockResolvedValue(tasks),
    delete: vi.fn().mockResolvedValue(undefined),
  };
  const controller = new CollectionController({
    collection: collection as never,
    mirror: {} as never,
  });

  await expect(controller.snapshot('project-1', false)).resolves.toMatchObject({
    tasks: [
      { id: 'task-c' },
      { id: 'task-b' },
      { id: 'task-a' },
    ],
  });
  await controller.deleteCollection('task-b');
  expect(collection.delete).toHaveBeenCalledWith('task-b');
  expect(tasks.map(({ id }) => id)).toEqual(['task-a', 'task-c', 'task-b']);
});
```

- [ ] **Step 7: Run the controller test and verify RED**

Run:

```bash
npx vitest run tests/unit/collection-controller.test.ts
```

Expected: failure because the snapshot is not sorted and `deleteCollection` is missing.

- [ ] **Step 8: Implement controller delegation and non-mutating ordering**

Add:

```ts
deleteCollection(taskId: string): Promise<void> {
  return this.options.collection.delete(taskId);
}
```

In `snapshot`, sort a copy:

```ts
const tasks = projectId
  ? await this.options.collection.list(projectId)
  : [];
return {
  running,
  tasks: [...tasks].sort((left, right) => (
    right.createdAt.localeCompare(left.createdAt)
    || right.id.localeCompare(left.id)
  )),
  selectedTab: this.selectedTab,
  locatorHealth: this.selectedTab
    ? await this.locatorHealth(this.selectedTab.origin)
    : null,
};
```

- [ ] **Step 9: Run service/controller tests and commit**

Run:

```bash
npx vitest run tests/integration/collection-workflow.test.ts tests/unit/collection-controller.test.ts
```

Expected: all tests PASS.

Commit:

```bash
git add src/collection/service.ts src/platform/collection-controller.ts tests/integration/collection-workflow.test.ts tests/unit/collection-controller.test.ts
git commit -m "feat: guard task deletion and sort newest first"
```

---

### Task 3: Runtime delete action

**Files:**
- Modify: `src/platform/ui-controller.ts`
- Modify: `src/ui/api.ts`
- Modify: `tests/unit/ui-controller.test.ts`
- Modify: `tests/unit/ui-api.test.ts`
- Modify: `tests/unit/ui.test.tsx` (fake `UiApi` conformance only)

**Interfaces:**
- Consumes: `CollectionController.deleteCollection(taskId)` from Task 2.
- Produces: `UiApi.deleteCollection(taskId: string): Promise<void>` and runtime action `deleteCollection` with payload `{ taskId: string }`.

- [ ] **Step 1: Write one failing UI-controller dispatch test**

```ts
it('dispatches deletion with the full collection task ID', async () => {
  const deleteCollection = vi.fn().mockResolvedValue(undefined);
  const controller = createController({
    collection: { deleteCollection } as never,
  });

  await controller.dispatch('deleteCollection', {
    taskId: 'full-task-id-123456',
  });

  expect(deleteCollection).toHaveBeenCalledWith('full-task-id-123456');
});
```

- [ ] **Step 2: Run the dispatch test and verify RED**

Run:

```bash
npx vitest run tests/unit/ui-controller.test.ts -t "dispatches deletion"
```

Expected: `Unknown UI action: deleteCollection`.

- [ ] **Step 3: Add the controller action**

Add beside the other collection actions:

```ts
case 'deleteCollection': return this.requireCollection().deleteCollection(
  this.idFrom(payload, 'taskId'),
);
```

- [ ] **Step 4: Run the dispatch test and verify GREEN**

Run:

```bash
npx vitest run tests/unit/ui-controller.test.ts -t "dispatches deletion"
```

Expected: PASS.

- [ ] **Step 5: Write one failing runtime UI API test**

```ts
it('sends the full task ID for collection deletion', async () => {
  const api = createRuntimeUiApi();

  await api.deleteCollection('full-task-id-123456');

  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
    type: 'UI_ACTION',
    action: 'deleteCollection',
    payload: { taskId: 'full-task-id-123456' },
  });
});
```

- [ ] **Step 6: Run the UI API test and verify RED**

Run:

```bash
npx vitest run tests/unit/ui-api.test.ts -t "sends the full task ID"
```

Expected: failure because `UiApi.deleteCollection` does not exist.

- [ ] **Step 7: Add the typed UI method and runtime sender**

Extend `UiApi`:

```ts
deleteCollection(taskId: string): Promise<void>;
```

Add to `createRuntimeUiApi`:

```ts
deleteCollection: (taskId) => send('deleteCollection', { taskId }),
```

Update every in-repository fake `UiApi` with:

```ts
deleteCollection: vi.fn().mockResolvedValue(undefined),
```

- [ ] **Step 8: Run runtime API tests and commit**

Run:

```bash
npx vitest run tests/unit/ui-controller.test.ts tests/unit/ui-api.test.ts tests/unit/ui.test.tsx
```

Expected: all tests PASS.

Commit:

```bash
git add src/platform/ui-controller.ts src/ui/api.ts tests/unit/ui-controller.test.ts tests/unit/ui-api.test.ts tests/unit/ui.test.tsx
git commit -m "feat: expose collection task deletion to the UI"
```

---

### Task 4: Trash-button interaction and feedback

**Files:**
- Modify: `src/ui/pages/CollectionPage.tsx`
- Modify: `src/ui/styles.css`
- Modify: `tests/unit/ui.test.tsx`

**Interfaces:**
- Consumes: `UiApi.deleteCollection(taskId)` from Task 3 and existing `run`/ `onChanged` action flow.
- Produces: accessible per-task trash buttons and explicit confirmation behavior.

- [ ] **Step 1: Write one failing confirmed-delete UI test**

Use a terminal task and spy on `window.confirm`:

```ts
it('deletes the chosen task after explicit confirmation and refreshes', async () => {
  const api = fakeApi();
  const completed = {
    ...snapshot.collection.tasks[0]!,
    id: 'full-task-id-123456',
    targetDomains: ['pokerogue.io'],
    status: 'completed' as const,
  };
  vi.mocked(api.getSnapshot).mockResolvedValue({
    ...snapshot,
    collection: { ...snapshot.collection, tasks: [completed] },
  });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<App api={api} />);

  fireEvent.click(await screen.findByRole('button', {
    name: '删除 pokerogue.io 任务 123456',
  }));

  await waitFor(() => expect(api.deleteCollection)
    .toHaveBeenCalledWith('full-task-id-123456'));
  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining(
    '只删除任务记录，外链库数据会保留',
  ));
  expect(api.getSnapshot).toHaveBeenCalledTimes(2);
});
```

- [ ] **Step 2: Run the confirmed-delete test and verify RED**

Run:

```bash
npx vitest run tests/unit/ui.test.tsx -t "deletes the chosen task"
```

Expected: no accessible delete button exists.

- [ ] **Step 3: Implement the minimal accessible trash action**

Add a focused handler:

```ts
function deleteTask(task: CollectionTask): void {
  const target = task.targetDomains[0] ?? '未命名目标';
  const shortId = task.id.slice(-6);
  const confirmed = window.confirm(
    `删除采集任务？\n\n目标：${target}\n任务：${shortId}\n\n只删除任务记录，外链库数据会保留。`,
  );
  if (!confirmed) return;
  void run(() => api.deleteCollection(task.id));
}
```

Render the status and button in a control group:

```tsx
<div className="task-row__controls">
  <span data-status={task.status}>
    {collectionStatusLabel(task.status)}
  </span>
  <button
    className="task-delete-button"
    type="button"
    aria-label={`删除 ${task.targetDomains[0] ?? '未命名目标'} 任务 ${task.id.slice(-6)}`}
    title={isRunning ? '请先停止任务再删除' : '删除任务'}
    disabled={busy || isRunning}
    onClick={() => deleteTask(task)}
  >
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M9 3h6l1 2h4v2H4V5h4l1-2Zm-2 6h10l-1 11H8L7 9Zm3 2v7h2v-7h-2Zm4 0v7h2v-7h-2Z" />
    </svg>
  </button>
</div>
```

Use `isRunning = task.status === 'collecting' || task.status === 'probing'`.

- [ ] **Step 4: Add the minimal layout and button styling**

```css
.task-row__controls {
  display: flex;
  align-items: center;
  gap: 6px;
}
.task-delete-button {
  display: grid;
  width: 28px;
  height: 28px;
  padding: 5px;
  place-items: center;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--muted);
}
.task-delete-button svg { width: 15px; height: 15px; fill: currentColor; }
.task-delete-button:hover:not(:disabled) {
  border-color: var(--ember);
  color: var(--ember);
}
```

- [ ] **Step 5: Run the confirmed-delete test and verify GREEN**

Run:

```bash
npx vitest run tests/unit/ui.test.tsx -t "deletes the chosen task"
```

Expected: PASS.

- [ ] **Step 6: Write and run one cancellation behavior test**

```ts
it('keeps the task when deletion confirmation is cancelled', async () => {
  const api = fakeApi();
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(<App api={api} />);

  fireEvent.click(await screen.findByRole('button', {
    name: /删除 .* 任务/,
  }));

  expect(api.deleteCollection).not.toHaveBeenCalled();
});
```

Run:

```bash
npx vitest run tests/unit/ui.test.tsx -t "confirmation is cancelled"
```

Expected: PASS.

- [ ] **Step 7: Write and run one active-task disabled-state test**

```ts
it('requires an active task to be stopped before deletion', async () => {
  const api = fakeApi();
  vi.mocked(api.getSnapshot).mockResolvedValue({
    ...snapshot,
    collection: {
      ...snapshot.collection,
      tasks: [{
        ...snapshot.collection.tasks[0]!,
        status: 'collecting',
      }],
    },
  });
  render(<App api={api} />);

  expect(await screen.findByRole('button', { name: /删除 .* 任务/ }))
    .toBeDisabled();
});
```

Run:

```bash
npx vitest run tests/unit/ui.test.tsx -t "stopped before deletion"
```

Expected: PASS.

- [ ] **Step 8: Write and run one storage-error feedback test**

```ts
it('keeps the task visible and reports a deletion failure', async () => {
  const api = fakeApi();
  vi.mocked(api.deleteCollection).mockRejectedValue(new Error('删除任务失败'));
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<App api={api} />);

  fireEvent.click(await screen.findByRole('button', { name: /删除 .* 任务/ }));

  expect(await screen.findByRole('alert')).toHaveTextContent('删除任务失败');
  expect(screen.getByRole('button', { name: /删除 .* 任务/ })).toBeVisible();
});
```

Run:

```bash
npx vitest run tests/unit/ui.test.tsx -t "reports a deletion failure"
```

Expected: PASS.

- [ ] **Step 9: Run UI tests and commit**

Run:

```bash
npx vitest run tests/unit/ui.test.tsx
```

Expected: all tests PASS.

Commit:

```bash
git add src/ui/pages/CollectionPage.tsx src/ui/styles.css tests/unit/ui.test.tsx
git commit -m "feat: add per-task trash controls"
```

---

### Task 5: Full regression and production build verification

**Files:**
- Modify only if required by a regression discovered below.

**Interfaces:**
- Consumes: completed Tasks 1–4.
- Produces: verified extension source and production bundle.

- [ ] **Step 1: Run focused feature tests**

Run:

```bash
npx vitest run tests/unit/local-repositories.test.ts tests/unit/sheets.test.ts tests/integration/collection-workflow.test.ts tests/unit/collection-controller.test.ts tests/unit/ui-controller.test.ts tests/unit/ui-api.test.ts tests/unit/ui.test.tsx
```

Expected: all tests PASS.

- [ ] **Step 2: Run the complete unit/integration suite**

Run:

```bash
npm test
```

Expected: all tests PASS with no unhandled errors.

- [ ] **Step 3: Run TypeScript and production build checks**

Run:

```bash
npx tsc --noEmit
npm run build
```

Expected: both commands exit 0 and WXT produces the Chrome MV3 bundle.

- [ ] **Step 4: Inspect the final diff**

Run:

```bash
git status --short
git diff --check
git diff --stat HEAD~4..HEAD
```

Expected: no whitespace errors; only task deletion, ordering, tests, styles, and the approved docs are changed.
