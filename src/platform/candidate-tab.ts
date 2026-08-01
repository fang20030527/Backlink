import type {
  CandidateAnalysis,
  CandidateProbePolicy,
  CommentFormMap,
} from '../candidate/contracts';
import type { CommentFormValues } from '../candidate/page-operations';
import type { PublishingPage } from '../publish/publisher';
import {
  hasSubmissionEvidence,
  type SubmissionSignals,
} from '../publish/verify';

const CANDIDATE_SCRIPT = 'content-scripts/candidate.js';
const SUBMISSION_WAIT_MS = 10_000;
const POLL_INTERVAL_MS = 100;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForComplete(tabId: number): Promise<void> {
  const isReady = (tab: Pick<chrome.tabs.Tab, 'status' | 'url'>) => (
    tab.status === 'complete'
    && typeof tab.url === 'string'
    && /^https?:\/\//i.test(tab.url)
  );
  const startedAt = Date.now();
  let readySince = 0;
  while (Date.now() - startedAt < 30_000) {
    const tab = await chrome.tabs.get(tabId);
    if (isReady(tab)) {
      readySince ||= Date.now();
      if (Date.now() - readySince >= 100) return;
    } else {
      readySince = 0;
    }
    await sleep(50);
  }
  throw new Error(`Candidate tab did not finish loading: ${tabId}`);
}

async function injectCandidateScript(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [CANDIDATE_SCRIPT],
  });
}

function sameCandidatePage(left: string, right: string): boolean {
  try {
    const a = new URL(left);
    const b = new URL(right);
    return a.origin === b.origin && a.pathname === b.pathname;
  } catch {
    return false;
  }
}

function candidateOriginPattern(url: string): string {
  const candidate = new URL(url);
  return `${candidate.protocol}//${candidate.host}/*`;
}

async function assertCandidatePermission(url: string): Promise<void> {
  const granted = await chrome.permissions.contains({
    origins: [candidateOriginPattern(url)],
  });
  if (!granted) throw new Error('candidate_permission_missing');
}

class ChromePublishingPage implements PublishingPage {
  constructor(readonly tabId: number) {}

  analyze(policy?: CandidateProbePolicy): Promise<CandidateAnalysis> {
    return chrome.tabs.sendMessage(this.tabId, {
      type: 'ANALYZE_CANDIDATE',
      policy,
    });
  }

  async fill(form: CommentFormMap, values: CommentFormValues): Promise<void> {
    await chrome.tabs.sendMessage(this.tabId, {
      type: 'FILL_COMMENT',
      form,
      values,
    });
  }

  async submit(form: CommentFormMap): Promise<void> {
    await chrome.tabs.sendMessage(this.tabId, {
      type: 'SUBMIT_COMMENT',
      form,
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

  async waitForSubmissionSignals(
    before: SubmissionSignals,
    input: { submittedComment: string; expectedLinkUrl: string },
    timeoutMs = SUBMISSION_WAIT_MS,
  ): Promise<SubmissionSignals> {
    const deadline = Date.now() + timeoutMs;
    let last: SubmissionSignals = before;
    while (Date.now() < deadline) {
      try {
        const tab = await chrome.tabs.get(this.tabId);
        if (tab.status !== 'complete') {
          await sleep(POLL_INTERVAL_MS);
          continue;
        }
        try {
          last = await this.snapshotSubmissionSignals(input);
        } catch {
          // A navigation removes the runtime-injected listener. Reinstall it
          // only when the new document has no receiver; repeated injection on
          // every poll would create avoidable work and obscure real failures.
          await injectCandidateScript(this.tabId);
          last = await this.snapshotSubmissionSignals(input);
        }
        if (hasSubmissionEvidence(
          before,
          last,
          input.submittedComment,
          input.expectedLinkUrl,
        )) return last;
      } catch {
        // A navigation can temporarily detach the old content script. Retry
        // until the bounded verification window expires.
      }
      await sleep(POLL_INTERVAL_MS);
    }
    return { ...last, timedOut: true };
  }
}

export class CandidateTabGateway {
  private readonly sessions = new Map<string, ChromePublishingPage>();

  async analyze(
    url: string,
    policy?: CandidateProbePolicy,
  ): Promise<CandidateAnalysis> {
    const tab = await chrome.tabs.create({ url, active: false });
    if (tab.id === undefined) throw new Error('Chrome did not create a candidate tab');
    await waitForComplete(tab.id);
    await injectCandidateScript(tab.id);
    const page = new ChromePublishingPage(tab.id);
    const analysis = await page.analyze(policy);
    this.sessions.set(url, page);
    return analysis;
  }

  async probe(
    url: string,
    policy: CandidateProbePolicy,
  ): Promise<CandidateAnalysis> {
    await assertCandidatePermission(url);
    const tab = await chrome.tabs.create({ url, active: false });
    if (tab.id === undefined) {
      throw new Error('Chrome did not create a candidate probe tab');
    }
    try {
      await waitForComplete(tab.id);
      const loaded = await chrome.tabs.get(tab.id);
      await assertCandidatePermission(loaded.url ?? url);
      try {
        await injectCandidateScript(tab.id);
      } catch (error) {
        // Permission can be revoked after either contains() check. Recheck
        // after injection failure so the task remains resumable instead of
        // turning a permission race into a permanent page_error.
        await assertCandidatePermission((await chrome.tabs.get(tab.id)).url ?? url);
        throw error;
      }
      return await new ChromePublishingPage(tab.id).analyze(policy);
    } finally {
      await chrome.tabs.remove(tab.id).catch(() => undefined);
    }
  }

  pageFor(url: string): PublishingPage {
    const page = this.sessions.get(url);
    if (!page) throw new Error(`Candidate tab session not found: ${url}`);
    return page;
  }

  async open(url: string): Promise<void> {
    const page = await this.findSession(url);
    await chrome.tabs.update(page.tabId, { active: true });
  }

  async focusAndFill(
    url: string,
    form: CommentFormMap,
    values: CommentFormValues,
  ): Promise<SubmissionSignals> {
    const page = await this.findSession(url);
    await chrome.tabs.update(page.tabId, { active: true });
    await waitForComplete(page.tabId);
    await injectCandidateScript(page.tabId);
    const before = await page.snapshotSubmissionSignals();
    await page.fill(form, values);
    return before;
  }

  async verifyManualSubmission(
    url: string,
    before: SubmissionSignals,
    input: { submittedComment: string; expectedLinkUrl: string },
  ): Promise<SubmissionSignals> {
    const page = await this.findSession(url);
    return page.waitForSubmissionSignals(before, input);
  }

  private async findSession(url: string): Promise<ChromePublishingPage> {
    const existing = this.sessions.get(url);
    if (existing) {
      try {
        await chrome.tabs.get(existing.tabId);
        return existing;
      } catch {
        this.sessions.delete(url);
      }
    }

    const matchingTab = (await chrome.tabs.query({}))
      .find((tab) => (
        tab.id !== undefined
        && typeof tab.url === 'string'
        && sameCandidatePage(tab.url, url)
      ));
    const tab = matchingTab ?? await chrome.tabs.create({ url, active: true });
    if (tab.id === undefined) {
      throw new Error('Chrome did not create a candidate tab');
    }
    const page = new ChromePublishingPage(tab.id);
    this.sessions.set(url, page);
    return page;
  }
}
