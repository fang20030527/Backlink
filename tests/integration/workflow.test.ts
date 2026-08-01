import { describe, expect, it, vi } from 'vitest';
import {
  AiRequestError,
  toAiDiagnosticDetails,
} from '../../src/ai/errors';
import type { CandidateAnalysis } from '../../src/candidate/contracts';
import type { BacklinkQueueRow, ProjectConfig } from '../../src/core/models';
import { DiagnosticLog } from '../../src/platform/diagnostics';
import type { PublishInput } from '../../src/publish/publisher';
import { WorkflowRunner } from '../../src/workflow/runner';

const task = (id: string): BacklinkQueueRow => ({
  id,
  projectId: 'project-1',
  url: `https://blog.example/${id}/`,
  sourceDomain: 'blog.example',
  sourceType: 'ahrefs',
  referrerUrl: '',
  pageType: 'unknown',
  status: 'pending',
  skipReason: '',
  claimedBy: '',
  leaseUntil: '',
  libraryRecordId: '',
  collectionTaskId: '',
  linkPlacement: '',
  createdAt: '2026-07-29T00:00:00.000Z',
  updatedAt: '2026-07-29T00:00:00.000Z',
});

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

const skippedAnalysis: CandidateAnalysis = {
  publishable: false,
  skipReason: 'captcha',
  title: '',
  text: '',
  language: 'und',
  existingComments: [],
  discoveredDomains: [],
  latestCommentAt: '',
  linkPlacement: '',
  form: null,
};

const validAnalysis: CandidateAnalysis = {
  publishable: true,
  skipReason: '',
  title: 'Article',
  text: 'Specific article context.',
  language: 'en',
  existingComments: [],
  discoveredDomains: ['player.example'],
  latestCommentAt: '2026-01-20T00:00:00.000Z',
  linkPlacement: 'website_field',
  form: {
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
  },
};

type RunnerOptions = ConstructorParameters<typeof WorkflowRunner>[0];

function runnerDependencies(
  overrides: Partial<RunnerOptions> = {},
): RunnerOptions {
  return {
    instanceId: 'worker-a',
    projectId: 'project-1',
    projects: { get: vi.fn().mockResolvedValue(project) },
    candidate: { analyze: vi.fn().mockResolvedValue(validAnalysis) },
    comments: { generate: vi.fn().mockResolvedValue('A relevant comment.') },
    logs: { append: vi.fn().mockResolvedValue(undefined) },
    domains: { upsert: vi.fn().mockResolvedValue(undefined) },
    audits: { save: vi.fn().mockResolvedValue(undefined) },
    queue: {
      claimNext: vi.fn().mockResolvedValue(null),
      transition: vi.fn(),
    },
    publisher: {
      publish: vi.fn().mockResolvedValue({ result: 'filled' }),
    },
    state: { isPaused: vi.fn().mockResolvedValue(false) },
    clock: () => new Date('2026-07-29T01:00:00.000Z'),
    idFactory: () => 'attempt-1',
    ...overrides,
  };
}

