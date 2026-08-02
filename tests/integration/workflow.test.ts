import { describe, expect, it, vi } from 'vitest';
import {
  AiRequestError,
  toAiDiagnosticDetails,
} from '../../src/ai/errors';
import type { AnalyzedCandidate } from '../../src/candidate/contracts';
import type { BacklinkQueueRow } from '../../src/core/models';
import { DiagnosticLog } from '../../src/platform/diagnostics';
import type { ProjectRecord } from '../../src/projects/profile';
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

const project: ProjectRecord = {
  profile: {
    id: 'project-1',
    schemaVersion: 2,
    profileRevision: 1,
    title: 'Games',
    url: 'https://games.example/',
    description: 'Puzzle games',
    anchorText: 'puzzle strategy guide',
    email: 'alex@example.com',
    needsAnchor: false,
    legacyAllowBodyLinkFallback: true,
    legacySpamDomainTokens: [],
  },
  raw: {
    id: 'project-1',
    publishMode: 'automatic',
  },
  valid: true,
  error: '',
};

const skippedAnalysis: AnalyzedCandidate = {
  publishable: false,
  skipReason: 'captcha',
  title: '',
  text: '',
  language: 'und',
  languageConfidence: 0,
  existingComments: [],
  discoveredDomains: [],
  latestCommentAt: '',
  warnings: [],
  formCount: 0,
  linkPlacement: '',
  form: null,
  tabId: 41,
  requestedUrl: 'https://blog.example/queue-1/',
  pageIdentity: {
    finalUrl: 'https://blog.example/queue-1/',
    origin: 'https://blog.example',
    pageInstanceToken: 'document-1',
    articleFingerprint: '',
    formFingerprint: '',
  },
};

const validAnalysis: AnalyzedCandidate = {
  publishable: true,
  skipReason: '',
  title: 'Article',
  text: 'Specific article context.',
  language: 'en',
  languageConfidence: 1,
  existingComments: [],
  discoveredDomains: ['player.example'],
  latestCommentAt: '2026-01-20T00:00:00.000Z',
  warnings: [],
  formCount: 1,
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
    },
  },
  tabId: 42,
  requestedUrl: 'https://blog.example/queue-2/',
  pageIdentity: {
    finalUrl: 'https://blog.example/queue-2/?view=full',
    origin: 'https://blog.example',
    pageInstanceToken: 'document-2',
    articleFingerprint: 'article-fingerprint',
    formFingerprint: 'form-fingerprint',
  },
};

type RunnerOptions = ConstructorParameters<typeof WorkflowRunner>[0];

function runnerDependencies(overrides: Partial<RunnerOptions> = {}): RunnerOptions {
  return {
    instanceId: 'worker-a',
    projectId: 'project-1',
    storeRef: { mode: 'local' },
    aiSettings: {
      provider: 'evolink-deepseek-v4',
      model: 'deepseek-v4-flash',
      baseUrl: 'https://direct.evolink.ai/v1',
      apiKey: 'controlled-test-key',
    },
    projects: { get: vi.fn().mockResolvedValue(project) },
    candidate: { analyze: vi.fn().mockResolvedValue(validAnalysis) },
    comments: {
      generate: vi.fn().mockResolvedValue(
        'The distinction between immediate value and future options makes this advice practical.',
      ),
    },
    audits: {
      save: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    },
    queue: {
      claimNext: vi.fn().mockResolvedValue(null),
      transition: vi.fn(),
    },
    state: {
      isPaused: vi.fn().mockResolvedValue(false),
      pause: vi.fn().mockResolvedValue(undefined),
    },
    clock: () => new Date('2026-07-29T01:00:00.000Z'),
    ...overrides,
  };
}

