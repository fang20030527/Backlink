import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntimeUiApi } from '../../src/ui/api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('runtime UI API', () => {
  it('uses separate overview and bounded detail actions', async () => {
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: { rows: [], total: 0, page: 0, pageSize: 100 },
    });
    vi.stubGlobal('chrome', {
      runtime: { sendMessage },
    });
    const api = createRuntimeUiApi();
    const page = { page: 0, pageSize: 100 };
    const library = {
      ...page,
      taskId: '',
      state: 'eligible',
      targetDomain: '',
      filterReason: '',
    };

    await api.getOverview();
    await api.getLibraryPage(library);
    await api.getPublishingPage(page);
    await api.getAuditPage(page);

    expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual([
      'getOverview',
      'getLibraryPage',
      'getPublishingPage',
      'getAuditPage',
    ]);
  });

  it('sends the full task ID for collection deletion', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('chrome', {
      runtime: { sendMessage },
    });

    await createRuntimeUiApi().deleteCollection('full-task-id-123456');

    expect(sendMessage).toHaveBeenCalledWith({
      type: 'UI_ACTION',
      action: 'deleteCollection',
      payload: { taskId: 'full-task-id-123456' },
    });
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
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'UI_ACTION',
      action: 'connectGoogle',
      payload: undefined,
    });
    expect(events).toEqual(['interactive-auth', 'background-connect']);
  });

  it('exports local Excel without a runtime or Google request', async () => {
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

  it('requests the exact selected mirror origin from a user gesture', async () => {
    const request = vi.fn().mockResolvedValue(true);
    const contains = vi.fn().mockResolvedValue(false);
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        tabId: 42,
        origin: 'https://mirror.example',
        title: 'Mirror',
      },
    });
    vi.stubGlobal('chrome', {
      tabs: {
        get: vi.fn().mockResolvedValue({
          id: 42,
          url: 'https://mirror.example/tool',
        }),
      },
      permissions: { contains, request },
      runtime: { sendMessage },
    });

    await createRuntimeUiApi().selectMirrorTab(42);

    expect(request).toHaveBeenCalledWith({
      origins: ['https://mirror.example/*'],
    });
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'UI_ACTION',
      action: 'selectMirrorTab',
      payload: { tabId: 42 },
    });
  });

  it('requests candidate-site access only from explicit probe resume', async () => {
    const events: string[] = [];
    let granted = false;
    const contains = vi.fn(async () => granted);
    const request = vi.fn(async () => {
      events.push('candidate-access');
      granted = true;
      return true;
    });
    const sendMessage = vi.fn(async (message: {
      action: string;
    }) => {
      events.push(message.action);
      return {
        ok: true,
        data: message.action === 'createCollection' ? 'task-1' : undefined,
      };
    });
    vi.stubGlobal('chrome', {
      permissions: { contains, request },
      runtime: { sendMessage },
    });
    const api = createRuntimeUiApi();

    const taskId = await api.createCollection({
      projectId: 'project-1',
      targetDomainsText: 'openfront.io',
      maxRows: 1_000,
      maxPages: 20,
    });
    await api.startCollection(taskId, 42);
    await api.resumeCollection(taskId, 42, true);

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({
      origins: ['http://*/*', 'https://*/*'],
    });
    expect(events).toEqual([
      'createCollection',
      'startCollection',
      'candidate-access',
      'resumeCollection',
    ]);
  });

  it('rechecks candidate access after revocation in the same UI instance', async () => {
    let granted = false;
    const contains = vi.fn(async () => granted);
    const request = vi.fn(async () => {
      granted = true;
      return true;
    });
    const sendMessage = vi.fn(async (message: { action: string }) => ({
      ok: true,
      data: message.action === 'createCollection' ? 'task-1' : undefined,
    }));
    vi.stubGlobal('chrome', {
      permissions: { contains, request },
      runtime: { sendMessage },
    });
    const api = createRuntimeUiApi();

    const taskId = 'task-1';
    await api.resumeCollection(taskId, 42, true);
    granted = false;
    await api.resumeCollection(taskId, 42, true);

    expect(request).toHaveBeenCalledTimes(2);
  });

  it('requests exact selected origins before reprobing library records', async () => {
    const contains = vi.fn().mockResolvedValue(false);
    const request = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn(async (message: { action: string }) => ({
      ok: true,
      data: message.action === 'getLibraryItems'
        ? [
            {
              id: 'record-1',
              sourceUrl: 'https://blog.example/post/',
            },
          ]
        : 1,
    }));
    vi.stubGlobal('chrome', {
      permissions: { contains, request },
      runtime: { sendMessage },
    });

    await createRuntimeUiApi().reprobeLibraryRecords(['record-1']);

    expect(request).toHaveBeenCalledWith({
      origins: ['https://blog.example/*'],
    });
    expect(sendMessage).toHaveBeenNthCalledWith(1, {
      type: 'UI_ACTION',
      action: 'getLibraryItems',
      payload: { ids: ['record-1'] },
    });
    expect(sendMessage).toHaveBeenLastCalledWith({
      type: 'UI_ACTION',
      action: 'reprobeLibraryRecords',
      payload: { ids: ['record-1'] },
    });
  });

  it('reads one audit item before requesting fill permission', async () => {
    const contains = vi.fn().mockResolvedValue(false);
    const request = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn(async (message: { action: string }) => ({
      ok: true,
      data: message.action === 'getAuditItem'
        ? { id: 'audit-1', url: 'https://notes.example/post/' }
        : undefined,
    }));
    vi.stubGlobal('chrome', {
      permissions: { contains, request },
      runtime: { sendMessage },
    });

    await createRuntimeUiApi().fillAudit('audit-1', 'Relevant comment');

    expect(sendMessage.mock.calls.map(([message]) => message.action)).toEqual([
      'getAuditItem',
      'fillAudit',
    ]);
    expect(request).toHaveBeenCalledWith({
      origins: ['https://notes.example/*'],
    });
  });
});
