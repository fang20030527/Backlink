import type {
  AnalyzedCandidate,
  CandidateAnalysis,
  CandidatePageIdentity,
  CandidateProbePolicy,
} from '../candidate/contracts';
import { publishingCandidateProbePolicy } from '../candidate/analyze';
import {
  assertSameArticleIdentity,
  assertSamePageIdentity,
  normalizedDocumentUrl,
} from '../candidate/context-identity';
import type {
  AtomicFillResult,
  CommentFormValues,
} from '../candidate/page-operations';
import {
  hasSubmissionEvidence,
  type SubmissionSignals,
} from '../publish/verify';

const CANDIDATE_SCRIPT = 'content-scripts/candidate.js';
const SUBMISSION_WAIT_MS = 10_000;
const POLL_INTERVAL_MS = 100;

export interface SecureFillInput {
  tabId: number;
  identity: CandidatePageIdentity;
  values: CommentFormValues;
  submittedComment: string;
  expectedLinkUrl: string;
}

export interface SecureFillResult {
  baseline: SubmissionSignals;
  liveAnalysis: CandidateAnalysis;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function hasInteractiveDocument(tabId: number): Promise<boolean> {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => document.readyState,
    });
    return result?.result === 'interactive' || result?.result === 'complete';
  } catch {
    return false;
  }
}

async function isReadyWebDocument(tab: chrome.tabs.Tab): Promise<boolean> {
  if (
    tab.id === undefined
    || typeof tab.url !== 'string'
    || !/^https?:\/\//iu.test(tab.url)
  ) return false;
  if (tab.status === 'complete') return true;
  await assertCandidatePermission(tab.url);
  return hasInteractiveDocument(tab.id);
}

async function waitForComplete(tabId: number): Promise<void> {
  const startedAt = Date.now();
  let readySince = 0;
  while (Date.now() - startedAt < 30_000) {
    let tab: chrome.tabs.Tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      throw new Error('target_tab_missing');
    }
    const ready = await isReadyWebDocument(tab);
    if (ready) {
      readySince ||= Date.now();
      if (Date.now() - readySince >= 100) return;
    } else {
      readySince = 0;
    }
    await sleep(50);
  }
  throw new Error('target_document_unavailable');
}

async function injectCandidateScript(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [CANDIDATE_SCRIPT],
  });
}

function candidateOriginPattern(url: string): string {
  const candidate = new URL(url);
  if (candidate.protocol !== 'http:' && candidate.protocol !== 'https:') {
    throw new Error('candidate_permission_missing');
  }
  return `${candidate.protocol}//${candidate.host}/*`;
}

async function assertCandidatePermission(url: string): Promise<void> {
  const granted = await chrome.permissions.contains({
    origins: [candidateOriginPattern(url)],
  });
  if (!granted) throw new Error('candidate_permission_missing');
}

async function tabUrl(tabId: number): Promise<string> {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url) throw new Error('target_document_unavailable');
    return normalizedDocumentUrl(tab.url);
  } catch (reason) {
    if (reason instanceof Error && reason.message === 'target_document_unavailable') {
      throw reason;
    }
    throw new Error('target_tab_missing');
  }
}

function assertExactTabUrl(tabIdUrl: string, expected: string): void {
  if (normalizedDocumentUrl(tabIdUrl) !== normalizedDocumentUrl(expected)) {
    throw new Error('target_document_changed');
  }
}

class BoundCandidatePage {
  constructor(readonly tabId: number) {}

  analyze(policy?: CandidateProbePolicy): Promise<CandidateAnalysis> {
    return chrome.tabs.sendMessage(this.tabId, {
      type: 'ANALYZE_CANDIDATE',
      policy,
    });
  }

  fill(
    expectedIdentity: CandidatePageIdentity,
    policy: CandidateProbePolicy,
    values: CommentFormValues,
  ): Promise<AtomicFillResult> {
    return chrome.tabs.sendMessage(this.tabId, {
      type: 'FILL_COMMENT_ATOMIC',
      expectedIdentity,
      policy,
      values,
    });
  }

