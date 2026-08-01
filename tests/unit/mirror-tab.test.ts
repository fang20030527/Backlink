import { describe, expect, it, vi } from 'vitest';
import type { MirrorCaptureEnvelope } from '../../src/capture/contracts';
import {
  ChromeMirrorTabDriver,
  type MirrorChromeApi,
} from '../../src/platform/mirror-tab';
import {
  MirrorSessionStore,
  type StorageAreaLike,
} from '../../src/platform/mirror-session-store';
import { MirrorProfileStore } from '../../src/platform/mirror-locators';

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

function chromeApi(
  granted = true,
  url = 'https://mirror.example/backlinks',
): MirrorChromeApi {
  return {
    tabs: {
      get: vi.fn().mockResolvedValue({ id: 42, url, title: 'Mirror' }),
      reload: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
    },
    permissions: {
      contains: vi.fn().mockResolvedValue(granted),
    },
    scripting: {
      executeScript: vi.fn().mockResolvedValue([{ result: null }]),
      getRegisteredContentScripts: vi.fn().mockResolvedValue([]),
      registerContentScripts: vi.fn().mockResolvedValue(undefined),
      unregisterContentScripts: vi.fn().mockResolvedValue(undefined),
    },
  };
}

const capture: MirrorCaptureEnvelope = {
  type: 'MIRROR_CAPTURE',
  taskId: 'task-1',
  sessionId: 'session-1',
  origin: 'https://mirror.example',
  endpoint:
    'https://mirror.example/backlinks/webapi2?action=report&type=backlinks&target=x',
  json: { data: { rows: [] } },
};

function driver(api = chromeApi()) {
  const area = new MemoryArea();
  return {
    area,
    api,
    driver: new ChromeMirrorTabDriver(
      api,
      new MirrorSessionStore(area),
      new MirrorProfileStore(area),
    ),
  };
}

