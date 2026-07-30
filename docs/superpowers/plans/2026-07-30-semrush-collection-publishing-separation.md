# Semrush Collection and Publishing Separation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add resumable Semrush mirror collection tasks and an external-link library while keeping comment publishing behind an explicit user-selected queue boundary.

**Architecture:** A new `src/collection/` domain owns task state, Semrush response parsing, filtering, ranking, and collection orchestration. Both IndexedDB and Google Sheets implement shared collection stores; the existing queue becomes publishing-only. Chrome platform adapters control one explicitly selected mirror tab and candidate probe tabs, while five Side Panel pages call narrow background controllers.

**Tech Stack:** TypeScript 5.8, React 19, WXT 0.20, Chrome/Edge Manifest V3 APIs, Zod 3, IndexedDB, Google Sheets API, Vitest 3, Testing Library, Playwright.

## Global Constraints

- First release supports Semrush only; do not expose Ahrefs in the new collection UI.
- Capture only responses whose URL contains `backlinks/webapi2` in the user-selected tab, frame, Origin, task, and capture session.
- Do not filter on Authority Score or Follow/Nofollow; retain both for display and export.
- Keep only text links that are active or new; reject inactive and lost links.
- Stop per target at the first of max rows, max pages, two consecutive pages with no new first-layer candidate, no next page, a user stop, or a recoverable mirror-page obstacle.
- Require at least one historical comment and a reliably parsed latest-comment date no older than two years.
- Prefer a website field; when absent and project policy permits, insert exactly one body link and never automatically resubmit another format.
- Collection completion must never start publishing. `collectionRunning` and `publishingRunning` are independent and default to `false` after migration.
- Run at most one `collecting` or `probing` task at a time; a second start must fail until the active task is paused or stopped.
- Do not bypass login, CAPTCHA, 403, consent, iframe forms, or site restrictions.
- Preserve unrelated dirty-worktree changes. Stage and commit only files listed in each task.
- Use TDD for every task: observe the focused test fail, make it pass, then run the related regression set.

---

## File Map

### New collection domain

- `src/collection/models.ts`: collection tasks, library records, capture rows, statuses, filter reasons.
- `src/collection/contracts.ts`: task/library stores, mirror driver, capture inbox, candidate probe interfaces.
- `src/collection/target-domains.ts`: normalize and validate multi-domain input.
- `src/collection/semrush-response.ts`: explicit endpoint matching, field aliases, value normalization, redacted raw metrics.
- `src/collection/semrush-filter.ts`: field and spam-domain decisions.
- `src/collection/url-ranking.ts`: URL eligibility, scoring, deterministic per-domain winner selection.
- `src/collection/transitions.ts`: legal collection task transitions.
- `src/collection/capture-inbox.ts`: bounded wait/resolve registry for one capture session.
- `src/collection/runner.ts`: one-task collection state machine.
- `src/collection/service.ts`: public create/start/pause/resume/stop/wake API.

### New Chrome platform boundaries

- `src/platform/mirror-injected.ts`: self-contained MAIN/ISOLATED-world injection functions.
- `src/platform/mirror-locators.ts`: mirror locator scoring, persistence, and validation.
- `src/platform/mirror-tab.ts`: selected-tab permission validation and query/pagination/picker driver.
- `src/platform/mirror-session-store.ts`: device-local active tab/session cursor.
- `src/platform/collection-controller.ts`: collection UI actions and snapshot.
- `src/platform/publishing-controller.ts`: publishing UI actions and snapshot.

### New UI and publishing units

- `src/ui/pages/CollectionPage.tsx`: collection form and task progress.
- `src/ui/pages/LibraryPage.tsx`: filters, selection, trace, queue handoff.
- `src/ui/pages/PublishingPage.tsx`: publishing queue plus embedded review view.
- `src/publish/link-renderer.ts`: deterministic single-link body rendering.
- `src/publish/handoff.ts`: eligible library record to idempotent publishing queue mapping.

### Existing files to modify

- Core/storage: `src/core/models.ts`, `src/storage/contracts.ts`, `src/platform/settings.ts`.
- Local persistence/export: `src/local/database.ts`, `src/local/repositories.ts`, `src/local/excel-export.ts`.
- Sheets persistence: `src/sheets/schema.ts`, `src/sheets/codecs.ts`, `src/sheets/repositories.ts`, `src/platform/workflow-store-provider.ts`.
- Candidate/publishing: `src/candidate/contracts.ts`, `src/candidate/analyze.ts`, `src/candidate/page-operations.ts`, `src/platform/candidate-tab.ts`, `src/publish/publisher.ts`, `src/publish/verify.ts`, `src/workflow/comment-generator.ts`, `src/ai/prompt.ts`, `src/ai/quality.ts`, `src/platform/workflow-service.ts`, `src/workflow/runner.ts`.
- Runtime/UI: `entrypoints/background.ts`, `src/platform/ui-controller.ts`, `src/ui/api.ts`, `src/ui/App.tsx`, `src/ui/components/ProjectForm.tsx`, `src/ui/pages/ProjectsPage.tsx`, `src/ui/pages/SettingsPage.tsx`, `src/ui/styles.css`, `README.md`.

---

### Task 1: Collection Domain Types, Settings Migration, and Transitions

**Files:**
- Create: `src/collection/models.ts`
- Create: `src/collection/contracts.ts`
- Create: `src/collection/target-domains.ts`
- Create: `src/collection/transitions.ts`
- Modify: `src/core/models.ts`
- Modify: `src/platform/settings.ts`
- Modify: `src/storage/contracts.ts`
- Test: `tests/unit/collection-models.test.ts`
- Test: `tests/unit/settings.test.ts`
- Test: `tests/unit/core.test.ts`

**Interfaces:**
- Produces: `CollectionTask`, `BacklinkLibraryRecord`, `CapturedSemrushRow`, `CollectionTaskStore`, `BacklinkLibraryStore`.
- Produces from `src/core/models.ts`: shared `LinkPlacement`.
- Produces: `normalizeTargetDomains(input: string): string[]`.
- Produces: `assertCollectionTransition(from, to): void`.
- Changes: `AppSettings.running` becomes `collectionRunning` and `publishingRunning`.
- Changes: `BacklinkQueueRow` gains `libraryRecordId`, `collectionTaskId`, and `linkPlacement`.

- [ ] **Step 1: Write failing domain and migration tests**

```ts
it('normalizes and deduplicates target domains', () => {
  expect(normalizeTargetDomains(
    'HTTPS://Example.com/path\nexample.com.\nsub.example.net',
  )).toEqual(['example.com', 'sub.example.net']);
});

it('rejects an invalid target without creating a partial list', () => {
  expect(() => normalizeTargetDomains('example.com\nnot a host')).toThrow(
    '无效目标域名：not a host',
  );
});

it('migrates legacy running to two paused workflows', async () => {
  const area = memoryStorage({ appSettings: { running: true } });
  const settings = await new SettingsStore(area).getAppSettings();
  expect(settings.collectionRunning).toBe(false);
  expect(settings.publishingRunning).toBe(false);
  expect(settings).not.toHaveProperty('running');
});

it('rejects an illegal completed-to-collecting transition', () => {
  expect(() => assertCollectionTransition('completed', 'collecting'))
    .toThrow('Illegal collection transition: completed -> collecting');
});
```

- [ ] **Step 2: Run focused tests and verify failure**

Run: `npx vitest run tests/unit/collection-models.test.ts tests/unit/settings.test.ts tests/unit/core.test.ts`

Expected: FAIL because the collection modules and split running fields do not exist.

- [ ] **Step 3: Add the collection types and legal state surface**

