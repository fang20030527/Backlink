# Bounded Domain Candidate Probing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace pre-probe single-winner deduplication with deterministic Top 3 per-domain sequential probing, capped at 100 real probes per task, so a failed first URL can fall back to a later eligible URL without touching publishing.

**Architecture:** Keep URL classification and ranking pure in `url-ranking.ts`. Add a pure `probe-plan.ts` module that converts persisted library records into initial Top 3 states, resumable probe batches, and post-eligible dedupe updates. Keep `CollectionRunner` as the coordinator that reads records, applies planner output, performs one read-only probe per selected domain, and persists every result immediately.

**Tech Stack:** TypeScript 5.8, WXT 0.20, Manifest V3, Vitest, fake-indexeddb, React 19, Playwright.

## Global Constraints

- Per source hostname, at most 3 candidate URLs may be automatically probed.
- Per collection task, at most 100 candidate URLs may be automatically probed.
- A probe batch contains at most 5 URLs and at most 1 URL per source hostname.
- `domain_deduplicated` may be produced only after the same exact hostname has an `eligible` record.
- `candidate_permission_missing` must leave the current record in `awaiting_probe` and pause the task as `needs_attention / resumeStatus=probing`.
- Probe results must be persisted one record at a time before another candidate from that hostname is selected.
- Collection and probing must never enqueue, fill, or submit a comment.
- Do not read browser cookies, profile data, localStorage, or live browser IndexedDB during real verification.
- Do not bypass login, CAPTCHA, consent, Cloudflare, 403, or site restrictions.
- Do not submit Git commits, push, create a PR, deploy, migrate a database, or modify production configuration.
- Existing user changes in the dirty worktree must be preserved.
- Controlled fixtures and extension E2E must not be described as real Semrush or real publishing.

---

## File Structure

**Create**

- `src/collection/probe-plan.ts`
  - Owns Top 3 initial planning, task/global budget calculation, one-per-domain batch selection, and eligible-domain cleanup.
- `tests/unit/probe-plan.test.ts`
  - Verifies planner behavior without browser or repository mocks.

**Modify**

- `src/collection/url-ranking.ts`
  - Owns URL classification, scoring, and deterministic per-hostname ranking only.
- `src/collection/runner.ts`
  - Coordinates storage, planner calls, candidate probing, and immediate persistence.
- `src/collection/semrush-filter.ts`
  - Adds `domain_probe_limit` and `global_probe_limit`.
- `tests/unit/url-ranking.test.ts`
  - Verifies listing/search/resource handling and dotted slugs.
- `tests/integration/collection-workflow.test.ts`
  - Verifies A→B fallback, B winner cleanup, recovery, permission pause, and queue isolation through `CollectionService`.

**Do not modify unless a failing test proves it necessary**

- Publishing queue, AI, Publisher, candidate form adapters, permission flow, mirror capture, storage schema, and UI component files.

---

### Task 1: Make URL Ranking Conservative and Deterministic

**Files:**

- Modify: `src/collection/url-ranking.ts`
- Modify: `tests/unit/url-ranking.test.ts`

**Interfaces:**

- Produces:

```ts
export interface RankedCandidate<T extends CapturedSemrushRow> {
  row: T;
  score: number;
}

export function rankDomainCandidates<T extends CapturedSemrushRow>(
  rows: readonly T[],
): Map<string, RankedCandidate<T>[]>;
```

- `scoreArticleUrl(rawUrl)` remains the public URL decision interface.
- `rankDomainCandidates` groups by exact normalized hostname and returns each group in stable descending priority.

- [ ] **Step 1: Add one failing dotted-slug/resource test**

Add to `tests/unit/url-ranking.test.ts`:

