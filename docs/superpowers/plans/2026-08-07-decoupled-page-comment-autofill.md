# Decoupled Page Comment Autofill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let every readable HTTP/HTTPS article create a comment-generation session independently of whether its comment form can be autofilled, with explicit current-tab refresh and form re-detection before fill.

**Architecture:** Candidate analysis first extracts a reusable page-content result, then independently derives strict collection eligibility and publishing fill capability. The publishing controller stores one content session even when `form` is null, replaces only prior current-tab sessions on refresh, and re-analyzes the bound tab immediately before rendering fill values. The React workbench renders generation and autofill as two separate stages.

**Tech Stack:** TypeScript 5.8, React 19, Chrome MV3/WXT, Vitest, Testing Library, Playwright.

## Global Constraints

- Do not change strict collection filtering semantics.
- Do not support cross-origin iframe autofill in this change.
- Never click submit, call `requestSubmit()` / `submit()`, or send a comment POST.
- Page text is editable and capped at 4,000 characters.
- Refresh replaces and clears prior current-tab content, generated comment, translation, review, and fill eligibility without confirmation.
- Queue sessions remain stored when refreshing the current page.
- Autofill must retain exact tab, URL, Origin, page-token, article-fingerprint, permission, quality, revision, atomic-write, read-back, and rollback checks.

---

### Task 1: Extract Page Content Before Form Decisions

**Files:**
- Modify: `src/candidate/analyze.ts`
- Modify: `src/candidate/contracts.ts`
- Test: `tests/unit/candidate.test.ts`

**Interfaces:**
- Produces: `extractPageContent(document): PageContentAnalysis`
- Produces: `analyzeCandidate(document, policy, token): Promise<CandidateAnalysis>` with populated content and article fingerprint for publishing-form failures.
- Preserves: strict-policy `publishable`, `skipReason`, form mapping, warnings, and collection decisions.

- [ ] **Step 1: Write the failing content-first tests**

Add cases proving publishing analysis returns title, body, language, final URL, and a non-empty article fingerprint for `no_comment_form`, `comments_closed`, `login_required`, unsupported fields, and cross-origin iframe-only pages. Add a body-fallback case proving navigation, footer, comments, and form text are excluded.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `npx vitest run tests/unit/candidate.test.ts`

Expected: failures because current early returns blank the extracted content and article fingerprint.

- [ ] **Step 3: Implement the content/form split**

Introduce a focused page-content extractor and build the base analysis before evaluating CAPTCHA, consent, comments state, login requirements, form count, form mapping, or recent-comment policy. Preserve content and article identity in all skipped results. Detect an iframe-only comment area as `unsupported_form` for publishing while leaving generation content available.

- [ ] **Step 4: Run focused and collection regression tests**

Run: `npx vitest run tests/unit/candidate.test.ts tests/integration/collection-workflow.test.ts`

Expected: PASS with unchanged strict collection results.

### Task 2: Store Content Sessions Without Fill Capability

**Files:**
- Modify: `src/platform/publishing-workbench-controller.ts`
- Modify: `src/publishing/workbench.ts`
- Test: `tests/unit/publishing-workbench-controller.test.ts`
- Test: `tests/unit/publishing-workbench.test.ts`

**Interfaces:**
- Produces: `canGeneratePublishingSession(session): boolean`
- Produces: `canFillPublishingSession(session): boolean` that remains false without a mapped form.
- Changes: `extractCurrentTab(tabId)` and `prepareNextQueue()` create sessions for non-empty content even when `publishable` is false.

- [ ] **Step 1: Write one failing controller test for no-form generation**

Create a publishing analysis with `publishable: false`, `skipReason: 'no_comment_form'`, populated content identity, and `form: null`. Assert current-tab extraction creates a session, generation succeeds, and fill remains unavailable.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `npx vitest run tests/unit/publishing-workbench-controller.test.ts tests/unit/publishing-workbench.test.ts`

Expected: `extractCurrentTab` throws `candidate_not_publishable`.

- [ ] **Step 3: Implement content-based session creation**