  snapshotSubmissionSignals(input?: {
    submittedComment: string;
    expectedLinkUrl: string;
  }): Promise<SubmissionSignals> {
    return chrome.tabs.sendMessage(this.tabId, {
      type: 'SNAPSHOT_SUBMISSION_SIGNALS',
      input,
    });
  }
}

function isCandidateConnectionError(reason: unknown): boolean {
  const message = reason instanceof Error ? reason.message : String(reason);
  return /Receiving end does not exist|Could not establish connection|message port closed/iu
    .test(message);
}

async function analyzeCandidatePage(
  tabId: number,
  policy?: CandidateProbePolicy,
): Promise<CandidateAnalysis> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await assertCandidatePermission(await tabUrl(tabId));
    try {
      await injectCandidateScript(tabId);
      return await new BoundCandidatePage(tabId).analyze(policy);
    } catch (reason) {
      if (!isCandidateConnectionError(reason)) throw reason;
      if (attempt < 2) await sleep(100);
    }
  }
  throw new Error('target_document_unavailable');
}

export class CandidateTabGateway {
  async analyzeExisting(
    tabId: number,
    policy: CandidateProbePolicy,
  ): Promise<AnalyzedCandidate> {
    await waitForComplete(tabId);
    const requestedUrl = await tabUrl(tabId);
    await assertCandidatePermission(requestedUrl);
    const analysis = await analyzeCandidatePage(tabId, policy);
    const loadedUrl = await tabUrl(tabId);
    assertExactTabUrl(loadedUrl, requestedUrl);
    assertExactTabUrl(analysis.pageIdentity.finalUrl, loadedUrl);
    return {
      ...analysis,
      tabId,
      requestedUrl,
    };
  }

  async analyze(
    url: string,
    policy?: CandidateProbePolicy,
  ): Promise<AnalyzedCandidate> {
    await assertCandidatePermission(url);
    const tab = await chrome.tabs.create({ url, active: false });
    if (tab.id === undefined) throw new Error('target_tab_missing');
    try {
      await waitForComplete(tab.id);
      const loadedUrl = await tabUrl(tab.id);
      await assertCandidatePermission(loadedUrl);
      const analysis = await analyzeCandidatePage(tab.id, policy);
      assertExactTabUrl(analysis.pageIdentity.finalUrl, loadedUrl);
      if (!analysis.publishable) {
        await chrome.tabs.remove(tab.id).catch(() => undefined);
      }
      return { ...analysis, tabId: tab.id, requestedUrl: url };
    } catch (error) {
      await chrome.tabs.remove(tab.id).catch(() => undefined);
      throw error;
    }
  }

  async probe(
    url: string,
    policy: CandidateProbePolicy,
  ): Promise<CandidateAnalysis> {
    await assertCandidatePermission(url);
    const tab = await chrome.tabs.create({ url, active: false });
    if (tab.id === undefined) throw new Error('target_tab_missing');
    try {
      await waitForComplete(tab.id);
      const loadedUrl = await tabUrl(tab.id);
      await assertCandidatePermission(loadedUrl);
      const analysis = await analyzeCandidatePage(tab.id, policy);
      assertExactTabUrl(analysis.pageIdentity.finalUrl, loadedUrl);
      return analysis;
    } finally {
      await chrome.tabs.remove(tab.id).catch(() => undefined);
    }
  }

  async openUrl(url: string): Promise<void> {
    await chrome.tabs.create({ url, active: true });
  }

  async openBound(tabId: number, finalUrl: string): Promise<void> {
    assertExactTabUrl(await tabUrl(tabId), finalUrl);
    await chrome.tabs.update(tabId, { active: true });
  }

  private async inspectExactBoundPage(
    tabId: number,
    identity: CandidatePageIdentity,
  ): Promise<{
    page: BoundCandidatePage;
    policy: CandidateProbePolicy;
    analysis: CandidateAnalysis;
  }> {
    assertExactTabUrl(await tabUrl(tabId), identity.finalUrl);
    await assertCandidatePermission(identity.origin);
    await chrome.tabs.update(tabId, { active: true });
    await waitForComplete(tabId);
    assertExactTabUrl(await tabUrl(tabId), identity.finalUrl);
    const page = new BoundCandidatePage(tabId);
    const policy = publishingCandidateProbePolicy(new Date().toISOString());
    const analysis = await analyzeCandidatePage(tabId, policy);
    assertSameArticleIdentity(identity, analysis.pageIdentity);
    // Permission and URL are rechecked after page-derived analysis so a
    // revocation or navigation during the async operation fails before any
    // field mutation.
    await assertCandidatePermission(identity.origin);
    assertExactTabUrl(await tabUrl(tabId), identity.finalUrl);
    return { page, policy, analysis };
  }