```ts
export type CollectionTaskStatus =
  | 'draft' | 'collecting' | 'paused' | 'probing' | 'completed'
  | 'needs_attention' | 'stopped' | 'failed';

export type LibraryState =
  | 'captured' | 'filtered_out' | 'awaiting_probe'
  | 'eligible' | 'ineligible';

export interface CollectionTask {
  id: string;
  projectId: string;
  provider: 'semrush';
  targetDomains: string[];
  currentTargetIndex: number;
  currentPage: number;
  workOrigin: string;
  maxRows: number;
  maxPages: number;
  status: CollectionTaskStatus;
  resumeStatus: 'collecting' | 'probing' | '';
  pauseReason: string;
  capturedCount: number;
  filteredCount: number;
  eligibleCount: number;
  consecutiveEmptyPages: number;
  createdAt: string;
  updatedAt: string;
}

export interface CapturedSemrushRow {
  sourceUrl: string;
  sourceDomain: string;
  linkType: string;
  activityStatus: string;
  newLostStatus: string;
  authorityScore: number | null;
  followType: string;
  rawMetrics: Record<string, string | number | boolean | null>;
  sourceIndex: number;
}

export interface BacklinkLibraryRecord extends CapturedSemrushRow {
  id: string;
  collectionTaskId: string;
  projectId: string;
  targetDomain: string;
  urlScore: number;
  state: LibraryState;
  filterReason: string;
  dedupeWinnerId: string;
  pageTitle: string;
  commentAdapter: 'wordpress' | 'generic' | '';
  latestCommentAt: string;
  linkPlacement: LinkPlacement | '';
  probedAt: string;
  createdAt: string;
  updatedAt: string;
}
```

Extend shared reasons and results:

```ts
export type LinkPlacement = 'website_field' | 'body_link_fallback';

export type SkipReason =
  | 'login_required' | 'captcha' | 'consent_required'
  | 'comments_closed' | 'no_comment_form' | 'no_website_field'
  | 'unsupported_form' | 'page_error' | 'user_skipped'
  | 'no_comments' | 'comment_activity_unknown' | 'comments_inactive';
```

Add store interfaces:

```ts
export interface CollectionTaskStore {
  save(task: CollectionTask): Promise<void>;
  get(id: string): Promise<CollectionTask | null>;
  list(projectId?: string): Promise<CollectionTask[]>;
}

export interface BacklinkLibraryStore {
  upsert(rows: BacklinkLibraryRecord[]): Promise<void>;
  get(id: string): Promise<BacklinkLibraryRecord | null>;
  list(projectId?: string): Promise<BacklinkLibraryRecord[]>;
}
```

Use these exact settings fields and migration defaults:

```ts
export interface AppSettings {
  storageMode: StorageMode;
  spreadsheetId: string;
  activeProjectId: string;
  collectionRunning: boolean;
  publishingRunning: boolean;
  aiProvider: ProjectConfig['aiProvider'];
  aiModel: string;
  aiBaseUrl: string;
  aiApiKey: string;
  maxRows: number;
  maxPages: number;
  googleConnected: boolean;
}

const migrated = {
  ...DEFAULT_APP_SETTINGS,
  ...record,
  collectionRunning: record.collectionRunning === true,
  publishingRunning: record.publishingRunning === true,
};
delete (migrated as Record<string, unknown>).running;
```

Add `collectionMaxRows`, `collectionMaxPages`, `allowBodyLinkFallback`, and `extraSpamDomainTokens` to `ProjectConfig`; parse missing legacy fields as `1_000`, `20`, `true`, and `[]`. Add the three queue provenance fields with empty-string defaults when reading legacy rows.

When `storageMode` changes, `saveAppSettings` sets both running fields to `false`:

```ts
collectionRunning: changesStorageMode
  ? false
  : (patch.collectionRunning ?? current.collectionRunning),
publishingRunning: changesStorageMode
  ? false
  : (patch.publishingRunning ?? current.publishingRunning),
```

- [ ] **Step 4: Run focused tests and the core regression set**

Run: `npx vitest run tests/unit/collection-models.test.ts tests/unit/settings.test.ts tests/unit/core.test.ts tests/integration/workflow.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit the domain contract**

```bash
git add src/collection/models.ts src/collection/contracts.ts src/collection/target-domains.ts src/collection/transitions.ts src/core/models.ts src/platform/settings.ts src/storage/contracts.ts tests/unit/collection-models.test.ts tests/unit/settings.test.ts tests/unit/core.test.ts tests/integration/workflow.test.ts
git commit -m "feat: add collection domain contracts"
```

---

### Task 2: Semrush `backlinks/webapi2` Parser and Redacted Metrics

**Files:**
- Create: `src/collection/semrush-response.ts`
- Create: `tests/fixtures/semrush-webapi2.json`
- Create: `tests/unit/semrush-response.test.ts`
- Modify: `src/capture/contracts.ts`

**Interfaces:**
- Consumes: `CapturedSemrushRow` from Task 1.
- Produces: `matchesSemrushBacklinkEndpoint(url: string): boolean`.
- Produces: `parseSemrushResponse(json: unknown): CapturedSemrushRow[]`.
- Produces: `SemrushSchemaError` with `shape: Record<string, string>`.

- [ ] **Step 1: Add a representative fixture and failing parser tests**

Use a synthetic fixture with no credentials:

```json
{
  "data": {
    "rows": [
      {
        "source_url": "https://blog.example.com/2026/guide/",
        "source_domain": "blog.example.com",
        "link_type": "text",
        "status": "active",
        "new_lost": "new",
        "authority_score": 18,
        "nofollow": true,
        "account_email": "must-not-survive@example.com"
      }
    ]
  }
}
```

```ts
it('matches only the Semrush backlink endpoint', () => {
  expect(matchesSemrushBacklinkEndpoint(
    'https://mirror.example/backlinks/webapi2?target=x',
  )).toBe(true);
  expect(matchesSemrushBacklinkEndpoint(
    'https://mirror.example/account/webapi2',
  )).toBe(false);
});

it('maps known aliases and redacts unrelated fields', () => {
  const [row] = parseSemrushResponse(fixture);
  expect(row).toMatchObject({
    sourceUrl: 'https://blog.example.com/2026/guide/',
    sourceDomain: 'blog.example.com',
    linkType: 'text',
    activityStatus: 'active',
    newLostStatus: 'new',
    authorityScore: 18,
    followType: 'nofollow',
  });
  expect(JSON.stringify(row.rawMetrics)).not.toContain('account_email');
});

it('rejects an unknown batch shape instead of recursively guessing', () => {
  expect(() => parseSemrushResponse({ nested: { unknown: [] } }))
    .toThrow(SemrushSchemaError);
});
```

- [ ] **Step 2: Run the parser test and verify failure**

Run: `npx vitest run tests/unit/semrush-response.test.ts`

Expected: FAIL because `semrush-response.ts` does not exist.

- [ ] **Step 3: Implement explicit paths, aliases, and safe raw metrics**

Recognize only `data.rows`, `data.backlinks`, top-level `rows`, or top-level `backlinks`. Use these aliases:

```ts
const ALIASES = {
  sourceUrl: ['source_url', 'sourceUrl', 'url_from', 'urlFrom', 'url'],
  sourceDomain: ['source_domain', 'sourceDomain', 'domain_from', 'domainFrom'],
  linkType: ['link_type', 'linkType', 'type'],
  activityStatus: ['status', 'activity_status', 'activityStatus', 'active'],
  newLostStatus: ['new_lost', 'newLost', 'new_lost_status', 'record_status'],
  authorityScore: ['authority_score', 'authorityScore', 'ascore', 'domain_score'],
  followType: ['follow_type', 'followType', 'nofollow', 'is_nofollow'],
} as const;

const RAW_METRIC_ALLOWLIST = new Set([
  ...Object.values(ALIASES).flat(),
  'anchor', 'first_seen', 'last_seen', 'target_url',
]);
```

Normalize booleans and strings:

```ts
function normalizeFollow(value: unknown): string {
  if (value === true || String(value).toLowerCase() === 'true') return 'nofollow';
  if (value === false || String(value).toLowerCase() === 'false') return 'follow';
  return String(value ?? '').trim().toLowerCase();
}
```

Throw `SemrushSchemaError` when no explicit array path exists or required fields cannot be mapped for the batch. Retain every nonempty source URL string even when it is not a valid URL so Task 3 can persist it as `filtered_out: invalid_url`; count rows with a missing/empty source URL in the redacted diagnostic instead of inventing an ID.

- [ ] **Step 4: Run parser and legacy adapter tests**

Run: `npx vitest run tests/unit/semrush-response.test.ts tests/unit/capture-adapters.test.ts tests/integration/capture-bridge.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit the parser**

