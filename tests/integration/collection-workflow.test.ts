import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import type { CandidateAnalysis } from '../../src/candidate/contracts';
import type { MirrorCaptureEnvelope } from '../../src/capture/contracts';
import type { MirrorTabDriver } from '../../src/collection/contracts';
import { CollectionService } from '../../src/collection/service';
import { LocalDatabase } from '../../src/local/database';
import { createLocalWorkflowStores } from '../../src/local/repositories';
import {
  SettingsStore,
  type StorageAreaLike,
} from '../../src/platform/settings';
import {
  MirrorSessionStore,
  type ActiveCollectionSession,
} from '../../src/platform/mirror-session-store';

class MemoryArea implements StorageAreaLike {
  values: Record<string, unknown> = {};

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }

  async remove(key: string): Promise<void> {
    delete this.values[key];
  }
}

function payload(url: string): unknown {
  return {
    data: {
      rows: [{
        source_url: url,
        source_domain: new URL(url).hostname,
        link_type: 'text',
        status: 'active',
        new_lost: 'new',
        authority_score: 18,
        nofollow: true,
      }],
    },
  };
}

const eligibleAnalysis: CandidateAnalysis = {
  publishable: true,
  skipReason: '',
  title: 'Guide',
  text: 'Useful guide.',
  language: 'en',
  existingComments: ['Recent comment'],
  discoveredDomains: [],
  latestCommentAt: '2026-01-20T00:00:00.000Z',
  linkPlacement: 'website_field',
  form: {
    adapter: 'wordpress',
    confidence: 1,
    selectors: {
      author: '#author',
      email: '#email',
      website: '#url',
      comment: '#comment',
      submit: '#submit',
    },
  },
};

async function harness(input?: {
  captureForDomain?: (domain: string, page: number) => unknown;
  nextResults?: Array<'clicked' | 'done'>;
  queryError?: Error;
}) {
  const area = new MemoryArea();
  const settings = new SettingsStore(area);
  await settings.saveProject({
    id: 'project-1',
    name: 'Project',
    siteUrl: 'https://brand.example/',
    siteDescription: 'Brand',
    keywords: ['guide'],
    language: 'en',
    authorName: 'Alex',
    authorEmail: 'alex@example.com',
    commentStyle: 'Helpful',
    aiProvider: 'gemini',
    model: 'test',
    apiBaseUrl: 'https://example.com/v1',
    publishMode: 'manual',
    allowlistedDomains: [],
    discoveryProvider: 'semrush',
    perDomainDelayMs: 0,
    globalDelayMs: 0,
    collectionMaxRows: 100,
    collectionMaxPages: 10,
    allowBodyLinkFallback: true,
    extraSpamDomainTokens: [],
  });
  await settings.saveAppSettings({
    activeProjectId: 'project-1',
    storageMode: 'local',
  });
  const stores = createLocalWorkflowStores(
    new LocalDatabase(new IDBFactory()),
  );
  const sessions = new MirrorSessionStore(area);
  let service: CollectionService;
  const domainPages = new Map<string, number>();
  let activeDomain = '';
  const nextResults = [...(input?.nextResults ?? ['done'])];
  const mirror: MirrorTabDriver = {
    select: vi.fn().mockResolvedValue({
      tabId: 42,
      origin: 'https://mirror.example',
      title: 'Mirror',
    }),
    startCapture: vi.fn(async (capture) => {
      await sessions.set({
        workTabId: capture.tabId,
        taskId: capture.taskId,
        sessionId: capture.sessionId,
        origin: capture.origin,
        maxBytes: capture.maxBytes,
      });
    }),
    queryDomain: vi.fn(async (_tabId, domain) => {
      if (input?.queryError) throw input.queryError;
      activeDomain = domain;
      domainPages.set(domain, 1);
      await emit(input?.captureForDomain?.(domain, 1) ?? payload(
        `https://${domain}/blog/2026/guide/`,
      ));
    }),
    nextPage: vi.fn(async () => {
      const result = nextResults.shift() ?? 'done';
      if (result === 'clicked') {
        const page = (domainPages.get(activeDomain) ?? 1) + 1;
        domainPages.set(activeDomain, page);
        await emit(input?.captureForDomain?.(activeDomain, page) ?? payload(
          `https://${activeDomain}/blog/2026/guide-${page}/`,
        ));
      }
      return result;
    }),
    pickLocator: vi.fn(),
    validateCapture: vi.fn(async (message, sender) => {
      const session = await sessions.get();
      return Boolean(
        session
        && sender.tab?.id === session.workTabId
        && sender.frameId === 0
        && message.taskId === session.taskId
        && message.sessionId === session.sessionId,
      );
    }),
    profile: vi.fn().mockResolvedValue(null),
    resetProfile: vi.fn().mockResolvedValue(undefined),
  };
  async function emit(json: unknown) {
    const session = await sessions.get();
    if (!session) throw new Error('missing test session');
    const message: MirrorCaptureEnvelope = {
      type: 'MIRROR_CAPTURE',
      taskId: session.taskId,
      sessionId: session.sessionId,
      origin: session.origin,
      endpoint: `${session.origin}/backlinks/webapi2`,
      json,
    };
    await service.acceptCapture(message, {
      tab: { id: session.workTabId, url: `${session.origin}/tool` },
      frameId: 0,
    });
  }
  let nextId = 0;
  service = new CollectionService({
    stores: {
      forSettings: vi.fn().mockResolvedValue({ key: 'local', stores }),
    },
    settings,
    mirror,
    sessions,
    candidate: {
      probe: vi.fn().mockResolvedValue(eligibleAnalysis),
    },
    diagnostics: {
      add: vi.fn().mockResolvedValue(undefined),
    },
    idFactory: () => `generated-${++nextId}`,
    clock: () => new Date('2026-07-30T00:00:00.000Z'),
    captureTimeoutMs: 100,
  });
  return { service, stores, settings, mirror, sessions };
}

