import { describe, expect, it, vi } from 'vitest';
import type { BacklinkQueueRow } from '../../src/core/models';
import {
  SettingsStore,
  type StorageAreaLike,
} from '../../src/platform/settings';
import { UiController } from '../../src/platform/ui-controller';
import { profileDigest } from '../../src/projects/profile';
import type { AuditRecordV2 } from '../../src/workflow/audits';

class MemoryStorageArea implements StorageAreaLike {
  readonly values: Record<string, unknown> = {};

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }
}

const project = {
  id: 'project-1',
  title: 'Arcade Games',
  url: 'https://games.example/',
  description: 'Browser puzzle games',
  anchorText: 'browser puzzle games',
  email: 'alex@example.com',
};

const pendingRow: BacklinkQueueRow = {
  id: 'queue-1',
  projectId: project.id,
  url: 'https://blog.example/post/',
  sourceDomain: 'blog.example',
  sourceType: 'ahrefs',
  referrerUrl: 'https://app.ahrefs.com/backlinks',
  pageType: 'unknown',
  status: 'pending',
  skipReason: '',
  claimedBy: '',
  leaseUntil: '',
  libraryRecordId: '',
  collectionTaskId: '',
  linkPlacement: '',
  createdAt: '2026-07-30T00:00:00.000Z',
  updatedAt: '2026-07-30T00:00:00.000Z',
};

function emptyLocalDatabase() {
  return {
    verify: vi.fn().mockResolvedValue(undefined),
    summary: vi.fn().mockResolvedValue({
      queue: 0,
      published: 0,
      domains: 0,
      collectionTasks: 0,
      library: 0,
    }),
  };
}

function controller(options: Partial<ConstructorParameters<typeof UiController>[0]> = {}) {
  return new UiController({
    auth: {} as never,
    api: {} as never,
    settings: new SettingsStore(new MemoryStorageArea()),
    audits: {
      list: vi.fn().mockResolvedValue([]),
      get: vi.fn(),
    } as never,
    candidate: {} as never,
    workflow: {
      queueRows: vi.fn().mockResolvedValue([]),
    } as never,
    diagnostics: { list: vi.fn().mockResolvedValue([]) } as never,
    localDatabase: emptyLocalDatabase(),
    ...options,
  });
}

async function auditFor(settings: SettingsStore): Promise<AuditRecordV2> {
  const record = await settings.getProjectRecord(project.id);
  if (!record) throw new Error('missing test project');
  return {
    schemaVersion: 2,
    id: 'audit-1',
    projectId: project.id,
    storeRef: { mode: 'local' },
    profileRevision: record.profile.profileRevision,
    profileDigest: await profileDigest(record.profile),
    requestedUrl: 'https://blog.example/post/',
    finalUrl: 'https://blog.example/post/?view=full',
    origin: 'https://blog.example',
    tabId: 42,
    pageInstanceToken: 'document-token',
    articleTitle: 'Planning Better Puzzle Moves',
    language: 'en',
    languageConfidence: 1,
    excerpt: 'Looking two moves ahead preserves useful options.',
    articleFingerprint: 'article-fingerprint',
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
    formFingerprint: 'form-fingerprint',
    linkPlacement: 'website_field',
    commentBody: 'The distinction between immediate value and future options is especially useful.',
    qualityCodes: ['page_language', 'link_free', 'page_specific'],
    createdAt: '2026-08-02T00:00:00.000Z',
    updatedAt: '2026-08-02T00:00:00.000Z',
  };
}