```bash
git add src/collection/semrush-response.ts src/capture/contracts.ts tests/fixtures/semrush-webapi2.json tests/unit/semrush-response.test.ts
git commit -m "feat: parse Semrush webapi2 responses"
```

---

### Task 3: Semrush Filtering, URL Ranking, and Per-Domain Winners

**Files:**
- Create: `src/collection/semrush-filter.ts`
- Create: `src/collection/url-ranking.ts`
- Create: `tests/unit/semrush-filter.test.ts`
- Create: `tests/unit/url-ranking.test.ts`

**Interfaces:**
- Consumes: `CapturedSemrushRow`.
- Produces: `filterSemrushRow(row, extraSpamTokens): FilterDecision`.
- Produces: `scoreArticleUrl(url: string): UrlDecision`.
- Produces: `selectDomainWinners(rows): Map<string, RankedWinner>`.

- [ ] **Step 1: Write failing filtering and ranking tests**

```ts
it.each([
  [{ linkType: 'image', activityStatus: 'active', newLostStatus: 'new' }, 'non_text'],
  [{ linkType: 'text', activityStatus: 'inactive', newLostStatus: 'new' }, 'inactive'],
  [{ linkType: 'text', activityStatus: 'active', newLostStatus: 'lost' }, 'lost'],
])('rejects %j as %s', (patch, reason) => {
  expect(filterSemrushRow(row(patch), [])).toEqual({ keep: false, reason });
});

it.each([
  'best-casino.example',
  'adult-portal.example',
  'seo-buy-backlink.example',
  'safe12345.example',
  'www1.example.com',
  'anything.tk',
])('rejects spam-like domain %s', (domain) => {
  expect(filterSemrushRow(row({ sourceDomain: domain }), []).keep).toBe(false);
});

it('keeps the highest-scoring article URL per source domain', () => {
  const result = selectDomainWinners([
    row({ sourceUrl: 'https://same.example/category/news' }),
    row({ sourceUrl: 'https://same.example/blog/2026/07/guide/' }),
  ]);
  expect(result.get('same.example')?.winner.sourceUrl)
    .toBe('https://same.example/blog/2026/07/guide/');
});

it('retains a malformed nonempty URL as an explicit filter failure', () => {
  expect(filterSemrushRow(row({ sourceUrl: 'not-a-url' }), [])).toEqual({
    keep: false,
    reason: 'invalid_url',
    ruleId: 'invalid_url',
  });
});
```

- [ ] **Step 2: Run focused tests and verify failure**

Run: `npx vitest run tests/unit/semrush-filter.test.ts tests/unit/url-ranking.test.ts`

Expected: FAIL because filtering modules do not exist.

- [ ] **Step 3: Implement deterministic decisions**

Use exact reasons:

```ts
export type SemrushFilterReason =
  | 'invalid_url' | 'non_text' | 'inactive' | 'lost' | 'spam_domain'
  | 'unsupported_resource' | 'non_article_url'
  | 'domain_deduplicated';

export interface FilterDecision {
  keep: boolean;
  reason: SemrushFilterReason | '';
  ruleId: string;
}
```

Built-in spam checks must be separate named rules, not one opaque regex. URL scoring:

```ts
const POSITIVE_SEGMENTS = new Set(['blog', 'post', 'article', 'news']);
const REJECTED_FIRST_SEGMENTS = new Set(['tag', 'category', 'author', 'page']);
const ALLOWED_EXTENSIONS = new Set(['', '.html', '.htm', '.php']);

// +4 positive article segment, +3 valid /YYYY/MM/ or /YYYY/MM/DD/,
// +2 path depth >= 2. Reject homepage, rejected first segment, and
// resource extensions. Higher score wins.
```

Tie-breaking must be `active` first, then `new`, then lower `sourceIndex`. Return every loser with its winner so the caller can persist `domain_deduplicated` and `dedupeWinnerId`.

- [ ] **Step 4: Run collection unit tests**

Run: `npx vitest run tests/unit/semrush-filter.test.ts tests/unit/url-ranking.test.ts tests/unit/semrush-response.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit filtering**

```bash
git add src/collection/semrush-filter.ts src/collection/url-ranking.ts tests/unit/semrush-filter.test.ts tests/unit/url-ranking.test.ts
git commit -m "feat: filter and rank Semrush backlinks"
```

---

### Task 4: IndexedDB Collection Stores, Queue Migration, and Excel Export

**Files:**
- Modify: `src/local/database.ts`
- Modify: `src/local/repositories.ts`
- Modify: `src/local/excel-export.ts`
- Test: `tests/unit/local-repositories.test.ts`
- Test: `tests/unit/excel-export.test.ts`

**Interfaces:**
- Consumes: collection store contracts from Task 1.
- Produces: `LocalCollectionTaskRepository`.
- Produces: `LocalBacklinkLibraryRepository`.
- Changes: `LOCAL_DATABASE_VERSION` from `1` to `2`.
- Changes: local snapshot/summary includes `collectionTasks` and `library`.

- [ ] **Step 1: Add failing upgrade, repository, migration, and export tests**

```ts
it('upgrades v1 without deleting publishing data', async () => {
  const factory = new IDBFactory();
  await seedVersionOne(factory, legacyQueueRow);
  const database = new LocalDatabase(factory);
  const snapshot = await database.snapshot();
  expect(snapshot.queue).toHaveLength(1);
  expect(snapshot.collectionTasks).toEqual([]);
  expect(snapshot.library).toEqual([]);
});

it('saves and reads collection tasks and library records', async () => {
  const stores = createLocalWorkflowStores(new LocalDatabase(new IDBFactory()));
  await stores.collectionTasks.save(task);
  await stores.library.upsert([libraryRow]);
  await expect(stores.collectionTasks.get(task.id)).resolves.toEqual(task);
  await expect(stores.library.list(task.projectId)).resolves.toEqual([libraryRow]);
});

it('exports five Chinese worksheets', async () => {
  const workbook = await createLocalWorkbook(database);
  expect(workbook.worksheets.map(({ name }) => name)).toEqual([
    '外链任务', '发布记录', '发现域名', '采集任务', '外链库',
  ]);
});
```

- [ ] **Step 2: Run local tests and verify failure**

Run: `npx vitest run tests/unit/local-repositories.test.ts tests/unit/excel-export.test.ts`

Expected: FAIL because the v2 stores and sheets do not exist.

- [ ] **Step 3: Add v2 stores and repositories**

```ts
export const LOCAL_DATABASE_VERSION = 2;
export const LOCAL_STORE_NAMES = {
  queue: 'backlink_queue',
  published: 'published_log',
  domains: 'discovered_domains',
  collectionTasks: 'collection_tasks',
  library: 'backlink_library',
} as const;
```

`LocalCollectionTaskRepository.save` uses `put`; `get` returns `null` for missing IDs; `list(projectId?)` filters after a validated `getAll`. `LocalBacklinkLibraryRepository.upsert` uses `put` so later filter/probe stages can update the same stable record; `get` and `list` follow the same validation pattern.

Normalize legacy queue rows on every read:

```ts
function normalizeQueueRow(row: BacklinkQueueRow): BacklinkQueueRow {
  return {
    ...row,
    libraryRecordId: row.libraryRecordId ?? '',
    collectionTaskId: row.collectionTaskId ?? '',
    linkPlacement: row.linkPlacement ?? '',
  };
}
```

Add collection counts to `LocalDataSummary` and exact Chinese headers for every field in the design spec. Serialize `rawMetrics` with `JSON.stringify` in stable key order.

- [ ] **Step 4: Run local persistence regression tests**

Run: `npx vitest run tests/unit/local-repositories.test.ts tests/unit/excel-export.test.ts tests/unit/workflow-store-provider.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit local persistence**

```bash
git add src/local/database.ts src/local/repositories.ts src/local/excel-export.ts tests/unit/local-repositories.test.ts tests/unit/excel-export.test.ts
git commit -m "feat: persist collection data locally"
```

---

### Task 5: Google Sheets Collection Stores and Schema v2

**Files:**
- Modify: `src/sheets/schema.ts`
- Modify: `src/sheets/codecs.ts`
- Modify: `src/sheets/repositories.ts`
- Modify: `src/platform/workflow-store-provider.ts`
- Test: `tests/unit/sheets.test.ts`
- Test: `tests/unit/workflow-store-provider.test.ts`