```ts
it('rejects known resources without rejecting dotted article slugs', () => {
  expect(scoreArticleUrl(
    'https://same.example/blog/my-product.v3',
  )).toMatchObject({ keep: true });
  expect(scoreArticleUrl(
    'https://same.example/blog/hero.jpg',
  )).toMatchObject({
    keep: false,
    reason: 'unsupported_resource',
  });
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```bash
npx vitest run tests/unit/url-ranking.test.ts
```

Expected: FAIL because `.v3` is currently treated as an unsupported extension.

- [ ] **Step 3: Replace extension allowlisting with a known-resource denylist**

In `src/collection/url-ranking.ts`, replace `ALLOWED_EXTENSIONS` with:

```ts
const REJECTED_RESOURCE_EXTENSIONS = new Set([
  '.7z', '.avi', '.css', '.csv', '.doc', '.docx', '.eot', '.gif',
  '.gz', '.ico', '.jpeg', '.jpg', '.js', '.json', '.map', '.mjs',
  '.mov', '.mp3', '.mp4', '.pdf', '.png', '.ppt', '.pptx', '.rar',
  '.rss', '.svg', '.tar', '.ttf', '.webm', '.webp', '.woff',
  '.woff2', '.xls', '.xlsx', '.xml', '.zip',
]);
```

Change the resource decision to:

```ts
const fileExtension = extension(url.pathname);
if (REJECTED_RESOURCE_EXTENSIONS.has(fileExtension)) {
  return {
    keep: false,
    score: 0,
    reason: 'unsupported_resource',
    ruleId: `extension:${fileExtension}`,
  };
}
```

- [ ] **Step 4: Run the focused test and verify GREEN**

Run:

```bash
npx vitest run tests/unit/url-ranking.test.ts
```

Expected: PASS.

- [ ] **Step 5: Add one failing search/listing test**

Add:

```ts
it.each([
  'https://example.com/moontide/category/play/page/11/',
  'https://example.com/tag/seo/',
  'https://example.com/author/alex/',
  'https://example.com/search/openfront/',
  'https://example.com/?s=openfront',
  'https://co.search.yahoo.com/mobile/s?p=openfront',
])('rejects an explicit listing or search URL: %s', (url) => {
  expect(scoreArticleUrl(url)).toMatchObject({
    keep: false,
    reason: 'non_article_url',
  });
});
```

- [ ] **Step 6: Run the focused test and verify RED**

Run:

```bash
npx vitest run tests/unit/url-ranking.test.ts
```

Expected: FAIL for deep listing paths, query searches, or search hostnames.

- [ ] **Step 7: Implement exact search/listing classification**

Add:

```ts
const LISTING_SEGMENTS = new Set([
  'archive',
  'author',
  'category',
  'feed',
  'search',
  'tag',
]);
const SEARCH_QUERY_KEYS = new Set(['q', 's', 'search']);

function isExplicitListingOrSearch(url: URL, segments: string[]): boolean {
  if (url.hostname.toLowerCase().split('.').includes('search')) return true;
  if (segments.some((segment) => LISTING_SEGMENTS.has(segment))) return true;
  if (segments.some((segment, index) => (
    segment === 'page' && /^\d+$/.test(segments[index + 1] ?? '')
  ))) return true;
  return [...url.searchParams.keys()]
    .some((key) => SEARCH_QUERY_KEYS.has(key.toLowerCase()));
}
```

After the homepage check, return:

```ts
if (isExplicitListingOrSearch(url, segments)) {
  return {
    keep: false,
    score: 0,
    reason: 'non_article_url',
    ruleId: 'listing_or_search',
  };
}
```

Remove `REJECTED_FIRST_SEGMENTS`; its responsibility is now covered by the full-path classifier.

- [ ] **Step 8: Run the focused test and verify GREEN**

Run:

```bash
npx vitest run tests/unit/url-ranking.test.ts
```

Expected: PASS.

- [ ] **Step 9: Add the ranked-candidates public behavior test**

Replace the single-winner assertion with:

```ts
it('returns every candidate per exact hostname in stable rank order', () => {
  const result = rankDomainCandidates([
    row({
      sourceUrl: 'https://same.example/updates/company-news',
      sourceIndex: 0,
    }),
    row({
      sourceUrl: 'https://same.example/blog/2026/07/guide/',
      sourceIndex: 1,
    }),
    row({
      sourceUrl: 'https://same.example/blog/active-first/',
      sourceIndex: 2,
    }),
  ]);

  expect(result.get('same.example')?.map(({ row: candidate }) => (
    candidate.sourceUrl
  ))).toEqual([
    'https://same.example/blog/2026/07/guide/',
    'https://same.example/blog/active-first/',
    'https://same.example/updates/company-news',
  ]);
});
```

Update imports from `selectDomainWinners` to `rankDomainCandidates`.

- [ ] **Step 10: Run the focused test and verify RED**

Run:

```bash
npx vitest run tests/unit/url-ranking.test.ts
```

Expected: FAIL because `rankDomainCandidates` does not exist.

- [ ] **Step 11: Implement `rankDomainCandidates`**

Keep the existing group and sort logic, but return the full sorted array:

```ts
export interface RankedCandidate<T extends CapturedSemrushRow> {
  row: T;
  score: number;
}

export function rankDomainCandidates<T extends CapturedSemrushRow>(
  rows: readonly T[],
): Map<string, RankedCandidate<T>[]> {
  const grouped = new Map<string, RankedCandidate<T>[]>();
  for (const row of rows) {
    const decision = scoreArticleUrl(row.sourceUrl);
    const domain = normalizedDomain(row);
    if (!decision.keep || !domain) continue;
    const candidates = grouped.get(domain) ?? [];
    candidates.push({ row, score: decision.score });
    grouped.set(domain, candidates);
  }
  for (const candidates of grouped.values()) {
    candidates.sort((left, right) => (
      right.score - left.score
      || activityPriority(right.row) - activityPriority(left.row)
      || newPriority(right.row) - newPriority(left.row)
      || left.row.sourceIndex - right.row.sourceIndex
      || left.row.sourceUrl.localeCompare(right.row.sourceUrl)
    ));
  }
  return grouped;
}
```

Delete `RankedLoser`, `RankedWinner`, and `selectDomainWinners`.

- [ ] **Step 12: Run the URL ranking suite**

Run:

```bash
npx vitest run tests/unit/url-ranking.test.ts
```

Expected: PASS.

- [ ] **Step 13: Review the local diff without committing**

Run:

```bash
git diff --check -- src/collection/url-ranking.ts tests/unit/url-ranking.test.ts
git diff -- src/collection/url-ranking.ts tests/unit/url-ranking.test.ts
```

Expected: no whitespace errors; only ranking/classification changes. Do not stage or commit.

---

### Task 2: Create a Pure Top 3 Probe Planner

**Files:**

- Create: `src/collection/probe-plan.ts`
- Create: `tests/unit/probe-plan.test.ts`
- Modify: `src/collection/semrush-filter.ts`

**Interfaces:**

- Consumes:
  - `rankDomainCandidates(rows)`
  - persisted `BacklinkLibraryRecord.urlScore`, `sourceIndex`, `state`, `filterReason`, `probedAt`
- Produces:

```ts
export const MAX_PROBES_PER_DOMAIN = 3;
export const MAX_PROBES_PER_TASK = 100;
export const PROBE_BATCH_SIZE = 5;

