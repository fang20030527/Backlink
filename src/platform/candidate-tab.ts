import type {
  CandidateAnalysis,
  CandidateProbePolicy,
  CommentFormMap,
} from '../candidate/contracts';
import type { CommentFormValues } from '../candidate/page-operations';
import type { PublishingPage } from '../publish/publisher';
import type { SubmissionSignals } from '../publish/verify';

const CANDIDATE_SCRIPT = 'content-scripts/candidate.js';

async function waitForComplete(tabId: number): Promise<void> {
  const current = await chrome.tabs.get(tabId);
  if (current.status === 'complete') return;
  await new Promise<void>((resolve, reject) => {
    const listener = (
      updatedTabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
    ) => {
      if (updatedTabId !== tabId || changeInfo.status !== 'complete') return;
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    chrome.tabs.onUpdated.addListener(listener);
    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error(`Candidate tab did not finish loading: ${tabId}`));
    }, 30_000);
  });
}

async function injectCandidateScript(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [CANDIDATE_SCRIPT],
  });
}

class ChromePublishingPage implements PublishingPage {
  constructor(readonly tabId: number) {}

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
    const analysis = await chrome.tabs.sendMessage(
      tab.id,
      { type: 'ANALYZE_CANDIDATE', policy },
    ) as CandidateAnalysis;
    this.sessions.set(url, new ChromePublishingPage(tab.id));
    return analysis;
  }

  async probe(
    url: string,
    policy: CandidateProbePolicy,
  ): Promise<CandidateAnalysis> {
    const tab = await chrome.tabs.create({ url, active: false });
    if (tab.id === undefined) {
      throw new Error('Chrome did not create a candidate probe tab');
    }
    try {
      await waitForComplete(tab.id);
      await injectCandidateScript(tab.id);
      return await chrome.tabs.sendMessage(tab.id, {
        type: 'ANALYZE_CANDIDATE',
        policy,
      }) as CandidateAnalysis;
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
  ): Promise<void> {
    const page = await this.findSession(url);
    await chrome.tabs.update(page.tabId, { active: true });
    await waitForComplete(page.tabId);
    await injectCandidateScript(page.tabId);
    await page.fill(form, values);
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
      .find((tab) => tab.id !== undefined && tab.url === url);
    const tab = matchingTab ?? await chrome.tabs.create({ url, active: true });
    if (tab.id === undefined) {
      throw new Error('Chrome did not create a candidate tab');
    }
    const page = new ChromePublishingPage(tab.id);
    this.sessions.set(url, page);
    return page;
  }
}