**Interfaces:**
- Consumes: `CollectionTaskStore`, `BacklinkLibraryStore`.
- Produces: `CollectionTaskRepository`, `BacklinkLibraryRepository`.
- Changes: `WorkflowStores` exposes `collectionTasks` and `library`.
- Changes: Sheets developer metadata `schema_version` becomes `2`.

- [ ] **Step 1: Add failing schema, codec, and provider tests**

```ts
it('creates collection sheets and writes schema version 2', async () => {
  await ensureSchema(api, 'sheet-1');
  expect(api.addSheet).toHaveBeenCalledWith('sheet-1', 'collection_tasks');
  expect(api.addSheet).toHaveBeenCalledWith('sheet-1', 'backlink_library');
  expect(api.setDeveloperMetadata)
    .toHaveBeenCalledWith('sheet-1', 'schema_version', '2');
});

it('round-trips task and library codecs', () => {
  expect(decodeCollectionTask(encodeCollectionTask(task))).toEqual(task);
  expect(decodeLibraryRow(encodeLibraryRow(libraryRow))).toEqual(libraryRow);
});

it('returns all five repositories in Google mode', async () => {
  const resolved = await provider.forSettings(googleSettings);
  expect(resolved.stores.collectionTasks).toBeInstanceOf(
    CollectionTaskRepository,
  );
  expect(resolved.stores.library).toBeInstanceOf(
    BacklinkLibraryRepository,
  );
});
```

- [ ] **Step 2: Run Sheets tests and verify failure**

Run: `npx vitest run tests/unit/sheets.test.ts tests/unit/workflow-store-provider.test.ts`

Expected: FAIL because collection sheets, codecs, and repositories are missing.

- [ ] **Step 3: Add exact headers, codecs, and repositories**

Append provenance columns to `backlink_queue`:

```ts
'library_record_id',
'collection_task_id',
'link_placement',
```

Add sheet headers in the exact field order declared by `CollectionTask` and `BacklinkLibraryRecord`. Encode `targetDomains` and `rawMetrics` as JSON; decoding must parse JSON and throw a sheet-specific error naming the sheet and row number when malformed.

Repository behavior:

```ts
export class CollectionTaskRepository implements CollectionTaskStore {
  async save(task: CollectionTask): Promise<void>;
  async get(id: string): Promise<CollectionTask | null>;
  async list(projectId?: string): Promise<CollectionTask[]>;
}

export class BacklinkLibraryRepository implements BacklinkLibraryStore {
  async upsert(rows: BacklinkLibraryRecord[]): Promise<void>;
  async get(id: string): Promise<BacklinkLibraryRecord | null>;
  async list(projectId?: string): Promise<BacklinkLibraryRecord[]>;
}
```

`save`/`upsert` update an existing stable ID in place and append only missing IDs. Bump queue width from 13 to 16 and decode missing legacy cells as empty strings. `ensureSchema` adds missing sheets and rewrites only header rows; it never clears data rows.

- [ ] **Step 4: Run all storage tests**

Run: `npx vitest run tests/unit/sheets.test.ts tests/unit/local-repositories.test.ts tests/unit/workflow-store-provider.test.ts tests/unit/excel-export.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit Sheets persistence**

```bash
git add src/sheets/schema.ts src/sheets/codecs.ts src/sheets/repositories.ts src/platform/workflow-store-provider.ts tests/unit/sheets.test.ts tests/unit/workflow-store-provider.test.ts
git commit -m "feat: store collection data in Sheets"
```

---

### Task 6: Mirror Locator Discovery, Manual Picker, and Exact-Tab Capture

**Files:**
- Create: `src/platform/mirror-injected.ts`
- Create: `src/platform/mirror-locators.ts`
- Create: `src/platform/mirror-session-store.ts`
- Create: `src/platform/mirror-tab.ts`
- Delete: `entrypoints/capture-main.content.ts`
- Delete: `entrypoints/capture-bridge.content.ts`
- Create: `tests/unit/mirror-locators.test.ts`
- Create: `tests/unit/mirror-tab.test.ts`
- Modify: `entrypoints/background.ts`
- Modify: `wxt.config.ts`

**Interfaces:**
- Consumes: `matchesSemrushBacklinkEndpoint`.
- Produces: `MirrorTabDriver.select(tabId)`, `startCapture`, `queryDomain`, `nextPage`, `pickLocator`.
- Produces: `MirrorSessionStore.get/set/clear`.
- Emits: `MIRROR_CAPTURE` with `taskId`, `sessionId`, `origin`, `endpoint`, `json`.

- [ ] **Step 1: Add failing locator and capture-boundary tests**

```ts
it('prefers a visible domain search input inside a form', () => {
  document.body.innerHTML = `
    <form><input name="target" aria-label="Domain"><button>Search</button></form>
    <input name="email">
  `;
  expect(findSearchInput(document)?.getAttribute('name')).toBe('target');
});

it('requires manual selection for tied low-confidence candidates', () => {
  document.body.innerHTML = '<input><input>';
  expect(findSearchInput(document)).toBeNull();
});

it('accepts capture only from the selected tab and session', async () => {
  await expect(driver.validateCapture(message, {
    tab: { id: 42, url: 'https://mirror.example/tool' },
    frameId: 0,
  })).resolves.toBe(true);
  await expect(driver.validateCapture(message, {
    tab: { id: 99, url: 'https://mirror.example/tool' },
    frameId: 0,
  })).resolves.toBe(false);
});

it('rejects control when the selected origin has not been granted', async () => {
  chrome.permissions.contains.mockResolvedValue(false);
  await expect(driver.select(42)).rejects.toThrow(
    '请先授权当前镜像站点',
  );
});
```

- [ ] **Step 2: Run mirror tests and verify failure**

Run: `npx vitest run tests/unit/mirror-locators.test.ts tests/unit/mirror-tab.test.ts`

Expected: FAIL because mirror platform modules do not exist.

- [ ] **Step 3: Implement the exact-tab driver and self-contained injections**

Use this public contract:

```ts
export interface MirrorCaptureEnvelope {
  type: 'MIRROR_CAPTURE';
  taskId: string;
  sessionId: string;
  origin: string;
  endpoint: string;
  json: unknown;
}

export interface MirrorTabDriver {
  select(tabId: number): Promise<{ tabId: number; origin: string; title: string }>;
  startCapture(input: {
    tabId: number;
    taskId: string;
    sessionId: string;
    origin: string;
    maxBytes: number;
  }): Promise<void>;
  queryDomain(tabId: number, domain: string): Promise<void>;
  nextPage(tabId: number): Promise<'clicked' | 'done'>;
  pickLocator(tabId: number, kind: 'search' | 'submit' | 'next'): Promise<void>;
}
```

`select` rejects `chrome://`, extension, file, and non-HTTP(S) pages. It verifies that the exact Origin permission was already granted by the Side Panel user gesture in Task 10. `startCapture` runs two self-contained `chrome.scripting.executeScript` functions:

- MAIN world wraps fetch/XHR, clones only successful matching responses, enforces `maxBytes`, and posts the envelope.
- ISOLATED world validates envelope literals and forwards them with `chrome.runtime.sendMessage`.

The background validates `sender.tab.id`, `sender.frameId === 0`, selected Origin, task ID, session ID, endpoint, and a maximum 5 MB serialized payload before resolving a capture.

Locator records:

```ts
export interface MirrorProfile {
  origin: string;
  searchInputLocator: ElementLocator | null;
  submitLocator: ElementLocator | null;
  nextPageLocator: ElementLocator | null;
  updatedAt: string;
}
```

Generate locators from stable ID/name/data/ARIA first, container-relative CSS second, and role/text last. Never persist `:nth-child` or absolute DOM paths. The picker renders a removable highlight overlay, resolves on one click, saves the locator by Origin, and removes every event listener on resolve or cancel.

Keep `workTabId`, `taskId`, `sessionId`, and `origin` only under `activeCollectionSession` in `chrome.storage.local`; do not add them to Sheets or Excel.

Delete the two static official-provider capture entrypoints. Keep the reusable parser/network utility files and tests, but there must be no content script that passively captures official-provider traffic outside an explicit collection session.