describe('selected mirror tab control', () => {
  it('rejects control when the selected origin has not been granted', async () => {
    const { driver: mirror } = driver(chromeApi(false));
    await expect(mirror.select(42)).rejects.toThrow(
      '请先授权当前镜像站点',
    );
  });

  it.each([
    'chrome://extensions/',
    'file:///tmp/mirror.html',
    'chrome-extension://abc/page.html',
  ])('rejects unsupported selected URL %s', async (url) => {
    const { driver: mirror } = driver(chromeApi(true, url));
    await expect(mirror.select(42)).rejects.toThrow(
      '请选择 HTTP 或 HTTPS 镜像页面',
    );
  });

  it('accepts capture only from the selected tab, frame, origin, and session', async () => {
    const { driver: mirror } = driver();
    await mirror.select(42);
    await mirror.startCapture({
      tabId: 42,
      taskId: 'task-1',
      sessionId: 'session-1',
      origin: 'https://mirror.example',
      maxBytes: 5_000_000,
    });

    await expect(mirror.validateCapture(capture, {
      tab: { id: 42, url: 'https://mirror.example/tool' },
      frameId: 0,
    })).resolves.toBe(true);
    await expect(mirror.validateCapture(capture, {
      tab: { id: 99, url: 'https://mirror.example/tool' },
      frameId: 0,
    })).resolves.toBe(false);
    await expect(mirror.validateCapture(capture, {
      tab: { id: 42, url: 'https://mirror.example/tool' },
      frameId: 1,
    })).resolves.toBe(false);
    await expect(mirror.validateCapture({
      ...capture,
      sessionId: 'stale-session',
    }, {
      tab: { id: 42, url: 'https://mirror.example/tool' },
      frameId: 0,
    })).resolves.toBe(false);
  });

  it('registers navigation-persistent capture scripts for only the selected origin', async () => {
    const api = chromeApi();
    const { driver: mirror } = driver(api);

    await mirror.startCapture({
      tabId: 42,
      taskId: 'task-1',
      sessionId: 'session-1',
      origin: 'https://mirror.example',
      maxBytes: 5_000_000,
    });

    expect(api.scripting.registerContentScripts).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'backlink-mirror-capture-main',
        matches: ['https://mirror.example/*'],
        persistAcrossSessions: false,
        runAt: 'document_start',
        world: 'MAIN',
      }),
      expect.objectContaining({
        id: 'backlink-mirror-capture-bridge',
        matches: ['https://mirror.example/*'],
        persistAcrossSessions: false,
        runAt: 'document_start',
        world: 'ISOLATED',
      }),
    ]);
  });

  it('reloads an already-open result for the same domain to create a fresh capture', async () => {
    const api = chromeApi(
      true,
      'https://mirror.example/analytics/backlinks/backlinks/?q=openfront.io&page=1',
    );
    const { driver: mirror } = driver(api);

    await mirror.queryDomain(42, 'openfront.io');

    expect(api.tabs.reload).toHaveBeenCalledWith(42);
    expect(api.tabs.update).not.toHaveBeenCalled();
    expect(api.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('returns an already-open result to page one before a fresh collection', async () => {
    const api = chromeApi(
      true,
      'https://mirror.example/analytics/backlinks/backlinks/?q=openfront.io&page=59',
    );
    const { driver: mirror } = driver(api);

    await mirror.queryDomain(42, 'openfront.io');

    expect(api.tabs.update).toHaveBeenCalledWith(42, {
      url: 'https://mirror.example/analytics/backlinks/backlinks/?q=openfront.io&page=1',
    });
    expect(api.tabs.reload).not.toHaveBeenCalled();
    expect(api.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('rejects non-backlink endpoints and oversized payloads', async () => {
    const { driver: mirror } = driver();
    await mirror.select(42);
    await mirror.startCapture({
      tabId: 42,
      taskId: 'task-1',
      sessionId: 'session-1',
      origin: 'https://mirror.example',
      maxBytes: 10,
    });
    const sender = {
      tab: { id: 42, url: 'https://mirror.example/tool' },
      frameId: 0,
    };

    await expect(mirror.validateCapture({
      ...capture,
      endpoint: 'https://mirror.example/account/webapi2',
    }, sender)).resolves.toBe(false);
    await expect(mirror.validateCapture({
      ...capture,
      json: { data: 'payload-too-large' },
    }, sender)).resolves.toBe(false);
  });

  it('rediscovers missing locators in an existing incomplete profile', async () => {
    const api = chromeApi();
    vi.mocked(api.scripting.executeScript)
      .mockResolvedValueOnce([{
        result: {
          search: { strategy: 'css', value: '[name="target"]' },
          submit: { strategy: 'css', value: '[data-testid="submit"]' },
          next: null,
        },
      }])
      .mockResolvedValueOnce([{ result: 'submitted' }]);
    const { area, driver: mirror } = driver(api);
    const profiles = new MirrorProfileStore(area);
    await profiles.save({
      origin: 'https://mirror.example',
      searchInputLocator: null,
      submitLocator: null,
      nextPageLocator: null,
      updatedAt: '2026-08-01T00:00:00.000Z',
    });

    await expect(mirror.queryDomain(42, 'openfront.io')).resolves.toBeUndefined();
    await expect(profiles.get('https://mirror.example')).resolves.toMatchObject({
      searchInputLocator: { strategy: 'css', value: '[name="target"]' },
      submitLocator: { strategy: 'css', value: '[data-testid="submit"]' },
    });
    expect(api.scripting.executeScript).toHaveBeenCalledTimes(2);
  });

  it('rediscovers stale saved locators and retries the domain query once', async () => {
    const api = chromeApi();
    vi.mocked(api.scripting.executeScript)
      .mockResolvedValueOnce([{ result: 'needs_search_locator' }])
      .mockResolvedValueOnce([{
        result: {
          search: { strategy: 'css', value: '[name="current-target"]' },
          submit: { strategy: 'css', value: '[data-testid="current-submit"]' },
          next: { strategy: 'role_text', role: 'button', value: 'Next' },
        },
      }])
      .mockResolvedValueOnce([{ result: 'submitted' }]);
    const { area, driver: mirror } = driver(api);
    const profiles = new MirrorProfileStore(area);
    await profiles.save({
      origin: 'https://mirror.example',
      searchInputLocator: { strategy: 'css', value: '[name="stale-target"]' },
      submitLocator: { strategy: 'css', value: '[data-testid="stale-submit"]' },
      nextPageLocator: null,
      updatedAt: '2026-08-01T00:00:00.000Z',
    });

    await expect(mirror.queryDomain(42, 'openfront.io')).resolves.toBeUndefined();
    await expect(profiles.get('https://mirror.example')).resolves.toMatchObject({
      searchInputLocator: {
        strategy: 'css',
        value: '[name="current-target"]',
      },
      submitLocator: {
        strategy: 'css',
        value: '[data-testid="current-submit"]',
      },
    });
    expect(api.scripting.executeScript).toHaveBeenCalledTimes(3);
  });

  it('discovers a pagination locator after the domain query changes pages', async () => {
    const api = chromeApi();
    vi.mocked(api.scripting.executeScript)
      .mockResolvedValueOnce([{
        result: {
          search: { strategy: 'css', value: '[name="current-target"]' },
          submit: { strategy: 'css', value: '[data-testid="current-submit"]' },
          next: { strategy: 'role_text', role: 'button', value: 'Next' },
        },
      }])
      .mockResolvedValueOnce([{ result: 'clicked' }]);
    const { area, driver: mirror } = driver(api);
    await new MirrorProfileStore(area).save({
      origin: 'https://mirror.example',
      searchInputLocator: { strategy: 'css', value: '[name="landing-target"]' },
      submitLocator: { strategy: 'css', value: '[data-testid="landing-submit"]' },
      nextPageLocator: null,
      updatedAt: '2026-08-01T00:00:00.000Z',
    });

    await expect(mirror.nextPage(42)).resolves.toBe('clicked');
    expect(api.scripting.executeScript).toHaveBeenCalledTimes(2);
  });
});
