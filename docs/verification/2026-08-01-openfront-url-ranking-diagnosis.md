# openfront.io URL Ranking Diagnosis and Verification

## Scope and safety

- Target: `openfront.io`
- Baseline commit:
  `2d5fca56d84b9be3ba715f52225d80fe43f1f334`
- Branch: `agent/semrush-collection-split`
- State: local uncommitted changes; no stage, commit, push, PR, or deployment
- ChatGPT Pro conversation:
  `https://chatgpt.com/c/6a6c99ef-1428-83ea-916b-b2519177305b`
- No comment form was filled or submitted.
- No publishing queue operation was performed.
- Candidate-page checks were read-only HTTP GETs without browser cookies.

## Source and exported-data evidence

### Source snapshot supplied to ChatGPT Pro

- Archive: `backlink-top3-current-2d5fca5.zip`
- Baseline commit:
  `2d5fca56d84b9be3ba715f52225d80fe43f1f334`
- Bytes: `402302`
- SHA-256:
  `d1b2d391fe5969b59f37854a56fb639c549a6e37a15c73fbacfc17166ab69a3f`
- Entries: `156`
- Pre-upload credential scan and ZIP integrity check: passed

### Real local Excel export

- File: `博客评论外链数据-2026-08-01-2133.xlsx`
- Bytes: `1752518`
- SHA-256:
  `0f658763de7caac43dea693d98f468e85ab3d77a93eef64b1cfb003b8b950d11`
- Only the two `openfront.io` collection tasks were analyzed.

Task `f35ec752-05bc-42a1-a185-ae146d436427`:

- Created: `2026-08-01T06:41:14.353Z`
- Updated: `2026-08-01T06:52:41.586Z`
- Legacy single-winner behavior
- `filtered_out=897`, `ineligible=103`
- `domain_deduplicated=675`
- The 37 referenced winners are currently all
  `ineligible/no_comment_form`.

Task `98295072-9754-4d44-86ba-21af44be7c71`:

- Created: `2026-08-01T06:41:08.936Z`
- Updated: `2026-08-01T09:02:54.582Z`
- Formal Top 3 behavior
- `filtered_out=900`, `ineligible=100`
- `domain_probe_limit=636`
- `global_probe_limit=81`
- Real read-only probes: `100`
- `no_comment_form=96`
- `login_required=2`
- `page_error=1`
- `unsupported_form=1`
- `domain_deduplicated=0`
- `eligible=0`
- Publishing pending: `0`

The Top 3 task is internally consistent. The earlier contradictory Side Panel
display came from selecting the later-created but much earlier-updated legacy
task and deriving filter options across all tasks.

## Confirmed defects

### UI task and filter scope

- `CollectionPage` used React state alone to block task creation. Two form
  submissions before the rerender could call `createCollection` twice.
- `LibraryPage` defaulted by `createdAt`, so the legacy task was selected
  instead of the most recently active Top 3 task.
- Target and reason options were derived across every task.
- Hidden selected eligible records could survive a task/filter change and be
  sent to a later action.

The local fix uses a synchronous ref lock, orders tasks by
`updatedAt → createdAt → id`, preserves the explicit "all tasks" selection,
normalizes only invalid filters, and intersects selected IDs with currently
visible eligible records.

### URL-ranking budget bias

The old scoring gave every URL with two or more path segments `+2`, while a
valid single-segment article slug received `0`. `buildProbeBatchPlan` consumes
the task-wide 100-probe budget in descending `urlScore` order across
hostnames. This systematically preferred generic nested routes over readable
article pages.

Examples observed in the real export:

- Higher-priority generic routes:
  `/domain/domain/part/94747/`, `/stats/128501/`,
  `favorites_action.php`, and hash/action routes.
- Budget-limited article candidates:
  `https://selfup-skool.com/openfront-how-to-play/`,
  `https://mychromebook.fr/comment-jouer-et-gagner-a-openfront-io/`,
  `https://www.likegames.de/openfront-ein-strategie-browsergame-aehnlich-dem-spiel-risiko/`,
  and
  `https://www.archyde.com/fitzpatrick-eyes-schefflers-burden-at-2025-open-championship/`.

