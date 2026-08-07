import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CandidateAnalysis,
  CandidatePageIdentity,
  FillFormMap,
} from '../../src/candidate/contracts';
import { CandidateTabGateway } from '../../src/platform/candidate-tab';

const form: FillFormMap = {
  adapter: 'wordpress',
  confidence: 1,
  actionUrl: 'https://source.example/comment',
  method: 'post',
  selectors: {
    author: '#author',
    email: '#email',
    website: '#url',
    comment: '#comment',
  },
};

const identity: CandidatePageIdentity = {
  finalUrl: 'https://source.example/post?view=full',
  origin: 'https://source.example',
  pageInstanceToken: 'document-token',
  articleFingerprint: 'article-fingerprint',
  formFingerprint: 'form-fingerprint',
};

function analysis(
  pageIdentity: CandidatePageIdentity = identity,
): CandidateAnalysis {
  return {
    publishable: true,
    skipReason: '',
    title: 'Specific article',
    text: 'Specific article content long enough for a generated comment.',
    language: 'en',
    languageConfidence: 1,
    existingComments: [],
    discoveredDomains: [],
    latestCommentAt: '2026-07-20T00:00:00.000Z',
    warnings: [],
    formCount: 1,
    linkPlacement: 'website_field',
    form,
    pageIdentity,
  };
}

