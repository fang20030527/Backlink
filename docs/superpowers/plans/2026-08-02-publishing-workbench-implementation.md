# Unified Publishing Workbench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the split queue/audit publishing UI with one side-panel workbench that supports queued and current-tab pages, editable extraction, bilingual review, CAPTCHA warnings, and atomic fill without submission.

**Architecture:** Add a publishing-only session domain and controller between the existing UI API, candidate tab gateway, project settings, AI client, and queue store. Candidate analysis gains an explicit policy so collection remains strict while publishing converts CAPTCHA and comment-activity failures into warnings. React renders the controller snapshot as one vertically ordered workbench and never accesses tabs, AI, or persistence directly.

**Tech Stack:** TypeScript 5.8, React 19, WXT 0.20, Chrome/Edge Manifest V3, Zod 3, Vitest 3, Testing Library, Playwright.

## Global Constraints

- Modify only publishing behavior; do not change Semrush collection, backlink library, project editing, settings, or business storage schemas.
- Reuse the existing five project fields: title, URL, description, anchor text, email.
- Keep `package.json`, `package-lock.json`, IndexedDB, Google Sheets, and Excel schemas unchanged.
- CAPTCHA/Turnstile and comment-activity findings are publishing warnings, not fill blockers.
- Comments closed, login walls, inaccessible pages, missing/unsupported public forms, and cross-origin iframe forms remain blockers.
- AI receives title, edited article text, language, project title, and project description; it never receives email, project URL, or anchor text.
- Chinese translation is review-only and must never enter a target form.
- Website field is preferred. Body-link fallback is off by default and requires an explicit user toggle.
- Every fill revalidates project revision, exact tab, full URL, Origin, page instance, article fingerprint, form fingerprint, mapped field instances, and exact Origin permission.
- No code path may click a comment submit control, call `requestSubmit()`/`submit()`, or issue a comment POST.
- No intermediate Git commits: the user authorized one final commit and push only after all automated and real-page acceptance checks pass.
- No deployment, database migration, production configuration change, or real-user-data operation.

## File Map

**Create**

- `src/publishing/workbench.ts` — publishing session types, Zod schema, draft invalidation, fill eligibility.
- `src/platform/publishing-session-store.ts` — one-key local session persistence with bounded queue/current-tab sessions.
- `src/platform/publishing-workbench-controller.ts` — orchestrates queue/current-tab extraction, generation, skip/navigation, and fill.
- `src/ui/components/PublishingSourceCard.tsx` — mode, page metadata, editable extraction, warnings.
- `src/ui/components/PublishingProjectPicker.tsx` — single existing-project selector.
- `src/ui/components/PublishingCommentCard.tsx` — editable source-language comment, read-only Chinese translation, quality state.
- `tests/unit/publishing-workbench.test.ts`
- `tests/unit/publishing-session-store.test.ts`
- `tests/unit/publishing-workbench-controller.test.ts`
- `tests/unit/publishing-source-card.test.tsx`
- `tests/unit/publishing-project-picker.test.tsx`
- `tests/unit/publishing-comment-card.test.tsx`

**Modify**

- `src/candidate/contracts.ts`
- `src/candidate/analyze.ts`
- `src/platform/candidate-tab.ts`
- `src/ai/prompt.ts`
- `src/workflow/comment-generator.ts`
- `src/platform/publishing-controller.ts`
- `src/platform/ui-controller.ts`
- `src/ui/api.ts`
- `src/ui/pages/PublishingPage.tsx`
- `src/ui/App.tsx`
- `src/ui/styles.css`
- `entrypoints/background.ts`
- `README.md`
- `tests/unit/candidate.test.ts`
- `tests/unit/candidate-tab.test.ts`
- `tests/unit/prompt.test.ts`
- `tests/unit/comment-generator.test.ts`
- `tests/unit/ui-api.test.ts`
- `tests/unit/ui-controller.test.ts`
- `tests/unit/ui.test.tsx`
- `tests/integration/workflow.test.ts`
- `tests/e2e/extension.spec.ts`

**Retire from the active UI**

- `src/ui/pages/AuditPage.tsx`
- `tests/unit/audit-page.test.tsx`

The files may be deleted after historical audit compatibility is covered by the new controller tests.

---

### Task 1: Publishing-Specific Candidate Warnings

**Files:**