export function prepareInitialProbeRecords(
  candidates: readonly BacklinkLibraryRecord[],
  now: string,
): BacklinkLibraryRecord[];

export interface ProbeBatchPlan {
  candidates: BacklinkLibraryRecord[];
  updates: BacklinkLibraryRecord[];
}

export function buildProbeBatchPlan(
  taskRecords: readonly BacklinkLibraryRecord[],
  currentTargetRecords: readonly BacklinkLibraryRecord[],
  now: string,
): ProbeBatchPlan;

export function dedupeAfterEligible(
  currentTargetRecords: readonly BacklinkLibraryRecord[],
  winner: BacklinkLibraryRecord,
  now: string,
): BacklinkLibraryRecord[];
```

- [ ] **Step 1: Add `domain_probe_limit` and `global_probe_limit` to the filter reason union**

In `src/collection/semrush-filter.ts`:

```ts
export type SemrushFilterReason =
  | 'invalid_url'
  | 'non_text'
  | 'inactive'
  | 'lost'
  | 'spam_domain'
  | 'unsupported_resource'
  | 'non_article_url'
  | 'domain_probe_limit'
  | 'global_probe_limit'
  | 'domain_deduplicated';
```

- [ ] **Step 2: Write the failing initial Top 3 planner test**

Create `tests/unit/probe-plan.test.ts` with a `record()` fixture producing
`BacklinkLibraryRecord` values, then add:

```ts
it('keeps only the top three candidates per exact hostname', () => {
  const rows = [0, 1, 2, 3].map((sourceIndex) => record({
    id: `record-${sourceIndex}`,
    sourceUrl: `https://same.example/blog/post-${sourceIndex}/`,
    sourceIndex,
  }));

  const updates = prepareInitialProbeRecords(
    rows,
    '2026-08-01T00:00:00.000Z',
  );

  expect(updates.map(({ state, filterReason, dedupeWinnerId }) => ({
    state,
    filterReason,
    dedupeWinnerId,
  }))).toEqual([
    { state: 'awaiting_probe', filterReason: '', dedupeWinnerId: '' },
    { state: 'awaiting_probe', filterReason: '', dedupeWinnerId: '' },
    { state: 'awaiting_probe', filterReason: '', dedupeWinnerId: '' },
    {
      state: 'filtered_out',
      filterReason: 'domain_probe_limit',
      dedupeWinnerId: '',
    },
  ]);
});
```

- [ ] **Step 3: Run the planner test and verify RED**

Run:

```bash
npx vitest run tests/unit/probe-plan.test.ts
```

Expected: FAIL because `probe-plan.ts` does not exist.

- [ ] **Step 4: Implement initial Top 3 planning**

Create `src/collection/probe-plan.ts`. Use the generic
`rankDomainCandidates<BacklinkLibraryRecord>` result so record IDs and all
persisted fields remain available without URL-based lookup:

```ts
export const MAX_PROBES_PER_DOMAIN = 3;
export const MAX_PROBES_PER_TASK = 100;
export const PROBE_BATCH_SIZE = 5;

