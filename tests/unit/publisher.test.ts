import { describe, expect, it, vi } from 'vitest';
import type {
  CandidateAnalysis,
  CommentFormMap,
} from '../../src/candidate/contracts';
import type { ProjectConfig } from '../../src/core/models';
import {
  Publisher,
  type PublishingPage,
} from '../../src/publish/publisher';
import { RateLimiter, type RateLimitStore } from '../../src/publish/rate-limit';
import {
  hasSubmissionEvidence,
  type SubmissionSignals,
  verifySubmission,
} from '../../src/publish/verify';

const form: CommentFormMap = {
  adapter: 'wordpress',
  confidence: 1,
  actionUrl: 'https://blog.example/wp-comments-post.php',
  method: 'post',
  selectors: {
    author: '#author',
    email: '#email',
    website: '#url',
    comment: '#comment',
    submit: '#submit',
  },
};

const analysis: CandidateAnalysis = {
  publishable: true,
  skipReason: '',
  title: 'Article',
  text: 'Specific article context.',
  language: 'en',
  existingComments: [],
  discoveredDomains: [],
  latestCommentAt: '2026-07-20T00:00:00.000Z',
  linkPlacement: 'website_field',
  form,
};

const project: ProjectConfig = {
  id: 'project-1',
  name: 'Games',
  siteUrl: 'https://games.example/',
  siteDescription: 'Puzzle games',
  keywords: ['puzzle'],
  language: 'en',
  authorName: 'Alex',
  authorEmail: 'alex@example.com',
  commentStyle: 'Helpful',
  aiProvider: 'gemini',
  model: 'gemini-test',
  apiBaseUrl: 'https://generativelanguage.googleapis.com/',
  publishMode: 'manual',
  allowlistedDomains: [],
  discoveryProvider: 'ahrefs',
  collectionMaxRows: 1_000,
  collectionMaxPages: 20,
  allowBodyLinkFallback: true,
  extraSpamDomainTokens: [],
  perDomainDelayMs: 60_000,
  globalDelayMs: 10_000,
};

function signals(
  overrides: Partial<SubmissionSignals> = {},
): SubmissionSignals {
  return {
    url: 'https://blog.example/article/',
    successText: '',
    errorText: '',
    comments: [],
    ...overrides,
  };
}

function publishingPage(input: {
  after?: SubmissionSignals;
  liveAnalysis?: CandidateAnalysis;
} = {}): PublishingPage {
  return {
    analyze: vi.fn().mockResolvedValue(input.liveAnalysis ?? analysis),
    fill: vi.fn().mockResolvedValue(undefined),
    submit: vi.fn().mockResolvedValue(undefined),
    snapshotSubmissionSignals: vi.fn().mockResolvedValue(signals()),
    waitForSubmissionSignals: vi.fn().mockResolvedValue(
      input.after ?? signals({ timedOut: true }),
    ),
  };
}

const noWaitLimiter = {
  reserve: vi.fn().mockResolvedValue(undefined),
};

function automaticProject(
  overrides: Partial<ProjectConfig> = {},
): ProjectConfig {
  return {
    ...project,
    publishMode: 'automatic',
    allowlistedDomains: ['blog.example'],
    ...overrides,
  };
}


describe('submission evidence verification', () => {
  it('does not treat a pre-existing identical comment as new publication evidence', () => {
    const before = signals({ comments: ['A relevant comment.'] });
    const after = signals({
      comments: ['A relevant comment.'],
      submittedCommentFound: true,
      submittedLinkFound: true,
    });

    expect(hasSubmissionEvidence(
      before,
      after,
      'A relevant comment.',
      'https://games.example/',
    )).toBe(false);
    expect(verifySubmission(
      before,
      after,
      'A relevant comment.',
      'https://games.example/',
    )).toEqual({
      result: 'unknown',
      resultUrl: 'https://blog.example/article/',
    });
  });
});