describe('UiController bounded V2 boundary', () => {
  it('validates and dispatches publishing workbench actions', async () => {
    const workbench = {
      snapshot: vi.fn().mockResolvedValue({ active: null }),
      nextQueueTarget: vi.fn().mockResolvedValue({
        url: 'https://publisher.example/post/',
      }),
      prepareNextQueue: vi.fn().mockResolvedValue({ active: null }),
      clearCurrentTabs: vi.fn().mockResolvedValue({ active: null }),
      extractCurrentTab: vi.fn().mockResolvedValue({ active: null }),
      saveDraft: vi.fn().mockResolvedValue({ active: null }),
      generate: vi.fn().mockResolvedValue({ active: null }),
      fill: vi.fn().mockResolvedValue({ active: null }),
      skip: vi.fn().mockResolvedValue({ active: null }),
      activate: vi.fn().mockResolvedValue({ active: null }),
    };
    const instance = controller({ publishingWorkbench: workbench as never });

    await instance.dispatch('getPublishingWorkbench');
    await instance.dispatch('getNextPublishingQueueTarget');
    await instance.dispatch('prepareNextPublishingQueue');
    await instance.dispatch('clearCurrentPublishingTabs');
    await instance.dispatch('extractCurrentPublishingTab', { tabId: 42 });
    await instance.dispatch('savePublishingDraft', {
      sessionId: 'session-1',
      articleText: 'Edited text.',
      projectId: 'project-1',
      embedBodyLink: false,
    });
    await instance.dispatch('generatePublishingComment', {
      sessionId: 'session-1',
    });
    await instance.dispatch('fillPublishingSession', {
      sessionId: 'session-1',
      reviewedComment: 'Reviewed comment.',
    });
    await instance.dispatch('skipPublishingSession', {
      sessionId: 'session-1',
    });
    await instance.dispatch('activatePublishingSession', {
      sessionId: 'session-1',
    });

    expect(workbench.clearCurrentTabs).toHaveBeenCalledOnce();
    expect(workbench.extractCurrentTab).toHaveBeenCalledWith(42);
    expect(workbench.saveDraft).toHaveBeenCalledWith({
      sessionId: 'session-1',
      articleText: 'Edited text.',
      projectId: 'project-1',
      embedBodyLink: false,
    });
    expect(workbench.fill).toHaveBeenCalledWith({
      sessionId: 'session-1',
      reviewedComment: 'Reviewed comment.',
    });
    await expect(instance.dispatch('savePublishingDraft', {
      sessionId: 'session-1',
      articleText: 'Edited text.',
      projectId: 'project-1',
      embedBodyLink: 'yes',
    })).rejects.toThrow('Invalid publishing draft');
  });

  it('routes collection, queue and bounded page actions without getSnapshot', async () => {
    const createCollection = vi.fn().mockResolvedValue('task-1');
    const queueLibraryRecords = vi.fn().mockResolvedValue(1);
    const publishingPage = vi.fn().mockResolvedValue({
      rows: [pendingRow], total: 1, page: 0, pageSize: 100,
    });
    const instance = controller({
      collection: {
        createCollection,
        libraryPage: vi.fn().mockResolvedValue({
          rows: [], total: 0, page: 0, pageSize: 100,
          targetDomains: [], filterReasons: [],
        }),
      } as never,
      publishing: {
        queueLibraryRecords,
        page: publishingPage,
      } as never,
    });

    await expect(instance.dispatch('createCollection', {
      projectId: project.id,
      targetDomainsText: 'one.example',
      maxRows: 100,
      maxPages: 5,
    })).resolves.toBe('task-1');
    await expect(instance.dispatch('queueLibraryRecords', { ids: ['library-1'] }))
      .resolves.toBe(1);
    await expect(instance.dispatch('getPublishingPage', { page: 0, pageSize: 100 }))
      .resolves.toMatchObject({ total: 1 });
    await expect(instance.dispatch('getSnapshot')).rejects.toThrow(
      'Unknown UI action: getSnapshot',
    );
  });

  it('saves exactly the five-field profile and makes it active', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    const instance = controller({ settings });

    await instance.dispatch('saveProject', project);

    await expect(settings.getProject(project.id)).resolves.toMatchObject({
      ...project,
      schemaVersion: 2,
      profileRevision: 1,
      needsAnchor: false,
    });
    expect((await settings.getAppSettings()).activeProjectId).toBe(project.id);
  });

  it('deletes a project and moves the active selection to the next project', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    const second = {
      ...project,
      id: 'project-2',
      title: 'Second project',
      url: 'https://second.example/',
      anchorText: 'second project guide',
      email: 'second@example.com',
    };
    await settings.saveProject(project);
    await settings.saveProject(second);
    await settings.saveAppSettings({ activeProjectId: project.id });
    const instance = controller({ settings });

    await expect(instance.dispatch('deleteProject', { id: project.id })).resolves
      .toBeUndefined();
    await expect(settings.getProject(project.id)).resolves.toBeUndefined();
    expect((await settings.getAppSettings()).activeProjectId).toBe(second.id);

    await instance.dispatch('deleteProject', { id: second.id });
    expect((await settings.getAppSettings()).activeProjectId).toBe('');
  });

  it('returns overview profile DTOs and redacts the API key', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({
      activeProjectId: project.id,
      aiApiKey: 'stored-secret',
    });
    const instance = controller({ settings });

    const overview = await instance.overview();

    expect(overview.projects).toEqual([expect.objectContaining({
      ...project,
      profileRevision: 1,
      needsAnchor: false,
      valid: true,
      error: '',
    })]);
    expect(overview.settings).toMatchObject({
      aiApiKey: '',
      hasAiApiKey: true,
    });
    expect(overview).not.toHaveProperty('library');
    expect(overview.publishing).not.toHaveProperty('rows');
    expect(overview).not.toHaveProperty('audits');
  });

  it('maps V2 audit context and marks changed project revisions for regeneration', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({ activeProjectId: project.id });
    const audit = await auditFor(settings);
    const audits = {
      list: vi.fn().mockResolvedValue([audit]),
      get: vi.fn().mockResolvedValue(audit),
    };
    const instance = controller({ settings, audits: audits as never });

    await expect(instance.dispatch('getAuditPage', { page: 0, pageSize: 100 }))
      .resolves.toMatchObject({
        total: 1,
        rows: [expect.objectContaining({
          id: audit.id,
          finalUrl: audit.finalUrl,
          articleTitle: audit.articleTitle,
          commentBody: audit.commentBody,
          requiresRegeneration: false,
          profile: expect.objectContaining(project),
        })],
      });

    await settings.saveProject({ ...project, email: 'new@example.com' });
    await expect(instance.dispatch('getAuditItem', { id: audit.id }))
      .resolves.toMatchObject({
        requiresRegeneration: true,
        recoveryMessage: '项目资料已变化，请重新生成后再填入',
      });
  });

  it('passes the user-edited link-free body to secure workflow fill', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    const audit = await auditFor(settings);
    const fill = vi.fn().mockResolvedValue(undefined);
    const instance = controller({
      settings,
      audits: { get: vi.fn().mockResolvedValue(audit), list: vi.fn() } as never,
      workflow: { fill } as never,
    });
    const edited = 'The treatment of future options makes the article more actionable.';

    await instance.dispatch('fillAudit', { id: audit.id, commentBody: edited });

    expect(fill).toHaveBeenCalledWith(audit, edited);
  });

  it('starts local review generation only after project and AI checks', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({
      storageMode: 'local',
      activeProjectId: project.id,
      aiApiKey: 'controlled-test-key',
    });
    const wake = vi.fn().mockResolvedValue(undefined);
    const localDatabase = emptyLocalDatabase();
    const instance = controller({
      settings,
      localDatabase,
      workflow: { wake, queueRows: vi.fn().mockResolvedValue([]) } as never,
    });

    await instance.dispatch('startPublishing');

    expect(localDatabase.verify).toHaveBeenCalledOnce();
    expect((await settings.getAppSettings()).publishingRunning).toBe(true);
    expect(wake).toHaveBeenCalledOnce();
  });

  it('does not start with an incomplete migrated project', async () => {
    const area = new MemoryStorageArea();
    area.values.projects = [{
      id: project.id,
      name: project.title,
      siteUrl: project.url,
      siteDescription: project.description,
      authorEmail: project.email,
      publishMode: 'automatic',
    }];
    const settings = new SettingsStore(area);
    await settings.saveAppSettings({
      activeProjectId: project.id,
      aiApiKey: 'controlled-test-key',
    });

    await expect(controller({ settings }).dispatch('startPublishing'))
      .rejects.toThrow('project_incomplete');
  });

  it('persists AI settings only in AppSettings and leaves project revision unchanged', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    const saved = await settings.saveProject(project);
    const instance = controller({ settings });
    const before = await instance.overview();

    await instance.dispatch('saveSettings', {
      ...before.settings,
      aiProvider: 'evolink-deepseek-v4',
      aiModel: 'deepseek-v4-flash',
      aiBaseUrl: 'https://direct.evolink.ai/v1',
      aiApiKey: 'new-secret',
    });

    await expect(settings.getProject(project.id)).resolves.toMatchObject({
      profileRevision: saved.profileRevision,
      ...project,
    });
    await expect(settings.getAppSettings()).resolves.toMatchObject({
      aiProvider: 'evolink-deepseek-v4',
      aiModel: 'deepseek-v4-flash',
      aiBaseUrl: 'https://direct.evolink.ai/v1',
      aiApiKey: 'new-secret',
    });
  });

  it('does not mark Google connected when schema setup fails', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveAppSettings({ spreadsheetId: 'sheet-1' });
    const getToken = vi.fn().mockResolvedValue('token-1');
    const instance = controller({
      settings,
      auth: { getToken } as never,
      api: {
        getSpreadsheet: vi.fn().mockRejectedValue(new Error('Spreadsheet 无法访问')),
      } as never,
    });

    await expect(instance.dispatch('connectGoogle'))
      .rejects.toThrow('Spreadsheet 无法访问');
    expect(getToken).toHaveBeenCalledWith(true);
    expect((await settings.getAppSettings()).googleConnected).toBe(false);
  });
});
