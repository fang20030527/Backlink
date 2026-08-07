import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntimeUiApi } from '../../src/ui/api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('runtime UI API', () => {
  it('requests only exact publishing Origins for current-tab extraction and fill', async () => {
    const request = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn(async (message: {
      action: string;
      payload?: { sessionId?: string };
    }) => ({
      ok: true,
      data: message.action === 'getPublishingWorkbench'
        ? {
            active: {
              id: 'session-1',
              analysis: {
                pageIdentity: {
                  finalUrl: 'https://publisher.example/post/?edition=1',
                },
              },
            },
            queuePosition: 0,
            queueTotal: 0,
          }
        : undefined,
    }));
    vi.stubGlobal('chrome', {
      tabs: {
        query: vi.fn().mockResolvedValue([{
          id: 42,
          url: 'https://current.example/article/?view=full',
        }]),
      },
      permissions: {
        contains: vi.fn().mockResolvedValue(false),
        request,
      },
      runtime: { sendMessage },
    });
    const api = createRuntimeUiApi();

    await api.extractCurrentPublishingTab();
    await api.savePublishingDraft({
      sessionId: 'session-1',
      articleText: 'Edited article.',
      projectId: 'project-1',
      embedBodyLink: false,
    });
    await api.fillPublishingSession({
      sessionId: 'session-1',
      reviewedComment: 'A relevant reviewed comment.',
    });

    expect(request.mock.calls).toEqual([
      [{ origins: ['https://current.example/*'] }],
      [{ origins: ['https://publisher.example/*'] }],
    ]);
    expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual([
      'clearCurrentPublishingTabs',
      'extractCurrentPublishingTab',
      'savePublishingDraft',
      'getPublishingWorkbench',
      'fillPublishingSession',
    ]);
    expect(request).not.toHaveBeenCalledWith({
      origins: ['http://*/*', 'https://*/*'],
    });
  });

  it('clears the persisted current-tab session before requesting page access', async () => {
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: { active: null, queuePosition: 0, queueTotal: 0 },
    });
    vi.stubGlobal('chrome', {
      tabs: {
        query: vi.fn().mockResolvedValue([{
          id: 42,
          url: 'https://current.example/article/',
        }]),
      },
      permissions: {
        contains: vi.fn().mockResolvedValue(false),
        request: vi.fn().mockResolvedValue(false),
      },
      runtime: { sendMessage },
    });

    await expect(createRuntimeUiApi().extractCurrentPublishingTab())
      .rejects.toThrow('未授予候选页面或 AI 服务的站点访问权限');

    expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual([
      'clearCurrentPublishingTabs',
    ]);
  });

  it('requests only the next queued publishing Origin before claiming it', async () => {
    const request = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn(async (message: { action: string }) => ({
      ok: true,
      data: message.action === 'getNextPublishingQueueTarget'
        ? { url: 'https://queue.example/post/?edition=1' }
        : { active: null, queuePosition: 0, queueTotal: 1 },
    }));
    vi.stubGlobal('chrome', {
      permissions: {
        contains: vi.fn().mockResolvedValue(false),
        request,
      },
      runtime: { sendMessage },
    });

    await createRuntimeUiApi().prepareNextPublishingQueue();

    expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual([
      'getNextPublishingQueueTarget',
      'prepareNextPublishingQueue',
    ]);
    expect(request).toHaveBeenCalledWith({
      origins: ['https://queue.example/*'],
    });
  });

  it('uses bounded public read actions and never requests getSnapshot', async () => {
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: { rows: [], total: 0, page: 0, pageSize: 100 },
    });
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const api = createRuntimeUiApi();
    const page = { page: 0, pageSize: 100 };

    await api.getOverview();
    await api.getLibraryPage({
      ...page,
      taskId: '',
      state: 'eligible',
      targetDomain: '',
      filterReason: '',
    });
    await api.getPublishingPage(page);
    await api.getAuditPage(page);

    expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual([
      'getOverview',
      'getLibraryPage',
      'getPublishingPage',
      'getAuditPage',
    ]);
    expect(sendMessage.mock.calls.flat()).not.toContain('getSnapshot');
  });

  it('starts interactive Google authorization from the side-panel click context', async () => {
    const events: string[] = [];
    const getAuthToken = vi.fn(async () => {
      events.push('interactive-auth');
      return { token: 'token-1' };
    });
    const sendMessage = vi.fn(async () => {
      events.push('background-connect');
      return { ok: true };
    });
    vi.stubGlobal('chrome', {
      identity: { getAuthToken },
      runtime: { sendMessage },
    });

    await createRuntimeUiApi().connectGoogle();

    expect(getAuthToken).toHaveBeenCalledWith({ interactive: true });
    expect(events).toEqual(['interactive-auth', 'background-connect']);
  });

  it('exports local Excel without runtime or Google access', async () => {
    const sendMessage = vi.fn();
    const getAuthToken = vi.fn();
    const download = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('chrome', {
      identity: { getAuthToken },
      runtime: { sendMessage },
    });
    const localDatabase = {} as never;

    await createRuntimeUiApi({
      localDatabase,
      downloadLocalExcel: download,
    }).exportLocalExcel();

    expect(download).toHaveBeenCalledWith(localDatabase);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(getAuthToken).not.toHaveBeenCalled();
  });

  it('requests only the exact selected mirror origin', async () => {
    const request = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: { tabId: 42, origin: 'https://mirror.example', title: 'Mirror' },
    });
    vi.stubGlobal('chrome', {
      tabs: { get: vi.fn().mockResolvedValue({ id: 42, url: 'https://mirror.example/tool' }) },
      permissions: { contains: vi.fn(), request },
      runtime: { sendMessage },
    });

    await createRuntimeUiApi().selectMirrorTab(42);

    expect(request).toHaveBeenCalledWith({
      origins: ['https://mirror.example/*'],
    });
  });

  it('requests candidate access only for exact pending probe origins', async () => {
    const contains = vi.fn().mockResolvedValue(false);
    const request = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn(async (message: { action: string }) => ({
      ok: true,
      data: message.action === 'getCollectionProbeItems'
        ? [
            { sourceUrl: 'https://one.example/post/' },
            { sourceUrl: 'https://two.example/article/' },
            { sourceUrl: 'https://one.example/other/' },
          ]
        : undefined,
    }));
    vi.stubGlobal('chrome', {
      permissions: { contains, request },
      runtime: { sendMessage },
    });

    await createRuntimeUiApi().resumeCollection('task-1', 42, true);

    expect(request).toHaveBeenCalledWith({
      origins: ['https://one.example/*', 'https://two.example/*'],
    });
    expect(request).not.toHaveBeenCalledWith({
      origins: ['http://*/*', 'https://*/*'],
    });
    expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual([
      'getCollectionProbeItems',
      'resumeCollection',
    ]);
  });

  it('rechecks exact candidate permission after revocation', async () => {
    let granted = false;
    const contains = vi.fn(async () => granted);
    const request = vi.fn(async () => {
      granted = true;
      return true;
    });
    const sendMessage = vi.fn(async (message: { action: string }) => ({
      ok: true,
      data: message.action === 'getCollectionProbeItems'
        ? [{ sourceUrl: 'https://blog.example/post/' }]
        : undefined,
    }));
    vi.stubGlobal('chrome', {
      permissions: { contains, request },
      runtime: { sendMessage },
    });
    const api = createRuntimeUiApi();

    await api.resumeCollection('task-1', 42, true);
    granted = false;
    await api.resumeCollection('task-1', 42, true);

    expect(request).toHaveBeenCalledTimes(2);
  });

  it('requests exact selected origins before queue handoff and reprobe', async () => {
    const request = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn(async (message: { action: string }) => ({
      ok: true,
      data: message.action === 'getLibraryItems'
        ? [{ id: 'record-1', sourceUrl: 'https://blog.example/post/' }]
        : 1,
    }));
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(false), request },
      runtime: { sendMessage },
    });
    const api = createRuntimeUiApi();

    await api.queueLibraryRecords(['record-1']);
    await api.reprobeLibraryRecords(['record-1']);

    expect(request).toHaveBeenCalledWith({ origins: ['https://blog.example/*'] });
    expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual([
      'getLibraryItems',
      'queueLibraryRecords',
      'getLibraryItems',
      'reprobeLibraryRecords',
    ]);
  });

  it('reads the bound audit before exact-origin fill permission', async () => {
    const request = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn(async (message: { action: string }) => ({
      ok: true,
      data: message.action === 'getAuditItem'
        ? { id: 'audit-1', finalUrl: 'https://notes.example/post/?view=full' }
        : undefined,
    }));
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(false), request },
      runtime: { sendMessage },
    });

    await createRuntimeUiApi().fillAudit('audit-1', 'A relevant reviewed comment.');

    expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual([
      'getAuditItem',
      'fillAudit',
    ]);
    expect(request).toHaveBeenCalledWith({ origins: ['https://notes.example/*'] });
  });

  it('requests only the requested and final audit Origins before regeneration', async () => {
    const request = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn(async (message: { action: string }) => ({
      ok: true,
      data: message.action === 'getAuditItem'
        ? {
            id: 'audit-1',
            requestedUrl: 'https://source.example/post/',
            finalUrl: 'https://notes.example/post/?view=full',
          }
        : undefined,
    }));
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(false), request },
      runtime: { sendMessage },
    });

    await createRuntimeUiApi().regenerateAudit('audit-1');

    expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual([
      'getAuditItem',
      'regenerateAudit',
    ]);
    expect(request).toHaveBeenCalledWith({
      origins: ['https://source.example/*', 'https://notes.example/*'],
    });
    expect(request).not.toHaveBeenCalledWith({
      origins: ['http://*/*', 'https://*/*'],
    });
  });

  it('does not request AI origin on project save but does on settings save', async () => {
    const request = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn().mockResolvedValue(false), request },
      runtime: { sendMessage },
    });
    const api = createRuntimeUiApi();

    await api.saveProject({
      id: 'project-1',
      title: 'Arcade Atlas',
      url: 'https://games.example/',
      description: 'Browser strategy games',
      anchorText: 'browser strategy guide',
      email: 'editor@example.com',
    });
    expect(request).not.toHaveBeenCalled();

    await api.saveSettings({
      storageMode: 'local',
      googleConnected: false,
      spreadsheetId: '',
      aiProvider: 'evolink-deepseek-v4',
      aiModel: 'deepseek-v4-flash',
      aiBaseUrl: 'https://direct.evolink.ai/v1',
      aiApiKey: '',
      hasAiApiKey: false,
      maxRows: 1_000,
      maxPages: 20,
    });
    expect(request).toHaveBeenCalledWith({
      origins: ['https://direct.evolink.ai/*'],
    });
  });

  it('deletes a project without requesting any site permission', async () => {
    const request = vi.fn();
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('chrome', {
      permissions: { contains: vi.fn(), request },
      runtime: { sendMessage },
    });

    await createRuntimeUiApi().deleteProject('project-1');

    expect(sendMessage).toHaveBeenCalledWith({
      type: 'UI_ACTION',
      action: 'deleteProject',
      payload: { id: 'project-1' },
    });
    expect(request).not.toHaveBeenCalled();
  });
});