- [ ] **Step 4: Run mirror and capture regression tests**

Run: `npx vitest run tests/unit/mirror-locators.test.ts tests/unit/mirror-tab.test.ts tests/integration/capture-bridge.test.ts tests/unit/oauth-build.test.ts`

Expected: PASS and no broad mandatory host permission added to the manifest.

- [ ] **Step 5: Commit mirror control**

```bash
git add src/platform/mirror-injected.ts src/platform/mirror-locators.ts src/platform/mirror-session-store.ts src/platform/mirror-tab.ts entrypoints/capture-main.content.ts entrypoints/capture-bridge.content.ts tests/unit/mirror-locators.test.ts tests/unit/mirror-tab.test.ts entrypoints/background.ts wxt.config.ts
git commit -m "feat: control a selected Semrush mirror tab"
```

---

### Task 7: Active-Comment Candidate Probe and Body-Link Eligibility

**Files:**
- Modify: `src/candidate/contracts.ts`
- Modify: `src/candidate/analyze.ts`
- Modify: `src/candidate/page-operations.ts`
- Modify: `src/candidate/forms/wordpress.ts`
- Modify: `src/candidate/forms/generic.ts`
- Modify: `src/platform/candidate-tab.ts`
- Modify: `entrypoints/candidate.content.ts`
- Modify: `tests/fixtures/wordpress-comment.html`
- Create: `tests/fixtures/wordpress-comment-no-website.html`
- Create: `tests/fixtures/wordpress-comment-stale.html`
- Modify: `tests/unit/candidate.test.ts`

**Interfaces:**
- Produces: `CandidateProbePolicy`.
- Produces: `CandidateTabGateway.probe(url, policy): Promise<CandidateAnalysis>`.
- Changes: `CommentFormMap.selectors.website` is `string | null`.
- Changes: `CandidateAnalysis` includes `latestCommentAt` and `linkPlacement`.

- [ ] **Step 1: Add failing active-comment and fallback tests**

```ts
const policy: CandidateProbePolicy = {
  allowBodyLinkFallback: true,
  requireRecentComment: true,
  maxCommentAgeYears: 2,
  now: '2026-07-30T00:00:00.000Z',
};

it('passes a recent active form with a website field', () => {
  const result = analyzeCandidate(recentDocument, policy);
  expect(result.publishable).toBe(true);
  expect(result.linkPlacement).toBe('website_field');
  expect(result.latestCommentAt).toBe('2026-01-20T00:00:00.000Z');
});

it('passes a supported form without a website field as body fallback', () => {
  const result = analyzeCandidate(noWebsiteDocument, policy);
  expect(result.publishable).toBe(true);
  expect(result.form?.selectors.website).toBeNull();
  expect(result.linkPlacement).toBe('body_link_fallback');
});

it.each([
  ['no comments', noCommentsDocument, 'no_comments'],
  ['unparseable date', unknownDateDocument, 'comment_activity_unknown'],
  ['older than two years', staleDocument, 'comments_inactive'],
])('rejects %s', (_label, document, reason) => {
  expect(analyzeCandidate(document, policy).skipReason).toBe(reason);
});
```

- [ ] **Step 2: Run candidate tests and verify failure**

Run: `npx vitest run tests/unit/candidate.test.ts`

Expected: FAIL because policy, recency, and body fallback do not exist.

- [ ] **Step 3: Implement policy-driven analysis and probe tab cleanup**

```ts
export interface CandidateProbePolicy {
  allowBodyLinkFallback: boolean;
  requireRecentComment: boolean;
  maxCommentAgeYears: number;
  now: string;
}

export interface CandidateAnalysis {
  publishable: boolean;
  skipReason: SkipReason | '';
  title: string;
  text: string;
  language: string;
  existingComments: string[];
  discoveredDomains: string[];
  latestCommentAt: string;
  linkPlacement: LinkPlacement | '';
  form: CommentFormMap | null;
}
```

Extract dates only from comment containers using `time[datetime]`, `[itemprop="dateCreated"]`, `.comment-date`, and `.comment-metadata time`. Require at least one comment text and one parseable date when `requireRecentComment` is true. Compute the cutoff with `setUTCFullYear(now.getUTCFullYear() - maxCommentAgeYears)` so leap years remain calendar-correct. Compare against the injected `policy.now`, never ambient local time in tests.

`CandidateTabGateway.probe` opens a background tab, waits at most 30 seconds, injects the candidate script, analyzes with the policy, and closes the tab in `finally`. Existing `analyze` retains a publishing session. `fillCommentForm` skips the website field when its selector is `null`.

- [ ] **Step 4: Run candidate and publisher regression tests**

Run: `npx vitest run tests/unit/candidate.test.ts tests/unit/publisher.test.ts tests/integration/workflow.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit probing**

```bash
git add src/candidate/contracts.ts src/candidate/analyze.ts src/candidate/page-operations.ts src/candidate/forms/wordpress.ts src/candidate/forms/generic.ts src/platform/candidate-tab.ts entrypoints/candidate.content.ts tests/fixtures/wordpress-comment.html tests/fixtures/wordpress-comment-no-website.html tests/fixtures/wordpress-comment-stale.html tests/unit/candidate.test.ts
git commit -m "feat: probe active comment pages"
```

---

### Task 8: Resumable Collection Runner and Service

**Files:**
- Create: `src/collection/capture-inbox.ts`
- Create: `src/collection/runner.ts`
- Create: `src/collection/service.ts`
- Create: `tests/unit/capture-inbox.test.ts`
- Create: `tests/integration/collection-workflow.test.ts`
- Modify: `entrypoints/background.ts`
- Modify: `src/platform/settings.ts`
- Modify: `src/platform/workflow-service.ts`

**Interfaces:**
- Consumes: stores, mirror driver, parser, filters, ranking, candidate probe.
- Produces: `CollectionService.create/get/start/pause/resume/stop/wake/acceptCapture`.
- Produces: `CollectionCaptureInbox.wait(sessionId, timeoutMs)` and `resolve`.

- [ ] **Step 1: Add failing orchestration and recovery tests**

```ts
it('collects multiple targets without starting publishing', async () => {
  const service = collectionHarness({
    captures: [pageOne, pageTwo],
    nextResults: ['clicked', 'done'],
  });
  const task = await service.create({
    projectId: 'project-1',
    targetDomains: ['one.example', 'two.example'],
    maxRows: 100,
    maxPages: 10,
  });
  await service.start(task.id, 42);
  await drainCollection(service, task.id);
  expect(service.settings.saveAppSettings)
    .not.toHaveBeenCalledWith(expect.objectContaining({ publishingRunning: true }));
  expect(await service.stores.library.list('project-1'))
    .toContainEqual(expect.objectContaining({ state: 'eligible' }));
});

it('stops after two pages without a new first-layer URL', async () => {
  const service = collectionHarness({
    captures: [samePage, samePage, samePage],
    nextResults: ['clicked', 'clicked', 'clicked'],
  });
  await drainCollection(service, 'task-1');
  expect(service.mirror.nextPage).toHaveBeenCalledTimes(2);
});

it('persists needs_attention when the selected tab disappears', async () => {
  mirror.queryDomain.mockRejectedValue(new Error('mirror_tab_closed'));
  await service.wake();
  expect(await tasks.get('task-1')).toMatchObject({
    status: 'needs_attention',
    resumeStatus: 'collecting',
    pauseReason: 'mirror_tab_closed',
  });
});

it('rejects a second active collection task', async () => {
  await service.start('task-1', 42);
  await expect(service.start('task-2', 42)).rejects.toThrow(
    '已有采集任务正在运行，请先暂停或停止',
  );
});

it('ignores a capture from a stale session', async () => {
  await expect(service.acceptCapture(staleEnvelope, staleSender))
    .resolves.toBe(false);
});
```

- [ ] **Step 2: Run collection integration tests and verify failure**

Run: `npx vitest run tests/unit/capture-inbox.test.ts tests/integration/collection-workflow.test.ts`

Expected: FAIL because the service and inbox do not exist.

- [ ] **Step 3: Implement a persisted state machine**

Use this exact public surface:

```ts
export interface CreateCollectionInput {
  projectId: string;
  targetDomains: string[];
  maxRows: number;
  maxPages: number;
}