describe('recoverable workflow', () => {
  it('skips an obstacle and continues to the next task in the bounded batch', async () => {
    const first = task('queue-1');
    const second = task('queue-2');
    const queue = {
      claimNext: vi.fn()
        .mockResolvedValueOnce({
          ...first,
          status: 'claimed',
          claimedBy: 'worker-a',
        })
        .mockResolvedValueOnce({
          ...second,
          status: 'claimed',
          claimedBy: 'worker-a',
        }),
      transition: vi.fn().mockImplementation(async (
        _id,
        _from,
        to,
      ) => ({ ...second, status: to })),
    };
    const candidate = {
      analyze: vi.fn()
        .mockResolvedValueOnce(skippedAnalysis)
        .mockResolvedValueOnce(validAnalysis),
    };
    const publisher = {
      publish: vi.fn().mockResolvedValue({ result: 'filled' }),
    };
    const audits = { save: vi.fn().mockResolvedValue(undefined) };
    const runner = new WorkflowRunner(runnerDependencies({
      queue,
      candidate,
      publisher,
      audits,
    }));

    await runner.runBatch(2);

    expect(queue.claimNext).toHaveBeenNthCalledWith(
      1,
      'worker-a',
      new Date('2026-07-29T01:00:00.000Z'),
      'project-1',
    );
    expect(queue.claimNext).toHaveBeenCalledTimes(2);
    expect(queue.transition).toHaveBeenCalledWith(
      'queue-1',
      'processing',
      'skipped',
      {
        skipReason: 'captcha',
        claimedBy: '',
        leaseUntil: '',
        expectedClaimedBy: 'worker-a',
      },
    );
    expect(queue.transition).toHaveBeenCalledWith(
      'queue-2',
      'processing',
      'filled',
      {
        claimedBy: '',
        leaseUntil: '',
        expectedClaimedBy: 'worker-a',
      },
    );
    expect(publisher.publish).toHaveBeenCalledOnce();
    expect(audits.save).toHaveBeenCalledWith(expect.objectContaining({
      id: 'queue-2',
      url: 'https://blog.example/queue-2/',
      comment: 'A relevant comment.',
      form: validAnalysis.form,
    }));
  });

  it('persists an attempt before click and records a removed body link as terminal', async () => {
    const bodyTask = {
      ...task('queue-body'),
      linkPlacement: 'body_link_fallback' as const,
    };
    const queue = {
      claimNext: vi.fn().mockResolvedValueOnce({
        ...bodyTask,
        status: 'claimed',
        claimedBy: 'worker-a',
      }),
      transition: vi.fn().mockImplementation(async (
        _id,
        _from,
        to,
      ) => ({ ...bodyTask, status: to })),
    };
    const publisher = {
      publish: vi.fn().mockImplementation(async (input: PublishInput) => {
        if (!input.beforeSubmit) {
          throw new Error('Expected automatic publish to persist an attempt');
        }
        await input.beforeSubmit();
        return {
          result: 'comment_published_link_removed',
          resultUrl: bodyTask.url,
        };
      }),
    };
    const logs = { append: vi.fn().mockResolvedValue(undefined) };
    const runner = new WorkflowRunner(runnerDependencies({
      queue,
      projects: {
        get: vi.fn().mockResolvedValue({
          ...project,
          publishMode: 'automatic',
        }),
      },
      candidate: {
        analyze: vi.fn().mockResolvedValue({
          ...validAnalysis,
          linkPlacement: 'body_link_fallback',
          form: {
            ...validAnalysis.form!,
            selectors: {
              ...validAnalysis.form!.selectors,
              website: null,
            },
          },
        }),
      },
      comments: {
        generate: vi.fn().mockResolvedValue(
          'A specific first sentence. A useful second sentence.',
        ),
      },
      publisher,
      logs,
    }));

    await runner.runOne();

    expect(queue.transition).toHaveBeenCalledWith(
      bodyTask.id,
      'processing',
      'submitting',
      {
        submissionAttemptId: 'attempt-1',
        submissionStartedAt: '2026-07-29T01:00:00.000Z',
        expectedClaimedBy: 'worker-a',
      },
      new Date('2026-07-29T01:00:00.000Z'),
    );
    expect(logs.append).toHaveBeenCalledWith(expect.objectContaining({
      result: 'comment_published_link_removed',
    }));
    expect(queue.transition).toHaveBeenCalledWith(
      bodyTask.id,
      'submitting',
      'comment_published_link_removed',
      {
        claimedBy: '',
        leaseUntil: '',
        expectedClaimedBy: 'worker-a',
      },
    );
    expect(publisher.publish).toHaveBeenCalledOnce();
  });

  it('marks a crash after durable intent as unknown and never claims it again', async () => {
    const interrupted = task('queue-interrupted');
    const queue = {
      claimNext: vi.fn()
        .mockResolvedValueOnce({
          ...interrupted,
          status: 'claimed',
          claimedBy: 'worker-a',
        })
        .mockResolvedValueOnce(null),
      transition: vi.fn().mockImplementation(async (
        _id,
        _from,
        to,
      ) => ({ ...interrupted, status: to })),
    };
    const publisher = {
      publish: vi.fn().mockImplementation(async (input: PublishInput) => {
        if (!input.beforeSubmit) {
          throw new Error('Expected automatic publish to persist an attempt');
        }
        await input.beforeSubmit();
        throw new Error('worker terminated after click dispatch');
      }),
    };
    const runner = new WorkflowRunner(runnerDependencies({
      queue,
      projects: {
        get: vi.fn().mockResolvedValue({
          ...project,
          publishMode: 'automatic',
        }),
      },
      publisher,
    }));

    await expect(runner.runOne()).resolves.toBe('processed');
    await expect(runner.runOne()).resolves.toBe('idle');

    expect(queue.transition).toHaveBeenCalledWith(
      interrupted.id,
      'submitting',
      'submission_unknown',
      {
        claimedBy: '',
        leaseUntil: '',
        expectedClaimedBy: 'worker-a',
      },
    );
    expect(publisher.publish).toHaveBeenCalledTimes(1);
  });
});

describe('redacted diagnostics', () => {
  it('exposes only structured metadata for EvoLink request diagnostics', () => {
    const error = new AiRequestError(
      'evolink-deepseek-v4',
      'deepseek-v4-flash',
      'https://direct.evolink.ai/v1',
      401,
    );

    expect(toAiDiagnosticDetails(error)).toEqual({
      provider: 'evolink-deepseek-v4',
      model: 'deepseek-v4-flash',
      host: 'direct.evolink.ai',
      status: 401,
      category: 'authentication',
    });
    expect(JSON.stringify(error)).not.toContain('API Key');
  });

  it('redacts tokens, API keys, and email addresses and keeps a bounded history', async () => {
    let stored: Awaited<ReturnType<DiagnosticLog['list']>> = [];
    const storage = {
      get: vi.fn(async () => structuredClone(stored)),
      set: vi.fn(async (events) => { stored = structuredClone(events); }),
    };
    const diagnostics = new DiagnosticLog(storage, 2);

    await diagnostics.add('error', 'request_failed', {
      authorization: 'Bearer secret-token',
      apiKey: 'secret-key',
      message: 'Contact alex@example.com',
    });
    await diagnostics.add('info', 'second', {});
    await diagnostics.add('info', 'third', {});

    const events = await diagnostics.list();
    expect(events).toHaveLength(2);
    expect(JSON.stringify(events)).not.toContain('secret-token');
    expect(JSON.stringify(events)).not.toContain('secret-key');
    expect(JSON.stringify(events)).not.toContain('alex@example.com');
  });
});