export function prepareInitialProbeRecords(
  candidates: readonly BacklinkLibraryRecord[],
  now: string,
): BacklinkLibraryRecord[] {
  const updates: BacklinkLibraryRecord[] = [];
  for (const ranked of rankDomainCandidates(candidates).values()) {
    ranked.forEach((candidate, index) => {
      const withinLimit = index < MAX_PROBES_PER_DOMAIN;
      updates.push({
        ...candidate.row,
        urlScore: candidate.score,
        state: withinLimit ? 'awaiting_probe' : 'filtered_out',
        filterReason: withinLimit ? '' : 'domain_probe_limit',
        dedupeWinnerId: '',
        updatedAt: now,
      });
    });
  }
  return updates;
}
```

- [ ] **Step 5: Run the planner test and verify GREEN**

Run:

```bash
npx vitest run tests/unit/probe-plan.test.ts
```

Expected: PASS.

- [ ] **Step 6: Write the failing one-per-domain batch test**

Add:

```ts
it('selects at most one pending candidate per hostname per batch', () => {
  const targetRows = [
    record({ id: 'same-1', sourceIndex: 0 }),
    record({ id: 'same-2', sourceIndex: 1 }),
    record({
      id: 'other-1',
      sourceDomain: 'other.example',
      sourceUrl: 'https://other.example/blog/post/',
      sourceIndex: 2,
    }),
  ];

  const plan = buildProbeBatchPlan(
    targetRows,
    targetRows,
    '2026-08-01T00:00:00.000Z',
  );

  expect(plan.candidates.map(({ id }) => id)).toEqual([
    'same-1',
    'other-1',
  ]);
  expect(plan.updates).toEqual([]);
});
```

- [ ] **Step 7: Run the planner test and verify RED**

Run:

```bash
npx vitest run tests/unit/probe-plan.test.ts
```

Expected: FAIL because `buildProbeBatchPlan` does not exist.

- [ ] **Step 8: Implement stable batch selection**

Add private helpers:

```ts
function sourceHostname(record: BacklinkLibraryRecord): string {
  if (record.sourceDomain.trim()) return record.sourceDomain.trim().toLowerCase();
  try {
    return new URL(record.sourceUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function comparePersistedRank(
  left: BacklinkLibraryRecord,
  right: BacklinkLibraryRecord,
): number {
  return (
    right.urlScore - left.urlScore
    || left.sourceIndex - right.sourceIndex
    || left.sourceUrl.localeCompare(right.sourceUrl)
  );
}

function wasActuallyProbed(record: BacklinkLibraryRecord): boolean {
  return Boolean(record.probedAt);
}
```

Implement `buildProbeBatchPlan` so it:

1. groups current-target records by exact hostname;
2. skips any group containing `eligible`;
3. sorts only `awaiting_probe` by persisted rank;
4. takes one record per group;
5. limits the result to `min(PROBE_BATCH_SIZE, remainingTaskBudget)`.

- [ ] **Step 9: Run the planner test and verify GREEN**

Run:

```bash
npx vitest run tests/unit/probe-plan.test.ts
```

Expected: PASS.

- [ ] **Step 10: Write the failing existing-winner cleanup test**

Add:

```ts
it('deduplicates only unprobed records after an eligible winner exists', () => {
  const winner = record({
    id: 'winner',
    state: 'eligible',
    probedAt: '2026-08-01T00:00:00.000Z',
  });
  const realFailure = record({
    id: 'failed',
    state: 'ineligible',
    filterReason: 'no_comment_form',
    probedAt: '2026-08-01T00:00:00.000Z',
  });
  const pending = record({ id: 'pending', sourceIndex: 2 });
  const deferred = record({
    id: 'deferred',
    state: 'filtered_out',
    filterReason: 'domain_probe_limit',
    sourceIndex: 3,
  });

  const updates = dedupeAfterEligible(
    [winner, realFailure, pending, deferred],
    winner,
    '2026-08-01T00:01:00.000Z',
  );

  expect(updates.map(({ id, filterReason, dedupeWinnerId }) => ({
    id,
    filterReason,
    dedupeWinnerId,
  }))).toEqual([
    {
      id: 'pending',
      filterReason: 'domain_deduplicated',
      dedupeWinnerId: 'winner',
    },
    {
      id: 'deferred',
      filterReason: 'domain_deduplicated',
      dedupeWinnerId: 'winner',
    },
  ]);
});
```

- [ ] **Step 11: Run the planner test and verify RED**

Run:

```bash
npx vitest run tests/unit/probe-plan.test.ts
```

Expected: FAIL because `dedupeAfterEligible` does not exist.

- [ ] **Step 12: Implement idempotent eligible cleanup**

Implement:

```ts
export function dedupeAfterEligible(
  currentTargetRecords: readonly BacklinkLibraryRecord[],
  winner: BacklinkLibraryRecord,
  now: string,
): BacklinkLibraryRecord[] {
  const hostname = sourceHostname(winner);
  return currentTargetRecords
    .filter((record) => (
      record.id !== winner.id
      && sourceHostname(record) === hostname
      && !record.probedAt
      && (
        record.state === 'awaiting_probe'
        || (
          record.state === 'filtered_out'
          && ['domain_probe_limit', 'global_probe_limit']
            .includes(record.filterReason)
        )
      )
    ))
    .map((record) => ({
      ...record,
      state: 'filtered_out',
      filterReason: 'domain_deduplicated',
      dedupeWinnerId: winner.id,
      updatedAt: now,
    }));
}
```

At the start of `buildProbeBatchPlan`, collect the same updates for any group
that already contains an eligible winner. This makes restart cleanup idempotent.

- [ ] **Step 13: Run all planner tests**

Run:

```bash
npx vitest run tests/unit/probe-plan.test.ts
```

Expected: PASS.

- [ ] **Step 14: Review the local diff without committing**

Run:

```bash
git diff --check -- src/collection/probe-plan.ts src/collection/semrush-filter.ts tests/unit/probe-plan.test.ts
git diff -- src/collection/probe-plan.ts src/collection/semrush-filter.ts tests/unit/probe-plan.test.ts
```

Expected: no whitespace errors; no storage, UI, permission, or publishing edits.

---

### Task 3: Integrate Sequential Fallback Through CollectionService

**Files:**

- Modify: `src/collection/runner.ts`
- Modify: `tests/integration/collection-workflow.test.ts`

**Interfaces:**

- Consumes:
  - `prepareInitialProbeRecords`
  - `buildProbeBatchPlan`
  - `dedupeAfterEligible`
- Produces:
  - observable `CollectionService.wake()` behavior:
    - A is probed first;
    - A `no_comment_form` is persisted before B;
    - B is probed on a later wake;
    - B eligible causes C dedupe;
    - queue remains empty.

- [ ] **Step 1: Extend the integration harness with URL-specific analyses**

Add to the harness input:

```ts
candidateAnalysisForUrl?: (
  url: string,
) => CandidateAnalysis | Promise<CandidateAnalysis>;
```

Replace the inline candidate dependency with a reusable mock and service
factory:

```ts
const candidate = {
  probe: input?.candidateError
    ? vi.fn().mockRejectedValue(input.candidateError)
    : vi.fn(async (url: string) => (
      input?.candidateAnalysisForUrl?.(url) ?? eligibleAnalysis
    )),
};

const createService = () => new CollectionService({
  stores: {
    forSettings: vi.fn().mockResolvedValue({ key: 'local', stores }),
  },
  settings,
  mirror,
  sessions,
  candidate,
  diagnostics: {
    add: vi.fn().mockResolvedValue(undefined),
  },
  idFactory: () => `generated-${++nextId}`,
  clock: () => new Date('2026-07-30T00:00:00.000Z'),
  captureTimeoutMs: 100,
});

service = createService();
const restartService = () => {
  service = createService();
  return service;
};
```

Return `{ service, restartService, candidate, stores, settings, mirror,
sessions }` so tests can assert exact probe order and rebuild the service over
the same persisted state.

- [ ] **Step 2: Write the failing A→B fallback integration test**

Add this helper:

```ts
function ineligibleAnalysis(
  skipReason: CandidateAnalysis['skipReason'],
): CandidateAnalysis {
  return {
    publishable: false,
    skipReason,
    title: '',
    text: '',
    language: 'und',
    existingComments: [],
    discoveredDomains: [],
    latestCommentAt: '',
    linkPlacement: '',
    form: null,
  };
}
```

Then add:

```ts
it('probes same-domain candidates in order until one is eligible', async () => {
  const urls = {
    a: 'https://same.example/blog/2026/07/a/',
    b: 'https://same.example/blog/2026/07/b/',
    c: 'https://same.example/blog/2026/07/c/',
  };
  const { service, stores, candidate } = await harness({
    captureForDomain: () => ({
      data: {
        rows: [
          capturedRow(urls.a),
          capturedRow(urls.b),
          capturedRow(urls.c),
        ],
      },
    }),
    candidateAnalysisForUrl: (url) => (
      url === urls.a
        ? ineligibleAnalysis('no_comment_form')
        : eligibleAnalysis
    ),
  });
  const task = await service.create({
    projectId: 'project-1',
    targetDomains: ['target.example'],
    maxRows: 100,
    maxPages: 1,
  });
  await service.start(task.id, 42);

  await service.wake();
  await service.wake();

  expect(candidate.probe).toHaveBeenCalledTimes(1);
  expect(candidate.probe).toHaveBeenLastCalledWith(
    urls.a,
    expect.any(Object),
  );
  expect(await stores.library.list('project-1')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        sourceUrl: urls.a,
        state: 'ineligible',
        filterReason: 'no_comment_form',
      }),
      expect.objectContaining({
        sourceUrl: urls.b,
        state: 'awaiting_probe',
      }),
      expect.objectContaining({
        sourceUrl: urls.c,
        state: 'awaiting_probe',
      }),
    ]),
  );

  await service.wake();

  expect(candidate.probe).toHaveBeenCalledTimes(2);
  expect(candidate.probe).toHaveBeenLastCalledWith(
    urls.b,
    expect.any(Object),
  );
  expect(await stores.library.list('project-1')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        sourceUrl: urls.a,
        filterReason: 'no_comment_form',
      }),
      expect.objectContaining({
        sourceUrl: urls.b,
        state: 'eligible',
      }),
      expect.objectContaining({
        sourceUrl: urls.c,
        state: 'filtered_out',
        filterReason: 'domain_deduplicated',
      }),
    ]),
  );
  expect(await stores.queue.list()).toEqual([]);
});
```

- [ ] **Step 3: Run the integration test and verify RED**

Run:

```bash
npx vitest run tests/integration/collection-workflow.test.ts
```

Expected: FAIL because current `finishTargetCollection` pre-deduplicates B and C.

- [ ] **Step 4: Replace single-winner finalization**

In `src/collection/runner.ts`:

- replace the `selectDomainWinners` import with planner imports;
- in `finishTargetCollection`, replace the winner/loser loop with:

```ts
const updates = prepareInitialProbeRecords(candidates, now);
if (updates.length > 0) await this.dependencies.library.upsert(updates);
```

The rest of the task transition to `probing` stays unchanged.

- [ ] **Step 5: Replace raw `.slice(0, 5)` batch selection**

In `probeBatch`:

1. derive `taskRecords` and `currentTargetRecords`;
2. call `buildProbeBatchPlan(taskRecords, currentTargetRecords, nowIso)`;
3. persist `plan.updates` before opening a candidate;
4. iterate `plan.candidates`;
5. immediately persist each probe result;
6. after an eligible result, read current records and persist
   `dedupeAfterEligible(...)`.

The coordinating shape must remain:

```ts
const plan = buildProbeBatchPlan(
  taskRecords,
  currentTargetRecords,
  now.toISOString(),
);
if (plan.updates.length > 0) {
  await this.dependencies.library.upsert(plan.updates);
}
for (const record of plan.candidates) {
  const update = await this.probeRecord(record, now);
  await this.dependencies.library.upsert([update]);
  if (update.state === 'eligible') {
    const refreshed = await this.dependencies.library.list(task.projectId);
    const dedupeUpdates = dedupeAfterEligible(
      refreshed.filter((candidate) => (
        candidate.collectionTaskId === task.id
        && candidate.targetDomain === domain
      )),
      update,
      now.toISOString(),
    );
    if (dedupeUpdates.length > 0) {
      await this.dependencies.library.upsert(dedupeUpdates);
    }
  }
}
```

Extract the existing candidate try/catch conversion into:

```ts
private async probeRecord(
  record: BacklinkLibraryRecord,
  now: Date,
): Promise<BacklinkLibraryRecord>
```

This keeps `probeBatch` responsible only for orchestration.

- [ ] **Step 6: Run the integration test and verify GREEN**

Run:

```bash
npx vitest run tests/integration/collection-workflow.test.ts
```

Expected: PASS, including the new A→B fallback test.

- [ ] **Step 7: Run focused unit and integration suites**

Run:

```bash
npx vitest run \
  tests/unit/url-ranking.test.ts \
  tests/unit/probe-plan.test.ts \
  tests/integration/collection-workflow.test.ts