function secureInput() {
  return {
    tabId: 42,
    identity,
    values: {
      author: 'Arcade Atlas',
      email: 'editor@example.com',
      website: 'https://games.example/',
      comment: 'A specific reviewed comment with no link.',
    },
    submittedComment: 'A specific reviewed comment with no link.',
    expectedLinkUrl: 'https://games.example/',
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('candidate tab gateway', () => {
  it('inspects the same article when its form capability has changed', async () => {
    const noForm = analysis({
      ...identity,
      formFingerprint: '',
    });
    noForm.publishable = false;
    noForm.skipReason = 'no_comment_form';
    noForm.formCount = 0;
    noForm.linkPlacement = '';
    noForm.form = null;
    const sendMessage = vi.fn().mockResolvedValue(noForm);
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(true) },
      tabs: {
        get: vi.fn().mockResolvedValue({
          id: 42,
          status: 'complete',
          url: identity.finalUrl,
        }),
        update: vi.fn().mockResolvedValue(undefined),
        sendMessage,
      },
      scripting: { executeScript: vi.fn().mockResolvedValue([]) },
    });

    await expect(new CandidateTabGateway().inspectBound(42, identity))
      .resolves.toMatchObject({
        publishable: false,
        skipReason: 'no_comment_form',
        form: null,
      });
    expect(sendMessage.mock.calls.map((call) => call[1].type)).toEqual([
      'ANALYZE_CANDIDATE',
    ]);
  });

  it('analyzes an existing authorized tab without creating, activating or closing it', async () => {
    const create = vi.fn();
    const remove = vi.fn();
    const update = vi.fn();
    const sendMessage = vi.fn().mockResolvedValue(analysis());
    const policy = {
      allowBodyLinkFallback: true,
      requireRecentComment: false,
      blockCaptcha: false,
      maxCommentAgeYears: 2,
      now: '2026-08-02T00:00:00.000Z',
    };
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(true) },
      tabs: {
        create,
        get: vi.fn().mockResolvedValue({
          id: 42,
          status: 'complete',
          url: identity.finalUrl,
        }),
        remove,
        update,
        sendMessage,
      },
      scripting: { executeScript: vi.fn().mockResolvedValue([]) },
    });

    await expect(new CandidateTabGateway().analyzeExisting(42, policy))
      .resolves.toMatchObject({
        tabId: 42,
        requestedUrl: identity.finalUrl,
        pageIdentity: identity,
      });
    expect(sendMessage).toHaveBeenCalledWith(42, {
      type: 'ANALYZE_CANDIDATE',
      policy,
    });
    expect(create).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('analyzes a DOM-ready page while nonessential resources keep loading', async () => {
    const executeScript = vi.fn(async (details: { func?: unknown }) => (
      'func' in details
        ? [{ result: 'interactive' }]
        : []
    ));
    const sendMessage = vi.fn().mockResolvedValue(analysis());
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(true) },
      tabs: {
        get: vi.fn().mockResolvedValue({
          id: 42,
          status: 'loading',
          url: identity.finalUrl,
        }),
        sendMessage,
      },
      scripting: { executeScript },
    });

    await expect(new CandidateTabGateway().analyzeExisting(42, {
      allowBodyLinkFallback: true,
      requireRecentComment: false,
      blockCaptcha: false,
      maxCommentAgeYears: 2,
      now: '2026-08-02T00:00:00.000Z',
    })).resolves.toMatchObject({
      tabId: 42,
      requestedUrl: identity.finalUrl,
    });
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 42 },
      files: ['content-scripts/candidate.js'],
    });
    expect(sendMessage).toHaveBeenCalledWith(42, expect.objectContaining({
      type: 'ANALYZE_CANDIDATE',
    }));
  });

  it('reconnects when the page listener is replaced during analysis', async () => {
    const executeScript = vi.fn().mockResolvedValue([]);
    const sendMessage = vi.fn()
      .mockRejectedValueOnce(new Error(
        'Could not establish connection. Receiving end does not exist.',
      ))
      .mockResolvedValueOnce(analysis());
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(true) },
      tabs: {
        get: vi.fn().mockResolvedValue({
          id: 42,
          status: 'complete',
          url: identity.finalUrl,
        }),
        sendMessage,
      },
      scripting: { executeScript },
    });

    await expect(new CandidateTabGateway().analyzeExisting(42, {
      allowBodyLinkFallback: true,
      requireRecentComment: false,
      blockCaptcha: false,
      maxCommentAgeYears: 2,
      now: '2026-08-02T00:00:00.000Z',
    })).resolves.toMatchObject({
      tabId: 42,
      requestedUrl: identity.finalUrl,
    });
    expect(executeScript).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it('fails closed when a candidate redirects to an unauthorized origin', async () => {
    const contains = vi.fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const executeScript = vi.fn();
    const remove = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('chrome', {
      permissions: { contains },
      tabs: {
        create: vi.fn().mockResolvedValue({
          id: 42,
          status: 'loading',
          url: 'https://source.example/post',
        }),
        get: vi.fn().mockResolvedValue({
          id: 42,
          status: 'complete',
          url: 'https://redirected.example/post',
        }),
        remove,
      },
      scripting: { executeScript },
    });

    await expect(new CandidateTabGateway().probe(
      'https://source.example/post',
      {
        allowBodyLinkFallback: false,
        requireRecentComment: true,
        maxCommentAgeYears: 2,
        now: '2026-08-01T00:00:00.000Z',
      },
    )).rejects.toThrow('candidate_permission_missing');

    expect(contains).toHaveBeenNthCalledWith(1, {
      origins: ['https://source.example/*'],
    });
    expect(contains).toHaveBeenNthCalledWith(2, {
      origins: ['https://redirected.example/*'],
    });
    expect(executeScript).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith(42);
  });

  it('does not message or fill a tab whose complete URL changed', async () => {
    const sendMessage = vi.fn();
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(true) },
      tabs: {
        get: vi.fn().mockResolvedValue({
          id: 42,
          status: 'complete',
          url: 'https://source.example/post?view=changed',
        }),
        update: vi.fn(),
        sendMessage,
      },
      scripting: { executeScript: vi.fn() },
    });

    await expect(new CandidateTabGateway().focusAndFill(secureInput()))
      .rejects.toThrow('target_document_changed');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('rejects a new document token before taking a baseline or writing fields', async () => {
    const sendMessage = vi.fn(async (_tabId: number, message: { type: string }) => {
      if (message.type === 'ANALYZE_CANDIDATE') {
        return analysis({ ...identity, pageInstanceToken: 'new-document-token' });
      }
      throw new Error(`Unexpected message: ${message.type}`);
    });
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(true) },
      tabs: {
        get: vi.fn().mockResolvedValue({
          id: 42,
          status: 'complete',
          url: identity.finalUrl,
        }),
        update: vi.fn().mockResolvedValue(undefined),
        sendMessage,
      },
      scripting: { executeScript: vi.fn().mockResolvedValue([]) },
    });

    await expect(new CandidateTabGateway().focusAndFill(secureInput()))
      .rejects.toThrow('target_document_changed');
    expect(sendMessage.mock.calls.map((call) => call[1].type)).toEqual([
      'ANALYZE_CANDIDATE',
    ]);
  });

  it('rejects a same-URL replacement document after the atomic write', async () => {
    let analyses = 0;
    const sendMessage = vi.fn(async (_tabId: number, message: { type: string }) => {
      if (message.type === 'ANALYZE_CANDIDATE') {
        analyses += 1;
        return analyses === 1
          ? analysis()
          : analysis({ ...identity, pageInstanceToken: 'replacement-document' });
      }
      if (message.type === 'SNAPSHOT_SUBMISSION_SIGNALS') {
        return {
          url: identity.finalUrl,
          successKind: 'none',
          successFingerprint: 'success-before',
          errorFingerprint: 'error-before',
          commentCount: 1,
          submittedCommentFound: false,
          submittedLinkFound: false,
        };
      }
      if (message.type === 'FILL_COMMENT_ATOMIC') return { ok: true };
      throw new Error(`Unexpected message: ${message.type}`);
    });
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(true) },
      tabs: {
        get: vi.fn().mockResolvedValue({
          id: 42,
          status: 'complete',
          url: identity.finalUrl,
        }),
        update: vi.fn().mockResolvedValue(undefined),
        sendMessage,
      },
      scripting: { executeScript: vi.fn().mockResolvedValue([]) },
    });

    await expect(new CandidateTabGateway().focusAndFill(secureInput()))
      .rejects.toThrow('target_document_changed');
    expect(sendMessage.mock.calls.map((call) => call[1].type)).toEqual([
      'ANALYZE_CANDIDATE',
      'SNAPSHOT_SUBMISSION_SIGNALS',
      'FILL_COMMENT_ATOMIC',
      'ANALYZE_CANDIDATE',
    ]);
  });

  it('keeps a manual-verification audit recoverable when its bound tab is gone', async () => {
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(true) },
      tabs: {
        get: vi.fn().mockRejectedValue(new Error('No tab with id: 42')),
        sendMessage: vi.fn(),
      },
      scripting: { executeScript: vi.fn() },
    });

    await expect(new CandidateTabGateway().verifyManualSubmission(
      42,
      {
        url: identity.finalUrl,
        successKind: 'none',
        successFingerprint: 'success-before',
        errorFingerprint: 'error-before',
        commentCount: 1,
      },
      {
        submittedComment: secureInput().submittedComment,
        expectedLinkUrl: secureInput().expectedLinkUrl,
      },
      10,
    )).rejects.toThrow('target_tab_missing');
    expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
  });

  it('rechecks the live bound Origin during manual observation', async () => {
    const sendMessage = vi.fn();
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(false) },
      tabs: {
        get: vi.fn().mockResolvedValue({
          id: 42,
          status: 'complete',
          url: identity.finalUrl,
        }),
        sendMessage,
      },
      scripting: { executeScript: vi.fn() },
    });

    await expect(new CandidateTabGateway().verifyManualSubmission(
      42,
      {
        url: identity.finalUrl,
        successKind: 'none',
        successFingerprint: 'success-before',
        errorFingerprint: 'error-before',
        commentCount: 1,
      },
      {
        submittedComment: secureInput().submittedComment,
        expectedLinkUrl: secureInput().expectedLinkUrl,
      },
      10,
    )).rejects.toThrow('candidate_permission_missing');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('uses only analyze, read-only signal snapshot and atomic fill messages', async () => {
    const sendMessage = vi.fn(async (_tabId: number, message: { type: string }) => {
      if (message.type === 'ANALYZE_CANDIDATE') return analysis();
      if (message.type === 'SNAPSHOT_SUBMISSION_SIGNALS') {
        return {
          url: identity.finalUrl,
          successKind: 'none',
          successFingerprint: 'success-before',
          errorFingerprint: 'error-before',
          commentCount: 1,
          submittedCommentFound: false,
          submittedLinkFound: false,
        };
      }
      if (message.type === 'FILL_COMMENT_ATOMIC') return { ok: true };
      throw new Error(`Unexpected message: ${message.type}`);
    });
    const contains = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('chrome', {
      permissions: { contains },
      tabs: {
        get: vi.fn().mockResolvedValue({
          id: 42,
          status: 'complete',
          url: identity.finalUrl,
        }),
        update: vi.fn().mockResolvedValue(undefined),
        sendMessage,
      },
      scripting: { executeScript: vi.fn().mockResolvedValue([]) },
    });

    await expect(new CandidateTabGateway().focusAndFill(secureInput()))
      .resolves.toMatchObject({ liveAnalysis: analysis() });
    expect(sendMessage.mock.calls.map((call) => call[1].type)).toEqual([
      'ANALYZE_CANDIDATE',
      'SNAPSHOT_SUBMISSION_SIGNALS',
      'FILL_COMMENT_ATOMIC',
      'ANALYZE_CANDIDATE',
    ]);
    expect(sendMessage.mock.calls[2]?.[1]).toMatchObject({
      expectedIdentity: identity,
      policy: {
        blockCaptcha: false,
        requireRecentComment: false,
      },
      values: secureInput().values,
    });
    expect(sendMessage.mock.calls[0]?.[1]).toMatchObject({
      policy: {
        blockCaptcha: false,
        requireRecentComment: false,
      },
    });
    expect(sendMessage.mock.calls[2]?.[1]).not.toHaveProperty('form');
    expect(contains).toHaveBeenCalledTimes(4);
  });
});