export class CollectionService {
  create(input: CreateCollectionInput): Promise<CollectionTask>;
  get(taskId: string): Promise<CollectionTask>;
  start(taskId: string, tabId: number): Promise<void>;
  pause(taskId: string): Promise<void>;
  resume(taskId: string, tabId?: number): Promise<void>;
  stop(taskId: string): Promise<void>;
  wake(): Promise<void>;
  acceptCapture(
    message: MirrorCaptureEnvelope,
    sender: chrome.runtime.MessageSender,
  ): Promise<boolean>;
}
```

The runner performs one bounded unit per wake:

1. `collecting`: query or advance one page, await one capture, persist all filter decisions, update page/counters/cursor.
2. Stop target collection at limits, no-next, or two empty pages.
3. At target completion, rank all `awaiting_probe` records and mark losers.
4. `probing`: probe at most five winners per wake and persist `eligible`/`ineligible`.
5. Move to the next target or `completed`.

Use stable IDs:

```ts
const libraryId = await stableId([
  task.id,
  task.projectId,
  targetDomain,
  normalizeUrlOrRaw(row.sourceUrl),
]);
```

Use this bounded test helper:

```ts
async function drainCollection(
  service: CollectionService,
  taskId: string,
): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) {
    await service.wake();
    const task = await service.get(taskId);
    if (['completed', 'stopped', 'failed', 'needs_attention'].includes(task.status)) {
      return;
    }
  }
  throw new Error(`Collection task ${taskId} did not reach a terminal state`);
}
```

Every catch maps known mirror obstacles to `needs_attention`; one candidate failure becomes `ineligible` and the batch continues. A `SemrushSchemaError` records only endpoint, field names, field types, and the adapter-provided redacted sample before pausing with `schema_changed`. `start` sets only `collectionRunning=true`; `pause`, `stop`, and completion set only `collectionRunning=false`.

Remove the legacy `CAPTURE_BATCH` background branch, `WorkflowService.acceptCapture`, its collector map, and the automatic `processNextDiscoveredDomain` call. The only capture branch left is `MIRROR_CAPTURE → CollectionService.acceptCapture`.

Register separate alarms:

```ts
const COLLECTION_RECOVERY_ALARM = 'backlink-collection-recovery';
const PUBLISHING_RECOVERY_ALARM = 'backlink-publishing-recovery';
```

- [ ] **Step 4: Run collection and existing workflow tests**

Run: `npx vitest run tests/unit/capture-inbox.test.ts tests/integration/collection-workflow.test.ts tests/integration/workflow.test.ts tests/unit/discovery.test.ts`

Expected: PASS; discovery-domain recording still works, but it no longer opens Semrush automatically.

- [ ] **Step 5: Commit collection orchestration**

```bash
git add src/collection/capture-inbox.ts src/collection/runner.ts src/collection/service.ts tests/unit/capture-inbox.test.ts tests/integration/collection-workflow.test.ts entrypoints/background.ts src/platform/settings.ts src/platform/workflow-service.ts
git commit -m "feat: orchestrate resumable collection tasks"
```

---

### Task 9: Explicit Queue Handoff and Single Body-Link Publishing

**Files:**
- Create: `src/publish/handoff.ts`
- Create: `src/publish/link-renderer.ts`
- Modify: `src/core/models.ts`
- Modify: `src/platform/workflow-service.ts`
- Modify: `src/workflow/runner.ts`
- Modify: `src/workflow/comment-generator.ts`
- Modify: `src/ai/prompt.ts`
- Modify: `src/ai/quality.ts`
- Modify: `src/publish/publisher.ts`
- Modify: `src/publish/verify.ts`
- Modify: `src/candidate/page-operations.ts`
- Create: `tests/unit/publish-handoff.test.ts`
- Create: `tests/unit/link-renderer.test.ts`
- Modify: `tests/unit/publisher.test.ts`
- Modify: `tests/unit/ai.test.ts`
- Modify: `tests/integration/workflow.test.ts`

**Interfaces:**
- Consumes: eligible `BacklinkLibraryRecord`.
- Produces: `addLibraryRecordsToQueue(ids, projectId): Promise<number>`.
- Produces: `renderSingleBodyLink(comment, input): string`.
- Changes: publishing checks `publishingRunning`, never `collectionRunning`.
- Changes: publish result supports `comment_published_link_removed`.

- [ ] **Step 1: Add failing handoff, link, and verification tests**

```ts
it('adds only eligible records and is idempotent', async () => {
  const handoff = new PublishingHandoff(library, queue, clock);
  await expect(handoff.add(['eligible-1', 'ineligible-1'], 'project-1'))
    .rejects.toThrow('只能加入符合条件的外链');
  await expect(handoff.add(['eligible-1'], 'project-1')).resolves.toBe(1);
  await expect(handoff.add(['eligible-1'], 'project-1')).resolves.toBe(0);
});

it.each([
  ['html', '<a href="https://brand.example/">Brand</a>'],
  ['markdown', '[Brand](https://brand.example/)'],
  ['plain', 'https://brand.example/'],
])('renders exactly one %s body link', (format, expected) => {
  const rendered = renderSingleBodyLink('Useful first. Useful second.', {
    format,
    url: 'https://brand.example/',
    anchorText: 'Brand',
  });
  expect(rendered).toContain(expected);
  expect(rendered.match(/brand\.example/g)).toHaveLength(1);
});