```

Expected: PASS.

- [ ] **Step 8: Review the local diff without committing**

Run:

```bash
git diff --check -- src/collection/runner.ts tests/integration/collection-workflow.test.ts
git diff -- src/collection/runner.ts tests/integration/collection-workflow.test.ts
```

Expected: no whitespace errors; publishing code untouched.

---

### Task 4: Enforce the 100-Probe Task Budget

**Files:**

- Modify: `src/collection/probe-plan.ts`
- Modify: `tests/unit/probe-plan.test.ts`
- Modify: `tests/integration/collection-workflow.test.ts`

**Interfaces:**

- `buildProbeBatchPlan` counts records with non-empty `probedAt` across the whole collection task.
- When the remaining budget is 0, every current-target `awaiting_probe` becomes
  `filtered_out / global_probe_limit` with empty `probedAt` and empty
  `dedupeWinnerId`.

- [ ] **Step 1: Write the failing pure budget test**

Add:

```ts
it('defers pending candidates after one hundred real task probes', () => {
  const probed = Array.from({ length: 100 }, (_, index) => record({
    id: `probed-${index}`,
    sourceDomain: `probed-${index}.example`,
    sourceUrl: `https://probed-${index}.example/blog/post/`,
    state: 'ineligible',
    filterReason: 'no_comment_form',
    probedAt: '2026-08-01T00:00:00.000Z',
  }));
  const pending = record({
    id: 'pending',
    sourceDomain: 'pending.example',
    sourceUrl: 'https://pending.example/blog/post/',
  });

  const plan = buildProbeBatchPlan(
    [...probed, pending],
    [pending],
    '2026-08-01T00:01:00.000Z',
  );

  expect(plan.candidates).toEqual([]);
  expect(plan.updates).toEqual([
    expect.objectContaining({
      id: 'pending',
      state: 'filtered_out',
      filterReason: 'global_probe_limit',
      probedAt: '',
      dedupeWinnerId: '',
    }),
  ]);
});
```

- [ ] **Step 2: Run the planner test and verify RED**

Run:

```bash
npx vitest run tests/unit/probe-plan.test.ts
```

Expected: FAIL because pending candidates are still selected.

- [ ] **Step 3: Implement remaining-budget enforcement**

In `buildProbeBatchPlan`:

```ts
const probedCount = taskRecords.filter(wasActuallyProbed).length;
const remainingBudget = Math.max(0, MAX_PROBES_PER_TASK - probedCount);
```

If `remainingBudget === 0`, return no candidates and updates for every
current-target `awaiting_probe`. Otherwise slice selected domains by:

```ts
Math.min(PROBE_BATCH_SIZE, remainingBudget)
```

- [ ] **Step 4: Run the planner test and verify GREEN**

Run:

```bash
npx vitest run tests/unit/probe-plan.test.ts
```

Expected: PASS.

- [ ] **Step 5: Review the local diff without committing**

Run:

```bash
git diff --check -- src/collection/probe-plan.ts tests/unit/probe-plan.test.ts
```

Expected: no whitespace errors.

---

### Task 5: Lock Down MV3 Recovery Semantics

**Files:**

- Modify: `tests/integration/collection-workflow.test.ts`
- Modify: `src/collection/probe-plan.ts`
- Modify: `src/collection/runner.ts`

**Interfaces:**

- Recovery is derived from persisted library records, not an in-memory domain cursor.
- Existing `ineligible` results are terminal.
- Existing `eligible` results cause idempotent cleanup before any new page opens.

- [ ] **Step 1: Write the A-persisted recovery test**

Add:

```ts
it('resumes with the second same-domain candidate after worker restart', async () => {
  const urls = {
    a: 'https://same.example/blog/2026/07/a/',
    b: 'https://same.example/blog/2026/07/b/',
  };
  const {
    service,
    restartService,
    stores,
    candidate,
  } = await harness({
    captureForDomain: () => ({
      data: { rows: [capturedRow(urls.a), capturedRow(urls.b)] },
    }),
    candidateAnalysisForUrl: (url) => (
      url === urls.a
        ? ineligibleAnalysis('no_comment_form')
        : eligibleAnalysis
    ),
  });
  const task = await service.create({
    projectId: 'project-1',
    targetDomains: ['target.example'],
    maxRows: 100,
    maxPages: 1,
  });
  await service.start(task.id, 42);
  await service.wake();
  await service.wake();

  const a = (await stores.library.list('project-1'))
    .find(({ sourceUrl }) => sourceUrl === urls.a);
  expect(a).toMatchObject({
    state: 'ineligible',
    filterReason: 'no_comment_form',
  });

  candidate.probe.mockClear();
  await restartService().wake();

  expect(candidate.probe).toHaveBeenCalledTimes(1);
  expect(candidate.probe).toHaveBeenLastCalledWith(
    urls.b,
    expect.any(Object),
  );
  expect(await stores.library.get(a!.id)).toMatchObject({
    state: 'ineligible',
    filterReason: 'no_comment_form',
  });
});
```

- [ ] **Step 2: Run the integration test**

Run:

```bash
npx vitest run tests/integration/collection-workflow.test.ts
```

Expected: PASS. A failure exposes an in-memory scheduling dependency.

- [ ] **Step 3: Write the existing-winner-before-cleanup recovery test**

Add:

```ts
it('cleans pending same-domain records when an eligible winner survived restart', async () => {
  const urls = {
    a: 'https://same.example/blog/2026/07/a/',
    b: 'https://same.example/blog/2026/07/b/',
    c: 'https://same.example/blog/2026/07/c/',
  };
  const {
    service,
    restartService,
    stores,
    candidate,
  } = await harness({
    captureForDomain: () => ({
      data: {
        rows: [
          capturedRow(urls.a),
          capturedRow(urls.b),
          capturedRow(urls.c),
        ],
      },
    }),
    candidateAnalysisForUrl: () => ineligibleAnalysis('no_comment_form'),
  });
  const task = await service.create({
    projectId: 'project-1',
    targetDomains: ['target.example'],
    maxRows: 100,
    maxPages: 1,
  });
  await service.start(task.id, 42);
  await service.wake();

  const rows = await stores.library.list('project-1');
  const b = rows.find(({ sourceUrl }) => sourceUrl === urls.b)!;
  const c = rows.find(({ sourceUrl }) => sourceUrl === urls.c)!;
  await stores.library.upsert([{
    ...b,
    state: 'eligible',
    filterReason: '',
    probedAt: '2026-08-01T00:00:00.000Z',
  }]);

  candidate.probe.mockClear();
  await restartService().wake();

  expect(candidate.probe).not.toHaveBeenCalled();
  expect(await stores.library.get(c.id)).toMatchObject({
    state: 'filtered_out',
    filterReason: 'domain_deduplicated',
    dedupeWinnerId: b.id,
  });
});
```

- [ ] **Step 4: Run the integration recovery tests**

Run:

```bash
npx vitest run tests/integration/collection-workflow.test.ts
```

Expected: PASS. The planner must emit eligible cleanup updates before candidate
selection, and the runner must persist those updates before opening a page.

- [ ] **Step 5: Re-run permission recovery regression**

Run:

```bash
npx vitest run tests/integration/collection-workflow.test.ts \
  -t "pauses for candidate access"