describe('review-only workflow', () => {
  it('skips an obstacle and continues to create a bound review', async () => {
    const first = task('queue-1');
    const second = task('queue-2');
    const queue = {
      claimNext: vi.fn()
        .mockResolvedValueOnce({ ...first, status: 'claimed', claimedBy: 'worker-a' })
        .mockResolvedValueOnce({ ...second, status: 'claimed', claimedBy: 'worker-a' }),
      transition: vi.fn().mockImplementation(async (_id, _from, to) => ({
        ...second,
        status: to,
      })),
    };
    const candidate = {
      analyze: vi.fn()
        .mockResolvedValueOnce(skippedAnalysis)
        .mockResolvedValueOnce(validAnalysis),
    };
    const audits = {
      save: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    const runner = new WorkflowRunner(runnerDependencies({ queue, candidate, audits }));

    await runner.runBatch(2);

    expect(queue.transition).toHaveBeenCalledWith(
      'queue-1',
      'processing',
      'skipped',
      expect.objectContaining({ skipReason: 'captcha' }),
    );
    expect(audits.save).toHaveBeenCalledWith(expect.objectContaining({
      schemaVersion: 2,
      id: 'queue-2',
      storeRef: { mode: 'local' },
      profileRevision: 1,
      requestedUrl: validAnalysis.requestedUrl,
      finalUrl: validAnalysis.pageIdentity.finalUrl,
      tabId: 42,
      pageInstanceToken: 'document-2',
      articleFingerprint: 'article-fingerprint',
      formFingerprint: 'form-fingerprint',
      commentBody: 'The distinction between immediate value and future options makes this advice practical.',
    }));
    expect(queue.transition).toHaveBeenCalledWith(
      'queue-2',
      'processing',
      'filled',
      expect.objectContaining({ expectedClaimedBy: 'worker-a' }),
    );
    expect(queue.transition.mock.calls.flat()).not.toContain('submitting');
    expect(queue.transition.mock.calls.flat()).not.toContain('published');
  });

  it('ignores a retained legacy publishMode automatic policy', async () => {
    const row = task('queue-automatic');
    const queue = {
      claimNext: vi.fn().mockResolvedValueOnce({
        ...row,
        status: 'claimed',
        claimedBy: 'worker-a',
      }),
      transition: vi.fn().mockImplementation(async (_id, _from, to) => ({
        ...row,
        status: to,
      })),
    };
    const audits = {
      save: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    const runner = new WorkflowRunner(runnerDependencies({
      queue,
      audits,
      projects: { get: vi.fn().mockResolvedValue({
        ...project,
        raw: {
          ...project.raw,
          publishMode: 'automatic',
          allowlistedDomains: ['blog.example'],
        },
      }) },
    }));

    await expect(runner.runOne()).resolves.toBe('processed');

    expect(audits.save).toHaveBeenCalledOnce();
    expect(queue.transition).toHaveBeenLastCalledWith(
      row.id,
      'processing',
      'filled',
      expect.any(Object),
    );
    expect(queue.transition.mock.calls.flat()).not.toContain('submitting');
    expect(queue.transition.mock.calls.flat()).not.toContain('published');
  });

  it('saves the review before exposing filled state', async () => {
    const row = task('queue-order');
    const order: string[] = [];
    const queue = {
      claimNext: vi.fn().mockResolvedValueOnce({ ...row, status: 'claimed', claimedBy: 'worker-a' }),
      transition: vi.fn().mockImplementation(async (_id, _from, to) => {
        order.push(`queue:${to}`);
        return { ...row, status: to };
      }),
    };
    const audits = {
      save: vi.fn().mockImplementation(async () => { order.push('audit:save'); }),
      remove: vi.fn().mockResolvedValue(undefined),
    };

    await new WorkflowRunner(runnerDependencies({ queue, audits })).runOne();

    expect(order.indexOf('audit:save')).toBeLessThan(order.indexOf('queue:filled'));
  });

  it('returns a recoverable row to pending and pauses on global AI failure', async () => {
    const row = task('queue-ai');
    const queue = {
      claimNext: vi.fn().mockResolvedValueOnce({ ...row, status: 'claimed', claimedBy: 'worker-a' }),
      transition: vi.fn().mockImplementation(async (_id, _from, to) => ({ ...row, status: to })),
    };
    const pause = vi.fn().mockResolvedValue(undefined);
    const runner = new WorkflowRunner(runnerDependencies({
      queue,
      comments: {
        generate: vi.fn().mockRejectedValue(new AiRequestError(
          'evolink-deepseek-v4',
          'deepseek-v4-flash',
          'https://direct.evolink.ai/v1',
          401,
        )),
      },
      state: { isPaused: vi.fn().mockResolvedValue(false), pause },
    }));

    await expect(runner.runOne()).resolves.toBe('paused');
    expect(queue.transition).toHaveBeenCalledWith(
      row.id,
      'processing',
      'pending',
      expect.objectContaining({ claimedBy: '', leaseUntil: '' }),
    );
    expect(pause).toHaveBeenCalledOnce();
  });

  it('keeps the queue recoverable when audit persistence fails', async () => {
    const row = task('queue-audit-failure');
    const queue = {
      claimNext: vi.fn().mockResolvedValueOnce({ ...row, status: 'claimed', claimedBy: 'worker-a' }),
      transition: vi.fn().mockImplementation(async (_id, _from, to) => ({ ...row, status: to })),
    };
    const pause = vi.fn().mockResolvedValue(undefined);

    await new WorkflowRunner(runnerDependencies({
      queue,
      audits: {
        save: vi.fn().mockRejectedValue(new Error('storage failed')),
        remove: vi.fn().mockResolvedValue(undefined),
      },
      state: { isPaused: vi.fn().mockResolvedValue(false), pause },
    })).runOne();

    expect(queue.transition).toHaveBeenCalledWith(
      row.id,
      'processing',
      'pending',
      expect.any(Object),
    );
    expect(queue.transition.mock.calls.flat()).not.toContain('filled');
    expect(pause).toHaveBeenCalledOnce();
  });
  it('keeps a saved review when the filled transition result is ambiguous', async () => {
    const row = task('queue-transition-failure');
    let transitionCalls = 0;
    const queue = {
      claimNext: vi.fn().mockResolvedValueOnce({
        ...row,
        status: 'claimed',
        claimedBy: 'worker-a',
      }),
      transition: vi.fn().mockImplementation(async (_id, _from, to) => {
        transitionCalls += 1;
        if (to === 'filled') throw new Error('ambiguous remote response');
        return { ...row, status: to };
      }),
    };
    const audits = {
      save: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    const pause = vi.fn().mockResolvedValue(undefined);

    await new WorkflowRunner(runnerDependencies({
      queue,
      audits,
      state: { isPaused: vi.fn().mockResolvedValue(false), pause },
    })).runOne();

    expect(transitionCalls).toBeGreaterThanOrEqual(3);
    expect(audits.save).toHaveBeenCalledOnce();
    expect(audits.remove).not.toHaveBeenCalled();
    expect(queue.transition).toHaveBeenCalledWith(
      row.id,
      'processing',
      'pending',
      expect.any(Object),
    );
    expect(pause).toHaveBeenCalledOnce();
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

  it('redacts tokens, API keys, and email addresses and keeps bounded history', async () => {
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