Replace form eligibility as the session gate with a non-empty page-content/article-fingerprint check. Keep `publishable` and `form` solely as fill capability. Let queue targets with readable content stay `processing` and create a session instead of transitioning to `skipped`.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npx vitest run tests/unit/publishing-workbench-controller.test.ts tests/unit/publishing-workbench.test.ts`

Expected: PASS.

### Task 3: Replace Current-Tab State and Re-detect Before Fill

**Files:**
- Modify: `src/platform/publishing-workbench-controller.ts`
- Modify: `src/platform/candidate-tab.ts`
- Test: `tests/unit/publishing-workbench-controller.test.ts`
- Test: `tests/unit/candidate-tab.test.ts`

**Interfaces:**
- Current-tab refresh keeps queue sessions but removes all earlier `sourceMode: 'current_tab'` sessions before saving the new one.
- Failed refresh saves the workspace with current-tab sessions removed.
- `candidate.inspectBound(tabId, identity)` returns the latest analysis without mutating fields.
- `fill()` uses the latest mapped form and identity after content identity checks.

- [ ] **Step 1: Write a failing refresh replacement test**

Start with one queue session and one generated current-tab session. Assert a successful refresh preserves the queue session and replaces the current-tab session with blank generated/review state. Assert failed extraction still removes the stale current-tab session.

- [ ] **Step 2: Implement current-tab clearing**

Add a pure workspace helper that removes only current-tab sessions, updates `activeSessionId`, and save it before analysis begins. On success, insert the fresh extracted session; on failure, leave the cleared state.

- [ ] **Step 3: Write a failing live-form remap test**

Have `analyzeExisting` return a no-form session initially and `inspectBound` return the same article identity with a newly mapped form. Assert fill uses the new mapping. Add a no-form live result asserting zero `focusAndFill` calls and preserved generated/review content.

- [ ] **Step 4: Implement pre-fill re-analysis**

Persist the reviewed comment, call `inspectBound`, compare exact URL/Origin/page token/article fingerprint, update cached fill capability, then render values from the live form. If the live form is unavailable, save the updated capability and throw `form_changed` without calling the atomic fill.

- [ ] **Step 5: Run controller and gateway tests**

Run: `npx vitest run tests/unit/publishing-workbench-controller.test.ts tests/unit/candidate-tab.test.ts`

Expected: PASS.

### Task 4: Separate Generation and Autofill UI

**Files:**
- Modify: `src/ui/App.tsx`
- Modify: `src/ui/pages/PublishingPage.tsx`
- Modify: `src/ui/components/PublishingSourceCard.tsx`
- Modify: `src/ui/components/PublishingCommentCard.tsx`
- Create: `src/ui/components/PublishingFillCard.tsx`
- Modify: `src/ui/styles.css`
- Test: `tests/unit/ui.test.tsx`

**Interfaces:**
- `PublishingPage` initializes from `getPublishingWorkbench()` only.
- Current-page masthead exposes `刷新当前网站`; queue mode does not.
- Generation stage is available for readable content regardless of form.
- `PublishingFillCard` translates internal fill reasons into Chinese capability copy and disables fill without a mapped form.

- [ ] **Step 1: Write a failing navigation/refresh test**

Assert clicking the Publishing navigation calls `getPublishingWorkbench` but not `extractCurrentPublishingTab`; assert the empty current-page state has a top `刷新当前网站` button, and clicking it calls extraction.

- [ ] **Step 2: Remove implicit navigation extraction and implement refresh clearing**

Delete `publishingEntryRequest` from `App`. In `PublishingPage`, clear local workbench/editor/generated view immediately before calling `extractCurrentPublishingTab`; render `正在刷新…` while busy and keep failure state empty.

- [ ] **Step 3: Write a failing no-form UI test**

Render a populated no-form session. Assert title/body, `页面内容已识别`, generation, and the Chinese form reason are visible; assert autofill is disabled and no internal `candidate_not_publishable:*` copy appears.

- [ ] **Step 4: Add the two-stage cards and capability copy**

Keep page content, project selection, and generation in stage one. Move form count/link placement and autofill into `PublishingFillCard`; show `自动填充暂不可用` and specific Chinese reasons when unavailable. Label fill busy state `正在重新检测表单…`.

- [ ] **Step 5: Run UI tests**

Run: `npx vitest run tests/unit/ui.test.tsx tests/unit/ui-api.test.ts`

Expected: PASS.

### Task 5: Integration and Extension Acceptance

**Files:**
- Modify: `tests/e2e/extension.spec.ts`
- Add or modify fixture: `tests/e2e/fixtures/comment-no-form.html`

**Interfaces:**
- Verifies current-tab no-form extraction/generation and supported-form autofill through public UI/background APIs.
- Verifies no comment POST is sent.

- [ ] **Step 1: Add no-form and site-switch acceptance coverage**

Exercise no-form page refresh, content display, generated bilingual comment, disabled fill reason, then switch to the supported WordPress fixture, refresh, and assert the old comment is absent before generating/filling.

- [ ] **Step 2: Run the focused extension E2E**

Run: `npm run test:e2e -- --grep "decoupled current-page publishing"`

Expected: PASS and recorded comment POST count remains `0`.

### Task 6: Repository Gates and Delivery

**Files:**
- Verify all changed source, test, fixture, and plan files.

- [ ] **Step 1: Run the complete gates**

Run: `npx tsc --noEmit`

Run: `npm test`

Run: `npm run build`

Run: `npm run test:e2e -- --grep "publishing|decoupled current-page publishing"`

Run: `git diff --check`

Expected: all commands succeed.

- [ ] **Step 2: Review scope and safety**

Confirm no submit APIs or comment POST logic were added, strict collection behavior remains covered, and unrelated untracked files are not staged.

- [ ] **Step 3: Commit and push authorized main**

Stage only the implementation-plan, source, tests, and intentional fixtures. Commit with a focused message, confirm `main` is only ahead of `origin/main`, then run `git push origin main`.