```

Expected: PASS with current record still `awaiting_probe`.

- [ ] **Step 6: Run all focused suites**

Run:

```bash
npx vitest run \
  tests/unit/url-ranking.test.ts \
  tests/unit/probe-plan.test.ts \
  tests/integration/collection-workflow.test.ts
```

Expected: PASS.

- [ ] **Step 7: Scan for accidental debug instrumentation**

Run:

```bash
rg -n "\\[DEBUG-|console\\.(log|debug)|debugger" \
  src/collection tests/unit/probe-plan.test.ts \
  tests/integration/collection-workflow.test.ts
```

Expected: no newly introduced debug instrumentation.

---

### Task 6: Independent Review, Full Gates, and Build Handoff

**Files:**

- Create or update:
  - `docs/verification/2026-08-01-bounded-domain-probing-verification.md`

**Interfaces:**

- Produces a verification record containing exact commands, outcomes, build
  hashes, real-verification scope, and remaining risks.

- [ ] **Step 1: Review all changes against the approved design**

Run:

```bash
git diff --check
git status --short --branch
git diff --stat
```

Manually confirm:

- no publication-side file changed for this feature;
- no dependency or lockfile change;
- no permissions expansion;
- no secret or credential added;
- `domain_deduplicated` is only assigned after an eligible winner;
- exact hostname grouping is used;
- task budget is independent from `maxRows`.

- [ ] **Step 2: Run TypeScript and full Vitest**

Run:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run check
```

