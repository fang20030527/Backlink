import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntimeUiApi } from '../../src/ui/api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('runtime UI API', () => {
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
      permissions: { request },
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
});