it('does not retry when a submitted comment loses its link', async () => {
  page.snapshotSubmissionSignals.mockResolvedValue({
    success: true,
    pendingModeration: false,
    submittedCommentFound: true,
    submittedLinkFound: false,
    resultUrl: 'https://blog.example/post/',
  });
  await expect(publisher.publish(input)).resolves.toMatchObject({
    result: 'comment_published_link_removed',
  });
  expect(page.submit).toHaveBeenCalledOnce();
});
```

- [ ] **Step 2: Run publishing tests and verify failure**

Run: `npx vitest run tests/unit/publish-handoff.test.ts tests/unit/link-renderer.test.ts tests/unit/publisher.test.ts tests/unit/ai.test.ts tests/integration/workflow.test.ts`

Expected: FAIL because handoff, rendering, and link-removal result do not exist.

- [ ] **Step 3: Implement explicit handoff and deterministic rendering**

Map a library record to the existing publishing queue:

```ts
export function libraryRecordToQueueRow(
  record: BacklinkLibraryRecord,
  queueId: string,
  now: Date,
): BacklinkQueueRow {
  if (record.state !== 'eligible' || !record.linkPlacement) {
    throw new Error('只能加入符合条件的外链');
  }
  return {
    id: queueId,
    projectId: record.projectId,
    url: record.sourceUrl,
    sourceDomain: record.sourceDomain,
    sourceType: 'semrush',
    referrerUrl: '',
    pageType: 'blog_comment',
    status: 'pending',
    skipReason: '',
    claimedBy: '',
    leaseUntil: '',
    libraryRecordId: record.id,
    collectionTaskId: record.collectionTaskId,
    linkPlacement: record.linkPlacement,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}
```

`PublishingHandoff.add` computes `queueId = stableId([record.projectId, normalizeUrl(record.sourceUrl)])` before calling the mapper. This prevents the same publishing URL collected by different tasks or target domains from being queued twice.

Extend the published result union:

```ts
export type PublishedResult =
  | 'published'
  | 'pending_moderation'
  | 'comment_published_link_removed'
  | 'unknown';
```

The AI prompt always requests link-free prose. `renderSingleBodyLink` inserts one selected format between sentences in the second half of the comment and rejects comments already containing a URL, Markdown link, or anchor tag. Format selection:

```ts
export function formatForAdapter(adapter: 'wordpress' | 'generic'): BodyLinkFormat {
  return adapter === 'wordpress' ? 'html' : 'plain';
}
```

Do not submit Markdown unless a future explicit adapter declares it. This preserves the design priority without guessing support. Extend submission signals with `submittedCommentFound` and `submittedLinkFound`. Store `comment_published_link_removed` in the log, transition the queue row to `failed`, and do not retry.

Remove discovered-domain collection from publishing orchestration; published comments may still append `discovered_domains` records for later manual task creation.

- [ ] **Step 4: Run publishing regression tests**

Run: `npx vitest run tests/unit/publish-handoff.test.ts tests/unit/link-renderer.test.ts tests/unit/publisher.test.ts tests/unit/ai.test.ts tests/integration/workflow.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit publishing boundary**

```bash
git add src/publish/handoff.ts src/publish/link-renderer.ts src/core/models.ts src/platform/workflow-service.ts src/workflow/runner.ts src/workflow/comment-generator.ts src/ai/prompt.ts src/ai/quality.ts src/publish/publisher.ts src/publish/verify.ts src/candidate/page-operations.ts tests/unit/publish-handoff.test.ts tests/unit/link-renderer.test.ts tests/unit/publisher.test.ts tests/unit/ai.test.ts tests/integration/workflow.test.ts
git commit -m "feat: hand selected backlinks to publishing"
```

---

### Task 10: Narrow Background Controllers and UI API

**Files:**
- Create: `src/platform/collection-controller.ts`
- Create: `src/platform/publishing-controller.ts`
- Modify: `src/platform/ui-controller.ts`
- Modify: `src/ui/api.ts`
- Modify: `entrypoints/background.ts`
- Test: `tests/unit/collection-controller.test.ts`
- Test: `tests/unit/ui-controller.test.ts`
- Test: `tests/unit/ui-api.test.ts`

**Interfaces:**
- Consumes: `CollectionService`, `PublishingHandoff`, publishing service, stores.
- Produces: `CollectionSnapshot`, `LibrarySnapshot`, `PublishingSnapshot`.
- Produces UI actions: create/start/pause/resume/stop collection, select mirror tab, pick locator, queue selected library rows, start/pause publishing.

- [ ] **Step 1: Add failing controller and API tests**

```ts
it('creates a collection task without requiring an AI key', async () => {
  await controller.dispatch('createCollection', {
    projectId: 'project-1',
    targetDomainsText: 'one.example\ntwo.example',
    maxRows: 100,
    maxPages: 5,
  });
  expect(collection.create).toHaveBeenCalledWith({
    projectId: 'project-1',
    targetDomains: ['one.example', 'two.example'],
    maxRows: 100,
    maxPages: 5,
  });
});

it('requires an AI key only when publishing starts', async () => {
  await expect(collectionController.startCollection('task-1', 42))
    .resolves.toBeUndefined();
  await expect(publishingController.start()).rejects.toThrow(
    '请先保存 AI API Key',
  );
});

it('requests the selected mirror origin from a user gesture', async () => {
  await api.selectMirrorTab(42);
  expect(chrome.permissions.request).toHaveBeenCalledWith({
    origins: ['https://mirror.example/*'],
  });
});
```

- [ ] **Step 2: Run controller tests and verify failure**

Run: `npx vitest run tests/unit/collection-controller.test.ts tests/unit/ui-controller.test.ts tests/unit/ui-api.test.ts`

Expected: FAIL because new snapshots and actions do not exist.

- [ ] **Step 3: Implement narrow snapshots and dispatch**

Define:

```ts
export interface UiSnapshot {
  activeProjectId: string;
  projects: ProjectConfig[];
  collection: CollectionSnapshot;
  library: LibrarySnapshot;
  publishing: PublishingSnapshot;
  audits: AuditItem[];
  localData: {
    queue: number;
    published: number;
    domains: number;
    collectionTasks: number;
    library: number;
  };
  settings: UiSettings;
  storageModeSupported: boolean;
  connectionError?: string;
}
```

Expose API methods:

```ts
createCollection(input: CreateCollectionRequest): Promise<string>;
selectMirrorTab(tabId: number): Promise<MirrorTabSummary>;
startCollection(taskId: string, tabId: number): Promise<void>;
pauseCollection(taskId: string): Promise<void>;
resumeCollection(taskId: string, tabId?: number): Promise<void>;
stopCollection(taskId: string): Promise<void>;
pickMirrorLocator(tabId: number, kind: MirrorLocatorKind): Promise<void>;
queueLibraryRecords(ids: string[]): Promise<number>;
startPublishing(): Promise<void>;
pausePublishing(): Promise<void>;
```

`UiApi.selectMirrorTab` performs the permission request directly in the Side Panel click call stack:

```ts
async function grantMirrorOrigin(tabId: number): Promise<void> {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url) throw new Error('当前标签页没有可授权地址');
  const url = new URL(tab.url);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('请选择 HTTP 或 HTTPS 镜像页面');
  }
  const granted = await chrome.permissions.request({
    origins: [`${url.origin}/*`],
  });
  if (!granted) throw new Error('未授予当前镜像站点访问权限');
}
```

Only after this resolves does it send `selectMirrorTab` to the background. `UiController` only routes action names to the two controllers and settings/project operations. It must not contain collection loops or queue mapping. Legacy `pause` and `resume` actions are removed after UI tests migrate. Snapshot errors remain localized so a temporary Sheets read error still leaves navigation and settings usable.

- [ ] **Step 4: Run controller and settings regression tests**

Run: `npx vitest run tests/unit/collection-controller.test.ts tests/unit/ui-controller.test.ts tests/unit/ui-api.test.ts tests/unit/settings.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit controllers**

```bash
git add src/platform/collection-controller.ts src/platform/publishing-controller.ts src/platform/ui-controller.ts src/ui/api.ts entrypoints/background.ts tests/unit/collection-controller.test.ts tests/unit/ui-controller.test.ts tests/unit/ui-api.test.ts
git commit -m "feat: expose separate collection and publishing APIs"
```

---

### Task 11: Five-Entry Side Panel

**Files:**
- Create: `src/ui/pages/CollectionPage.tsx`
- Create: `src/ui/pages/LibraryPage.tsx`
- Create: `src/ui/pages/PublishingPage.tsx`
- Modify: `src/ui/App.tsx`
- Modify: `src/ui/pages/AuditPage.tsx`
- Modify: `src/ui/components/ProjectForm.tsx`
- Modify: `src/ui/pages/ProjectsPage.tsx`
- Modify: `src/ui/pages/SettingsPage.tsx`
- Modify: `src/ui/styles.css`
- Modify: `tests/unit/ui.test.tsx`
- Modify: `tests/unit/scaffold.test.tsx`

**Interfaces:**
- Consumes: Task 10 UI API and snapshots.
- Produces: primary tabs `collection`, `library`, `publishing`, `projects`, `settings`.
- Produces: publishing secondary tabs `queue` and `audit`.

- [ ] **Step 1: Add failing navigation and workflow UI tests**

```tsx
it('shows five independent primary entries', async () => {
  render(<App api={fakeApi()} />);
  await screen.findByRole('heading', { name: '外链采集' });
  for (const name of ['采集', '外链库', '发布', '项目', '设置']) {
    expect(screen.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  }
  expect(screen.queryByRole('button', { name: '运行' })).not.toBeInTheDocument();
});

it('creates a multi-domain task from the selected tab', async () => {
  render(<App api={api} />);
  fireEvent.change(await screen.findByLabelText('目标域名'), {
    target: { value: 'one.example\ntwo.example' },
  });
  fireEvent.click(screen.getByRole('button', { name: '选择当前标签页' }));
  fireEvent.click(screen.getByRole('button', { name: '开始采集' }));
  await waitFor(() => expect(api.createCollection).toHaveBeenCalledWith(
    expect.objectContaining({
      targetDomainsText: 'one.example\ntwo.example',
    }),
  ));
});

it('queues only checked eligible library rows', async () => {
  render(<App api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: '外链库' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /blog\.example/ }));
  fireEvent.click(screen.getByRole('button', { name: '加入发布队列' }));
  await waitFor(() => expect(api.queueLibraryRecords)
    .toHaveBeenCalledWith(['library-1']));
});

it('keeps audit inside the publishing page', async () => {
  render(<App api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: '发布' }));
  fireEvent.click(screen.getByRole('button', { name: /待审核/ }));
  expect(screen.getByRole('heading', { name: '待审核评论' })).toBeVisible();
});
```

- [ ] **Step 2: Run UI tests and verify failure**

Run: `npx vitest run tests/unit/ui.test.tsx tests/unit/scaffold.test.tsx`

Expected: FAIL because the five-page navigation and pages do not exist.

- [ ] **Step 3: Implement the confirmed information architecture**

Use:

```ts
type TabId = 'collection' | 'library' | 'publishing' | 'projects' | 'settings';

const tabs = [
  { id: 'collection', label: '采集', mark: '01' },
  { id: 'library', label: '外链库', mark: '02' },
  { id: 'publishing', label: '发布', mark: '03' },
  { id: 'projects', label: '项目', mark: '04' },
  { id: 'settings', label: '设置', mark: '05' },
] satisfies Array<{ id: TabId; label: string; mark: string }>;
```

Collection page fields: target textarea, selected tab summary, locator health, max rows/pages, task list, current target/page/counters, start/pause/resume/stop, and specific `needs_attention` recovery button.

Library page: filters for task/target/state/reason; default `eligible`; columns URL/domain/AS/follow/link type/score/latest comment/link placement; disabled checkboxes for non-eligible rows; trace disclosure; re-probe and queue buttons.

Publishing page: secondary “队列 / 待审核” controls; independent running badge/button; counts for pending/skipped/comment published/backlink successful/link removed; render the existing audit editor under the audit tab.

Project form: show Semrush as the fixed collection source; fields for project defaults and body-link policy. Settings: add mirror profile health/reset controls and collection/library local counts. Preserve existing storage, Google, AI, diagnostics, and Excel behaviors.

- [ ] **Step 4: Run UI and controller tests**

Run: `npx vitest run tests/unit/ui.test.tsx tests/unit/scaffold.test.tsx tests/unit/ui-api.test.ts tests/unit/ui-controller.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit the Side Panel**

```bash
git add src/ui/pages/CollectionPage.tsx src/ui/pages/LibraryPage.tsx src/ui/pages/PublishingPage.tsx src/ui/App.tsx src/ui/pages/AuditPage.tsx src/ui/components/ProjectForm.tsx src/ui/pages/ProjectsPage.tsx src/ui/pages/SettingsPage.tsx src/ui/styles.css tests/unit/ui.test.tsx tests/unit/scaffold.test.tsx
git commit -m "feat: split collection library and publishing UI"
```

---

### Task 12: End-to-End Recovery, Documentation, and Release Verification

**Files:**
- Create: `tests/e2e/fixtures/semrush-mirror.html`
- Create: `tests/e2e/fixtures/comment-no-website.html`
- Create: `tests/e2e/fixtures/comment-link-removed.html`
- Modify: `tests/e2e/extension.spec.ts`
- Modify: `README.md`

**Interfaces:**
- Consumes: all previous tasks.
- Produces: a complete local fake-mirror acceptance flow with no real third-party publishing.

- [ ] **Step 1: Add failing E2E scenarios**

The fake mirror must expose a domain form, a paginated table, and a fetch to `/backlinks/webapi2`. Add Playwright scenarios:

```ts
test('collects, filters, probes, and waits for explicit queue handoff', async ({
  context,
  extensionId,
}) => {
  const mirror = await context.newPage();
  await mirror.goto(`${serverUrl}/semrush-mirror.html`);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await createCollection(panel, mirror, ['one.example', 'two.example']);
  await expect(panel.getByText('已完成')).toBeVisible();
  await panel.getByRole('button', { name: '发布' }).click();
  await expect(panel.getByText('待处理 0')).toBeVisible();
  await panel.getByRole('button', { name: '外链库' }).click();
  await panel.getByRole('checkbox', { name: /eligible-blog/ }).check();
  await panel.getByRole('button', { name: '加入发布队列' }).click();
  await panel.getByRole('button', { name: '发布' }).click();
  await expect(panel.getByText('待处理 1')).toBeVisible();
});

test('recovers after mirror tab closure and locator reselection', async () => {
  await mirror.close();
  await expect(panel.getByText('需要处理')).toBeVisible();
  await expect(panel.getByText('工作标签页已关闭')).toBeVisible();
});

test('records a removed body link without retrying', async () => {
  await expect(panel.getByText('评论已提交，外链未生效')).toBeVisible();
  expect(submissionCount).toBe(1);
});
```

- [ ] **Step 2: Build the test extension and observe E2E failure**

Run:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run test:e2e
```

Expected: FAIL until fixture routing and final UI selectors are wired.

- [ ] **Step 3: Complete fixtures and update user documentation**

The E2E routes must return deterministic two-page `backlinks/webapi2` payloads, including text/image, active/inactive, new/lost, spam-domain, duplicate-domain, strong-article URL, and empty-page cases. Candidate fixtures cover recent website field, recent body fallback, no comments, stale comments, 403, iframe, and link removal.

Use a real interactive fixture rather than calling extension internals:

```html
<form id="domain-form">
  <label>Domain <input name="target" aria-label="Domain"></label>
  <button type="submit">Search</button>
</form>
<button id="next" aria-label="Next page">Next</button>
<script>
  let page = 1;
  let target = '';
  async function load() {
    await fetch(`/backlinks/webapi2?target=${encodeURIComponent(target)}&page=${page}`);
  }
  document.querySelector('#domain-form').addEventListener('submit', (event) => {
    event.preventDefault();
    target = new FormData(event.currentTarget).get('target').toString();
    page = 1;
    void load();
  });
  document.querySelector('#next').addEventListener('click', () => {
    page += 1;
    void load();
  });
</script>
```

Fulfill the request in Playwright with deterministic JSON:

```ts
await mirror.route('**/backlinks/webapi2**', async (route) => {
  const url = new URL(route.request().url());
  const page = Number(url.searchParams.get('page') ?? '1');
  await route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify(page === 1 ? semrushPageOne : semrushPageTwo),
  });
});
```

Update `README.md` with this exact user flow:

1. Configure storage, AI, and a project.
2. Open and log into a Semrush official or mirror page.
3. In “采集”, enter targets and choose the current tab.
4. If prompted, click the search field or next-page control once.
5. Wait for the task to complete or resolve `needs_attention`.
6. Review “外链库”, select eligible rows, and add them to the publishing queue.
7. Start publishing separately in “发布”.

Document that Ahrefs collection is not included, AS and Follow/Nofollow are informational, body links may be removed, domain rules do not guarantee safety, and tests never post to third parties.

Add a concrete status explanation:

```markdown
- “需要处理”表示镜像标签页、登录或元素定位需要人工恢复。
- “符合条件”只表示页面通过采集期检测；发布前仍会复检。
- “评论已提交，外链未生效”表示站点清除了正文链接，不会自动重发。
```

- [ ] **Step 4: Run the full release gate**

Run:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run check
```

