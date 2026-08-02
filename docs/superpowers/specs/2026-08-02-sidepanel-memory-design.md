# Side Panel Memory Stability Design

## Problem

The Tabbit extension renderer crashed twice on 2026-08-02 after its V8 heap
grew to approximately 3.9 GB. Crashpad identified the loaded extension origin
as `chrome-extension://bhkcegagbikjaghcgloembmkkehammil` and reported
`MarkCompactCollector: young object promotion failed`.

The current side panel starts a new `getSnapshot` request every two seconds
without waiting for the previous request to finish. Each request returns the
complete publishing queue, backlink library, audits, collection tasks,
projects, and settings. In local mode, computing the five summary counts also
loads all five IndexedDB object stores with `getAll()`. As data grows, requests
can overlap and repeatedly allocate and structured-clone the same full data
sets between the background worker and side panel renderer.

`capture_timeout` is a collection workflow error and is not the renderer crash
cause.

## Goals

- Keep collection progress visibly current while the side panel is open.
- Guarantee that status refreshes never overlap.
- Stop status polling while the side panel document is hidden.
- Keep the overview response bounded independently of library and queue size.
- Load library, publishing, and audit details only when their page is active.
- Page and filter large record sets in the storage layer.
- Compute local summary counts without materializing stored records.
- Preserve all existing collection, library, publishing, project, and export
  behavior.
- Preserve existing local data without migration or deletion.

## Non-goals

- Replacing polling with a persistent event stream.
- Changing collection scoring, probing, publishing, or permission behavior.
- Changing the existing storage schema.
- Automatically restarting paused or failed collection tasks.
- Clearing old tasks or backlink records.

## Architecture

### Lightweight overview

Replace the monolithic `UiSnapshot` boundary with a lightweight overview
snapshot. It contains:

- extension build ID and connection state;
- selected project, project configuration, and settings;
- collection task summaries and selected mirror-tab health;
- local storage counts;
- publishing status, aggregate metrics, and current task summary;
- counts needed for navigation badges.

It does not contain backlink-library records, publishing rows, or audit
contents.

The overview remains the only periodically refreshed response.

### Single-flight polling

The side panel owns one polling loop:

1. Request the overview.
2. Apply the response or expose a recoverable overview error.
3. After the request settles, schedule the next request two seconds later.

The next request cannot start while the previous request is pending. A
`visibilitychange` listener cancels the timer when the document becomes hidden
and performs an immediate refresh when it becomes visible again. Component
unmount cancels pending timers and prevents stale responses from updating
state.

Collection wake-up remains tied to a successfully received, build-compatible
overview that reports collection as running.

### Page-specific detail APIs

The UI API exposes separate reads for large data:

- `getLibraryPage(query)`
- `getPublishingPage(query)`
- `getAuditPage(query)`

Each query has a project ID, zero-based page, and bounded page size. Library
queries additionally accept task ID, state, target domain, and filter reason.
Responses contain rows, total row count, and filter-option metadata needed by
the active page.

The default page size is 100. The background validates page size and rejects
values outside the supported range rather than allowing an unbounded read.

The UI requests detail data when its page becomes active and when a relevant
filter or page changes. Overview refreshes do not trigger detail reloads.
Mutating actions refresh the overview and the currently active detail page
after completion.

### Storage queries

Local repositories implement bounded list queries. Filtering and pagination
occur before records cross the background/UI runtime boundary. Where the
current IndexedDB schema does not provide a matching index, the repository may
scan internally for the first implementation, but it returns only the requested
page and metadata. This keeps the renderer and runtime message bounded without
requiring a data migration.

Google Sheets repositories apply the same public query contract. They may read
the backing range internally, but only the requested page crosses into the
side-panel process.

Local summary counts use one readonly transaction and `IDBObjectStore.count()`
for each store. They do not call the full database snapshot method.

## UI behavior

- Collection, Projects, and Settings use only the overview snapshot.
- Library shows a paginated table and server-derived filter options.
- Publishing loads queue rows only while the Publishing page is active.
- Audit contents load only for the audit view.
- Changing primary pages cancels or ignores stale detail responses.
- A detail-read failure leaves the rest of the side panel usable, preserves
  the last successful detail page, and shows a page-local retry action.
- An overview failure continues to use the existing connection-recovery
  boundary because the overview is required for global navigation.

No automatic queueing, reprobe, publishing, form filling, or submission is
introduced.

## Public contracts

The public TypeScript contracts distinguish:

- `UiOverviewSnapshot`
- `PagedResult<T>`
- `LibraryPageQuery` and `LibraryPageResult`
- `PublishingPageQuery` and `PublishingPageResult`
- `AuditPageQuery` and `AuditPageResult`

The runtime message dispatcher uses separate action names for overview and
detail reads. Legacy `getSnapshot` remains only if required for a short
compatibility bridge during implementation; production UI code must not poll
it.

## Error handling

- Invalid page numbers, page sizes, or filter values return explicit UI action
  errors.
- A failed detail request does not clear the last successful rows.
- Responses carry no credentials; the existing API-key redaction remains.
- Stale async responses are ignored using a request generation token.
- A build mismatch still blocks workflow actions and offers the existing
  explicit extension reload recovery.

## Test design

Implementation follows vertical red-green-refactor cycles:

1. A pending overview request prevents another poll from starting.
2. Hidden documents stop polling and visible documents refresh immediately.
3. Local summary counts use `count()` and do not call `getAll()`.
4. The overview response excludes library rows, publishing rows, and audits.
5. Library queries return correct filtered totals and bounded pages.
6. Publishing and audit queries return bounded pages.
7. Entering each UI page loads only its corresponding detail API.
8. Page-local errors preserve navigation and the last successful page.
9. Existing collection, deletion, export, and publishing action tests remain
   green.

## Verification

The change is accepted when:

- all unit and integration tests pass;
- TypeScript validation passes;
- the production Chrome extension build passes;
- the built manifest and compiled build identifiers agree;
- the extension is reloaded in Tabbit and its side panel remains open for at
  least five minutes;
- extension renderer memory remains bounded rather than rising toward the V8
  heap limit;
- no new Crashpad dump is created during the observation window;
- no collection or publishing workflow is started as part of verification.

## Rollout

The implementation is committed on the existing repository branch and merged
to `main` after verification, following the user's existing instruction. The
working tree's unrelated `artifacts/` and `docs/audits/` directories remain
untouched. Pushing `main` requires a separate explicit user instruction because
the current local branch is already ahead of `origin/main`.