  async inspectBound(
    tabId: number,
    identity: CandidatePageIdentity,
  ): Promise<CandidateAnalysis> {
    return (await this.inspectExactBoundPage(tabId, identity)).analysis;
  }

  async focusAndFill(input: SecureFillInput): Promise<SecureFillResult> {
    const inspected = await this.inspectExactBoundPage(
      input.tabId,
      input.identity,
    );
    assertSamePageIdentity(input.identity, inspected.analysis.pageIdentity);
    if (!inspected.analysis.publishable || !inspected.analysis.form) {
      throw new Error('form_changed');
    }
    const signalInput = {
      submittedComment: input.submittedComment,
      expectedLinkUrl: input.expectedLinkUrl,
    };
    const baseline = await inspected.page.snapshotSubmissionSignals(signalInput);
    const result = await inspected.page.fill(
      input.identity,
      inspected.policy,
      input.values,
    );
    if (!result.ok) throw new Error(result.code);
    assertExactTabUrl(await tabUrl(input.tabId), input.identity.finalUrl);
    // A same-URL reload after the write must not be recorded as a successful
    // fill. Re-read the document token and both fingerprints before issuing a
    // receipt; any replacement document fails closed even when the URL did
    // not change.
    let postFill: CandidateAnalysis;
    try {
      postFill = await inspected.page.analyze(inspected.policy);
    } catch {
      throw new Error('target_document_changed');
    }
    assertSamePageIdentity(input.identity, postFill.pageIdentity);
    if (!postFill.publishable || !postFill.form) throw new Error('form_changed');
    await assertCandidatePermission(input.identity.origin);
    assertExactTabUrl(await tabUrl(input.tabId), input.identity.finalUrl);
    return { baseline, liveAnalysis: postFill };
  }

  async verifyManualSubmission(
    tabId: number,
    before: SubmissionSignals,
    input: { submittedComment: string; expectedLinkUrl: string },
    timeoutMs = SUBMISSION_WAIT_MS,
  ): Promise<SubmissionSignals> {
    const deadline = Date.now() + timeoutMs;
    let last = before;
    while (Date.now() < deadline) {
      let tab: chrome.tabs.Tab;
      try {
        tab = await chrome.tabs.get(tabId);
      } catch {
        // A missing bound tab is not an ambiguous publication result. Preserve
        // the audit so the user can inspect or regenerate it; never substitute
        // another tab or collapse the row to `submission_unknown`.
        throw new Error('target_tab_missing');
      }
      if (tab.status !== 'complete' || !tab.url) {
        await sleep(POLL_INTERVAL_MS);
        continue;
      }
      // Observation is read-only, but it still executes a content script in
      // the currently bound tab. Recheck that tab's precise live Origin in the
      // background instead of trusting the side-panel permission request.
      await assertCandidatePermission(tab.url);
      try {
        last = await new BoundCandidatePage(tabId)
          .snapshotSubmissionSignals(input);
      } catch (reason) {
        if (
          reason instanceof Error
          && reason.message === 'candidate_permission_missing'
        ) throw reason;
        // A same-tab reload can discard the listener. Re-inject only into this
        // exact tab after a second live permission check; this is not a fill or
        // submission retry.
        await assertCandidatePermission(await tabUrl(tabId));
        await injectCandidateScript(tabId);
        last = await new BoundCandidatePage(tabId)
          .snapshotSubmissionSignals(input);
      }
      if (hasSubmissionEvidence(
        before,
        last,
        input.submittedComment,
        input.expectedLinkUrl,
      )) return last;
      await sleep(POLL_INTERVAL_MS);
    }
    return { ...last, timedOut: true };
  }
}
