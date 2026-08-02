import { describe, expect, it, vi } from 'vitest';
import type {
  BacklinkQueueRow,
  ProjectConfig,
} from '../../src/core/models';
import {
  SettingsStore,
  type StorageAreaLike,
} from '../../src/platform/settings';
import { UiController } from '../../src/platform/ui-controller';

class MemoryStorageArea implements StorageAreaLike {
  readonly values: Record<string, unknown> = {};

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }
}

const project: ProjectConfig = {
  id: 'project-1',
  name: 'Arcade Games',
  siteUrl: 'https://games.example/',
  siteDescription: 'Browser puzzle games',
  keywords: ['puzzle'],
  language: 'en',
  authorName: 'Alex',
  authorEmail: 'alex@example.com',
  commentStyle: 'Helpful',
  aiProvider: 'gemini',
  model: 'gemini-test',
  apiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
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

describe('UI settings boundary', () => {
  it('routes collection and publishing actions to narrow controllers', async () => {
    const createCollection = vi.fn().mockResolvedValue('task-1');
    const queueLibraryRecords = vi.fn().mockResolvedValue(1);
    const controller = new UiController({
      auth: {} as never,
      api: {} as never,
      settings: new SettingsStore(new MemoryStorageArea()),
      audits: {} as never,
      candidate: {} as never,
      workflow: {} as never,
      diagnostics: {} as never,
      localDatabase: emptyLocalDatabase(),
      collection: { createCollection } as never,
      publishing: { queueLibraryRecords } as never,
    });

    await expect(controller.dispatch('createCollection', {
      projectId: 'project-1',
      targetDomainsText: 'one.example',
      maxRows: 100,
      maxPages: 5,
    })).resolves.toBe('task-1');
    await expect(controller.dispatch('queueLibraryRecords', {
      ids: ['library-1'],
    })).resolves.toBe(1);

    expect(createCollection).toHaveBeenCalledOnce();
    expect(queueLibraryRecords).toHaveBeenCalledWith(['library-1']);
  });

  it('dispatches deletion with the full collection task ID', async () => {
    const deleteCollection = vi.fn().mockResolvedValue(undefined);
    const controller = new UiController({
      auth: {} as never,
      api: {} as never,
      settings: new SettingsStore(new MemoryStorageArea()),
      audits: {} as never,
      candidate: {} as never,
      workflow: {} as never,
      diagnostics: {} as never,
      localDatabase: emptyLocalDatabase(),
      collection: { deleteCollection } as never,
    });

    await controller.dispatch('deleteCollection', {
      taskId: 'full-task-id-123456',
    });

    expect(deleteCollection).toHaveBeenCalledWith('full-task-id-123456');
  });

  it('validates and routes bounded library page reads', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({ activeProjectId: project.id });
    const libraryPage = vi.fn().mockResolvedValue({
      rows: [],
      total: 0,
      page: 0,
      pageSize: 100,
      targetDomains: [],
      filterReasons: [],
    });
    const controller = new UiController({
      auth: {} as never,
      api: {} as never,
      settings,
      audits: {} as never,
      candidate: {} as never,
      workflow: {} as never,
      diagnostics: {} as never,
      localDatabase: emptyLocalDatabase(),
      collection: { libraryPage } as never,
    });
    const query = {
      page: 0,
      pageSize: 100,
      taskId: 'task-1',
      state: 'eligible',
      targetDomain: '',
      filterReason: '',
    };

    await expect(controller.dispatch('getLibraryPage', query))
      .resolves.toMatchObject({ total: 0 });
    expect(libraryPage).toHaveBeenCalledWith(project.id, query);
    await expect(controller.dispatch('getLibraryPage', {
      ...query,
      pageSize: 101,
    })).rejects.toThrow('每页数量必须在 1 到 100 之间');
  });

  it('returns bounded publishing and audit details on demand', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({ activeProjectId: project.id });
    const publishingPage = {
      rows: [pendingRow],
      total: 1,
      page: 0,
      pageSize: 100,
    };
    const page = vi.fn().mockResolvedValue(publishingPage);
    const audit = {
      id: 'audit-1',
      projectId: project.id,
      url: 'https://blog.example/post/',
      domain: 'blog.example',
      language: 'en',
      adapter: 'wordpress',
      title: 'Post',
      comment: 'Useful comment',
      checks: ['relevant'],
      filledAt: '',
      createdAt: '2026-08-01T00:00:00.000Z',
    };
    const audits = {
      list: vi.fn().mockResolvedValue([
        audit,
        { ...audit, id: 'other-audit', projectId: 'other-project' },
      ]),
      get: vi.fn().mockResolvedValue(audit),
    };
    const controller = new UiController({
      auth: {} as never,
      api: {} as never,
      settings,
      audits: audits as never,
      candidate: {} as never,
      workflow: {} as never,
      diagnostics: {} as never,
      localDatabase: emptyLocalDatabase(),
      publishing: { page } as never,
    });
    const query = { page: 0, pageSize: 100 };

    await expect(controller.dispatch('getPublishingPage', query))
      .resolves.toEqual(publishingPage);
    expect(page).toHaveBeenCalledWith(query);
    await expect(controller.dispatch('getAuditPage', query))
      .resolves.toMatchObject({
        total: 1,
        rows: [{ id: 'audit-1', comment: 'Useful comment' }],
      });
    await expect(controller.dispatch('getAuditItem', { id: audit.id }))
      .resolves.toMatchObject({
        id: audit.id,
        url: audit.url,
      });
  });

  it('returns overview state without library, queue, or audit detail rows', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({
      storageMode: 'local',
      activeProjectId: project.id,
    });
    const librarySnapshot = vi.fn();
    const controller = new UiController({
      auth: {} as never,
      api: {} as never,
      settings,
      audits: {
        list: vi.fn().mockResolvedValue([{
          id: 'audit-1',
          projectId: project.id,
        }]),
      } as never,
      candidate: {} as never,
      workflow: {} as never,
      diagnostics: {} as never,
      localDatabase: emptyLocalDatabase(),
      collection: {
        snapshot: vi.fn().mockResolvedValue({
          running: false,
          tasks: [],
          selectedTab: null,
          locatorHealth: null,
        }),
        librarySnapshot,
      } as never,
      publishing: {
        overview: vi.fn().mockResolvedValue({
          running: false,
          currentTask: null,
          metrics: {
            pending: 1,
            skipped: 0,
            published: 0,
            pendingModeration: 0,
            unknown: 0,
            linkRemoved: 0,
            failed: 0,
          },
        }),
      } as never,
    });

    const result = await controller.dispatch('getOverview') as Record<
      string,
      unknown
    >;

    expect(result).not.toHaveProperty('library');
    expect(result).not.toHaveProperty('audits');
    expect(result).not.toHaveProperty('publishing.rows');
    expect(result).toHaveProperty('publishing.auditCount', 1);
    expect(result).toHaveProperty('publishing.metrics.pending', 1);
    expect(librarySnapshot).not.toHaveBeenCalled();
  });

  it('reads local metrics without Google configuration', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({
      storageMode: 'local',
      activeProjectId: project.id,
      googleConnected: false,
      spreadsheetId: '',
    });
    const workflow = {
      queueRows: vi.fn().mockResolvedValue([pendingRow]),
    };
    const localDatabase = {
      verify: vi.fn().mockResolvedValue(undefined),
      summary: vi.fn().mockResolvedValue({
        queue: 1,
        published: 2,
        domains: 3,
        collectionTasks: 4,
        library: 5,
      }),
    };
    const api = {
      getSpreadsheet: vi.fn(),
      readValues: vi.fn(),
    };
    const controller = new UiController({
      auth: { getToken: vi.fn() } as never,
      api: api as never,
      settings,
      audits: { list: vi.fn().mockResolvedValue([]) } as never,
      candidate: {} as never,
      workflow: workflow as never,
      diagnostics: {} as never,
      localDatabase,
    });

    const result = await controller.snapshot();

    expect(result.settings.storageMode).toBe('local');
    expect(result.metrics.pending).toBe(1);
    expect(result.localData).toEqual({
      queue: 1,
      published: 2,
      domains: 3,
      collectionTasks: 4,
      library: 5,
    });
    expect(api.getSpreadsheet).not.toHaveBeenCalled();
    expect(api.readValues).not.toHaveBeenCalled();
  });

  it('starts local mode after verifying IndexedDB without Google', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({
      storageMode: 'local',
      activeProjectId: project.id,
      aiApiKey: 'secret',
      googleConnected: false,
      spreadsheetId: '',
    });
    const wake = vi.fn().mockResolvedValue(undefined);
    const localDatabase = emptyLocalDatabase();
    const auth = { getToken: vi.fn() };
    const api = { getSpreadsheet: vi.fn() };
    const controller = new UiController({
      auth: auth as never,
      api: api as never,
      settings,
      audits: {} as never,
      candidate: {} as never,
      workflow: { wake } as never,
      diagnostics: {} as never,
      localDatabase,
    });

    await controller.dispatch('startPublishing');

    expect(localDatabase.verify).toHaveBeenCalledOnce();
    expect((await settings.getAppSettings()).publishingRunning).toBe(true);
    expect(wake).toHaveBeenCalledOnce();
    expect(auth.getToken).not.toHaveBeenCalled();
    expect(api.getSpreadsheet).not.toHaveBeenCalled();
  });

  it('does not start when local storage verification fails', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({
      storageMode: 'local',
      activeProjectId: project.id,
      aiApiKey: 'secret',
    });
    const localDatabase = {
      ...emptyLocalDatabase(),
      verify: vi.fn().mockRejectedValue(
        new Error('本地数据存储不可用'),
      ),
    };
    const wake = vi.fn();
    const controller = new UiController({
      auth: { getToken: vi.fn() } as never,
      api: { getSpreadsheet: vi.fn() } as never,
      settings,
      audits: {} as never,
      candidate: {} as never,
      workflow: { wake } as never,
      diagnostics: {} as never,
      localDatabase,
    });

    await expect(controller.dispatch('startPublishing'))
      .rejects.toThrow('本地数据存储不可用');
    expect((await settings.getAppSettings()).publishingRunning).toBe(false);
    expect(wake).not.toHaveBeenCalled();
  });

  it('saves local mode without validating a Google spreadsheet', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    const api = {
      getSpreadsheet: vi.fn(),
      writeValues: vi.fn(),
    };
    const controller = new UiController({
      auth: {} as never,
      api: api as never,
      settings,
      audits: { list: vi.fn().mockResolvedValue([]) } as never,
      candidate: {} as never,
      workflow: { queueRows: vi.fn().mockResolvedValue([]) } as never,
      diagnostics: {} as never,
      localDatabase: emptyLocalDatabase(),
    });
    const current = await controller.snapshot();

    await controller.dispatch('saveSettings', {
      ...current.settings,
      storageMode: 'local',
    });

    expect(api.getSpreadsheet).not.toHaveBeenCalled();
    expect(api.writeValues).not.toHaveBeenCalled();
  });

  it('skips a filled task through the selected workflow store', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    const skipFilled = vi.fn().mockResolvedValue(undefined);
    const remove = vi.fn().mockResolvedValue(undefined);
    const controller = new UiController({
      auth: {} as never,
      api: {} as never,
      settings,
      audits: { remove } as never,
      candidate: {} as never,
      workflow: {
        queueRows: vi.fn().mockResolvedValue([{
          ...pendingRow,
          status: 'filled',
        }]),
        skipFilled,
      } as never,
      diagnostics: {} as never,
      localDatabase: emptyLocalDatabase(),
    });

    await controller.dispatch('skipAudit', { id: pendingRow.id });

    expect(skipFilled).toHaveBeenCalledWith(pendingRow.id);
    expect(remove).toHaveBeenCalledWith(pendingRow.id);
  });

  it('keeps local UI state available when the Google queue cannot be read', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({
      activeProjectId: project.id,
      spreadsheetId: 'sheet-1',
      googleConnected: true,
    });
    const controller = new UiController({
      auth: {} as never,
      api: {} as never,
      settings,
      audits: { list: vi.fn().mockResolvedValue([]) } as never,
      candidate: {} as never,
      workflow: {
        queueRows: vi.fn().mockRejectedValue(
          new Error('当前浏览器需要 Web 授权，请点击“连接 Google”重新授权'),
        ),
      } as never,
      diagnostics: {} as never,
      localDatabase: emptyLocalDatabase(),
    });

    const result = await controller.snapshot();

    expect(result.projects).toEqual([project]);
    expect(result.metrics).toEqual({
      pending: 0,
      skipped: 0,
      published: 0,
      pendingModeration: 0,
      unknown: 0,
      linkRemoved: 0,
      failed: 0,
    });
    expect(result.connectionError).toBe(
      '当前浏览器需要 Web 授权，请点击“连接 Google”重新授权',
    );
  });

  it('persists AI settings when there is no active project', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    const controller = new UiController({
      auth: {} as never,
      api: {} as never,
      settings,
      audits: { list: vi.fn().mockResolvedValue([]) } as never,
      candidate: {} as never,
      workflow: { queueRows: vi.fn().mockResolvedValue([]) } as never,
      diagnostics: {} as never,
      localDatabase: emptyLocalDatabase(),
    });
    const before = await controller.snapshot();

    await controller.dispatch('saveSettings', {
      ...before.settings,
      aiProvider: 'evolink-deepseek-v4',
      aiModel: 'deepseek-v4-flash',
      aiBaseUrl: 'https://direct.evolink.ai/v1',
    });

    expect((await controller.snapshot()).settings).toMatchObject({
      aiProvider: 'evolink-deepseek-v4',
      aiModel: 'deepseek-v4-flash',
      aiBaseUrl: 'https://direct.evolink.ai/v1',
    });
  });

  it('redacts the stored key and persists the selected AI model', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({
      activeProjectId: project.id,
      aiApiKey: 'stored-test-secret',
    });
    const controller = new UiController({
      auth: {} as never,
      api: {} as never,
      settings,
      audits: { list: vi.fn().mockResolvedValue([]) } as never,
      candidate: {} as never,
      workflow: { queueRows: vi.fn().mockResolvedValue([]) } as never,
      diagnostics: {} as never,
      localDatabase: emptyLocalDatabase(),
    });

    const before = await controller.snapshot();
    expect(before.settings).toMatchObject({
      aiApiKey: '',
      hasAiApiKey: true,
      aiModel: 'gemini-test',
    });

    await controller.dispatch('saveSettings', {
      ...before.settings,
      aiProvider: 'evolink-deepseek-v4',
      aiModel: 'deepseek-v4-flash',
      aiBaseUrl: 'https://direct.evolink.ai/v1',
    });

    expect(await settings.getProject(project.id)).toMatchObject({
      aiProvider: 'evolink-deepseek-v4',
      model: 'deepseek-v4-flash',
      apiBaseUrl: 'https://direct.evolink.ai/v1',
    });
    expect((await settings.getAppSettings()).aiApiKey)
      .toBe('stored-test-secret');
  });

  it('does not mark Google connected when Spreadsheet setup fails', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveAppSettings({ spreadsheetId: 'sheet-1' });
    const getToken = vi.fn().mockResolvedValue('token-1');
    const controller = new UiController({
      auth: { getToken } as never,
      api: {
        getSpreadsheet: vi.fn().mockRejectedValue(
          new Error('Spreadsheet 无法访问'),
        ),
      } as never,
      settings,
      audits: {} as never,
      candidate: {} as never,
      workflow: {} as never,
      diagnostics: {} as never,
      localDatabase: emptyLocalDatabase(),
    });

    await expect(controller.dispatch('connectGoogle'))
      .rejects.toThrow('Spreadsheet 无法访问');
    expect(getToken).toHaveBeenCalledWith(true);
    expect((await settings.getAppSettings()).googleConnected).toBe(false);
  });
});
