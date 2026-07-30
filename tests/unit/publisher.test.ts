import { describe, expect, it, vi } from 'vitest';
import type { CommentFormMap } from '../../src/candidate/contracts';
import type { ProjectConfig } from '../../src/core/models';
import {
  Publisher,
  type PublishingPage,
} from '../../src/publish/publisher';
import { RateLimiter, type RateLimitStore } from '../../src/publish/rate-limit';

const form: CommentFormMap = {
  adapter: 'wordpress',
  confidence: 1,
  selectors: {
    author: '#author',
    email: '#email',
    website: '#url',
    comment: '#comment',
    submit: '#submit',
  },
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

function publishingPage(): PublishingPage {
  return {
    fill: vi.fn().mockResolvedValue(undefined),
    submit: vi.fn().mockResolvedValue(undefined),
    snapshotSubmissionSignals: vi.fn()
      .mockResolvedValueOnce({
        url: 'https://blog.example/article/',
        successText: '',
        errorText: '',
        comments: [],
      })
      .mockResolvedValueOnce({
        url: 'https://blog.example/article/',
        successText: '',
        errorText: '',
        comments: [],
      }),
  };
}

const noWaitLimiter = {
  reserve: vi.fn().mockResolvedValue(undefined),
};

describe('publishing modes', () => {
  it('fills manual mode but never submits', async () => {
    const page = publishingPage();
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project,
      form,
      comment: 'A relevant comment.',
    })).resolves.toEqual({ result: 'filled' });

    expect(page.fill).toHaveBeenCalledOnce();
    expect(page.submit).not.toHaveBeenCalled();
  });

  it('refuses automatic submission outside the project allowlist', async () => {
    const page = publishingPage();
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://other.example/article/',
      project: { ...project, publishMode: 'automatic', allowlistedDomains: ['safe.example'] },
      form,
      comment: 'A relevant comment.',
    })).rejects.toThrow('not allowlisted');

    expect(page.submit).not.toHaveBeenCalled();
  });

  it('submits at most once when the result is uncertain', async () => {
    const page = publishingPage();
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: { ...project, publishMode: 'automatic', allowlistedDomains: ['blog.example'] },
      form,
      comment: 'A relevant comment.',
    })).resolves.toEqual({ result: 'unknown', resultUrl: '' });

    expect(page.submit).toHaveBeenCalledTimes(1);
  });

  it('does not retry when a submitted body link is removed', async () => {
    const page: PublishingPage = {
      fill: vi.fn().mockResolvedValue(undefined),
      submit: vi.fn().mockResolvedValue(undefined),
      snapshotSubmissionSignals: vi.fn()
        .mockResolvedValueOnce({
          url: 'https://blog.example/article/',
          successText: '',
          errorText: '',
          comments: [],
        })
        .mockResolvedValueOnce({
          url: 'https://blog.example/article/',
          successText: '',
          errorText: '',
          comments: ['A relevant comment. Brand'],
          submittedCommentFound: true,
          submittedLinkFound: false,
        }),
    };
    const publisher = new Publisher(page, noWaitLimiter);

    await expect(publisher.publish({
      url: 'https://blog.example/article/',
      project: {
        ...project,
        publishMode: 'automatic',
        allowlistedDomains: ['blog.example'],
      },
      form: {
        ...form,
        selectors: { ...form.selectors, website: null },
      },
      comment: 'A relevant comment. <a href="https://games.example/">Brand</a>',
    })).resolves.toEqual({
      result: 'comment_published_link_removed',
      resultUrl: 'https://blog.example/article/',
    });
    expect(page.submit).toHaveBeenCalledOnce();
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