Expected: TypeScript passes, all Vitest tests pass, and the Chrome MV3 build succeeds.

Run:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run test:e2e
```

Expected: all Playwright tests pass using only local fixtures.

Run:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run build:edge
```

Expected: Edge MV3 build succeeds.

- [ ] **Step 5: Commit acceptance coverage and docs**

```bash
git add tests/e2e/fixtures/semrush-mirror.html tests/e2e/fixtures/comment-no-website.html tests/e2e/fixtures/comment-link-removed.html tests/e2e/extension.spec.ts README.md
git commit -m "test: verify separated backlink workflows"
```

---

## Final Manual Smoke Test

Perform this only on a Semrush account/mirror session and blog site the user is authorized to test:

- [ ] Load `.output/chrome-mv3` in Chrome/Edge.
- [ ] Open a Semrush mirror, log in manually, and keep the tab selected.
- [ ] Create a two-domain collection task with a two-page limit.
- [ ] Confirm only `backlinks/webapi2` responses from that tab appear in diagnostics.
- [ ] Confirm AS and Follow/Nofollow display but do not filter.
- [ ] Close the mirror tab, confirm `needs_attention`, reselect it, and resume at the saved target/page.
- [ ] Confirm collection completion leaves publishing paused.
- [ ] Select one eligible external link and add it to publishing.
- [ ] On an authorized website-field fixture, confirm the body contains no link.
- [ ] On an authorized no-website fixture, confirm the body contains exactly one link.
- [ ] Confirm a stripped link records “评论已提交，外链未生效” and is not submitted again.
- [ ] Export local Excel and verify five worksheets; if using Sheets, verify five business sheets and schema version 2.