- Modify: `src/candidate/contracts.ts`
- Modify: `src/candidate/analyze.ts`
- Modify: `tests/unit/candidate.test.ts`
- Modify fixture objects in: `tests/unit/candidate-tab.test.ts`
- Modify fixture objects in: `tests/unit/comment-generator.test.ts`
- Modify fixture objects in: `tests/unit/prompt.test.ts`
- Modify fixture objects in: `tests/integration/collection-workflow.test.ts`
- Modify fixture objects in: `tests/integration/workflow.test.ts`

**Interfaces:**

- Produces:

```ts
export type CandidateWarning =
  | 'captcha'
  | 'no_comments'
  | 'comment_activity_unknown'
  | 'comments_inactive';

export interface CandidateProbePolicy {
  allowBodyLinkFallback: boolean;
  requireRecentComment: boolean;
  /** Omitted means strict/blocking, preserving all existing collection callers. */
  blockCaptcha?: boolean;
  maxCommentAgeYears: number;
  now: string;
}

export interface CandidateAnalysis {
  // existing fields remain
  warnings: CandidateWarning[];
  formCount: number;
}

export function publishingCandidateProbePolicy(now: string): CandidateProbePolicy;
```

- Collection callers continue using `defaultCandidateProbePolicy()` with `blockCaptcha: true`.
- Publishing callers use `publishingCandidateProbePolicy()` with `blockCaptcha: false` and `requireRecentComment: false`.

- [ ] **Step 1: Add failing policy-isolation tests**

Add tests proving the same Turnstile form is skipped under strict policy and publishable with warning under publishing policy:

```ts
const turnstilePage = `
  <article><h1>Local advertising</h1><p>Detailed article text.</p></article>
  <form id="commentform" action="/wp-comments-post.php">
    <textarea id="comment" name="comment"></textarea>
    <input id="author" name="author">
    <input id="email" name="email">
    <input id="url" name="url">
    <span class="cf-turnstile cf-turnstile-comments"></span>
  </form>`;

expect(await analyzeCandidate(parse(turnstilePage), policy, 'strict')).toMatchObject({
  publishable: false,
  skipReason: 'captcha',
});
expect(await analyzeCandidate(
  parse(turnstilePage),
  publishingCandidateProbePolicy(policy.now),
  'publishing',
)).toMatchObject({
  publishable: true,
  skipReason: '',
  warnings: ['captcha', 'no_comments'],
  formCount: 1,
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```bash
npx vitest run tests/unit/candidate.test.ts
```

Expected: FAIL because `blockCaptcha`, warnings, form count, Turnstile selector, and publishing policy do not exist.

- [ ] **Step 3: Implement explicit warning policy**

Update `hasCaptcha` to include `.cf-turnstile`, `[class*="turnstile"]`, and Turnstile iframes. Extract article/form data before activity decisions. Under `blockCaptcha: false`, append `captcha` to warnings. With `requireRecentComment: false`, append activity warnings instead of returning a skip. Always return `warnings` and `formCount`; strict behavior remains unchanged.
Add `warnings: []` and the appropriate `formCount` to typed `CandidateAnalysis` fixtures so TypeScript remains green without weakening the production interface.

- [ ] **Step 4: Add blocker and collection regression tests**

Cover comments closed, login wall, no form, missing required fields, cross-origin action, consent gate, and multiple public comment forms. Confirm they remain blocking under publishing policy. Re-run existing strict no-comment/stale-comment expectations unchanged.

- [ ] **Step 5: Run focused tests and diff guard**

Run:

```bash
npx vitest run tests/unit/candidate.test.ts tests/integration/collection-workflow.test.ts
npx tsc --noEmit
git diff --check
```

Expected: all tests and TypeScript PASS; no whitespace errors.

---

### Task 2: Analyze an Existing Current Tab Without Opening or Closing It

**Files:**

- Modify: `src/platform/candidate-tab.ts`
- Modify: `tests/unit/candidate-tab.test.ts`

**Interfaces:**

- Produces:

```ts
export class CandidateTabGateway {
  async analyzeExisting(
    tabId: number,
    policy: CandidateProbePolicy,
  ): Promise<AnalyzedCandidate>;
}
```

`analyzeExisting` requests exact permission, waits for completion, injects the candidate content script, analyzes the current document, and returns `{...analysis, tabId, requestedUrl}`. It never creates, activates, closes, or replaces a tab.

- [ ] **Step 1: Write the failing current-tab test**

```ts
it('analyzes an existing authorized tab without creating or removing tabs', async () => {
  const result = await gateway.analyzeExisting(42, publishingPolicy);
  expect(result).toMatchObject({ tabId: 42, requestedUrl: pageUrl });
  expect(chrome.tabs.create).not.toHaveBeenCalled();
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run and verify RED**

Run:

```bash
npx vitest run tests/unit/candidate-tab.test.ts
```

Expected: FAIL because `analyzeExisting` is missing.

- [ ] **Step 3: Implement `analyzeExisting`**

Reuse `waitForComplete`, `assertCandidatePermission`, `injectCandidateScript`, `tabUrl`, `BoundCandidatePage.analyze`, and `assertExactTabUrl`. Normalize the requested URL before sending the content-script request.

- [ ] **Step 4: Add failure tests**

Cover missing tab, permission revoked, non-HTTP(S) URL, navigation between precheck and analysis, and content-script injection failure. Assert the original tab remains open in every failure.

- [ ] **Step 5: Run focused tests**

Run:

```bash
npx vitest run tests/unit/candidate-tab.test.ts tests/unit/context-identity.test.ts
```

Expected: PASS.

---

### Task 3: Bilingual Structured Comment Generation

**Files:**

- Modify: `src/ai/prompt.ts`
- Modify: `src/workflow/comment-generator.ts`
- Modify: `src/workflow/runner.ts`
- Modify: `src/platform/workflow-service.ts`
- Modify: `tests/unit/prompt.test.ts`
- Modify: `tests/unit/comment-generator.test.ts`
- Modify: `tests/unit/ai.test.ts`

**Interfaces:**

- Produces:

```ts
export interface GeneratedComment {
  comment: string;
  translationZh: string;
  language: string;
}

export class CommentGenerator {
  async generate(
    task: BacklinkQueueRow | null,
    analysis: CandidateAnalysis,
    profile: ProjectProfile,
    aiSettings: AiRuntimeSettings,
    editedArticleText?: string,
  ): Promise<GeneratedComment>;
}
```

- [ ] **Step 1: Write failing prompt and parser tests**

Test that the prompt contains the edited body and JSON contract, but excludes URL, anchor text, and email:

```ts
expect(prompt).toContain('"comment"');
expect(prompt).toContain('"translationZh"');
expect(prompt).toContain('Edited article body');
expect(prompt).not.toContain(profile.url);
expect(prompt).not.toContain(profile.anchorText);
expect(prompt).not.toContain(profile.email);
```

Test a provider response:

```json
{"comment":"A specific English comment.","translationZh":"一条具体的中文译文。","language":"en"}
```

and reject fenced JSON, missing translation, wrong language, a Chinese translation duplicated into `comment`, or URL/email leakage.

- [ ] **Step 2: Run and verify RED**

Run:

```bash
npx vitest run tests/unit/prompt.test.ts tests/unit/comment-generator.test.ts tests/unit/ai.test.ts
```

Expected: FAIL because the current generator returns one plain string.

- [ ] **Step 3: Implement the structured prompt and bounded parser**

Keep `AiClient.generate()` as the transport returning raw text. Parse the raw string in `CommentGenerator` with a strict Zod object:

```ts
const generatedCommentSchema = z.object({
  comment: z.string().trim().min(1),
  translationZh: z.string().trim().min(1),
  language: z.string().trim().min(2),
}).strict();
```

Use the existing three-attempt bounded retry. Validate `comment` with the existing quality rules and page language. Validate `translationZh` as review text only. Sanitize previous failed raw outputs before retry prompts.
When `editedArticleText` is omitted, use `analysis.text` so the legacy queue caller remains deterministic during migration. Update the legacy runner/service call sites to persist `generated.comment`; the unified workbench introduced in Task 5 persists both fields.

- [ ] **Step 4: Run focused tests**

Run:

```bash
npx vitest run tests/unit/prompt.test.ts tests/unit/comment-generator.test.ts tests/unit/ai.test.ts tests/unit/quality.test.ts
```

Expected: PASS.

---

### Task 4: Publishing Workbench Session Domain and Store

**Files:**

- Create: `src/publishing/workbench.ts`
- Create: `src/platform/publishing-session-store.ts`
- Create: `tests/unit/publishing-workbench.test.ts`
- Create: `tests/unit/publishing-session-store.test.ts`
- Reuse: `src/platform/storage-area.ts`

**Interfaces:**

- Produces:

```ts
export type PublishingSourceMode = 'queue' | 'current_tab';
export type PublishingSessionStatus =
  | 'extracted'
  | 'generating'
  | 'review'
  | 'filled'
  | 'error';

export interface PublishingSession {
  schemaVersion: 1;
  id: string;
  sourceMode: PublishingSourceMode;
  queueId: string;
  projectId: string;
  profileRevision: number;
  tabId: number;
  requestedUrl: string;
  analysis: AnalyzedCandidate;
  editedArticleText: string;
  generated: GeneratedComment | null;
  reviewedComment: string;
  embedBodyLink: boolean;
  status: PublishingSessionStatus;
  errorCode: string;
  updatedAt: string;
}

export interface PublishingWorkspaceState {
  schemaVersion: 1;
  activeSessionId: string;
  sessions: PublishingSession[];
}

export interface PublishingDraftInput {
  sessionId: string;
  articleText: string;
  projectId: string;
  embedBodyLink: boolean;
}

export class PublishingSessionStore {
  get(): Promise<PublishingWorkspaceState>;
  save(state: PublishingWorkspaceState): Promise<void>;
  clear(): Promise<void>;
}
```

- [ ] **Step 1: Write RED tests for invalidation and persistence**

Cover:

- editing article text clears generated comment and fill status;
- switching project clears generated comment;
- toggling body-link placement after generation clears fill eligibility;
- Chinese translation cannot be selected as `reviewedComment`;
- sessions are bounded to 50 and serialized under one versioned key;
- corrupt storage returns an empty state instead of partial unsafe data.

- [ ] **Step 2: Run and verify RED**

Run:

```bash
npx vitest run tests/unit/publishing-workbench.test.ts tests/unit/publishing-session-store.test.ts
```

Expected: FAIL because files do not exist.

- [ ] **Step 3: Implement pure session helpers and store**

Provide pure functions:

```ts
export function updateArticleText(
  session: PublishingSession,
  editedArticleText: string,
): PublishingSession;

export function selectProject(
  session: PublishingSession,
  projectId: string,
  profileRevision: number,
): PublishingSession;

export function setGeneratedComment(
  session: PublishingSession,
  generated: GeneratedComment,
): PublishingSession;

export function setEmbedBodyLink(
  session: PublishingSession,
  enabled: boolean,
): PublishingSession;
```

Persist with `StorageAreaLike`; do not access IndexedDB, Sheets, or Excel.

- [ ] **Step 4: Run focused tests**

Run:

```bash
npx vitest run tests/unit/publishing-workbench.test.ts tests/unit/publishing-session-store.test.ts
```

Expected: PASS.

---

### Task 5: Publishing Workbench Controller

**Files:**

- Create: `src/platform/publishing-workbench-controller.ts`
- Modify: `src/platform/publishing-controller.ts`
- Modify: `src/platform/workflow-service.ts`
- Modify: `entrypoints/background.ts`
- Create: `tests/unit/publishing-workbench-controller.test.ts`
- Modify: `tests/integration/workflow.test.ts`

**Interfaces:**

- Consumes: Task 1 publishing policy, Task 2 `analyzeExisting`, Task 3 `GeneratedComment`, Task 4 session store.
- Produces:

```ts
export interface PublishingWorkbenchSnapshot {
  active: PublishingSession | null;
  queuePosition: number;
  queueTotal: number;
}

export class PublishingWorkbenchController {
  snapshot(): Promise<PublishingWorkbenchSnapshot>;
  prepareNextQueue(): Promise<PublishingWorkbenchSnapshot>;
  extractCurrentTab(tabId: number): Promise<PublishingWorkbenchSnapshot>;
  saveDraft(input: {
    sessionId: string;
    articleText: string;
    projectId: string;
    embedBodyLink: boolean;
  }): Promise<PublishingWorkbenchSnapshot>;
  generate(sessionId: string): Promise<PublishingWorkbenchSnapshot>;
  fill(input: {
    sessionId: string;
    reviewedComment: string;
  }): Promise<PublishingWorkbenchSnapshot>;
  skip(sessionId: string): Promise<PublishingWorkbenchSnapshot>;
  activate(sessionId: string): Promise<PublishingWorkbenchSnapshot>;
}
```

- [ ] **Step 1: Write one queue-mode tracer test**

The first public-interface test must prove:

`pending queue row → exact tab analysis with warnings → editable session → bilingual generation → atomic fill → zero submit call`.

Assert the queue row becomes review-ready without `captcha` skip and that the target fill receives the original-language comment only.

- [ ] **Step 2: Run and verify RED**

Run:

```bash
npx vitest run tests/unit/publishing-workbench-controller.test.ts
```

Expected: FAIL because the controller does not exist.

- [ ] **Step 3: Implement the queue tracer path**

Resolve the configured store and complete project, claim one pending row, analyze with the publishing policy, persist the session, and transition the queue row into the existing review-ready state. On blocking analysis, transition to skipped with the exact blocking reason. On transient analysis/storage failure, return the claimed row to pending.

- [ ] **Step 4: Add current-tab path**

Use `analyzeExisting(tabId, publishingPolicy)`. Set `queueId: ''` and never call queue transition, library, collection, Sheets schema, or IndexedDB schema APIs.

- [ ] **Step 5: Add generation and fill**

Generation:

- reload complete selected project and AI settings;
- require the session identity and project revision to match;
- pass exactly the edited body to `CommentGenerator`;
- persist original comment and Chinese translation.

Fill:

- reload the project;
- use `validateReviewedComment`;
- compute values with the existing deterministic link renderer;
- call `CandidateTabGateway.focusAndFill`;
- persist a fill receipt;
- never call verification or submission automatically.

- [ ] **Step 6: Add recovery and navigation tests**

Cover stale sessions, legacy audit import, queue previous/next, skip, AI error, permission revocation, project change, tab close, page reload, full URL/query/path/Origin change, article change, form replacement, mapped field replacement, fill rollback, and session reload.

- [ ] **Step 7: Disable the old automatic publishing runner**

The publishing alarm may recover historical `submitting` rows but must not auto-generate queued comments. `startPublishing` becomes “prepare next queue item” behavior owned by the workbench. Collection alarms remain byte-for-byte behaviorally unchanged.

- [ ] **Step 8: Run focused and integration tests**

Run:

```bash
npx vitest run \
  tests/unit/publishing-workbench-controller.test.ts \
  tests/integration/workflow.test.ts \
  tests/unit/transitions.test.ts
```

Expected: PASS.

---

### Task 6: Runtime UI API and Permission Boundary

**Files:**

- Modify: `src/platform/ui-controller.ts`
- Modify: `src/ui/api.ts`
- Modify: `tests/unit/ui-api.test.ts`
- Modify: `tests/unit/ui-controller.test.ts`

**Interfaces:**

- Produces these `UiApi` methods:

```ts
getPublishingWorkbench(): Promise<PublishingWorkbenchSnapshot>;
prepareNextPublishingQueue(): Promise<PublishingWorkbenchSnapshot>;
extractCurrentPublishingTab(): Promise<PublishingWorkbenchSnapshot>;
savePublishingDraft(input: PublishingDraftInput): Promise<PublishingWorkbenchSnapshot>;
generatePublishingComment(sessionId: string): Promise<PublishingWorkbenchSnapshot>;
fillPublishingSession(input: {
  sessionId: string;
  reviewedComment: string;
}): Promise<PublishingWorkbenchSnapshot>;
skipPublishingSession(sessionId: string): Promise<PublishingWorkbenchSnapshot>;
activatePublishingSession(sessionId: string): Promise<PublishingWorkbenchSnapshot>;
```

- [ ] **Step 1: Write RED dispatch and permission tests**

Assert:

- current-tab extraction queries the active tab, verifies HTTP(S), requests only `${origin}/*`, then dispatches the tab ID;
- queue preparation requests only the next row Origin;
- fill reloads the session snapshot, requests only its final Origin, then dispatches;
- draft saves and skips do not request new permissions;
- no API requests `<all_urls>`, `http://*/*`, or `https://*/*`.

- [ ] **Step 2: Run and verify RED**

Run:

```bash
npx vitest run tests/unit/ui-api.test.ts tests/unit/ui-controller.test.ts
```

Expected: FAIL for missing actions.

- [ ] **Step 3: Implement runtime actions**

Validate payload strings/numbers in `UiController`; do not cast unchecked objects directly into controller calls. Keep all existing collection, library, project, and settings dispatch branches unchanged.

- [ ] **Step 4: Run focused tests**

Run:

```bash
npx vitest run tests/unit/ui-api.test.ts tests/unit/ui-controller.test.ts
```

Expected: PASS.

---

### Task 7: One-Page Side-Panel Workbench

**Files:**

- Create: `src/ui/components/PublishingSourceCard.tsx`
- Create: `src/ui/components/PublishingProjectPicker.tsx`
- Create: `src/ui/components/PublishingCommentCard.tsx`
- Modify: `src/ui/pages/PublishingPage.tsx`
- Modify: `src/ui/App.tsx`
- Modify: `src/ui/styles.css`
- Delete after compatibility coverage: `src/ui/pages/AuditPage.tsx`
- Create: `tests/unit/publishing-source-card.test.tsx`
- Create: `tests/unit/publishing-project-picker.test.tsx`
- Create: `tests/unit/publishing-comment-card.test.tsx`
- Modify: `tests/unit/ui.test.tsx`
- Delete after replacement coverage: `tests/unit/audit-page.test.tsx`

**Interfaces:**

- Consumes `PublishingWorkbenchSnapshot` and the new `UiApi` methods.
- Produces no platform or storage access.

- [ ] **Step 1: Write the page tracer test**

Render a Turnstile/zero-comments session and assert one page contains:

- source mode switch;
- editable article textarea and `0 / 4000` count;
- warning banner that does not disable generation;
- one selected project;
- editable original-language comment;
- read-only Chinese translation;
- generated-translation stale label after source-comment edit;
- form count and link-placement copy;
- enabled one-click fill;
- no submit control.

- [ ] **Step 2: Run and verify RED**

Run:

```bash
npx vitest run tests/unit/ui.test.tsx
```

Expected: FAIL because the current UI still has queue/audit tabs.

- [ ] **Step 3: Implement source and project cards**

`PublishingSourceCard` owns only controlled inputs and callbacks. `PublishingProjectPicker` renders existing complete projects as radio cards; it does not expose save/delete controls.

- [ ] **Step 4: Implement comment card**

The Chinese textarea uses `readOnly` and has no path into the fill callback. Original comment edits call the controlled callback. Show Website mode or explicit body-link toggle only when supported.

- [ ] **Step 5: Assemble the fixed-action workbench**

Replace queue/audit subnavigation with the vertical workbench. Preserve the main bottom navigation and all non-publishing pages. Add locally scoped CSS classes under `.page--publishing` to avoid visual regressions elsewhere.

- [ ] **Step 6: Add component and accessibility tests**

Cover loading, empty queue, extraction error, generation error, fill rollback error, filled-not-submitted state, current-tab mode, queue navigation, disabled invalid comment, keyboard/radio semantics, labels, alerts, and status messages.

- [ ] **Step 7: Run focused UI tests**

Run:

```bash
npx vitest run \
  tests/unit/publishing-source-card.test.tsx \
  tests/unit/publishing-project-picker.test.tsx \
  tests/unit/publishing-comment-card.test.tsx \
  tests/unit/ui.test.tsx
```

Expected: PASS.

---

### Task 8: Packaged Extension E2E and Scope Regression

**Files:**

- Modify: `tests/e2e/extension.spec.ts`
- Modify or create fixture: `tests/e2e/fixtures/wordpress.html`
- Create: `tests/e2e/fixtures/wordpress-turnstile-zero-comments.html`
- Modify: `README.md`

- [ ] **Step 1: Add a failing packaged E2E tracer**

Exercise:

1. populate one existing five-field project;
2. prepare a queued Turnstile/zero-comments URL;
3. open the publishing workbench;
4. edit extracted article text;
5. generate controlled bilingual JSON;
6. review/edit the original comment;
7. click one-click fill;
8. assert Comment, Name, Email, Website values;
9. assert Chinese translation absent from every field;
10. assert comment POST count is 0.

- [ ] **Step 2: Run the tracer and verify RED**

Run:

```bash
npm run test:e2e -- --grep "unified publishing workbench"
```

Expected: FAIL before the E2E UI hooks and fixture are complete.

- [ ] **Step 3: Complete both-mode E2E coverage**

Add current-tab mode and body-link fallback. Preserve all existing identity, permission, rollback, historical `submitting`, local Excel, and expired-auth E2E cases.

- [ ] **Step 4: Update README publishing instructions**

Document the one-page workbench, two entry modes, editable 4,000-character extraction, bilingual review, CAPTCHA warning semantics, Website/body-link policy, and “fill only, never submit” boundary. Do not change collection documentation except references necessary to hand off into publishing.

- [ ] **Step 5: Run scope regression**

Run:

```bash
git diff -- package.json package-lock.json src/local/database.ts \
  src/sheets/schema.ts src/sheets/codecs.ts
npx vitest run tests/integration/collection-workflow.test.ts \
  tests/unit/collection-controller.test.ts \
  tests/unit/project-form.test.tsx \
  tests/unit/settings.test.ts \
  tests/unit/sheets.test.ts
```

Expected: first command prints no diff; all tests PASS.

---

### Task 9: ChatGPT Pro Review, Full Gates, and Real Radio Ink Acceptance

**Files:**

- Modify: `docs/verification/2026-08-02-semi-automatic-publishing-v2-codex-verification.md`
- Create or update evidence under `artifacts/chatgpt-pro-2026-08-02-publishing/`

- [ ] **Step 1: Package and scan the exact candidate source**

Exclude `.git`, `.superpowers`, `node_modules`, `.output*`, caches, databases, browser state, `.env*`, credentials, and prior self-referential candidate archives. Record baseline commit, ZIP bytes, member count, and SHA-256. Run ZIP path/type validation and high-confidence credential scanning before upload.

- [ ] **Step 2: Send the approved spec, plan, source ZIP, and engineering task to the existing ChatGPT Pro engineering conversation**

Require Pro to review publishing-only scope, candidate warning policy isolation, bilingual parser, session recovery, identity locks, atomic fill, zero-submit boundary, tests, and the Radio Ink acceptance. Pro must return downloadable patch/source/report attachments with byte size and SHA-256 and must not claim local or production tests it did not run.

- [ ] **Step 3: Independently review Pro delivery**

Verify attachment hashes and archive safety. Apply a patch only in an isolated comparison worktree, review every touched path, and port only minimal correct changes. Send concrete failures back to Pro until its useful recommendations are resolved or rejected with evidence.

- [ ] **Step 4: Run full automated gates**

Run:

```bash
GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run check

npm run test:e2e

GOOGLE_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
GOOGLE_WEB_OAUTH_CLIENT_ID=test.apps.googleusercontent.com \
ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID=true \
npm run build:edge

git diff --check

rg -n "requestSubmit\\(|\\.submit\\(|SUBMIT_COMMENT|clickCommentSubmit" \
  entrypoints src tests/e2e
```

Expected:

- TypeScript PASS;
- all Vitest files/tests PASS;
- Chrome MV3 production build PASS;
- complete Playwright E2E PASS;
- Edge MV3 production build PASS;
- only documented chunk-size warnings;
- zero whitespace errors.
- no comment-path submit primitive; any unrelated match must be documented with its exact non-comment call path.

- [ ] **Step 5: Run real Radio Ink smoke**

Load the exact production candidate build and use:

<https://radioink.com/2026/07/31/siriusxm-coo-exits-as-company-touts-q2-subscriber-success/>

Verify:

- extracted real title/body;
- Turnstile and 0-comments warnings visible but non-blocking;
- one complete existing project selected;
- English comment and Chinese translation generated;
- original comment manually reviewed;
- Comment/Name/Email/Website fields filled;
- `Post Comment` not clicked;
- comment POST count 0;
- no CAPTCHA bypass.

- [ ] **Step 6: Persist final evidence**

Update the Codex verification report with ChatGPT Pro links, ZIP/patch hashes, corrections requested, automated gate counts, real-page DOM/form evidence, filled-field evidence with credentials redacted, POST count, and remaining risks.

- [ ] **Step 7: Final commit and push only after every prior checkbox passes**

Run:

```bash
git add README.md entrypoints src tests docs
git commit -m "feat: add unified semi-automatic publishing workbench"
git switch main
git merge --ff-only codex/semi-automatic-publishing-v2
git push origin main
```

Before `git add`, confirm no `.superpowers`, build output, candidate ZIP, credentials, browser state, or unrelated files enter the commit. Do not deploy or migrate a database.
