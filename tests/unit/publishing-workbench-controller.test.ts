import { describe, expect, it, vi } from 'vitest';
import type { AnalyzedCandidate } from '../../src/candidate/contracts';
import type { BacklinkQueueRow } from '../../src/core/models';
import { PublishingWorkbenchController } from '../../src/platform/publishing-workbench-controller';
import type { PublishingWorkspaceState } from '../../src/publishing/workbench';
import type { ProjectRecord } from '../../src/projects/profile';
import type { QueueStore, ResolvedWorkflowStores } from '../../src/storage/contracts';

const now = new Date('2026-08-02T12:00:00.000Z');

const project: ProjectRecord & { valid: true } = {
  valid: true,
  error: '',
  raw: {},
  profile: {
    id: 'project-1',
    schemaVersion: 2,
    profileRevision: 3,
    title: 'Example Author',
    url: 'https://example.com/',
    description: 'A useful site about broadcast strategy.',
    anchorText: 'broadcast strategy',
    email: 'author@example.com',
    needsAnchor: false,
    legacyAllowBodyLinkFallback: true,
    legacySpamDomainTokens: [],
  },
};

const appSettings = {
  storageMode: 'local' as const,
  spreadsheetId: '',
  activeProjectId: project.profile.id,
  collectionRunning: false,
  publishingRunning: false,
  aiProvider: 'openai-compatible' as const,
  aiModel: 'test-model',
  aiBaseUrl: 'https://ai.example/v1',
  aiApiKey: 'test-key',
  maxRows: 1_000,
  maxPages: 20,
  googleConnected: false,
};

const row: BacklinkQueueRow = {
  id: 'queue-1',
  projectId: project.profile.id,
  url: 'https://publisher.example/article?edition=1',
  sourceDomain: 'publisher.example',
  sourceType: 'semrush',
  referrerUrl: '',
  pageType: 'blog_comment',
  status: 'pending',
  skipReason: '',
  claimedBy: '',
  leaseUntil: '',
  libraryRecordId: 'library-1',
  collectionTaskId: 'collection-1',
  linkPlacement: '',
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
};

const analysis: AnalyzedCandidate = {
  publishable: true,
  skipReason: '',
  title: 'Subscriber growth',
  text: 'Original extracted article body about subscriber growth.',
  language: 'en',
  languageConfidence: 0.99,
  existingComments: [],
  discoveredDomains: [],
  latestCommentAt: '',
  warnings: ['captcha', 'no_comments'],
  formCount: 1,
  linkPlacement: 'website_field',
  form: {
    adapter: 'wordpress',
    confidence: 1,
    actionUrl: 'https://publisher.example/wp-comments-post.php',
    method: 'post',
    selectors: {
      author: '#author',
      email: '#email',
      website: '#url',
      comment: '#comment',
    },
  },
  pageIdentity: {
    finalUrl: row.url,
    origin: 'https://publisher.example',
    pageInstanceToken: 'page-instance',
    articleFingerprint: 'article-fingerprint',
    formFingerprint: 'form-fingerprint',
  },
  tabId: 42,
  requestedUrl: row.url,
};

function queueStore(): QueueStore {
  let current = { ...row };
  return {
    upsert: vi.fn(async () => undefined),
    list: vi.fn(async () => [{ ...current }]),
    claimNext: vi.fn(async (instanceId, claimedAt, projectId) => {
      if (current.status !== 'pending' || current.projectId !== projectId) {
        return null;
      }
      current = {
        ...current,
        status: 'claimed',
        claimedBy: instanceId,
        leaseUntil: new Date(claimedAt.getTime() + 60_000).toISOString(),
      };
      return { ...current };
    }),
    transition: vi.fn(async (id, from, to, patch, transitionedAt = now) => {
      expect(id).toBe(current.id);
      expect(current.status).toBe(from);
      current = {
        ...current,
        ...patch,
        status: to,
        updatedAt: transitionedAt.toISOString(),
      };
      delete (current as Record<string, unknown>).expectedClaimedBy;
      return { ...current };
    }),
  };
}

