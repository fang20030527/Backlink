# Bounded Domain Probing Verification

## Source and scope

- Baseline commit: `2d5fca56d84b9be3ba715f52225d80fe43f1f334`
- Branch: `agent/semrush-collection-split`
- Git state: local uncommitted changes; no stage, commit, push, PR, or deployment
- ChatGPT Pro conversation:
  `https://chatgpt.com/c/6a6c99ef-1428-83ea-916b-b2519177305b`
- Source ZIP:
  `/private/tmp/backlink-top3-pro.DB30cB/backlink-top3-current-2d5fca5.zip`
- Source ZIP bytes: `402302`
- Source ZIP SHA-256:
  `d1b2d391fe5969b59f37854a56fb639c549a6e37a15c73fbacfc17166ab69a3f`
- Source ZIP entries: `156`
- ZIP integrity and pre-upload credential scan: passed

## Implemented behavior

- Keeps the highest-ranked three candidates per exact URL hostname.
- Probes at most one URL per hostname per wake and at most five hostnames.
- Persists each real read-only probe result independently.
- Continues from candidate A to B after A is persisted as ineligible.
- Produces `domain_deduplicated` only after an eligible same-host winner exists.
- Marks rank greater than three as `domain_probe_limit`.
- Caps real probes at 100 per collection task and marks untouched remainder as
  `global_probe_limit`.
- Leaves budget-limited records without `probedAt` and `dedupeWinnerId`.
- Restores scheduling from persisted records after an MV3 worker restart.
- Reconciles legacy awaiting records to `domain_probe_limit` after three
  persisted probes for the same exact hostname.
- Applies eligible cleanup and budget updates through one effective-record
  overlay before selecting a new page.
- Uses stable cross-host ranking with URL and record ID tie-breaks.
- Normalizes a trailing dot in URL hostnames before grouping.
- Keeps `candidate_permission_missing` pending and pauses for user attention.
- Does not enqueue, fill, or submit any comment during collection.
- Keeps low-confidence HTML URLs as low-ranked candidates while rejecting
  explicit listings/searches and known non-HTML resources.

## Automated verification

### Focused tests

Command:

```bash
npx vitest run \
  tests/unit/url-ranking.test.ts \
  tests/unit/probe-plan.test.ts \
  tests/integration/collection-workflow.test.ts
```

Result: `3` files passed, `38` tests passed.

Coverage includes:

- A `no_comment_form` then B `eligible`, followed by C deduplication;
- immediate one-record persistence;
- restart after A failure;
- restart after eligible persistence but before cleanup;
- missing candidate permission;
- service-level enforcement of at most three probes for one hostname;
- 101-candidate integration scenario with exactly 100 real probe calls;
- exact subdomain isolation;
- known resource, dotted slug, listing/search, and low-signal HTML URL rules;
- publishing queue remains empty.

### Full check

Command:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run check
```

Result:

- TypeScript: passed
- Vitest: `36` files passed, `283` tests passed
- Chrome MV3 test build: passed

### Edge build

Command:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run build:edge
```

Result: passed.

### Packaged extension E2E

Command:

```bash
npm run test:e2e
```

Result: `7` tests passed.

The E2E suite uses a local fake Semrush mirror and controlled local HTTP
servers. Its automatic-mode test performs one real HTTP POST only to the local
fixture and verifies the fixture's rendered backlink. This is not real
Semrush, a production WordPress site, or a production publication.

### Build warning

WXT reports an existing chunk-size warning for the Excel export bundle above
500 kB. The build succeeds; this warning is not introduced by bounded probing.

### Production Chrome build and synchronization

- Source directory:
  `/Users/cathug/Documents/博客评论外链插件-semrushtask/.output/chrome-mv3`
- Loaded extension directory:
  `/Users/cathug/Documents/博客评论外链插件/.output/chrome-mv3`
- Files: `9`
- Total bytes: `1376460`
- Relative-path aggregate SHA-256 for both source and loaded directory:
  `01cee27539f56a9a66d8218e3db3df1688d6f46c1298e2a92e70ff920fffab3c`
- Pre-sync loaded build backup:
  `/private/tmp/backlink-loaded-backup.kA4zJF/chrome-mv3`
- Pre-sync backup relative-path aggregate SHA-256:
  `c634393f789262834516a9561ef425ce077482535baeb53e85bd6bcd418b1b04`
- Source/destination recursive diff after synchronization: no differences
- OAuth values: loaded from the user's existing local build environment and
  not printed or copied into this report
- Extension reload: pending manual browser action because the external-browser
  control surface cannot claim `chrome://extensions/`

## Real verification

### Pre-fix evidence

The earlier user-authorized `openfront.io` task visibly showed:

- task status: completed
- Semrush response rows: 1100
- stored rows: 1000
- real candidate tabs opened and closed
- concrete `no_comment_form` outcomes
- eligible: 0
- publishing pending: 0

This proved capture, explicit candidate access, and read-only probing, but did
not prove that a publishable candidate had been found.

### Post-fix verification still required

- Diagnose the completed post-fix task's `ineligible` and `filtered_out`
  reasons through the visible extension library.
- Improve recall or analysis only if the visible evidence identifies a
  product defect, then run another bounded real task.
- Visibly confirm A-to-B same-host fallback and at least one real `eligible`
  record in a later task.

No real comment form has been filled or submitted in this phase. Real
publication remains a separate, explicitly authorized phase.

### Post-fix real task evidence

- Extension reload: completed by the user.
- Task creation time shown by the extension: `2026-08-01 06:41`.
- Task short code shown by the extension: `436427`.
- Target: `openfront.io`.
- Limits: `1,000` stored rows, `20` pages, with the independent
  `100`-real-probe task budget.
- Final status: completed.
- Semrush response rows: `1,100`.
- Stored rows: `1,000`.
- Filtered or ineligible rows: `1,000`.
- Eligible rows: `0`.
- Publishing pending: `0`.
- Visible real candidate-page activity included `apachan`, WikiWiki,
  a Discord invite, a directory index, and bounded `30`-second slow-page
  timeouts.
- The task persisted progress from `854` to `859` and then `879` while
  candidate tabs opened and closed.
- No login, CAPTCHA, Cloudflare, or missing candidate-permission state was
  observed.
- No comment form was filled or submitted.
- Acceptance result: failed because no real `eligible` record was found.
- Real same-host A-to-B fallback was not conclusively visible from the
  side-panel counts alone.
- Next diagnostic: inspect visible library reason filters for this exact task;
  an extension top-level tab has been opened for browser-level read-only
  inspection.

## Remaining risks

- Real candidate availability depends on the Semrush result sample and the
  third-party pages remaining accessible and containing supported recent
  comment forms.
- Semrush mirror page structure and response schemas can change.
- A real `eligible` result has not yet been observed with the post-fix build.
- Real publication has not been attempted or verified.