Read-only GET checks found:

- `selfup-skool.com`: a standard WordPress
  `wp-comments-post.php` form with comment, author, email, and URL fields.
- `archyde.com`: a standard WordPress `wp-comments-post.php` form.
- `mychromebook.fr`: a comment form with Jetpack-related markup.
- `likegames.de`: wpDiscuz; current adapter compatibility remains unknown.

This proves the 100-page selection was biased and skipped potentially useful
pages. It does not prove those pages will become eligible until the rebuilt
extension probes them in a new real task.

## Minimal ranking correction

- Removed the unconditional path-depth score.
- Added `+2` only when the decoded final slug contains at least three
  hyphen/underscore-separated words and each word contains at least two
  Unicode letters.
- Prevented hash-like `page-*` slugs from receiving the readable-article
  score.
- Kept unknown dotted slugs as candidates.
- Kept explicit listing/search and known static-resource rejection.
- Did not add hostname allowlists, AI URL classification, new negative-route
  words, or changes to the 100/3/5 limits.

Existing completed tasks keep their persisted scores. Real verification must
create a new `openfront.io` task after reloading the synchronized extension.

## ChatGPT Pro review

ChatGPT Pro independently confirmed:

- the Top 3 task data is internally consistent;
- the UI selected the wrong task and mixed cross-task filter options;
- unconditional path depth is a correctness blocker for the global budget;
- the minimal correction should remove depth scoring and positively score
  human-readable final slugs;
- multi-part hash-like page slugs require a regression test;
- new negative route-word filtering is not justified by current evidence.

Codex independently retained a `+2` article-slug weight instead of Pro's
suggested `+3` to preserve the previous scoring scale. The boundary fixes for
Unicode-letter count and multi-part page hashes were adopted.

## Automated verification

Focused command:

```bash
npx vitest run \
  tests/unit/url-ranking.test.ts \
  tests/unit/probe-plan.test.ts \
  tests/integration/collection-workflow.test.ts \
  tests/unit/ui.test.tsx
```

Result: `4` files passed, `75/75` tests passed.

Full gate:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run check
```

Result:

- TypeScript: passed
- Vitest: `36` files, `294/294` tests passed
- Chrome MV3 production test build: passed

Packaged extension E2E:

```bash
npm run test:e2e
```

Result: `7/7` passed.

The E2E suite uses a fake local Semrush mirror and controlled local servers.
Its automatic-mode test sends one real HTTP POST only to the local fixture.
It is not real Semrush or a real third-party publication.

Edge build:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run build:edge
```

Result: passed.

WXT continues to report the existing Excel-export chunk-size warning. The
build succeeds.

## Production Chrome build synchronization

- Source:
  `/Users/cathug/Documents/博客评论外链插件-semrushtask/.output/chrome-mv3`
- Loaded directory:
  `/Users/cathug/Documents/博客评论外链插件/.output/chrome-mv3`
- Files: `9`
- Bytes: `1377716`
- Relative-path aggregate SHA-256:
  `e4dd06a95ec901f3d3902efa8ff4e9c402e45744b23a95aae0afa75c0b38cbe2`
- Source/destination recursive diff: no differences
- Pre-sync backup:
  `/private/tmp/backlink-loaded-backup.kTVR5F/chrome-mv3`
- Backup aggregate SHA-256:
  `01cee27539f56a9a66d8218e3db3df1688d6f46c1298e2a92e70ff920fffab3c`
- OAuth build values were loaded from the existing local environment and were
  not printed or copied into this report.

## Acceptance status

- Real Semrush capture: previously demonstrated for `openfront.io`.
- Real candidate-page probing: previously demonstrated, 100 read-only probes.
- Real eligible candidate after this ranking correction: not yet verified.
- Publishing pending: must remain `0`.
- Real comment fill/submit: not attempted and not authorized in this phase.
- Final collection acceptance: pending a new real task with at least one
  visible `eligible` record.