describe('PublishingWorkbenchController', () => {
  it('takes one warned queue page through bilingual review and atomic fill without submission', async () => {
    const queue = queueStore();
    const resolved: ResolvedWorkflowStores = {
      key: 'local',
      ref: { mode: 'local' },
      stores: {
        queue,
        logs: { append: vi.fn() },
        domains: {
          upsert: vi.fn(),
          claimNext: vi.fn(),
          complete: vi.fn(),
        },
        collectionTasks: {
          save: vi.fn(),
          list: vi.fn(),
          get: vi.fn(),
          remove: vi.fn(),
        },
        library: {
          upsert: vi.fn(),
          list: vi.fn(),
          get: vi.fn(),
        },
      },
    };
    const workspace: { value?: PublishingWorkspaceState } = {};
    const generateBilingual = vi.fn(async () => ({
      comment: 'The subscriber mix makes the operating trend especially useful.',
      translationZh: '订阅用户结构让这一经营趋势尤其值得关注。',
      language: 'en',
    }));
    const focusAndFill = vi.fn(async () => ({
      baseline: {
        url: row.url,
        successKind: 'none' as const,
        successFingerprint: '',
        errorFingerprint: '',
        commentCount: 0,
      },
      liveAnalysis: analysis,
    }));
    const controller = new PublishingWorkbenchController({
      instanceId: 'installation-1',
      settings: {
        getAppSettings: vi.fn(async () => appSettings),
        getProjectRecord: vi.fn(async (id: string) => (
          id === project.profile.id ? project : undefined
        )),
      },
      stores: {
        forSettings: vi.fn(async () => resolved),
        forRef: vi.fn(async () => resolved),
      },
      sessions: {
        get: vi.fn(async () => workspace.value ?? {
          schemaVersion: 1 as const,
          activeSessionId: '',
          sessions: [],
        }),
        save: vi.fn(async (value) => {
          workspace.value = structuredClone(value);
        }),
      },
      candidate: {
        analyze: vi.fn(async (_url, policy) => {
          expect(policy).toMatchObject({
            blockCaptcha: false,
            requireRecentComment: false,
          });
          return analysis;
        }),
        analyzeExisting: vi.fn(),
        focusAndFill,
      },
      comments: { generateBilingual },
      clock: () => now,
      createId: () => 'session-1',
    });

    const extracted = await controller.prepareNextQueue();
    expect(extracted.active).toMatchObject({
      id: 'session-1',
      queueId: row.id,
      editedArticleText: analysis.text,
      analysis: { warnings: ['captcha', 'no_comments'] },
      status: 'extracted',
    });

    await controller.saveDraft({
      sessionId: 'session-1',
      articleText: 'Human-edited article body.',
      projectId: project.profile.id,
      embedBodyLink: false,
    });
    const generated = await controller.generate('session-1');
    expect(generateBilingual).toHaveBeenCalledWith(
      expect.objectContaining({ id: row.id }),
      analysis,
      project.profile,
      expect.objectContaining({ apiKey: 'test-key' }),
      'Human-edited article body.',
    );
    expect(generated.active?.generated?.translationZh).toContain('订阅');
    expect((await queue.list())[0]?.status).toBe('filled');

    await controller.fill({
      sessionId: 'session-1',
      reviewedComment: 'A reviewed original-language comment about subscriber mix.',
    });
    expect(focusAndFill).toHaveBeenCalledWith(expect.objectContaining({
      tabId: 42,
      identity: analysis.pageIdentity,
      values: {
        author: project.profile.title,
        email: project.profile.email,
        website: project.profile.url,
        comment: 'A reviewed original-language comment about subscriber mix.',
      },
      submittedComment: 'A reviewed original-language comment about subscriber mix.',
    }));
    expect(JSON.stringify(focusAndFill.mock.calls)).not.toContain('订阅用户结构');
  });

  it('runs current-tab mode without reading or writing any workflow store', async () => {
    const currentAnalysis: AnalyzedCandidate = {
      ...analysis,
      linkPlacement: 'body_link_fallback',
      form: {
        ...analysis.form!,
        selectors: {
          ...analysis.form!.selectors,
          website: null,
        },
      },
      tabId: 77,
      requestedUrl: 'https://current.example/article/',
      pageIdentity: {
        ...analysis.pageIdentity,
        finalUrl: 'https://current.example/article/',
        origin: 'https://current.example',
      },
    };
    let state: PublishingWorkspaceState = {
      schemaVersion: 1,
      activeSessionId: '',
      sessions: [],
    };
    const forSettings = vi.fn();
    const forRef = vi.fn();
    const analyzeExisting = vi.fn(async () => currentAnalysis);
    const generateBilingual = vi.fn(async () => ({
      comment: 'The discussion of subscriber retention adds useful context.',
      translationZh: '关于订阅用户留存的讨论补充了有用背景。',
      language: 'en',
    }));
    const focusAndFill = vi.fn(async () => ({
      baseline: {
        url: currentAnalysis.requestedUrl,
        successKind: 'none' as const,
        successFingerprint: '',
        errorFingerprint: '',
        commentCount: 0,
      },
      liveAnalysis: currentAnalysis,
    }));
    const controller = new PublishingWorkbenchController({
      instanceId: 'installation-1',
      settings: {
        getAppSettings: vi.fn(async () => appSettings),
        getProjectRecord: vi.fn(async () => project),
      },
      stores: { forSettings, forRef },
      sessions: {
        get: vi.fn(async () => structuredClone(state)),
        save: vi.fn(async (next) => {
          state = structuredClone(next);
        }),
      },
      candidate: {
        analyze: vi.fn(),
        analyzeExisting,
        focusAndFill,
      },
      comments: {
        generateBilingual,
      },
      clock: () => now,
      createId: () => 'current-session',
    });

    const extracted = await controller.extractCurrentTab(77);
    expect(extracted.active).toMatchObject({
      sourceMode: 'current_tab',
      queueId: '',
      storeRef: null,
    });
    const [generated, duplicate] = await Promise.all([
      controller.generate('current-session'),
      controller.generate('current-session'),
    ]);
    expect(generateBilingual).toHaveBeenCalledOnce();
    expect(duplicate).toEqual(generated);
    await controller.fill({
      sessionId: 'current-session',
      reviewedComment:
        'The discussion of subscriber retention adds useful context for this report.',
    });

    expect(analyzeExisting).toHaveBeenCalledWith(77, expect.objectContaining({
      blockCaptcha: false,
    }));
    expect(focusAndFill).toHaveBeenCalledWith(expect.objectContaining({
      values: expect.objectContaining({
        website: '',
        comment:
          'The discussion of subscriber retention adds useful context for this report.',
      }),
      expectedLinkUrl: '',
    }));
    expect(forSettings).not.toHaveBeenCalled();
    expect(forRef).not.toHaveBeenCalled();
  });
});