async function drainCollection(
  service: CollectionService,
  taskId: string,
): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) {
    await service.wake();
    const task = await service.get(taskId);
    if (['completed', 'stopped', 'failed', 'needs_attention'].includes(
      task.status,
    )) return;
  }
  throw new Error(`Collection task ${taskId} did not reach a terminal state`);
}

describe('resumable collection workflow', () => {
  it('collects multiple targets without starting publishing', async () => {
    const { service, stores, settings } = await harness({
      nextResults: ['done', 'done'],
    });
    const task = await service.create({
      projectId: 'project-1',
      targetDomains: ['one.example', 'two.example'],
      maxRows: 100,
      maxPages: 10,
    });

    await service.start(task.id, 42);
    await drainCollection(service, task.id);

    expect((await settings.getAppSettings()).publishingRunning).toBe(false);
    expect(await stores.library.list('project-1')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ state: 'eligible' }),
      ]),
    );
    expect((await service.get(task.id)).status).toBe('completed');
  });

  it('stops a target after two pages without a new first-layer URL', async () => {
    const same = payload('https://same.example/blog/2026/guide/');
    const { service, mirror } = await harness({
      captureForDomain: () => same,
      nextResults: ['clicked', 'clicked', 'clicked'],
    });
    const task = await service.create({
      projectId: 'project-1',
      targetDomains: ['target.example'],
      maxRows: 100,
      maxPages: 10,
    });
    await service.start(task.id, 42);

    await drainCollection(service, task.id);

    expect(mirror.nextPage).toHaveBeenCalledTimes(2);
  });

  it('persists needs_attention when the selected tab disappears', async () => {
    const { service } = await harness({
      queryError: new Error('No tab with id: 42.'),
    });
    const task = await service.create({
      projectId: 'project-1',
      targetDomains: ['target.example'],
      maxRows: 100,
      maxPages: 10,
    });
    await service.start(task.id, 42);

    await service.wake();

    expect(await service.get(task.id)).toMatchObject({
      status: 'needs_attention',
      resumeStatus: 'collecting',
      pauseReason: 'mirror_tab_closed',
    });
  });

  it('rejects a second active collection task', async () => {
    const { service } = await harness();
    const first = await service.create({
      projectId: 'project-1',
      targetDomains: ['one.example'],
      maxRows: 100,
      maxPages: 10,
    });
    const second = await service.create({
      projectId: 'project-1',
      targetDomains: ['two.example'],
      maxRows: 100,
      maxPages: 10,
    });

    await service.start(first.id, 42);

    await expect(service.start(second.id, 42)).rejects.toThrow(
      '已有采集任务正在运行，请先暂停或停止',
    );
  });

  it('ignores a capture from a stale session', async () => {
    const { service, sessions } = await harness();
    const task = await service.create({
      projectId: 'project-1',
      targetDomains: ['one.example'],
      maxRows: 100,
      maxPages: 10,
    });
    await service.start(task.id, 42);
    const session = (await sessions.get()) as ActiveCollectionSession;

    await expect(service.acceptCapture({
      type: 'MIRROR_CAPTURE',
      taskId: task.id,
      sessionId: 'stale',
      origin: session.origin,
      endpoint: `${session.origin}/backlinks/webapi2`,
      json: payload('https://one.example/blog/guide/'),
    }, {
      tab: { id: 42, url: `${session.origin}/tool` },
      frameId: 0,
    })).resolves.toBe(false);
  });
});