describe('publishing modes', () => {
  it('creates a manual review outcome without touching the page', async () => {
    const page = publishingPage();
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project,
      form,
      comment: 'A relevant comment.',
    })).resolves.toEqual({ result: 'filled' });

    expect(page.fill).not.toHaveBeenCalled();
    expect(page.submit).not.toHaveBeenCalled();
    expect(page.waitForSubmissionSignals).not.toHaveBeenCalled();
  });

  it('refuses automatic submission outside the allowlist before filling PII', async () => {
    const page = publishingPage();
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject({ allowlistedDomains: ['safe.example'] }),
      form,
      comment: 'A relevant comment.',
      beforeSubmit: vi.fn(),
    })).rejects.toThrow('not allowlisted');

    expect(page.fill).not.toHaveBeenCalled();
    expect(page.submit).not.toHaveBeenCalled();
  });

  it('refuses a generic or changed form before filling', async () => {
    const genericForm: CommentFormMap = {
      ...form,
      adapter: 'generic',
      confidence: 0.96,
    };
    const page = publishingPage({
      liveAnalysis: {
        ...analysis,
        form: genericForm,
      },
    });
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject(),
      form: genericForm,
      comment: 'A relevant comment.',
      beforeSubmit: vi.fn(),
    })).rejects.toThrow('only verified WordPress forms');

    expect(page.fill).not.toHaveBeenCalled();
    expect(page.submit).not.toHaveBeenCalled();
  });

  it('refuses a low-confidence WordPress form before filling', async () => {
    const lowConfidenceForm: CommentFormMap = {
      ...form,
      confidence: 0.9,
    };
    const page = publishingPage({
      liveAnalysis: {
        ...analysis,
        form: lowConfidenceForm,
      },
    });
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject(),
      form: lowConfidenceForm,
      comment: 'A relevant comment.',
      beforeSubmit: vi.fn(),
    })).rejects.toThrow('confidence is below 0.95');

    expect(page.fill).not.toHaveBeenCalled();
    expect(page.submit).not.toHaveBeenCalled();
  });

  it('refuses a cross-origin form action before filling', async () => {
    const crossOriginForm: CommentFormMap = {
      ...form,
      actionUrl: 'https://receiver.example/wp-comments-post.php',
    };
    const page = publishingPage({
      liveAnalysis: {
        ...analysis,
        form: crossOriginForm,
      },
    });
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject(),
      form: crossOriginForm,
      comment: 'A relevant comment.',
      beforeSubmit: vi.fn(),
    })).rejects.toThrow('crosses the candidate origin');

    expect(page.fill).not.toHaveBeenCalled();
    expect(page.submit).not.toHaveBeenCalled();
  });

  it('refuses a GET form before filling', async () => {
    const getForm: CommentFormMap = {
      ...form,
      method: 'get',
    };
    const page = publishingPage({
      liveAnalysis: {
        ...analysis,
        form: getForm,
      },
    });
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject(),
      form: getForm,
      comment: 'A relevant comment.',
      beforeSubmit: vi.fn(),
    })).rejects.toThrow('requires a POST comment form');

    expect(page.fill).not.toHaveBeenCalled();
    expect(page.submit).not.toHaveBeenCalled();
  });

  it('refuses automatic publishing when legacy form identity is missing', async () => {
    const legacyForm: CommentFormMap = {
      ...form,
      actionUrl: undefined,
      method: undefined,
    };
    const page = publishingPage({
      liveAnalysis: {
        ...analysis,
        form: legacyForm,
      },
    });
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject(),
      form: legacyForm,
      comment: 'A relevant comment.',
      beforeSubmit: vi.fn(),
    })).rejects.toThrow('requires a verified form action');

    expect(page.fill).not.toHaveBeenCalled();
    expect(page.submit).not.toHaveBeenCalled();
  });

  it('refuses a candidate that redirected to another origin before filling', async () => {
    const page = publishingPage();
    vi.mocked(page.snapshotSubmissionSignals).mockResolvedValueOnce(signals({
      url: 'https://other.example/article/',
    }));
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject(),
      form,
      comment: 'A relevant comment.',
      beforeSubmit: vi.fn(),
    })).rejects.toThrow('redirected to a different origin');

    expect(page.analyze).not.toHaveBeenCalled();
    expect(page.fill).not.toHaveBeenCalled();
    expect(page.submit).not.toHaveBeenCalled();
  });

  it('persists an attempt before clicking and waits for post-submit evidence', async () => {
    const beforeSubmit = vi.fn().mockResolvedValue(undefined);
    const after = signals({
      comments: ['A relevant comment.'],
      submittedCommentFound: true,
      submittedLinkFound: true,
    });
    const page = publishingPage({ after });
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject(),
      form,
      comment: 'A relevant comment.',
      beforeSubmit,
    })).resolves.toEqual({
      result: 'published',
      resultUrl: 'https://blog.example/article/',
    });

    expect(beforeSubmit).toHaveBeenCalledOnce();
    expect(page.submit).toHaveBeenCalledOnce();
    expect(page.waitForSubmissionSignals).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://blog.example/article/' }),
      {
        submittedComment: 'A relevant comment.',
        expectedLinkUrl: 'https://games.example/',
      },
    );
    expect(beforeSubmit.mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(page.submit).mock.invocationCallOrder[0]!);
  });

  it('does not treat a pure redirect or generic success text as published', async () => {
    const page = publishingPage({
      after: signals({
        url: 'https://blog.example/thanks/',
        successText: 'Comment submitted. Thank you.',
        timedOut: true,
      }),
    });
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject(),
      form,
      comment: 'A relevant comment.',
      beforeSubmit: vi.fn().mockResolvedValue(undefined),
    })).resolves.toEqual({
      result: 'unknown',
      resultUrl: 'https://blog.example/thanks/',
    });

    expect(page.submit).toHaveBeenCalledTimes(1);
  });

  it('records moderation without retrying', async () => {
    const page = publishingPage({
      after: signals({
        successText: 'Your comment is awaiting moderation.',
      }),
    });
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject(),
      form,
      comment: 'A relevant comment.',
      beforeSubmit: vi.fn().mockResolvedValue(undefined),
    })).resolves.toEqual({
      result: 'pending_moderation',
      resultUrl: 'https://blog.example/article/',
    });
    expect(page.submit).toHaveBeenCalledOnce();
  });

  it('does not retry when a submitted body link is removed', async () => {
    const bodyComment = (
      'A relevant comment. <a href="https://games.example/">Games</a>'
    );
    const page = publishingPage({
      after: signals({
        comments: ['A relevant comment. Games'],
        submittedCommentFound: true,
        submittedLinkFound: false,
      }),
      liveAnalysis: {
        ...analysis,
        linkPlacement: 'body_link_fallback',
        form: {
          ...form,
          selectors: { ...form.selectors, website: null },
        },
      },
    });
    const publisher = new Publisher(page, noWaitLimiter);
    const bodyForm = {
      ...form,
      selectors: { ...form.selectors, website: null },
    };

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject(),
      form: bodyForm,
      comment: bodyComment,
      beforeSubmit: vi.fn().mockResolvedValue(undefined),
    })).resolves.toEqual({
      result: 'comment_published_link_removed',
      resultUrl: 'https://blog.example/article/',
    });
    expect(page.submit).toHaveBeenCalledOnce();
  });

  it('does not click if the durable attempt transition fails', async () => {
    const page = publishingPage();
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: automaticProject(),
      form,
      comment: 'A relevant comment.',
      beforeSubmit: vi.fn().mockRejectedValue(new Error('storage failed')),
    })).rejects.toThrow('storage failed');

    expect(page.submit).not.toHaveBeenCalled();
  });
});

describe('rate limits', () => {
  it('waits for both global and per-domain cooldowns before reserving', async () => {
    const values = new Map<string, number>([
      ['global', 9_000],
      ['domain:blog.example', 5_000],
    ]);
    const store: RateLimitStore = {
      get: vi.fn(async (key) => values.get(key) ?? 0),
      set: vi.fn(async (key, value) => { values.set(key, value); }),
    };
    const sleep = vi.fn().mockResolvedValue(undefined);
    const limiter = new RateLimiter(store, sleep);

    await limiter.reserve('blog.example', new Date(10_000), {
      globalDelayMs: 5_000,
      perDomainDelayMs: 20_000,
    });

    expect(sleep).toHaveBeenCalledWith(15_000);
    expect(values.get('global')).toBe(25_000);
    expect(values.get('domain:blog.example')).toBe(25_000);
  });
});