Expected: TypeScript PASS, all Vitest files PASS, Chrome production build PASS.

- [ ] **Step 3: Run Edge production build**

Run:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run build:edge
```

Expected: PASS.

- [ ] **Step 4: Run packaged extension E2E**

Run:

```bash
npm run test:e2e
```

Expected: all controlled E2E tests PASS. Record them as fixture-backed,
not real Semrush or real publishing.

- [ ] **Step 5: Compute build evidence**

For the actual Chrome directory loaded by the user:

```bash
find /Users/cathug/Documents/博客评论外链插件/.output/chrome-mv3 \
  -type f -print0 | sort -z | xargs -0 shasum -a 256 | shasum -a 256
find /Users/cathug/Documents/博客评论外链插件/.output/chrome-mv3 \
  -type f -exec stat -f %z {} + | awk '{ total += $1 } END { print total }'
```

Record aggregate SHA-256 and total bytes.

- [ ] **Step 6: Persist the verification report**

Write:

```markdown
# Bounded Domain Probing Verification

- Baseline commit: 2d5fca56d84b9be3ba715f52225d80fe43f1f334
- Branch: agent/semrush-collection-split
- Git state: local uncommitted changes
- Focused tests: [exact counts and result]
- Full check: [result]
- Edge build: [result]
- Packaged E2E: [result, explicitly fixture-backed]
- Chrome build bytes: [value]
- Chrome build SHA-256: [value]
- Real publication: not performed
- Remaining real verification: at least one eligible candidate
```

- [ ] **Step 7: Do not commit**

Run:

```bash
git status --short --branch
```

Expected: changes remain local and uncommitted. Do not stage, commit, push,
create a PR, or deploy.

---

### Task 7: Real Read-Only Candidate Verification

**Files:**

- Update:
  - `docs/verification/2026-08-01-bounded-domain-probing-verification.md`

**Interfaces:**

- Uses the user-authorized external browser and already logged-in Semrush mirror.
- Produces visible UI evidence only; it does not inspect cookies, storage, or
  hidden browser state.

- [ ] **Step 1: Synchronize the verified Chrome build**

Copy the newly verified `.output/chrome-mv3` contents to the user's actual loaded
extension directory using a non-destructive synchronization that preserves the
directory path already in use.

- [ ] **Step 2: Ask the user to reload only if the browser requires a manual extension reload**

Do not ask for passwords, cookies, codes, or browser profile files. If login,
CAPTCHA, Passkey, or two-factor authentication appears, stop and ask the user
to complete it personally.

- [ ] **Step 3: Run a bounded real collection/probe task**

Use:

- target: `openfront.io`;
- a small enough `maxRows`/`maxPages` to finish promptly;
- no Google Sheets;
- local storage;
- candidate access only through the existing explicit authorization flow.

Never fill or submit a form and never operate the publishing queue.

- [ ] **Step 4: Verify sequential fallback visibly**

Observe candidate tabs and the plugin library:

- one hostname never has two simultaneous probe pages;
- first `no_comment_form` does not permanently remove its next Top 3 candidate;
- a later candidate can become `eligible`;
- after an eligible record appears, remaining same-host candidates show
  `domain_deduplicated`;
- `发布待处理 = 0`.

- [ ] **Step 5: Apply the real acceptance threshold**

The collection phase passes only if at least one real record is visibly
`eligible`. If no eligible appears:

- do not claim success;
- preserve the exact task counts and visible reasons;
- diagnose whether the remaining blocker is URL recall, candidate analysis,
  site access, or absence of suitable URLs in the bounded sample.

- [ ] **Step 6: Save non-sensitive evidence**

Update the verification report with:

- task ID short display and creation time;
- target domain;
- response rows, stored rows, filtered count, eligible count;
- visible sequential fallback evidence;
- visible `发布待处理 = 0`;
- screenshot paths supplied by the user or captured through the authorized
  browser;
- explicit statement that no form was filled or submitted.

- [ ] **Step 7: Stop before publishing**

After at least one `eligible` record exists, notify the user that collection
acceptance passed. Publishing remains a separate phase requiring explicit
authorization for the exact controlled submission destination.
